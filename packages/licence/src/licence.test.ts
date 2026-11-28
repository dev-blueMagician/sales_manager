import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkLicence,
  checkResetCode,
  createVendorKeyPair,
  formatMachineCode,
  issueLicence,
  issueResetCode,
  LicenceError,
  loadVendorPrivateKey,
  machineCodeFromIdentity,
  newResetRequest,
  parseMachineCode,
  parseResetRequest,
  publicKeyFromText,
  publicKeyToText,
  type LicencePayload,
} from './index';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const machineCode = machineCodeFromIdentity('4c4c4544-0042-3510-8051-b4c04f4d3232', 0x1a2b3c4d);
const payload: LicencePayload = { machineCode, seats: 2, issued: '2026-11-27', expires: null, customer: 'Test store' };

describe('machine code', () => {
  it('is 20 valid characters, and the same for the same PC', () => {
    expect(machineCode).toHaveLength(20);
    expect(parseMachineCode(machineCode)).toBe(machineCode);
    expect(machineCodeFromIdentity('4C4C4544-0042-3510-8051-B4C04F4D3232 ', 0x1a2b3c4d)).toBe(machineCode);
  });

  it('changes with the MachineGuid or the disk serial', () => {
    expect(machineCodeFromIdentity('4c4c4544-0042-3510-8051-b4c04f4d3233', 0x1a2b3c4d)).not.toBe(machineCode);
    expect(machineCodeFromIdentity('4c4c4544-0042-3510-8051-b4c04f4d3232', 0x1a2b3c4e)).not.toBe(machineCode);
  });

  it('reads the grouped form and refuses a typo', () => {
    expect(parseMachineCode(formatMachineCode(machineCode).toLowerCase())).toBe(machineCode);
    const typo = (machineCode[0] === '7' ? '8' : '7') + machineCode.slice(1);
    expect(parseMachineCode(typo)).toBeNull();
    expect(parseMachineCode(machineCode.slice(0, 19))).toBeNull();
  });
});

describe('licence keys', () => {
  it('accepts a key made for this PC', () => {
    const key = issueLicence(privateKey, payload);
    expect(key.length).toBeLessThan(170);
    expect(checkLicence(publicKey, key, machineCode, '2026-11-27')).toEqual({ ok: true, payload });
  });

  it('ignores line breaks and spaces added by email', () => {
    const key = issueLicence(privateKey, payload);
    const wrapped = `${key.slice(0, 40)}\r\n  ${key.slice(40, 90)}\n${key.slice(90)} `;
    expect(checkLicence(publicKey, wrapped, machineCode, '2026-11-27').ok).toBe(true);
  });

  it('refuses a key for another PC', () => {
    const other = machineCodeFromIdentity('00000000-0000-0000-0000-000000000000', 1);
    const key = issueLicence(privateKey, { ...payload, machineCode: other });
    expect(checkLicence(publicKey, key, machineCode, '2026-11-27')).toMatchObject({ ok: false, reason: 'machine' });
  });

  it('refuses a key signed by someone else', () => {
    const stranger = generateKeyPairSync('ed25519').privateKey;
    const key = issueLicence(stranger, payload);
    expect(checkLicence(publicKey, key, machineCode, '2026-11-27')).toEqual({ ok: false, reason: 'signature' });
  });

  it('refuses a key whose payload was changed, for example to more seats', () => {
    const key = issueLicence(privateKey, payload);
    const [text, signature] = key.split('.');
    const changed = Buffer.from(Buffer.from(text ?? '', 'base64url').toString('utf8').replace('|2|', '|9|')).toString('base64url');
    expect(checkLicence(publicKey, `${changed}.${signature}`, machineCode, '2026-11-27')).toEqual({ ok: false, reason: 'signature' });
  });

  it('works up to and including its expiry date', () => {
    const key = issueLicence(privateKey, { ...payload, expires: '2026-12-31' });
    expect(checkLicence(publicKey, key, machineCode, '2026-12-31').ok).toBe(true);
    expect(checkLicence(publicKey, key, machineCode, '2027-01-01')).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('refuses rubbish', () => {
    expect(checkLicence(publicKey, 'hello', machineCode, '2026-11-27')).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses to issue a key with bad details', () => {
    expect(() => issueLicence(privateKey, { ...payload, seats: 0 })).toThrow(LicenceError);
    expect(() => issueLicence(privateKey, { ...payload, customer: 'A|B' })).toThrow(LicenceError);
    expect(() => issueLicence(privateKey, { ...payload, expires: '2026-02-30' })).toThrow(LicenceError);
    expect(() => issueLicence(privateKey, { ...payload, machineCode: 'X'.repeat(20) })).toThrow(LicenceError);
  });
});

describe('password reset codes', () => {
  it('accepts the vendor answer to this request only', () => {
    const request = newResetRequest(machineCode);
    expect(request).toHaveLength(30);
    expect(parseResetRequest(request.toLowerCase())).toBe(request);
    const code = issueResetCode(privateKey, request);
    expect(checkResetCode(publicKey, request, code)).toBe(true);
    const another = newResetRequest(machineCode);
    expect(checkResetCode(publicKey, another, code)).toBe(false);
  });

  it('refuses a mistyped request', () => {
    const request = newResetRequest(machineCode);
    const typo = request.slice(0, 25) + (request[25] === 'A' ? 'B' : 'A') + request.slice(26);
    expect(parseResetRequest(typo)).toBeNull();
  });
});

describe('vendor key file', () => {
  it('opens with the right passphrase only', () => {
    const { privateKeyPem, publicKeyText } = createVendorKeyPair('correct horse battery');
    expect(privateKeyPem).toContain('ENCRYPTED PRIVATE KEY');
    const key = loadVendorPrivateKey(privateKeyPem, 'correct horse battery');
    const licence = issueLicence(key, payload);
    expect(checkLicence(publicKeyFromText(publicKeyText), licence, machineCode, '2026-11-27').ok).toBe(true);
    expect(() => loadVendorPrivateKey(privateKeyPem, 'wrong passphrase!')).toThrow(LicenceError);
  });

  it('refuses a short passphrase', () => {
    expect(() => createVendorKeyPair('short')).toThrow(LicenceError);
  });

  it('round-trips the public key text', () => {
    expect(publicKeyToText(publicKeyFromText(publicKeyToText(publicKey)))).toBe(publicKeyToText(publicKey));
  });
});
