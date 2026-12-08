import { useEffect, useMemo, useRef, useState } from 'react';
import { deriveKeypairFromPrivateKey } from './lib/privateKey.js';

const EXAMPLE_KEY = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const SATOSHIS = 100000000n;
const PAGE_SIZE = 50;

const SCRIPT_LABELS = {
  pubkeyhash: 'P2PKH',
  pubkey: 'P2PK',
  scripthash: 'P2SH',
  unknown: '其他脚本',
};

function Icon({ name, size = 18 }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  };
  const paths = {
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></>,
    copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    external: <><path d="M14 4h6v6" /><path d="m20 4-9 9" /><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" /></>,
    download: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></>,
    key: <><circle cx="8" cy="8" r="4" /><path d="m11 11 9 9" /><path d="m16 16 2-2" /><path d="m18 18 2-2" /></>,
    wallet: <><path d="M4 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12" /><path d="M16 12h5v5h-5a2.5 2.5 0 0 1 0-5Z" /></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5" /><path d="m3 16 9 5 9-5" /></>,
    alert: <><path d="M12 3 2 20h20L12 3Z" /><path d="M12 9v5" /><path d="M12 17h.01" /></>,
    shield: <><path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3Z" /><path d="m8 12 3 3 5-6" /></>,
    arrow: <><path d="M5 12h14" /><path d="m14 7 5 5-5 5" /></>,
    chevronLeft: <path d="m15 6-6 6 6 6" />,
    chevronRight: <path d="m9 6 6 6-6 6" />,
    close: <><path d="m6 6 12 12" /><path d="m18 6-12 12" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    refresh: <><path d="M20 11A8 8 0 0 0 6 6" /><path d="M6 6V2m0 4h4" /><path d="M4 13a8 8 0 0 0 14 5" /><path d="M18 18v4m0-4h-4" /></>,
  };
  return <svg {...common}>{paths[name] || paths.layers}</svg>;
}

