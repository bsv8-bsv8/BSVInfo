# BSVInfo

一个 BSV 公钥信息查询 Web 应用。输入 secp256k1 公钥后，分别展示 **BSV 主网与测试网** 的派生地址、WoC 余额、关联的 P2PKH/P2PK 锁定脚本，以及可分页获取的 UTXO 明细。私钥支持两种方式：后端按次随机生成，或手工输入 64 hex 在浏览器本地推导；都只显示私钥 hex、压缩公钥 hex 与主网/测试网地址，不保留历史。

数据来自 [WhatsOnChain](https://whatsonchain.com/)。

## 功能

- 支持 33 字节压缩公钥（`02`/`03` 开头）和 65 字节非压缩公钥（`04` 开头）。
- 自动校验公钥是否为有效的 secp256k1 曲线点；链上查询不接受私钥作为输入。
- 后端按次随机生成 32 字节私钥（hex），返回压缩公钥 hex 与主网/测试网 P2PKH 地址，可反复刷新，不保留历史。
- 也支持手工输入 32 字节私钥 hex（可带 `0x`、大小写不敏感），仅在浏览器本地推导压缩公钥与主网/测试网地址，不发送网络请求；校验规则与后端一致。
- 同时展示主网、测试网地址，以及压缩/非压缩序列化对应的 HASH160 和地址。
- 查询 WoC 地址信息、关联脚本、已确认/未确认余额。
- 使用 WoC 的 `/unspent/all` 分页接口获取关联脚本的全部 UTXO。
- 只统计可由该公钥单独支配的 P2PKH/P2PK 脚本；WoC 返回的多签等其他关联脚本会被排除。
- 排除“内存池中已花费”的输出，单独统计可用 UTXO。
- UTXO 表格支持状态筛选、客户端分页、交易链接和 JSON 导出。
- 相同公钥的并发查询自动合并，结果短期缓存，避免重复请求 WoC。

## 快速开始

要求 Node.js **22.12+**。

```bash
cd /data/localops/BSVInfo
npm install
npm run dev
```

打开：

- Web：<http://localhost:5173>
- API：<http://127.0.0.1:3001/api/health>

生产构建与启动：

```bash
npm run build
npm start
```

默认监听 `0.0.0.0:3001`，并由 Express 直接提供 `dist/` 前端文件。

## 环境变量

复制 `.env.example` 为 `.env`。项目启动时会自动读取 `.env`。

| 变量 | 默认值 | 说明 |
| --- | ---: | --- |
| `PORT` | `3001` | HTTP 端口 |
| `HOST` | `0.0.0.0` | 监听地址；本机部署固定为 `127.0.0.1` |
| `WOC_REQUEST_INTERVAL_MS` | `1000` | 全局限速队列中两次请求启动的最小间隔；1000ms 即 1 次/秒 |
| `WOC_API_KEY` | 空 | 可选。通过 `Authorization` 请求头发送 WoC API Key |
| `WOC_TIMEOUT_MS` | `20000` | 单次 WoC 请求超时 |
| `WOC_UTXO_PAGE_SIZE` | `1000` | 每页请求的 UTXO 数量 |
| `WOC_MAX_UTXO_PAGES` | `50` | 每个脚本最多获取的分页数，防止异常地址耗尽队列 |
| `WOC_CACHE_TTL_MS` | `60000` | 查询结果缓存时间 |
| `WOC_MAX_CONCURRENT_LOOKUPS` | `2` | 同时进行的公钥查询数量 |

> WoC 请求全部经过同一个串行队列，主网与测试网也按顺序查询，不会并发访问。默认按 **1 次/秒** 发送，低于 3 次/秒上限，也能兼容当前免费端点的实际限制。遇到 `429` 或临时 `5xx` 时会按 `Retry-After` 退避重试。若所用套餐限制更严格，可继续调大 `WOC_REQUEST_INTERVAL_MS`。

## API

### 查询公钥

```http
GET /api/lookup?publicKey=<hex-public-key>
```

示例：

```bash
curl 'http://127.0.0.1:3001/api/lookup?publicKey=0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
```

响应包含：

- `publicKey`：压缩/非压缩公钥、HASH160、两种格式派生的主网/测试网地址。
- `networks[]`：按 `main`、`test` 顺序返回。
  - `address`、`info`：WoC 地址信息。
  - `balance`：WoC 余额；余额接口失败时回退为可用 UTXO 合计。
  - `scripts[]`：关联脚本、Script Hash、锁定脚本、UTXO 合计与分页状态。
  - `excludedScripts[]`：已排除的多签/其他关联脚本，不计入可用 UTXO。
  - `utxos[]`：交易 ID、输出序号、金额、高度、确认状态和脚本类型。
  - `utxoSummary`：可用/已确认/未确认/内存池已花费的数量与金额。
  - `warnings`：部分查询失败或达到分页上限时的提示。
- `fetchedAt`、`rateLimit`：查询时间与队列统计。

错误响应：

```json
{
  "error": {
    "code": "INVALID_PUBLIC_KEY",
    "message": "公钥应为 33 字节压缩格式（02/03 开头）或 65 字节非压缩格式（04 开头）。"
  }
}
```

### 健康检查

```http
GET /api/health
```

### 生成私钥

```http
GET /api/generate-key
```

示例：

```bash
curl 'http://127.0.0.1:3001/api/generate-key'
```

响应包含 `privateKey`（64 hex）、`publicKey`（压缩公钥 hex）、`hash160`、`addresses.main`、`addresses.test`、`generatedAt`。每次请求返回全新密钥对，不缓存。响应带 `Cache-Control: no-store`。

随机方案：Node `crypto.randomBytes(32)` 取操作系统 CSPRNG 熵，校验 `1 <= k < n`（secp256k1 阶），无效丢弃重抽；`ECDH('secp256k1')` 派生压缩公钥，再按现有 P2PKH 规则派生地址。服务端不记日志、不缓存、不落盘；前端“清除”后即丢弃内存中的显示值。

手工输入：不经过后端接口。前端 `src/lib/privateKey.js` 用 `@noble/secp256k1` + `@noble/hashes` 在本地推导，校验规则（64 hex、`0x` 前缀、大小写、首尾空白、`1 <= k < n`）与后端 `normalizePrivateKeyHex` 一致，`test/frontendKeypair.test.js` 用同一向量保证前后端派生结果一致。推导过程不发起 `fetch`，私钥不出浏览器。

## WoC 接口

应用按顺序使用以下接口：

- `GET /v1/bsv/<network>/address/<address>/info`
- `GET /v1/bsv/<network>/address/<address>/scripts`
- `GET /v1/bsv/<network>/address/<address>/balance`
- `GET /v1/bsv/<network>/script/<scriptHash>/unspent/all?limit=1000&token=...`

同一公钥在 BSV 上可能同时关联 P2PKH 与 P2PK 脚本，因此 UTXO 按脚本分别获取后再汇总，避免只查询单一地址脚本而漏掉资产。

## 数据说明

- WoC 地址余额与 UTXO 合计可能因为未成熟 coinbase、内存池花费或索引时间差而不同。
- `isSpentInMempoolTx: true` 的输出会展示，但不会计入可用余额。
- 达到 `WOC_MAX_UTXO_PAGES` 后，结果会标记为不完整，不会伪装成完整结果。
- 测试网 BSV 不具有主网价值。
- 应用不会签名、广播交易。随机私钥仅按次在内存中生成并返回，手工私钥仅在浏览器本地推导，都不存储、不记日志、不缓存；链上查询只发送公钥，手工推导不发送任何网络请求。

## 测试

```bash
npm test
```

测试覆盖公钥向量、私钥生成与派生、前后端推导一致性、地址与脚本派生、全局限速队列、WoC 分页与重试、主网/测试网顺序、余额回退、缓存和 HTTP API。

## Docker

```bash
docker build -t bsvinfo .
docker run --rm -p 3001:3001 bsvinfo
```

## 项目结构

```text
BSVInfo/
├── server/
│   ├── index.js                 # Express 入口与 API
│   └── lib/
│       ├── publicKey.js         # 公钥校验、私钥生成、地址与脚本派生
│       ├── rateLimiter.js       # 全局串行限速队列
│       ├── woc.js               # WoC 请求、重试与 UTXO 分页
│       └── lookup.js            # 主网/测试网编排、汇总与缓存
├── src/
│   ├── App.jsx                  # 查询界面与结果展示（含随机生成/手工推导面板）
│   ├── lib/
│   │   └── privateKey.js        # 前端本地私钥校验与推导（noble，不发送网络）
│   └── styles.css               # 响应式界面样式
├── test/                        # Node 内置测试
├── index.html
└── vite.config.mjs
```

## 本机部署

已接入 `/data/boot.sh` 与 `/data/localops/dev-manager`：

- 服务名：`bsvinfo`
- 回环地址：`127.0.0.1:30245`
- Tailnet 地址：<https://mimi.degu-danio.ts.net:30245/>
- 日志：`/data/logs/bsvinfo.log`
- PID：`/data/dev/run/bsvinfo.pid`

```bash
bash /data/localops/BSVInfo/boot.sh restart
bash /data/boot.sh restart bsvinfo
bash /data/boot.sh status
bash /data/boot.sh logs bsvinfo --follow
```

`/data/boot.sh boot` 会通过 dev manager 的 `ensure all` 自动构建、启动并配置 Tailscale Serve。服务只监听回环地址，不直接暴露公网。

## 许可证

[AGPL-3.0-only](LICENSE)。
