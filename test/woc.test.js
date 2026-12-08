const test = require('node:test');
const assert = require('node:assert/strict');
const { RateLimiter } = require('../server/lib/rateLimiter');
const { WocError, createWocClient, normalizeUtxo } = require('../server/lib/woc');

function jsonResponse(payload, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('paginates script UTXOs sequentially and removes duplicate outpoints', async () => {
  const calls = [];
  let active = 0;
  let maxActive = 0;
  const fetchImpl = async (url) => {
    calls.push(url);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active -= 1;
    const token = new URL(url).searchParams.get('token');
    if (!token) {
      return jsonResponse({
        result: [{ height: 100, tx_pos: 1, tx_hash: 'a'.repeat(64), value: 50, status: 'confirmed' }],
        nextPageToken: 'next-token',
        error: '',
      });
    }
    return jsonResponse({
      result: [
        { height: 100, tx_pos: 1, tx_hash: 'a'.repeat(64), value: 50, status: 'confirmed' },
        { tx_pos: 0, tx_hash: 'b'.repeat(64), value: 25, status: 'unconfirmed', isSpentInMempoolTx: true },
      ],
      nextPageToken: '',
      error: '',
    });
  };
  const client = createWocClient({
    fetchImpl,
    limiter: new RateLimiter({ intervalMs: 0, sleep: async () => undefined }),
    pageSize: 1000,
  });

  const result = await client.getUnspentForScript('main', 'c'.repeat(64));
  assert.equal(calls.length, 2);
  assert.match(calls[0], /\/main\/script\/c{64}\/unspent\/all\?limit=1000$/);
  assert.match(calls[1], /token=next-token/);
  assert.equal(maxActive, 1);
  assert.equal(result.complete, true);
  assert.equal(result.pagesFetched, 2);
  assert.equal(result.utxos.length, 2);
  assert.equal(result.utxos[1].status, 'unconfirmed');
  assert.equal(result.utxos[1].isSpentInMempoolTx, true);
});

test('stops at the configured page limit and exposes the continuation token', async () => {
  const fetchImpl = async () => jsonResponse({ result: [], nextPageToken: 'more', error: '' });
  const client = createWocClient({
    fetchImpl,
    limiter: new RateLimiter({ intervalMs: 0, sleep: async () => undefined }),
    maxPages: 2,
  });
  const result = await client.getUnspentForScript('test', 'd'.repeat(64));
  assert.equal(result.pagesFetched, 2);
  assert.equal(result.complete, false);
  assert.equal(result.nextPageToken, 'more');
});

test('retries 429 responses without issuing concurrent requests', async () => {
  const calls = [];
  const fetchImpl = async () => {
    calls.push(Date.now());
    return calls.length === 1
      ? jsonResponse({ error: 'slow down' }, { status: 429, headers: { 'retry-after': '0' } })
      : jsonResponse({ confirmed: 1, unconfirmed: 2 });
  };
  const client = createWocClient({
    fetchImpl,
    apiKey: 'test-key',
    limiter: new RateLimiter({ intervalMs: 0, sleep: async () => undefined }),
  });
  const balance = await client.getBalance('main', '1Example');
  assert.deepEqual(balance, { confirmed: 1, unconfirmed: 2 });
  assert.equal(calls.length, 2);
});

test('maps upstream errors and rejects malformed balances', async () => {
  const client = createWocClient({
    fetchImpl: async () => jsonResponse({ error: 'bad request' }, { status: 400 }),
    limiter: new RateLimiter({ intervalMs: 0, sleep: async () => undefined }),
  });
  await assert.rejects(client.getAddressInfo('main', 'bad'), (error) => error instanceof WocError && error.status === 502);

  const malformed = createWocClient({
    fetchImpl: async () => jsonResponse({ confirmed: -1, unconfirmed: 0 }),
    limiter: new RateLimiter({ intervalMs: 0, sleep: async () => undefined }),
  });
  await assert.rejects(malformed.getBalance('main', 'bad'), /数值无效/);
});

test('normalizes and validates UTXO fields', () => {
  assert.deepEqual(normalizeUtxo({ tx_hash: 'abc', tx_pos: 2, value: 10, height: 9 }), {
    txid: 'abc', vout: 2, value: 10, height: 9, status: 'confirmed', isSpentInMempoolTx: false,
  });
  assert.throws(() => normalizeUtxo({ tx_hash: 'abc', tx_pos: 1.5, value: 10 }), WocError);
});
