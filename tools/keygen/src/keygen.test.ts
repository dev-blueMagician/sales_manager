import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkLicence,
  checkResetCode,
  machineCodeFromIdentity,
  newResetRequest,
  publicKeyFromText,
} from '@sm/licence';
import { LOG_FILE, PUBLIC_KEY_FILE, runKeygen, UsageError, type KeygenIo } from './keygen';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = join(mkdtempSync(join(tmpdir(), 'smkeygen-')), 'keys');
  dirs.push(dir);
  const output: string[] = [];
  const io: KeygenIo = {
    out: (text) => output.push(text),
    err: (text) => output.push(text),
    askPassphrase: async () => {
      throw new Error('should not ask');
    },
    env: { SMKEYGEN_PASSPHRASE: 'test passphrase 123' },
    now: () => new Date('2026-11-27T10:00:00Z'),
  };
  return { dir, io, output };
}

const machineCode = machineCodeFromIdentity('11111111-2222-3333-4444-555555555555', 42);

describe('SMKeygen', () => {
  it('creates a key pair, issues keys and reset codes, and logs them', async () => {
    const { dir, io, output } = setup();
    expect(await runKeygen(['init', '--dir', dir], io)).toBe(0);
    const publicKey = publicKeyFromText(readFileSync(join(dir, PUBLIC_KEY_FILE), 'utf8').trim());

    output.length = 0;
    expect(await runKeygen(['issue', machineCode.toLowerCase(), '--customer', 'Store, "A"', '--seats', '3', '--dir', dir], io)).toBe(0);
    const key = output[1] ?? '';
    expect(checkLicence(publicKey, key, machineCode, '2026-11-27')).toMatchObject({ ok: true, payload: { seats: 3, customer: 'Store, "A"' } });

    output.length = 0;
    const request = newResetRequest(machineCode);
    expect(await runKeygen(['reset', request, '--confirmed', '--dir', dir], io)).toBe(0);
    expect(checkResetCode(publicKey, request, output[1] ?? '')).toBe(true);

    const log = readFileSync(join(dir, LOG_FILE), 'utf8').trim().split('\n');
    expect(log).toHaveLength(3);
    expect(log[1]).toContain('"Store, ""A"""');
    expect(log[2]).toContain(',reset,');
  });

  it('refuses to overwrite a key pair, a bad machine code, and a reset without confirmation', async () => {
    const { dir, io } = setup();
    await runKeygen(['init', '--dir', dir], io);
    await expect(runKeygen(['init', '--dir', dir], io)).rejects.toThrow(UsageError);
    await expect(runKeygen(['issue', 'ABCDE', '--customer', 'X', '--dir', dir], io)).rejects.toThrow(UsageError);
    await expect(runKeygen(['reset', newResetRequest(machineCode), '--dir', dir], io)).rejects.toThrow(UsageError);
  });
});