function shortHex(value, head = 10, tail = 8) {
  if (!value) return '—';
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

function formatBsv(value) {
  const satoshis = BigInt(value ?? 0);
  const whole = satoshis / SATOSHIS;
  const fraction = (satoshis % SATOSHIS).toString().padStart(8, '0').replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${fraction ? `.${fraction}` : ''}`;
}

function formatSats(value) {
  return BigInt(value ?? 0).toLocaleString('en-US');
}

function Badge({ children, tone = 'neutral' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.className = 'clipboard-fallback';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

function CopyButton({ value, label = '复制' }) {
  const [copied, setCopied] = useState(false);
  const timeout = useRef(null);

  useEffect(() => () => clearTimeout(timeout.current), []);

  async function handleCopy() {
    try {
      await copyText(value);
      setCopied(true);
      clearTimeout(timeout.current);
      timeout.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button className="copy-button" type="button" onClick={handleCopy} aria-label={label} title={label}>
      <Icon name={copied ? 'check' : 'copy'} size={15} />
      <span>{copied ? '已复制' : label}</span>
    </button>
  );
}

function KeyOverview({ publicKey }) {
  return (
    <section className="panel key-overview">
      <div className="panel-heading">
        <div className="heading-icon"><Icon name="key" size={21} /></div>
        <div>
          <h2>公钥解析</h2>
          <p>同一 secp256k1 曲线点的两种序列化格式，以及对应地址。</p>
        </div>
        <div className="heading-badges">
          <Badge tone="orange">{publicKey.isCompressed ? '压缩公钥' : '非压缩公钥'}</Badge>
          <Badge>secp256k1</Badge>
        </div>
      </div>

      <div className="key-values">
        <div className="key-value">
          <span className="field-label">压缩格式 · 33 bytes</span>
          <div className="value-line">
            <code title={publicKey.compressed}>{publicKey.compressed}</code>
            <CopyButton value={publicKey.compressed} />
          </div>
        </div>
        <div className="key-value">
          <span className="field-label">非压缩格式 · 65 bytes</span>
          <div className="value-line">
            <code title={publicKey.uncompressed}>{publicKey.uncompressed}</code>
            <CopyButton value={publicKey.uncompressed} />
          </div>
        </div>
      </div>

      <div className="format-grid">
        {publicKey.formats.map((format) => (
          <article className={`format-card ${format.publicKey === publicKey.input ? 'is-input' : ''}`} key={format.format}>
            <div className="format-card-header">
              <strong>{format.format === 'compressed' ? '压缩格式派生' : '非压缩格式派生'}</strong>
              {format.publicKey === publicKey.input && <Badge tone="orange">当前输入</Badge>}
            </div>
            <div className="address-pair">
              <div>
                <span className="field-label">主网 P2PKH</span>
                <code>{format.addresses.main}</code>
              </div>
              <div>
                <span className="field-label">测试网 P2PKH</span>
                <code>{format.addresses.test}</code>
              </div>
            </div>
            <div className="hash-line">
              <span className="field-label">HASH160</span>
              <code title={format.hash160}>{shortHex(format.hash160, 14, 10)}</code>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function GeneratePanel({ keypair, generating, genError, onGenerate, onManual, onClear, onQuery }) {
  const [draft, setDraft] = useState('');
  const [manualError, setManualError] = useState('');
  const manualRef = useRef(null);

  function handleDerive() {
    // 手工输入仅在浏览器本地推导，绝不发送网络请求。
    if (!draft.trim()) {
      setManualError('请先输入私钥。');
      manualRef.current?.focus();
      return;
    }
    try {
      const derived = deriveKeypairFromPrivateKey(draft);
      setManualError('');
      onManual({ ...derived, source: 'manual' });
    } catch (deriveError) {
      setManualError(deriveError.message || '推导失败，请检查私钥格式。');
    }
  }

  function handleClearAll() {
    setDraft('');
    setManualError('');
    onClear();
  }

  return (
    <section className="panel key-overview">
      <div className="panel-heading">
        <div className="heading-icon"><Icon name="key" size={21} /></div>
        <div>
          <h2>私钥生成</h2>
          <p>可后端随机生成，也可手工输入 32 字节私钥在本地推导。仅显示 hex 与对应地址，不保留历史。</p>
        </div>
        <div className="heading-badges">
          <Badge tone="red">私钥敏感</Badge>
          {keypair?.source === 'manual' && <Badge tone="cyan">手工输入·本地推导</Badge>}
          {keypair?.source === 'random' && <Badge tone="orange">随机生成</Badge>}
          <Badge>secp256k1</Badge>
        </div>
      </div>

      {!keypair ? (
        <div className="empty-state compact">
          <Icon name="key" size={28} />
          <strong>尚未生成私钥</strong>
          <span>点击生成随机私钥，或在下方手工输入私钥在本地推导；都将显示私钥 hex、公钥 hex 与主网/测试网地址。</span>
        </div>
      ) : (
        <div className="key-values">
          <div className="key-value">
            <span className="field-label">私钥 · 32 bytes hex</span>
            <div className="value-line">
              <code title={keypair.privateKey}>{keypair.privateKey}</code>
              <CopyButton value={keypair.privateKey} />
            </div>
          </div>
          <div className="key-value">
            <span className="field-label">公钥 · 压缩格式 33 bytes hex</span>
            <div className="value-line">
              <code title={keypair.publicKey}>{keypair.publicKey}</code>
              <CopyButton value={keypair.publicKey} />
            </div>
          </div>
          <div className="key-value">
            <span className="field-label">主网 P2PKH 地址</span>
            <div className="value-line">
              <code title={keypair.addresses.main}>{keypair.addresses.main}</code>
              <CopyButton value={keypair.addresses.main} />
            </div>
          </div>
          <div className="key-value">
            <span className="field-label">测试网 P2PKH 地址</span>
            <div className="value-line">
              <code title={keypair.addresses.test}>{keypair.addresses.test}</code>
              <CopyButton value={keypair.addresses.test} />
            </div>
          </div>
        </div>
      )}

      {genError && (
        <div className="error-banner" role="alert">
          <Icon name="alert" size={20} />
          <div><strong>生成失败</strong><span>{genError}</span></div>
          <button type="button" onClick={onGenerate} aria-label="重试">重试</button>
        </div>
      )}

      <div className="manual-key">
        <label htmlFor="manual-private-key">手工输入私钥 · 32 bytes hex</label>
        <div className="search-controls">
          <div className="input-wrap">
            <Icon name="key" size={20} />
            <textarea
              id="manual-private-key"
              ref={manualRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="粘贴 64 个 hex 字符，可带 0x 前缀（仅本地推导，不发送网络）"
              rows={2}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
            />
            {draft && (
              <button className="input-clear" type="button" onClick={() => { setDraft(''); setManualError(''); }} aria-label="清空手工私钥">
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
          <button className="primary-button" type="button" onClick={handleDerive}>
            从输入推导
          </button>
        </div>
        {manualError && <p className="inline-error" role="alert">{manualError}</p>}
      </div>

      <div className="search-footer" style={{ marginTop: 16 }}>
        <span><Icon name="shield" size={14} /> 随机由后端按次生成、不记日志不缓存；手工输入仅在浏览器本地推导、不发送网络；请勿外发，离开页面前可一键清除。</span>
        <span style={{ display: 'inline-flex', gap: 12 }}>
          {keypair && (
            <>
              <button type="button" onClick={onQuery}>查询该公钥链上信息</button>
              <button type="button" onClick={handleClearAll}>清除</button>
            </>
          )}
          <button type="button" onClick={onGenerate} disabled={generating}>
            {generating ? '生成中' : keypair ? '重新生成' : '生成私钥'}
          </button>
        </span>
      </div>
    </section>
  );
}

function UtxoTable({ utxos, explorer, complete }) {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    if (filter === 'available') return utxos.filter((utxo) => !utxo.isSpentInMempoolTx);
    if (filter === 'confirmed') return utxos.filter((utxo) => !utxo.isSpentInMempoolTx && utxo.status === 'confirmed');
    if (filter === 'unconfirmed') return utxos.filter((utxo) => !utxo.isSpentInMempoolTx && utxo.status === 'unconfirmed');
    if (filter === 'spent') return utxos.filter((utxo) => utxo.isSpentInMempoolTx);
    return utxos;
  }, [utxos, filter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setPage(1), [filter]);

  const filters = [
    ['all', '全部', utxos.length],
    ['available', '可用', utxos.filter((utxo) => !utxo.isSpentInMempoolTx).length],
    ['unconfirmed', '未确认', utxos.filter((utxo) => !utxo.isSpentInMempoolTx && utxo.status === 'unconfirmed').length],
    ['spent', '内存池已花费', utxos.filter((utxo) => utxo.isSpentInMempoolTx).length],
  ];

  return (
    <div className="utxo-section">
      <div className="utxo-toolbar">
        <div>
          <h3><Icon name="layers" size={18} /> UTXO 明细</h3>
          <p>{complete ? '已获取全部分页结果' : '结果受安全分页上限限制'}</p>
        </div>
        <div className="filter-tabs" role="group" aria-label="UTXO 状态筛选">
          {filters.map(([value, label, count]) => (
            <button
              type="button"
              className={filter === value ? 'active' : ''}
              key={value}
              onClick={() => setFilter(value)}
            >
              {label}<span>{formatSats(count)}</span>
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="empty-state compact">
          <Icon name="layers" size={28} />
          <strong>没有符合条件的 UTXO</strong>
          <span>该筛选条件下暂无链上输出。</span>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="utxo-table">
            <thead>
              <tr>
                <th>状态</th>
                <th>金额</th>
                <th>高度</th>
                <th>脚本</th>
                <th>交易输出</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((utxo) => {
                const spent = utxo.isSpentInMempoolTx;
                return (
                  <tr key={`${utxo.scriptHash}:${utxo.txid}:${utxo.vout}`} className={spent ? 'row-spent' : ''}>
                    <td>
                      <Badge tone={spent ? 'red' : utxo.status === 'unconfirmed' ? 'cyan' : 'green'}>
                        {spent ? '内存池已花费' : utxo.status === 'unconfirmed' ? '未确认' : '已确认'}
                      </Badge>
                    </td>
                    <td>
                      <div className="amount-cell">
                        <strong>{formatBsv(utxo.value)} <small>BSV</small></strong>
                        <span>{formatSats(utxo.value)} sats</span>
                      </div>
                    </td>
                    <td>{utxo.height ? formatSats(utxo.height) : '—'}</td>
                    <td><Badge>{SCRIPT_LABELS[utxo.scriptType] || utxo.scriptType}</Badge></td>
                    <td>
                      <a
                        className="tx-link"
                        href={`${explorer}/tx/${utxo.txid}`}
                        target="_blank"
                        rel="noreferrer"
                        title={`${utxo.txid}:${utxo.vout}`}
                      >
                        <code>{shortHex(utxo.txid, 9, 7)}</code>
                        <span>#{utxo.vout}</span>
                        <Icon name="external" size={13} />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="pagination">
          <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1}>
            <Icon name="chevronLeft" size={16} /> 上一页
          </button>
          <span>第 {currentPage} / {pageCount} 页 · 每页 {PAGE_SIZE} 条</span>
          <button type="button" onClick={() => setPage((value) => Math.min(pageCount, value + 1))} disabled={currentPage === pageCount}>
            下一页 <Icon name="chevronRight" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function NetworkCard({ network }) {
  const summary = network.utxoSummary;
  const isTest = network.network === 'test';
  const hasWarnings = network.warnings.length > 0;

  return (
    <section className={`panel network-card ${isTest ? 'network-test' : 'network-main'}`}>
      <div className="network-header">
        <div className="network-title">
          <span className="network-dot" />
          <div>
            <h2>{network.label}</h2>
            <span>BSV {isTest ? 'Testnet' : 'Mainnet'}</span>
          </div>
        </div>
        <a className="explorer-button" href={`${network.explorer}/address/${network.address}`} target="_blank" rel="noreferrer">
          WoC 浏览器 <Icon name="external" size={14} />
        </a>
      </div>

      <div className="address-block">
        <span className="field-label">P2PKH 地址</span>
        <div className="address-line">
          <code>{network.address}</code>
          <CopyButton value={network.address} />
        </div>
      </div>

      <div className="balance-grid">
        <div className="balance-primary">
          <span className="field-label">WoC 地址余额</span>
          <strong>{formatBsv(network.balance.total)} <small>BSV</small></strong>
          <span className="balance-source">
            {network.balance.source === 'woc' ? '来自 WhatsOnChain' : '来自可用 UTXO 合计'}
          </span>
        </div>
        <div className="balance-stat">
          <span className="field-label">已确认</span>
          <strong>{formatBsv(network.balance.confirmed)}</strong>
          <span>BSV</span>
        </div>
        <div className="balance-stat">
          <span className="field-label">未确认</span>
          <strong>{formatBsv(network.balance.unconfirmed)}</strong>
          <span>BSV</span>
        </div>
      </div>

      <div className="utxo-summary-grid">
        <div><span>可用 UTXO</span><strong>{formatSats(summary.availableCount)}</strong></div>
        <div><span>可用合计</span><strong>{formatBsv(summary.availableSatoshis)} <small>BSV</small></strong></div>
        <div><span>已返回</span><strong>{formatSats(summary.returnedCount)}</strong></div>
        <div><span>分页请求</span><strong>{formatSats(summary.pagesFetched)}</strong></div>
      </div>

      {hasWarnings && (
        <div className="warning-box">
          <Icon name="alert" size={18} />
          <div>
            <strong>部分数据提示</strong>
            <ul>{network.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
          </div>
        </div>
      )}

      <div className="script-list">
        <div className="subsection-heading">
          <h3>关联锁定脚本</h3>
          <span>{network.scripts.length} 个</span>
        </div>
        {network.scripts.map((script) => (
          <details className="script-card" key={script.scriptHash} open={network.scripts.length === 1}>
            <summary>
              <div className="script-summary-main">
                <Badge tone={script.type === 'pubkey' ? 'cyan' : 'neutral'}>{SCRIPT_LABELS[script.type] || script.type}</Badge>
                <code title={script.scriptHash}>{shortHex(script.scriptHash, 12, 10)}</code>
              </div>
              <div className="script-summary-stats">
                <span>{formatSats(script.summary.availableCount)} UTXO</span>
                <strong>{formatBsv(script.summary.availableSatoshis)} BSV</strong>
              </div>
            </summary>
            <div className="script-details">
              <div className="detail-row">
                <span>Script Hash</span>
                <div className="value-line"><code>{script.scriptHash}</code><CopyButton value={script.scriptHash} /></div>
              </div>
              {script.scriptPubKey && (
                <div className="detail-row">
                  <span>Locking Script</span>
                  <div className="value-line"><code>{script.scriptPubKey}</code><CopyButton value={script.scriptPubKey} /></div>
                </div>
              )}
              <div className="detail-row">
                <span>浏览器</span>
                <a href={`${network.explorer}/script/${script.scriptHash}`} target="_blank" rel="noreferrer">
                  查看脚本 <Icon name="external" size={13} />
                </a>
              </div>
              {script.error && <p className="inline-error">{script.error}</p>}
            </div>
          </details>
        ))}
      </div>

      {network.excludedScripts?.length > 0 && (
        <p className="excluded-note">
          已排除 {network.excludedScripts.length} 个多签或其他关联脚本；公钥无法单独支配这些输出。
        </p>
      )}

      {network.info && (
        <details className="address-info">
          <summary>WoC 地址信息</summary>
          <div className="detail-row"><span>isvalid</span><code>{String(network.info.isvalid)}</code></div>
          <div className="detail-row"><span>isscript</span><code>{String(network.info.isscript)}</code></div>
          <div className="detail-row">
            <span>scriptPubKey</span>
            <div className="value-line"><code>{network.info.scriptPubKey}</code><CopyButton value={network.info.scriptPubKey} /></div>
          </div>
        </details>
      )}

      <UtxoTable utxos={network.utxos} explorer={network.explorer} complete={summary.complete} />
    </section>
  );
}

function LoadingState({ elapsed }) {
  return (
    <section className="loading-wrap" aria-live="polite">
      <div className="loading-card panel">
        <div className="loading-orbit"><span /><span /><span /></div>
        <h2>正在按顺序查询 WhatsOnChain</h2>
        <p>主网 → 测试网 · 所有请求进入全局限速队列，不会并发访问。</p>
        <div className="loading-steps">
          <span><Icon name="check" size={15} /> 解析公钥与派生地址</span>
          <span className="pulse"><Icon name="clock" size={15} /> 查询余额与分页 UTXO</span>
        </div>
        <small>已用时 {elapsed} 秒 · UTXO 较多时需要更久</small>
      </div>
      <div className="skeleton-grid">
        <div className="skeleton panel" />
        <div className="skeleton panel" />
      </div>
    </section>
  );
}

function downloadJson(result) {
  const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `bsvinfo-${result.publicKey.input.slice(0, 12)}-${Date.now()}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [publicKey, setPublicKey] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [keypair, setKeypair] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
  const inputRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    if (!loading) return undefined;
    setElapsed(0);
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [loading]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function handleSubmit(event, overrideValue) {
    event.preventDefault();
    if (loading) return;
    const value = (typeof overrideValue === 'string' ? overrideValue : publicKey).trim();
    if (!value) {
      setError('请先输入公钥。');
      inputRef.current?.focus();
      return;
    }

    setLoading(true);
    setError('');
    setResult(null);
    abortRef.current = new AbortController();

    try {
      const params = new URLSearchParams({ publicKey: value });
      const response = await fetch(`/api/lookup?${params}`, {
        signal: abortRef.current.signal,
        headers: { Accept: 'application/json' },
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error?.message || `查询失败（HTTP ${response.status}）`);
      }
      setResult(payload);
    } catch (requestError) {
      if (requestError.name !== 'AbortError') {
        setError(requestError.message || '查询失败，请稍后重试。');
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  }

  function cancelQuery() {
    abortRef.current?.abort();
  }

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setGenError('');
    try {
      const response = await fetch('/api/generate-key', { headers: { Accept: 'application/json' } });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error?.message || `生成失败（HTTP ${response.status}）`);
      }
      setKeypair({ ...payload, source: 'random' });
    } catch (generateError) {
      setGenError(generateError.message || '生成失败，请稍后重试。');
    } finally {
      setGenerating(false);
    }
  }

  function handleManual(manualKeypair) {
    setGenError('');
    setKeypair(manualKeypair);
  }

  function clearKeypair() {
    setKeypair(null);
    setGenError('');
  }

  function queryGenerated() {
    if (!keypair?.publicKey) return;
    setPublicKey(keypair.publicKey);
    setError('');
    handleSubmit({ preventDefault() {} }, keypair.publicKey);
  }

  function clearQuery() {
    setPublicKey('');
    setResult(null);
    setError('');
    inputRef.current?.focus();
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href="/" aria-label="BSVInfo 首页">
          <span className="brand-mark">B</span>
          <span className="brand-name">BSV<span>Info</span></span>
        </a>
        <div className="header-meta">
          <Badge tone="green"><span className="live-dot" /> WhatsOnChain</Badge>
          <span className="header-divider" />
          <span><Icon name="shield" size={15} /> 只读查询</span>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span /> BSV PUBLIC KEY EXPLORER</div>
            <h1>一个公钥，<br /><span>看清链上资产。</span></h1>
            <p>输入 BSV 公钥，一次查看主网与测试网的派生地址、链上余额、关联脚本和可用 UTXO。</p>
          </div>
          <div className="hero-aside">
            <div><Icon name="key" size={20} /><span>P2PKH / P2PK</span></div>
            <div><Icon name="wallet" size={20} /><span>余额与 UTXO</span></div>
            <div><Icon name="layers" size={20} /><span>主网 / 测试网</span></div>
          </div>
        </section>

        <GeneratePanel
          keypair={keypair}
          generating={generating}
          genError={genError}
          onGenerate={handleGenerate}
          onManual={handleManual}
          onClear={clearKeypair}
          onQuery={queryGenerated}
        />

        <section className="panel search-panel">
          <form onSubmit={handleSubmit}>
            <label htmlFor="public-key">公钥 · Public Key</label>
            <div className="search-controls">
              <div className="input-wrap">
                <Icon name="key" size={20} />
                <textarea
                  id="public-key"
                  ref={inputRef}
                  value={publicKey}
                  onChange={(event) => setPublicKey(event.target.value)}
                  placeholder="粘贴 33 字节压缩公钥（02/03 开头）或 65 字节非压缩公钥（04 开头）"
                  rows={2}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  disabled={loading}
                />
                {publicKey && !loading && (
                  <button className="input-clear" type="button" onClick={clearQuery} aria-label="清空公钥">
                    <Icon name="close" size={16} />
                  </button>
                )}
              </div>
              <button className="primary-button" type="submit" disabled={loading}>
                {loading ? <span className="button-spinner" /> : <Icon name="search" size={19} />}
                {loading ? '查询中' : '查询链上信息'}
                {!loading && <Icon name="arrow" size={18} />}
              </button>
            </div>
            <div className="search-footer">
              <span><Icon name="shield" size={14} /> 不接受私钥，查询不会发起交易。</span>
              <button type="button" onClick={() => { setPublicKey(EXAMPLE_KEY); setError(''); inputRef.current?.focus(); }}>
                填入示例公钥
              </button>
            </div>
          </form>
        </section>

        {loading && (
          <div className="query-actions">
            <LoadingState elapsed={elapsed} />
            <button className="text-button" type="button" onClick={cancelQuery}>取消本次查询</button>
          </div>
        )}

        {error && (
          <div className="error-banner" role="alert">
            <Icon name="alert" size={20} />
            <div><strong>查询未完成</strong><span>{error}</span></div>
            <button type="button" onClick={() => setError('')} aria-label="关闭错误提示"><Icon name="close" size={17} /></button>
          </div>
        )}

        {result && !loading && (
          <div className="results">
            <div className="results-heading">
              <div>
                <span className="eyebrow"><span /> QUERY COMPLETE</span>
                <h2>查询结果</h2>
                <p>
                  获取于 {new Date(result.fetchedAt).toLocaleString('zh-CN')}
                  {result.rateLimit?.requests != null && ` · WoC 累计请求 ${result.rateLimit.requests} 次`}
                </p>
              </div>
              <button className="secondary-button" type="button" onClick={() => downloadJson(result)}>
                <Icon name="download" size={17} /> 导出 JSON
              </button>
            </div>

            <KeyOverview publicKey={result.publicKey} />
            <div className="network-grid">
              {result.networks.map((network) => <NetworkCard network={network} key={network.network} />)}
            </div>

            <div className="data-note">
              <Icon name="alert" size={18} />
              <p>
                WoC 地址余额与可用 UTXO 合计可能因未成熟 coinbase、内存池花费或索引时间差而不同。
                标记为“内存池已花费”的输出不计入可用 UTXO；测试网 BSV 不具有主网价值。
              </p>
            </div>
          </div>
        )}
      </main>

      <footer>
        <span>BSVInfo · 数据来自 WhatsOnChain</span>
        <span>公钥在服务端解析，WoC 请求全局限速排队</span>
      </footer>
    </div>
  );
}
