/**
 * Licence keys and password reset codes (FR-L3, FR-A7).
 *
 * A licence key is `<payload>.<signature>`, both base64url. The payload is short pipe-separated text, and the
 * signature is an Ed25519 signature by the vendor over a fixed context string followed by the payload. The app holds
 * only the public key, so it can check keys but never make them.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { base32Encode, isCodeText, luhn32Check, luhn32Valid, normaliseCode } from '@sm/shared';
import { MACHINE_CODE_LENGTH, parseMachineCode } from './machineCode';

const LICENCE_CONTEXT = 'SalesManager licence v1\n';
const RESET_CONTEXT = 'SalesManager password reset v1\n';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface LicencePayload {
  machineCode: string;
  /** Devices that may use the app at the same time, including the main PC. */
  seats: number;
  /** YYYY-MM-DD */
  issued: string;
  /** YYYY-MM-DD, the last day the key works, or null for a permanent key. */
  expires: string | null;
  customer: string;
}

export class LicenceError extends Error {
  override name = 'LicenceError';
}

function base64url(data: Buffer): string {
  return data.toString('base64url');
}

function isDate(text: string): boolean {
  if (!DATE.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

function checkPayload(payload: LicencePayload): void {
  if (parseMachineCode(payload.machineCode) !== payload.machineCode) throw new LicenceError('The machine code is not valid.');
  if (!Number.isInteger(payload.seats) || payload.seats < 1 || payload.seats > 99) throw new LicenceError('Seats must be 1 to 99.');
  if (!isDate(payload.issued)) throw new LicenceError('The issue date must be YYYY-MM-DD.');
  if (payload.expires !== null && !isDate(payload.expires)) throw new LicenceError('The expiry date must be YYYY-MM-DD.');
  if (payload.expires !== null && payload.expires < payload.issued) throw new LicenceError('The key would expire before it is issued.');
  const customer = payload.customer.trim();
  if (customer.length === 0 || customer.length > 60 || /[|\r\n]/.test(customer)) {
    throw new LicenceError('The customer name must be 1 to 60 characters, without "|" or line breaks.');
  }
}

function payloadText(payload: LicencePayload): string {
  const compact = (date: string) => date.replace(/-/g, '');
  return ['1', payload.machineCode, String(payload.seats), compact(payload.issued), payload.expires ? compact(payload.expires) : '-', payload.customer.trim()].join('|');
}

function parsePayloadText(text: string): LicencePayload | null {
  const parts = text.split('|');
  if (parts.length !== 6 || parts[0] !== '1') return null;
  const [, machineCode = '', seats = '', issued = '', expires = '', customer = ''] = parts;
  const widen = (date: string) => (/^\d{8}$/.test(date) ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}` : '');
  const payload: LicencePayload = {
    machineCode,
    seats: /^\d{1,2}$/.test(seats) ? Number(seats) : NaN,
    issued: widen(issued),
    expires: expires === '-' ? null : widen(expires),
    customer,
  };
  try {
    checkPayload(payload);
  } catch {
    return null;
  }
  return payload;
}

/** The public key as the app stores it: 43 base64url characters (the raw 32-byte Ed25519 key). */
export function publicKeyToText(key: KeyObject): string {
  const jwk = key.export({ format: 'jwk' });
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') throw new LicenceError('Not an Ed25519 key.');
  return jwk.x;
}

export function publicKeyFromText(text: string): KeyObject {
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) throw new LicenceError('The public key is not valid.');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: text }, format: 'jwk' });
}

/** Makes a licence key. Vendor only. */
export function issueLicence(privateKey: KeyObject, payload: LicencePayload): string {
  checkPayload(payload);
  const text = payloadText(payload);
  const signature = sign(null, Buffer.from(LICENCE_CONTEXT + text, 'utf8'), privateKey);
  return `${base64url(Buffer.from(text, 'utf8'))}.${base64url(signature)}`;
}

export type LicenceCheck =
  | { ok: true; payload: LicencePayload }
  | { ok: false; reason: 'malformed' | 'signature' | 'machine' | 'expired'; payload?: LicencePayload };

/** Checks a licence key for this PC on `today` (YYYY-MM-DD). Line breaks and spaces from email are ignored. */
export function checkLicence(publicKey: KeyObject, keyText: string, machineCode: string, today: string): LicenceCheck {
  const compact = keyText.replace(/\s+/g, '');
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/.exec(compact);
  if (!match) return { ok: false, reason: 'malformed' };
  const text = Buffer.from(match[1] ?? '', 'base64url').toString('utf8');
  const signature = Buffer.from(match[2] ?? '', 'base64url');
  if (!verify(null, Buffer.from(LICENCE_CONTEXT + text, 'utf8'), publicKey, signature)) {
    return { ok: false, reason: 'signature' };
  }
  const payload = parsePayloadText(text);
  if (!payload) return { ok: false, reason: 'malformed' };
  if (payload.machineCode !== machineCode) return { ok: false, reason: 'machine', payload };
  if (payload.expires !== null && today > payload.expires) return { ok: false, reason: 'expired', payload };
  return { ok: true, payload };
}

// ---- Password reset codes ----

export const RESET_REQUEST_LENGTH = 30;

/** A new reset request for this PC: its machine code, 9 random characters and a check character. */
export function newResetRequest(machineCode: string): string {
  const random = base32Encode(randomBytes(6)).slice(0, 9);
  const body = machineCode + random;
  return body + luhn32Check(body);
}

/** Reads typed or pasted text as a reset request. Returns null if it isn't a valid one. */
export function parseResetRequest(text: string): string | null {
  const request = normaliseCode(text);
  if (request.length !== RESET_REQUEST_LENGTH || !isCodeText(request) || !luhn32Valid(request)) return null;
  if (!parseMachineCode(request.slice(0, MACHINE_CODE_LENGTH))) return null;
  return request;
}

/** Makes the reset code that answers a reset request. Vendor only. */
export function issueResetCode(privateKey: KeyObject, request: string): string {
  if (parseResetRequest(request) !== request) throw new LicenceError('The reset request is not valid.');
  return base64url(sign(null, Buffer.from(RESET_CONTEXT + request, 'utf8'), privateKey));
}

/** True if `code` is the vendor's answer to `request`. */
export function checkResetCode(publicKey: KeyObject, request: string, code: string): boolean {
  const compact = code.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9_-]{86}$/.test(compact)) return false;
  return verify(null, Buffer.from(RESET_CONTEXT + request, 'utf8'), publicKey, Buffer.from(compact, 'base64url'));
}

// ---- The vendor's key pair ----

export const MIN_PASSPHRASE_LENGTH = 12;

/** A new vendor key pair. The private key is PKCS#8 PEM, encrypted with the passphrase. Vendor only. */
export function createVendorKeyPair(passphrase: string): { privateKeyPem: string; publicKeyText: string } {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new LicenceError(`The passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return { privateKeyPem: privateKey, publicKeyText: publicKeyToText(createPublicKey(publicKey)) };
}

/** Opens the vendor's private key file. */
export function loadVendorPrivateKey(privateKeyPem: string, passphrase: string): KeyObject {
  try {
    const key = createPrivateKey({ key: privateKeyPem, format: 'pem', passphrase });
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('wrong type');
    return key;
  } catch {
    throw new LicenceError('The passphrase is wrong, or the file is not a vendor key file.');
  }
}
