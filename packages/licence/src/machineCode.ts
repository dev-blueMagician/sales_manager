/**
 * The machine code of the main PC (FR-L1): 20 characters worked out from the Windows MachineGuid and the serial
 * number of the system drive. It survives hardware and Windows Update changes, and changes when Windows is
 * reinstalled or the system disk is replaced.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { base32Encode, groupCode, isCodeText, luhn32Check, luhn32Valid, normaliseCode } from '@sm/shared';

export const MACHINE_CODE_LENGTH = 20;
const CONTEXT = 'SalesManager machine code v1';

/** The machine code for a MachineGuid and volume serial number. */
export function machineCodeFromIdentity(machineGuid: string, volumeSerial: number): string {
  const serial = Buffer.alloc(4);
  serial.writeUInt32LE(volumeSerial >>> 0);
  const data = Buffer.concat([
    Buffer.from(`${CONTEXT}\0${machineGuid.trim().toLowerCase()}\0`, 'utf8'),
    serial,
  ]);
  // 12 bytes encode to 20 characters; the first 19 hold 95 bits of the hash, and the 20th is the check character.
  const body = base32Encode(createHash('blake2b512').update(data).digest().subarray(0, 12)).slice(0, 19);
  return body + luhn32Check(body);
}

/** Reads typed or pasted text as a machine code. Returns null if it isn't a valid one. */
export function parseMachineCode(text: string): string | null {
  const code = normaliseCode(text);
  if (code.length !== MACHINE_CODE_LENGTH || !isCodeText(code) || !luhn32Valid(code)) return null;
  return code;
}

/** "7KD2MQ9X4T..." as "7KD2M-Q9X4T-...". */
export function formatMachineCode(code: string): string {
  return groupCode(code, 5);
}

export class MachineCodeError extends Error {
  override name = 'MachineCodeError';
}

/** Reads this PC's identity from Windows. Both commands print the values the same way in every Windows language. */
export function readWindowsIdentity(): { machineGuid: string; volumeSerial: number } {
  if (process.platform !== 'win32') throw new MachineCodeError('The machine code can only be worked out on Windows.');
  const options = { encoding: 'utf8' as const, windowsHide: true, timeout: 10_000 };
  let registry: string;
  let volume: string;
  try {
    registry = execFileSync(
      'reg',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      options,
    );
    volume = execFileSync('cmd.exe', ['/d', '/c', 'vol', process.env.SystemDrive ?? 'C:'], options);
  } catch {
    throw new MachineCodeError("Windows didn't report this PC's machine ID, so the machine code can't be worked out.");
  }
  const guid = /MachineGuid\s+REG_SZ\s+([0-9A-Fa-f-]{36})/.exec(registry)?.[1];
  const serial = /([0-9A-F]{4})-([0-9A-F]{4})/i.exec(volume);
  if (!guid || !serial) {
    throw new MachineCodeError("Windows didn't report this PC's machine ID, so the machine code can't be worked out.");
  }
  return { machineGuid: guid, volumeSerial: Number.parseInt(`${serial[1]}${serial[2]}`, 16) };
}

/** This PC's machine code. */
export function currentMachineCode(): string {
  const { machineGuid, volumeSerial } = readWindowsIdentity();
  return machineCodeFromIdentity(machineGuid, volumeSerial);
}
