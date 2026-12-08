const { RateLimiter } = require('./rateLimiter');

class WocError extends Error {
  constructor(message, { status = 502, code = 'WOC_REQUEST_FAILED', endpoint = '', retryable = false } = {}) {
    super(message);
    this.name = 'WocError';
    this.status = status;
    this.code = code;
    this.endpoint = endpoint;
    this.retryable = retryable;
  }
}

function parseRetryAfter(value) {
  if (!value) return 2000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 2000;
}

function toSafeSatoshis(value, field) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new WocError(`WoC 返回的 ${field} 数值无效。`, { code: 'INVALID_WOC_RESPONSE' });
  }
  return number;
}

function normalizeUtxo(item) {
  if (!item || typeof item !== 'object' || typeof item.tx_hash !== 'string') {
    throw new WocError('WoC 返回的 UTXO 格式无效。', { code: 'INVALID_WOC_RESPONSE' });
  }
  const height = item.height == null ? 0 : toSafeSatoshis(item.height, 'height');
  return {
    txid: item.tx_hash,
    vout: toSafeSatoshis(item.tx_pos, 'tx_pos'),
    value: toSafeSatoshis(item.value, 'value'),
    height,
    status: item.status === 'unconfirmed' || height === 0 ? 'unconfirmed' : 'confirmed',
    isSpentInMempoolTx: item.isSpentInMempoolTx === true,
  };
}

function createWocClient({
  baseUrl = 'https://api.whatsonchain.com/v1/bsv',
  apiKey = '',
  limiter = new RateLimiter({ intervalMs: 1000 }),
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000,
  pageSize = 1000,
  maxPages = 50,
  maxRetries = 2,
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  now = Date.now,
} = {}) {
  if (!pageSize || pageSize < 1 || pageSize > 10000) {
    throw new TypeError('pageSize must be between 1 and 10000.');
  }
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new TypeError('maxPages must be a positive integer.');
  }

  let requestCount = 0;

  async function request(path, { signal } = {}) {
    const url = `${baseUrl.replace(/\/$/, '')}${path}`;
    const headers = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = apiKey;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      const abort = () => controller.abort();
      if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', abort, { once: true });
      }

      let response;
      try {
        requestCount += 1;
        response = await limiter.run(() => fetchImpl(url, { headers, redirect: 'error', signal: controller.signal }));
      } catch (error) {
        if (signal?.aborted) throw error;
        const isAbort = error?.name === 'AbortError';
        const retryable = isAbort || error instanceof TypeError;
        if (attempt < maxRetries && retryable) {
          await sleep(500 * (attempt + 1));
          continue;
        }
        throw new WocError(
          isAbort ? '连接 WhatsOnChain 超时，请稍后重试。' : '无法连接 WhatsOnChain，请检查网络后重试。',
          { code: isAbort ? 'WOC_TIMEOUT' : 'WOC_NETWORK_ERROR', endpoint: path, retryable: true },
        );
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
      }

      if (response.ok) {
        try {
          return await response.json();
        } catch {
          throw new WocError('WhatsOnChain 返回了无法解析的数据。', {
            code: 'INVALID_WOC_RESPONSE',
            endpoint: path,
          });
        }
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (attempt < maxRetries && retryable) {
        const delay = parseRetryAfter(response.headers?.get?.('retry-after'));
        limiter.postpone(delay);
        await sleep(delay);
        continue;
      }

      let detail = '';
      try {
        const body = await response.text();
        if (response.headers?.get?.('content-type')?.includes('application/json')) {
          const payload = JSON.parse(body);
          if (typeof payload?.error === 'string') detail = payload.error.slice(0, 300);
        }
      } catch {
        // The status code is sufficient when the upstream body is not JSON.
      }
      const message = response.status === 429
        ? 'WhatsOnChain 请求过于频繁，请稍后重试。'
        : `WhatsOnChain 请求失败（HTTP ${response.status}）。`;
      throw new WocError(detail ? `${message} ${detail}` : message, {
        status: response.status === 429 ? 429 : 502,
        code: response.status === 429 ? 'WOC_RATE_LIMITED' : 'WOC_HTTP_ERROR',
        endpoint: path,
        retryable,
      });
    }

    throw new WocError('WhatsOnChain 请求失败。', { endpoint: path });
  }

  function assertNoError(payload, path) {
    if (payload && typeof payload === 'object' && typeof payload.error === 'string' && payload.error) {
      throw new WocError(`WhatsOnChain: ${payload.error}`, {
        code: 'WOC_API_ERROR',
        endpoint: path,
      });
    }
  }

  return {
    limiter,
    getStats: () => ({ ...limiter.getStats(), requests: requestCount }),
    getAddressInfo: (network, address) => request(`/${network}/address/${encodeURIComponent(address)}/info`),
    getAssociatedScripts: async (network, address) => {
      const path = `/${network}/address/${encodeURIComponent(address)}/scripts`;
      const payload = await request(path);
      assertNoError(payload, path);
      if (!Array.isArray(payload)) {
        throw new WocError('WoC 返回的关联脚本格式无效。', { code: 'INVALID_WOC_RESPONSE', endpoint: path });
      }
      return payload;
    },
    getBalance: async (network, address) => {
      const path = `/${network}/address/${encodeURIComponent(address)}/balance`;
      const payload = await request(path);
      assertNoError(payload, path);
      if (!payload || typeof payload !== 'object') {
        throw new WocError('WoC 返回的余额格式无效。', { code: 'INVALID_WOC_RESPONSE', endpoint: path });
      }
      return {
        confirmed: toSafeSatoshis(payload.confirmed, 'confirmed'),
        unconfirmed: toSafeSatoshis(payload.unconfirmed, 'unconfirmed'),
      };
    },
    getUnspentForScript: async (network, scriptHash, { signal } = {}) => {
      const utxos = [];
      const seen = new Set();
      let token = '';
      let pagesFetched = 0;
      let complete = false;

      while (pagesFetched < maxPages) {
        const params = new URLSearchParams({ limit: String(pageSize) });
        if (token) params.set('token', token);
        const path = `/${network}/script/${encodeURIComponent(scriptHash)}/unspent/all?${params}`;
        const payload = await request(path, { signal });
        assertNoError(payload, path);

        if (!payload || !Array.isArray(payload.result)) {
          throw new WocError('WoC 返回的 UTXO 列表格式无效。', {
            code: 'INVALID_WOC_RESPONSE',
            endpoint: path,
          });
        }

        for (const item of payload.result) {
          const utxo = normalizeUtxo(item);
          const key = `${utxo.txid}:${utxo.vout}`;
          if (seen.has(key)) continue;
          seen.add(key);
          utxos.push(utxo);
        }

        pagesFetched += 1;
        const nextToken = typeof payload.nextPageToken === 'string' ? payload.nextPageToken : '';
        if (!nextToken) {
          complete = true;
          break;
        }
        if (pagesFetched >= maxPages) {
          token = nextToken;
          break;
        }
        if (nextToken === token) {
          throw new WocError('WoC 返回了重复的分页令牌。', {
            code: 'INVALID_WOC_RESPONSE',
            endpoint: path,
          });
        }
        token = nextToken;
      }

      return { utxos, pagesFetched, complete, nextPageToken: complete ? '' : token };
    },
  };
}

module.exports = { WocError, createWocClient, normalizeUtxo };
