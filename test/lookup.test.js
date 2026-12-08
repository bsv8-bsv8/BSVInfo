const test = require('node:test');
const assert = require('node:assert/strict');
const { createLookupService, LookupBusyError } = require('../server/lib/lookup');
const { derivePublicKeyInfo } = require('../server/lib/publicKey');

const PUBLIC_KEY = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';

function createFakeClient() {
  const calls = [];
  const key = derivePublicKeyInfo(PUBLIC_KEY).inputFormat;
  return {
    calls,
    key,
    async getAddressInfo(network, address) {
      calls.push(`${network}:info:${address}`);
      return { isvalid: true, address, scriptPubKey: key.p2pkh.scriptPubKey, isscript: false };
    },
    async getAssociatedScripts(network) {
      calls.push(`${network}:scripts`);
      return network === 'main'
        ? [{ script: key.p2pkh.scriptHash, type: 'pubkeyhash' }, { script: key.p2pk.scriptHash, type: 'pubkey' }]
        : [{ script: key.p2pkh.scriptHash, type: 'pubkeyhash' }, { script: 'e'.repeat(64), type: 'multisig' }];
    },
    async getBalance(network) {
      calls.push(`${network}:balance`);
      return { confirmed: network === 'main' ? 100 : 0, unconfirmed: network === 'main' ? 50 : 0 };
    },
    async getUnspentForScript(network, scriptHash) {
      calls.push(`${network}:utxo:${scriptHash}`);
      if (network === 'test') return { utxos: [], pagesFetched: 1, complete: true, nextPageToken: '' };
      if (scriptHash === key.p2pk.scriptHash) {
        return {
          utxos: [
            { txid: 'b'.repeat(64), vout: 0, value: 50, height: 0, status: 'unconfirmed', isSpentInMempoolTx: false },
            { txid: 'c'.repeat(64), vout: 1, value: 70, height: 10, status: 'confirmed', isSpentInMempoolTx: true },
          ],
          pagesFetched: 1,
          complete: true,
          nextPageToken: '',
        };
      }
      return {
        utxos: [{ txid: 'a'.repeat(64), vout: 1, value: 100, height: 10, status: 'confirmed', isSpentInMempoolTx: false }],
        pagesFetched: 1,
        complete: true,
        nextPageToken: '',
      };
    },
    getStats: () => ({ requests: calls.length, intervalMs: 400 }),
  };
}

test('queries mainnet then testnet, includes P2PK, and summarizes available UTXOs', async () => {
  const client = createFakeClient();
  const service = createLookupService({ client, cacheTtlMs: 0 });
  const result = await service.lookup(PUBLIC_KEY);

  assert.deepEqual(client.calls.map((call) => call.split(':').slice(0, 2).join(':')), [
    'main:info', 'main:scripts', 'main:balance', 'main:utxo', 'main:utxo',
    'test:info', 'test:scripts', 'test:balance', 'test:utxo',
  ]);
  assert.equal(result.networks[0].scripts.length, 2);
  assert.equal(result.networks[0].utxoSummary.returnedCount, 3);
  assert.equal(result.networks[0].utxoSummary.availableCount, 2);
  assert.equal(result.networks[0].utxoSummary.availableSatoshis, 150);
  assert.equal(result.networks[0].utxoSummary.spentInMempoolSatoshis, 70);
  assert.equal(result.networks[0].balance.total, 150);
  assert.equal(result.networks[1].utxoSummary.availableCount, 0);
  assert.equal(result.networks[1].excludedScripts.length, 1);
  assert.equal(result.networks[1].excludedScripts[0].type, 'multisig');
  assert.equal(client.calls.some((call) => call.includes('e'.repeat(64))), false);
});

test('caches results and coalesces identical concurrent lookups', async () => {
  const client = createFakeClient();
  const service = createLookupService({ client, cacheTtlMs: 60000 });
  const [first, second] = await Promise.all([service.lookup(PUBLIC_KEY), service.lookup(PUBLIC_KEY)]);
  assert.equal(first, second);
  assert.equal(client.calls.length, 9);
  assert.equal(await service.lookup(PUBLIC_KEY), first);
  assert.equal(client.calls.length, 9);
});

test('falls back to local P2PKH and P2PK scripts when associations fail', async () => {
  const client = createFakeClient();
  client.getAssociatedScripts = async (network) => {
    client.calls.push(`${network}:scripts`);
    throw new Error('offline');
  };
  const service = createLookupService({ client, cacheTtlMs: 0 });
  const result = await service.lookup(PUBLIC_KEY);
  assert.equal(result.networks[0].scripts.length, 2);
  assert.equal(result.networks[0].warnings.length, 1);
});

test('uses UTXO totals when the WoC balance endpoint fails', async () => {
  const client = createFakeClient();
  client.getBalance = async (network) => {
    client.calls.push(`${network}:balance`);
    throw new Error('offline');
  };
  const service = createLookupService({ client, cacheTtlMs: 0 });
  const result = await service.lookup(PUBLIC_KEY);
  assert.equal(result.networks[0].balance.source, 'utxo');
  assert.equal(result.networks[0].balance.total, 150);
});

test('rejects overload before touching WoC', async () => {
  const client = createFakeClient();
  let blockFirstInfo = true;
  client.getAddressInfo = async (network) => {
    client.calls.push(`${network}:info`);
    if (blockFirstInfo) {
      blockFirstInfo = false;
      await new Promise((resolve) => { release = resolve; });
    }
    return {};
  };
  const service = createLookupService({ client, maxConcurrentLookups: 1, cacheTtlMs: 0 });
  const first = service.lookup(PUBLIC_KEY);
  await Promise.resolve();
  await assert.rejects(service.lookup('0379be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'), LookupBusyError);
  release();
  await first;
});
