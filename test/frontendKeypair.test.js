const test = require('node:test');
const assert = require('node:assert/strict');

test('frontend manual derive matches backend vectors and errors', async () => {
  const front = await import('../src/lib/privateKey.js');
  const back = require('../server/lib/publicKey.js');

  const vectors = [
    `00${'0'.repeat(61)}1`,
    '82036a26178c6ffec2022d95f33c978b25c42e11c9fd39b035643377027413d2',
  ];
  for (const vector of vectors) {
    const derived = front.deriveKeypairFromPrivateKey(vector);
    const expected = back.deriveKeypairFromPrivateKey(vector);
    assert.equal(derived.privateKey, expected.privateKey);
    assert.equal(derived.publicKey, expected.publicKey);
    assert.equal(derived.hash160, expected.hash160);
    assert.deepEqual(derived.addresses, expected.addresses);
  }

  assert.equal(
    front.deriveKeypairFromPrivateKey(`00${'0'.repeat(61)}1`).publicKey,
    '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  );

  // 0x 前缀、大小写、空白与后端一致。
  assert.equal(
    front.deriveKeypairFromPrivateKey(`  0X${`00${'0'.repeat(61)}1`.toUpperCase()}  `).privateKey,
    `00${'0'.repeat(61)}1`,
  );

  // base58 向量一致。
  assert.equal(
    front.base58Check(new Uint8Array(20), 0x00),
    back.base58Check(Buffer.alloc(20), 0x00),
  );

  // 错误文案与后端一致。
  for (const bad of ['00'.repeat(32), 'ff'.repeat(32), 'abc']) {
    assert.throws(() => front.normalizePrivateKeyHex(bad), (error) => {
      try {
        back.normalizePrivateKeyHex(bad);
        return false;
      } catch (expected) {
        return error.message === expected.message;
      }
    });
  }
});
