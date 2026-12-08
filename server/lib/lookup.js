const { NETWORKS, derivePublicKeyInfo } = require('./publicKey');

class LookupBusyError extends Error {
  constructor(message = '查询队列正忙，请稍后重试。') {
    super(message);
    this.name = 'LookupBusyError';
    this.code = 'LOOKUP_BUSY';
    this.status = 429;
  }
}

function sumValues(utxos) {
  return utxos.reduce((total, utxo) => total + utxo.value, 0);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : '未知错误';
}

function createLookupService({
  client,
  cacheTtlMs = 60000,
  maxCacheEntries = 100,
  maxConcurrentLookups = 2,
  now = Date.now,
} = {}) {
  if (!client) throw new TypeError('client is required.');
  if (!Number.isInteger(maxConcurrentLookups) || maxConcurrentLookups < 1) {
    throw new TypeError('maxConcurrentLookups must be a positive integer.');
  }

  const cache = new Map();
  const inFlight = new Map();
  let activeLookups = 0;

  function readCache(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      cache.delete(key);
      return null;
    }
    // Refresh insertion order for simple LRU eviction.
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
  }

  function writeCache(key, value) {
    if (cacheTtlMs <= 0 || maxCacheEntries < 1) return;
    cache.delete(key);
    cache.set(key, { value, expiresAt: now() + cacheTtlMs });
    while (cache.size > maxCacheEntries) {
      cache.delete(cache.keys().next().value);
    }
  }

  async function inspectNetwork(network, keyInfo) {
    const config = NETWORKS[network];
    const address = keyInfo.inputFormat.addresses[network];
    const warnings = [];
    const errors = {};
    let info = null;
    let associatedScripts = [];
    let associatedScriptsLoaded = false;
    let wocBalance = null;

    try {
      info = await client.getAddressInfo(network, address);
    } catch (error) {
      errors.info = errorMessage(error);
      warnings.push(`地址信息查询失败：${errors.info}`);
    }

    try {
      associatedScripts = await client.getAssociatedScripts(network, address);
      associatedScriptsLoaded = true;
    } catch (error) {
      errors.scripts = errorMessage(error);
      warnings.push(`关联脚本查询失败，已回退到本地推导的 P2PKH/P2PK 脚本。`);
    }

    try {
      wocBalance = await client.getBalance(network, address);
    } catch (error) {
      errors.balance = errorMessage(error);
      warnings.push(`WoC 余额查询失败，将使用已获取的 UTXO 合计。`);
    }

    const knownScripts = new Map();
    for (const format of keyInfo.formats) {
      for (const script of [format.p2pkh, format.p2pk]) {
        knownScripts.set(script.scriptHash, {
          ...script,
          publicKeyFormat: format.format,
        });
      }
    }

    const scripts = new Map();
    const excludedScripts = [];
    function addScript(scriptHash, type, source) {
      if (typeof scriptHash !== 'string' || !/^[0-9a-f]{64}$/i.test(scriptHash)) return;
      const hash = scriptHash.toLowerCase();
      if (scripts.has(hash)) return;
      const known = knownScripts.get(hash);
      const effectiveType = known?.type || type || 'unknown';
      // A public key can appear in someone else's multisig script. Those outputs
      // are not spendable by this key alone, so never count them as available.
      if (effectiveType !== 'pubkeyhash' && effectiveType !== 'pubkey') {
        excludedScripts.push({ scriptHash: hash, type: effectiveType, source });
        return;
      }
      scripts.set(hash, {
        scriptHash: hash,
        type: effectiveType,
        publicKeyFormat: known?.publicKeyFormat || null,
        scriptPubKey: known?.scriptPubKey || null,
        source,
      });
    }

    // Always inspect the address derived from the exact public key supplied.
    addScript(keyInfo.inputFormat.p2pkh.scriptHash, 'pubkeyhash', 'derived');
    if (associatedScriptsLoaded) {
      for (const script of associatedScripts) {
        addScript(script?.script, script?.type, 'woc');
      }
    } else {
      // If the association endpoint is unavailable, still cover both standard
      // scripts for the supplied serialization.
      addScript(keyInfo.inputFormat.p2pk.scriptHash, 'pubkey', 'derived');
    }

    const inspectedScripts = [];
    for (const script of scripts.values()) {
      try {
        const result = await client.getUnspentForScript(network, script.scriptHash);
        const confirmedUtxos = result.utxos.filter((utxo) => !utxo.isSpentInMempoolTx && utxo.status === 'confirmed');
        const unconfirmedUtxos = result.utxos.filter((utxo) => !utxo.isSpentInMempoolTx && utxo.status === 'unconfirmed');
        const spentInMempool = result.utxos.filter((utxo) => utxo.isSpentInMempoolTx);
        inspectedScripts.push({
          ...script,
          utxos: result.utxos,
          summary: {
            returnedCount: result.utxos.length,
            availableCount: confirmedUtxos.length + unconfirmedUtxos.length,
            confirmedCount: confirmedUtxos.length,
            unconfirmedCount: unconfirmedUtxos.length,
            spentInMempoolCount: spentInMempool.length,
            confirmedSatoshis: sumValues(confirmedUtxos),
            unconfirmedSatoshis: sumValues(unconfirmedUtxos),
            availableSatoshis: sumValues(confirmedUtxos) + sumValues(unconfirmedUtxos),
            spentInMempoolSatoshis: sumValues(spentInMempool),
          },
          pagesFetched: result.pagesFetched,
          complete: result.complete,
          nextPageToken: result.nextPageToken,
        });
        if (!result.complete) {
          warnings.push(`脚本 ${script.scriptHash.slice(0, 12)}… 的 UTXO 超过安全分页上限，结果可能不完整。`);
        }
      } catch (error) {
        warnings.push(`脚本 ${script.scriptHash.slice(0, 12)}… 的 UTXO 查询失败：${errorMessage(error)}`);
        inspectedScripts.push({
          ...script,
          utxos: [],
          summary: {
            returnedCount: 0,
            availableCount: 0,
            confirmedCount: 0,
            unconfirmedCount: 0,
            spentInMempoolCount: 0,
            confirmedSatoshis: 0,
            unconfirmedSatoshis: 0,
            availableSatoshis: 0,
            spentInMempoolSatoshis: 0,
          },
          pagesFetched: 0,
          complete: false,
          nextPageToken: '',
          error: errorMessage(error),
        });
      }
    }

    const allUtxos = inspectedScripts.flatMap((script) =>
      script.utxos.map((utxo) => ({ ...utxo, scriptHash: script.scriptHash, scriptType: script.type })),
    );
    const availableUtxos = allUtxos.filter((utxo) => !utxo.isSpentInMempoolTx);
    const confirmedUtxos = availableUtxos.filter((utxo) => utxo.status === 'confirmed');
    const unconfirmedUtxos = availableUtxos.filter((utxo) => utxo.status === 'unconfirmed');
    const spentInMempool = allUtxos.filter((utxo) => utxo.isSpentInMempoolTx);
    const utxoSummary = {
      returnedCount: allUtxos.length,
      availableCount: availableUtxos.length,
      confirmedCount: confirmedUtxos.length,
      unconfirmedCount: unconfirmedUtxos.length,
      spentInMempoolCount: spentInMempool.length,
      confirmedSatoshis: sumValues(confirmedUtxos),
      unconfirmedSatoshis: sumValues(unconfirmedUtxos),
      availableSatoshis: sumValues(availableUtxos),
      spentInMempoolSatoshis: sumValues(spentInMempool),
      pagesFetched: inspectedScripts.reduce((total, script) => total + script.pagesFetched, 0),
      complete: inspectedScripts.length > 0 && inspectedScripts.every((script) => script.complete),
    };

    const balance = wocBalance
      ? { ...wocBalance, total: wocBalance.confirmed + wocBalance.unconfirmed, source: 'woc' }
      : {
          confirmed: utxoSummary.confirmedSatoshis,
          unconfirmed: utxoSummary.unconfirmedSatoshis,
          total: utxoSummary.availableSatoshis,
          source: 'utxo',
        };

    return {
      network,
      label: config.label,
      explorer: config.explorer,
      address,
      info,
      balance,
      wocBalance,
      scripts: inspectedScripts,
      excludedScripts,
      utxos: allUtxos,
      utxoSummary,
      warnings,
      errors,
    };
  }

  async function performLookup(keyInfo) {
    const networks = [];
    // Deliberately sequential: the WoC client also serializes every HTTP call
    // through one global rate-limited queue.
    for (const network of ['main', 'test']) {
      networks.push(await inspectNetwork(network, keyInfo));
    }

    return {
      publicKey: {
        input: keyInfo.input,
        isCompressed: keyInfo.isCompressed,
        compressed: keyInfo.compressed,
        uncompressed: keyInfo.uncompressed,
        hash160: keyInfo.inputFormat.hash160,
        formats: keyInfo.formats,
      },
      networks,
      fetchedAt: new Date(now()).toISOString(),
      rateLimit: client.getStats?.(),
    };
  }

  return {
    async lookup(input) {
      const keyInfo = derivePublicKeyInfo(input);
      const cacheKey = keyInfo.input;
      const cached = readCache(cacheKey);
      if (cached) return cached;

      const existing = inFlight.get(cacheKey);
      if (existing) return existing;

      if (activeLookups >= maxConcurrentLookups) {
        throw new LookupBusyError();
      }

      activeLookups += 1;
      const promise = performLookup(keyInfo)
        .then((result) => {
          writeCache(cacheKey, result);
          return result;
        })
        .finally(() => {
          activeLookups -= 1;
          inFlight.delete(cacheKey);
        });
      inFlight.set(cacheKey, promise);
      return promise;
    },
    getStats: () => ({ activeLookups, cacheEntries: cache.size, inFlight: inFlight.size }),
  };
}

module.exports = { LookupBusyError, createLookupService };
