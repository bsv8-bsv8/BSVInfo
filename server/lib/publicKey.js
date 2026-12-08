const { ECDH, createHash, randomBytes } = require('node:crypto');
const bs58 = require('bs58').default;

const NETWORKS = {
  main: { version: 0x00, label: '主网', explorer: 'https://whatsonchain.com' },
  test: { version: 0x6f, label: '测试网', explorer: 'https://test.whatsonchain.com' },
};

class PublicKeyError extends Error {
  constructor(message, code = 'INVALID_PUBLIC_KEY') {
    super(message);
    this.name = 'PublicKeyError';
    this.code = code;
  }
}

class PrivateKeyError extends Error {
  constructor(message, code = 'INVALID_PRIVATE_KEY') {
    super(message);
    this.name = 'PrivateKeyError';
    this.code = code;
  }
}

const SECP256K1_ORDER = Buffer.from(
  'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
  'hex',
);
const ZERO_PRIVATE_KEY = Buffer.alloc(32);

function isValidPrivateKeyBytes(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== 32) return false;
  if (bytes.equals(ZERO_PRIVATE_KEY)) return false;
  return Buffer.compare(bytes, SECP256K1_ORDER) < 0;
}

function generatePrivateKeyBytes(randomBytesFn = randomBytes) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = randomBytesFn(32);
    const bytes = Buffer.isBuffer(candidate) ? candidate : Buffer.from(candidate);
    if (isValidPrivateKeyBytes(bytes)) return bytes;
  }
  throw new PrivateKeyError('私钥生成失败，请重试。');
}

function normalizePrivateKeyHex(input) {
  if (typeof input !== 'string') {
    throw new PrivateKeyError('请提供十六进制私钥。');
  }
  const value = input.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new PrivateKeyError('私钥应为 32 字节十六进制字符串（64 个 hex 字符）。');
  }
  const bytes = Buffer.from(value, 'hex');
  if (!isValidPrivateKeyBytes(bytes)) {
    throw new PrivateKeyError('该私钥不在有效的 secp256k1 范围内。');
  }
  return value;
}

function deriveKeypairFromPrivateKey(input) {
  const privateKey = normalizePrivateKeyHex(input);
  const ecdh = ECDH('secp256k1');
  ecdh.setPrivateKey(Buffer.from(privateKey, 'hex'));
  const publicKey = ecdh.getPublicKey('hex', 'compressed');
  const scripts = scriptsFromPublicKey(publicKey);
  const addresses = {};
  for (const [network, config] of Object.entries(NETWORKS)) {
    addresses[network] = base58Check(Buffer.from(scripts.hash160, 'hex'), config.version);
  }
  return {
    privateKey,
    publicKey,
    hash160: scripts.hash160,
    addresses,
  };
}

function generateKeypair(randomBytesFn = randomBytes) {
  return deriveKeypairFromPrivateKey(generatePrivateKeyBytes(randomBytesFn).toString('hex'));
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest();
}

function hash160(buffer) {
  return createHash('ripemd160').update(sha256(buffer)).digest();
}

function base58Check(payload, version) {
  const body = Buffer.concat([Buffer.from([version]), payload]);
  const checksum = sha256(sha256(body)).subarray(0, 4);
  return bs58.encode(Buffer.concat([body, checksum]));
}

function parsePublicKey(input) {
  if (typeof input !== 'string') {
    throw new PublicKeyError('请输入十六进制公钥。');
  }

  const value = input.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]+$/.test(value)) {
    throw new PublicKeyError('公钥必须是十六进制字符串，不能包含私钥或其他字符。');
  }

  const isCompressed = value.length === 66 && /^0[23]/.test(value);
  const isUncompressed = value.length === 130 && value.startsWith('04');
  if (!isCompressed && !isUncompressed) {
    throw new PublicKeyError('公钥应为 33 字节压缩格式（02/03 开头）或 65 字节非压缩格式（04 开头）。');
  }

  const bytes = Buffer.from(value, 'hex');
  try {
    return {
      input: value,
      hex: value,
      bytes,
      isCompressed,
      compressedHex: Buffer.from(ECDH.convertKey(bytes, 'secp256k1', undefined, undefined, 'compressed')).toString('hex'),
      uncompressedHex: Buffer.from(ECDH.convertKey(bytes, 'secp256k1', undefined, undefined, 'uncompressed')).toString('hex'),
    };
  } catch {
    throw new PublicKeyError('该公钥不是有效的 secp256k1 曲线点。');
  }
}

function scriptsFromPublicKey(publicKeyHex) {
  const publicKey = Buffer.from(publicKeyHex, 'hex');
  const publicKeyHash = hash160(publicKey);
  const p2pkhScript = Buffer.concat([
    Buffer.from('76a914', 'hex'),
    publicKeyHash,
    Buffer.from('88ac', 'hex'),
  ]);
  const p2pkScript = Buffer.concat([
    Buffer.from([publicKey.length]),
    publicKey,
    Buffer.from('ac', 'hex'),
  ]);

  return {
    hash160: publicKeyHash.toString('hex'),
    p2pkh: {
      type: 'pubkeyhash',
      scriptPubKey: p2pkhScript.toString('hex'),
      scriptHash: sha256(p2pkhScript).toString('hex'),
    },
    p2pk: {
      type: 'pubkey',
      scriptPubKey: p2pkScript.toString('hex'),
      scriptHash: sha256(p2pkScript).toString('hex'),
    },
  };
}

function derivePublicKeyInfo(input) {
  const parsed = parsePublicKey(input);
  const formats = [];
  const seen = new Set();

  for (const [format, publicKeyHex] of [
    ['compressed', parsed.compressedHex],
    ['uncompressed', parsed.uncompressedHex],
  ]) {
    if (seen.has(publicKeyHex)) continue;
    seen.add(publicKeyHex);
    const scripts = scriptsFromPublicKey(publicKeyHex);
    const addresses = {};
    for (const [network, config] of Object.entries(NETWORKS)) {
      addresses[network] = base58Check(Buffer.from(scripts.hash160, 'hex'), config.version);
    }
    formats.push({ format, publicKey: publicKeyHex, ...scripts, addresses });
  }

  const inputFormat = formats.find((item) => item.publicKey === parsed.hex);
  return {
    input: parsed.hex,
    isCompressed: parsed.isCompressed,
    compressed: parsed.compressedHex,
    uncompressed: parsed.uncompressedHex,
    inputFormat,
    formats,
  };
}

module.exports = {
  NETWORKS,
  PrivateKeyError,
  PublicKeyError,
  base58Check,
  deriveKeypairFromPrivateKey,
  derivePublicKeyInfo,
  generateKeypair,
  generatePrivateKeyBytes,
  hash160,
  isValidPrivateKeyBytes,
  normalizePrivateKeyHex,
  parsePublicKey,
  scriptsFromPublicKey,
  sha256,
};
