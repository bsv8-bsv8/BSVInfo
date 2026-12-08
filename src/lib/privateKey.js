import { getPublicKey } from '@noble/secp256k1';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';

export class PrivateKeyError extends Error {
  constructor(message, code = 'INVALID_PRIVATE_KEY') {
    super(message);
    this.name = 'PrivateKeyError';
    this.code = code;
  }
}

const SECP256K1_ORDER_HEX = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141';
const ORDER_BYTES = hexToBytes(SECP256K1_ORDER_HEX);
const ZERO_BYTES = new Uint8Array(32);

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function compareBytes(a, b) {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function isZero(bytes) {
  for (const b of bytes) {
    if (b !== 0) return false;
  }
  return true;
}

function base58Encode(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  const digits = [0];
  for (let i = zeros; i < bytes.length; i += 1) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let encoded = '1'.repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    encoded += BASE58_ALPHABET[digits[i]];
  }
  return zeros === bytes.length ? '1'.repeat(bytes.length) : encoded;
}

function base58Check(payload20, version) {
  const body = new Uint8Array(1 + payload20.length);
  body[0] = version;
  body.set(payload20, 1);
  const checksum = sha256(sha256(body)).subarray(0, 4);
  const full = new Uint8Array(body.length + 4);
  full.set(body, 0);
  full.set(checksum, body.length);
  return base58Encode(full);
}

export function normalizePrivateKeyHex(input) {
  if (typeof input !== 'string') {
    throw new PrivateKeyError('请提供十六进制私钥。');
  }
  const value = input.trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new PrivateKeyError('私钥应为 32 字节十六进制字符串（64 个 hex 字符）。');
  }
  const bytes = hexToBytes(value);
  if (isZero(bytes) || compareBytes(bytes, ORDER_BYTES) >= 0) {
    throw new PrivateKeyError('该私钥不在有效的 secp256k1 范围内。');
  }
  return value;
}

export function deriveKeypairFromPrivateKey(input) {
  const privateKey = normalizePrivateKeyHex(input);
  const privateBytes = hexToBytes(privateKey);
  let publicBytes;
  try {
    publicBytes = getPublicKey(privateBytes, true);
  } catch {
    throw new PrivateKeyError('该私钥不在有效的 secp256k1 范围内。');
  }
  const publicKey = bytesToHex(publicBytes);
  const hash160Bytes = ripemd160(sha256(publicBytes));
  const hash160 = bytesToHex(hash160Bytes);
  return {
    privateKey,
    publicKey,
    hash160,
    addresses: {
      main: base58Check(hash160Bytes, 0x00),
      test: base58Check(hash160Bytes, 0x6f),
    },
  };
}

export { base58Check };
