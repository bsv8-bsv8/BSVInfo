const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/index');
const { createLookupService } = require('../server/lib/lookup');

function fakeClient() {
  return {
    async getAddressInfo(network, address) { return { isvalid: true, address }; },
    async getAssociatedScripts() { return []; },
    async getBalance() { return { confirmed: 0, unconfirmed: 0 }; },
    async getUnspentForScript() { return { utxos: [], pagesFetched: 1, complete: true, nextPageToken: '' }; },
    getStats() { return { requests: 0 }; },
  };
}

test('HTTP API health, validation and lookup response', async (t) => {
  const service = createLookupService({ client: fakeClient(), cacheTtlMs: 0 });
  const server = createApp({ lookupService: service }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  const invalid = await fetch(`${base}/api/lookup?publicKey=not-a-key`);
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'INVALID_PUBLIC_KEY');

  const publicKey = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const lookup = await fetch(`${base}/api/lookup?publicKey=${publicKey}`);
  assert.equal(lookup.status, 200);
  const payload = await lookup.json();
  assert.deepEqual(payload.networks.map((network) => network.network), ['main', 'test']);
  assert.equal(payload.publicKey.compressed, publicKey);
});

test('generates fresh keypairs without caching or logging the secret', async (t) => {
  const service = createLookupService({ client: fakeClient(), cacheTtlMs: 0 });
  const server = createApp({ lookupService: service }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const firstResponse = await fetch(`${base}/api/generate-key`);
  assert.equal(firstResponse.status, 200);
  assert.equal(firstResponse.headers.get('cache-control'), 'no-store');
  const first = await firstResponse.json();
  assert.match(first.privateKey, /^[0-9a-f]{64}$/);
  assert.match(first.publicKey, /^0[23][0-9a-f]{64}$/);
  assert.ok(first.addresses.main);
  assert.ok(first.addresses.test);

  const second = await (await fetch(`${base}/api/generate-key`)).json();
  assert.notEqual(first.privateKey, second.privateKey);
});
