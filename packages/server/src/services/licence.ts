/**
 * The licence state of this PC (FR-L2, FR-L5). The key is kept as licence.key in the data folder and checked at
 * start, every hour, and on activation.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KeyObject } from 'node:crypto';
import { checkLicence, type LicenceCheck } from '@sm/licence';
import type { LicenceInfo } from '@sm/shared';
import { localDate, type Clock } from '../clock';
import { invalid } from '../errors';

export interface LicenceServiceOptions {
  dataDir: string;
  /** The vendor public key; null for a build without one, which accepts no key. */
  publicKey: KeyObject | null;
  machineCode: () => string;
  clock: Clock;
}

const REFUSALS: Record<Exclude<LicenceCheck, { ok: true }>['reason'], string> = {
  malformed: "This isn't a Sales Manager licence key. Paste the whole key, or load the licence.key file.",
  signature: "This key wasn't issued for Sales Manager, or it has been changed.",
  machine: "This key is for another PC. Send this PC's machine code to the vendor for a new key.",
  expired: 'This key has expired. Ask the vendor for a new key.',
};

export class LicenceService {
  private current: LicenceInfo;

  constructor(private readonly options: LicenceServiceOptions) {
    this.current = this.read();
  }

  /** The vendor public key, also used to check password reset codes. */
  get publicKey(): KeyObject | null {
    return this.options.publicKey;
  }

  get keyFile(): string {
    return join(this.options.dataDir, 'licence.key');
  }

  get info(): LicenceInfo {
    return this.current;
  }

  get licensed(): boolean {
    return this.current.licensed;
  }

  /** Devices allowed, including the main PC; 0 without a licence. */
  get seats(): number {
    return this.current.seats ?? 0;
  }

  /** Reads and checks the saved key again. */
  refresh(): LicenceInfo {
    this.current = this.read();
    return this.current;
  }

  /** Checks a pasted key and, if it is valid for this PC, saves it. */
  activate(keyText: string): LicenceInfo {
    const machineCode = this.machineCode();
    if (!machineCode) throw invalid("Windows didn't report this PC's machine ID, so no key can be checked.");
    const result = this.check(keyText, machineCode);
    if (!result.ok) throw invalid(REFUSALS[result.reason], { reason: result.reason });
    const temporary = `${this.keyFile}.new`;
    writeFileSync(temporary, keyText.replace(/\s+/g, '') + '\n', 'utf8');
    renameSync(temporary, this.keyFile);
    return this.refresh();
  }

  private machineCode(): string {
    try {
      return this.options.machineCode();
    } catch {
      return '';
    }
  }

  private check(keyText: string, machineCode: string): LicenceCheck {
    if (!this.options.publicKey) return { ok: false, reason: 'signature' };
    return checkLicence(this.options.publicKey, keyText, machineCode, localDate(this.options.clock.now()));
  }

  private read(): LicenceInfo {
    const machineCode = this.machineCode();
    const empty = { machineCode, licensed: false, seats: null, customer: null, expires: null };
    if (!machineCode) return { ...empty, reason: 'unreadable' };
    if (!existsSync(this.keyFile)) return { ...empty, reason: 'none' };
    const result = this.check(readFileSync(this.keyFile, 'utf8'), machineCode);
    if (!result.ok) return { ...empty, reason: result.reason, expires: result.payload?.expires ?? null };
    const { payload } = result;
    return { machineCode, licensed: true, reason: null, seats: payload.seats, customer: payload.customer, expires: payload.expires };
  }
}
