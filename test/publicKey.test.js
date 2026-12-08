const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PrivateKeyError,
  PublicKeyError,
  base58Check,
  deriveKeypairFromPrivateKey,
  derivePublicKeyInfo,
  generateKeypair,
  generatePrivateKeyBytes,
  normalizePrivateKeyHex,
  parsePublicKey,
  scriptsFromPublicKey,
} = require('../server/lib/publicKey');

const COMPRESSED_G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const UNCOMPRESSED_G = `0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798${'483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8'}`;

test('derives known compressed secp256k1 addresses and scripts', () => {
  const info = derivePublicKeyInfo(COMPRESSED_G);
  assert.equal(info.isCompressed, true);
  assert.equal(info.inputFormat.hash160, '751e76e8199196d454941c45d1b3a323f1433bd6');
  assert.equal(info.inputFormat.addresses.main, '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH');
  assert.equal(info.inputFormat.addresses.test, 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r');
  assert.equal(info.inputFormat.p2pkh.scriptPubKey, '76a914751e76e8199196d454941c45d1b3a323f1433bd688ac');
  assert.equal(info.inputFormat.p2pk.scriptPubKey, `21${COMPRESSED_G}ac`);
  assert.equal(info.formats.length, 2);
  assert.equal(info.formats[1].publicKey, UNCOMPRESSED_G);
});

test('derives known uncompressed addresses without normalizing the P2PKH hash', () => {
  const info = derivePublicKeyInfo(UNCOMPRESSED_G.toUpperCase());
  assert.equal(info.isCompressed, false);
  assert.equal(info.input, UNCOMPRESSED_G);
  assert.equal(info.inputFormat.hash160, '91b24bf9f5288532960ac687abb035127b1d28a5');
  assert.equal(info.inputFormat.addresses.main, '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm');
  assert.equal(info.inputFormat.addresses.test, 'mtoKs9V381UAhUia3d7Vb9GNak8Qvmcsme');
  assert.equal(info.inputFormat.p2pk.scriptPubKey, `41${UNCOMPRESSED_G}ac`);
});

test('accepts an optional 0x prefix and surrounding whitespace', () => {
  assert.equal(parsePublicKey(`  0x${COMPRESSED_G.toUpperCase()}  `).hex, COMPRESSED_G);
});

test('rejects private keys, malformed hex and invalid curve points', () => {
  assert.throws(() => parsePublicKey('1'.repeat(64)), PublicKeyError);
  assert.throws(() => parsePublicKey('not-hex'), PublicKeyError);
  assert.throws(() => parsePublicKey(`04${'00'.repeat(64)}`), PublicKeyError);
  assert.throws(() => parsePublicKey(`02${'ff'.repeat(32)}`), PublicKeyError);
  assert.throws(() => parsePublicKey(`06${COMPRESSED_G.slice(2)}${'00'.repeat(32)}`), PublicKeyError);
});

test('Base58Check matches the known version byte vector', () => {
  assert.equal(base58Check(Buffer.alloc(20), 0x00), '1111111111111111111114oLvT2');
});

test('script hashes are SHA-256 of the serialized locking script', () => {
  const { createHash } = require('node:crypto');
  const scripts = scriptsFromPublicKey(COMPRESSED_G);
  const expected = createHash('sha256').update(Buffer.from(scripts.p2pkh.scriptPubKey, 'hex')).digest('hex');
  assert.equal(scripts.p2pkh.scriptHash, expected);
});

test('generates distinct private keys in range and derives the canonical pair', () => {
  const first = generateKeypair();
  const second = generateKeypair();
  assert.match(first.privateKey, /^[0-9a-f]{64}$/);
  assert.match(first.publicKey, /^0[23][0-9a-f]{64}$/);
  assert.notEqual(first.privateKey, second.privateKey);
  assert.equal(derivePublicKeyInfo(first.publicKey).inputFormat.addresses.main, first.addresses.main);
  assert.equal(derivePublicKeyInfo(first.publicKey).inputFormat.addresses.test, first.addresses.test);
});

test('derives the known keypair for private key 1', () => {
  const keypair = deriveKeypairFromPrivateKey(`00${'0'.repeat(61)}1`);
  assert.equal(keypair.publicKey, COMPRESSED_G);
  assert.equal(keypair.addresses.main, '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH');
  assert.equal(keypair.addresses.test, 'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r');
});

test('rejects out-of-range private keys and skips invalid entropy', () => {
  assert.throws(() => normalizePrivateKeyHex('00'.repeat(32)), PrivateKeyError);
  assert.throws(() => normalizePrivateKeyHex('ff'.repeat(32)), PrivateKeyError);
  assert.throws(() => normalizePrivateKeyHex('abc'), PrivateKeyError);
  const orderPlusOne = Buffer.from(
    'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364142',
    'hex',
  );
  const valid = Buffer.from(`00${'0'.repeat(61)}1`, 'hex');
  let calls = 0;
  const bytes = generatePrivateKeyBytes(() => {
    calls += 1;
    return calls === 1 ? orderPlusOne : valid;
  });
  assert.equal(calls, 2);
  assert.equal(bytes.toString('hex'), valid.toString('hex'));
});
