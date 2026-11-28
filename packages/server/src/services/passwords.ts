/**
 * Password and PIN hashing with scrypt from Node's crypto (NFR-7). The cost is stored in each hash, so it can be
 * raised later without breaking existing passwords.
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const KEY_LENGTH = 32;
const MAX_MEMORY = 128 * 1024 * 1024;

/** log2 of scrypt's N. 15 (32,768) takes about 0.1 s; tests lower it to stay fast. */
let costLog2 = 15;

export function setPasswordCostForTests(log2: number): void {
  costLog2 = log2;
}

function scrypt(secret: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCallback(secret.normalize('NFKC'), salt, KEY_LENGTH, options, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(secret, salt, { N: 2 ** costLog2, r: 8, p: 1, maxmem: MAX_MEMORY });
  return `scrypt$${costLog2}$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, log2, r, p, salt = '', expected = ''] = parts;
  const expectedKey = Buffer.from(expected, 'base64');
  const key = await scrypt(secret, Buffer.from(salt, 'base64'), {
    N: 2 ** Number(log2),
    r: Number(r),
    p: Number(p),
    maxmem: MAX_MEMORY,
  });
  return key.length === expectedKey.length && timingSafeEqual(key, expectedKey);
}

/** A hash to verify against when the username doesn't exist, so a wrong username takes as long as a wrong password. */
let dummyHash: Promise<string> | null = null;
export async function verifyAgainstDummy(secret: string): Promise<void> {
  dummyHash ??= hashSecret('dummy password that never matches');
  await verifySecret(secret, await dummyHash);
}
