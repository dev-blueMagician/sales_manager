/**
 * SMKeygen (FR-L6): creates the vendor key pair once, then issues licence keys and password reset codes, and logs
 * each one in issued_keys.csv beside the private key file.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  createVendorKeyPair,
  formatMachineCode,
  issueLicence,
  issueResetCode,
  loadVendorPrivateKey,
  parseMachineCode,
  parseResetRequest,
} from '@sm/licence';

export const PRIVATE_KEY_FILE = 'vendor_private.pem';
export const PUBLIC_KEY_FILE = 'vendor_public_key.txt';
export const LOG_FILE = 'issued_keys.csv';
const LOG_HEADER = 'issued_at_utc,kind,machine_code,seats,expires,customer,replaces,note,key_or_code\n';

export interface KeygenIo {
  out(text: string): void;
  err(text: string): void;
  /** Asks for the passphrase without showing it. */
  askPassphrase(prompt: string): Promise<string>;
  env: Record<string, string | undefined>;
  now(): Date;
}

export class UsageError extends Error {}

const HELP = `SMKeygen - Sales Manager licence keys (vendor only)

  init                       Create the vendor key pair (once).
  issue <machine code>       Issue a licence key.
      --customer <name>      Store name, required (shown in the app)
      --seats <n>            Devices allowed, including the main PC (default 2)
      --expires <YYYY-MM-DD> Last day the key works (default: never)
      --replaces <code>      Machine code of the PC this one replaces (FR-L7)
      --note <text>          Note for the log
      --out <file>           Also save the key to a file, such as licence.key
  reset <reset request>      Issue a password reset code.
      --confirmed            Required: you have confirmed who is asking
      --note <text>          Note for the log
  public-key                 Show the public key line for vendorPublicKey.ts.

  --dir <folder>             Key folder (default Documents\\SMKeygen)

The passphrase is asked for, or taken from SMKEYGEN_PASSPHRASE if set.`;

function csv(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function log(dir: string, fields: string[]): void {
  const file = join(dir, LOG_FILE);
  if (!existsSync(file)) writeFileSync(file, LOG_HEADER, 'utf8');
  appendFileSync(file, fields.map(csv).join(',') + '\n', 'utf8');
}

async function passphrase(io: KeygenIo, prompt: string): Promise<string> {
  return io.env.SMKEYGEN_PASSPHRASE ?? (await io.askPassphrase(prompt));
}

function openPrivateKey(dir: string) {
  const file = join(dir, PRIVATE_KEY_FILE);
  if (!existsSync(file)) throw new UsageError(`No key pair in ${dir}. Run "init" first, or pass --dir.`);
  return readFileSync(file, 'utf8');
}

export async function runKeygen(argv: string[], io: KeygenIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      customer: { type: 'string' },
      seats: { type: 'string' },
      expires: { type: 'string' },
      replaces: { type: 'string' },
      note: { type: 'string' },
      out: { type: 'string' },
      confirmed: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, argument] = positionals;
  if (values.help || !command) {
    io.out(HELP);
    return command ? 0 : 1;
  }
  const dir = values.dir ?? join(homedir(), 'Documents', 'SMKeygen');
  const now = io.now();
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, 'Z');

  switch (command) {
    case 'init': {
      if (existsSync(join(dir, PRIVATE_KEY_FILE))) {
        throw new UsageError(`${dir} already has a key pair. Making a new one would stop every key issued with it.`);
      }
      const first = await passphrase(io, 'New passphrase (at least 12 characters): ');
      if (!io.env.SMKEYGEN_PASSPHRASE) {
        const second = await io.askPassphrase('Passphrase again: ');
        if (first !== second) throw new UsageError('The passphrases differ.');
      }
      const { privateKeyPem, publicKeyText } = createVendorKeyPair(first);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, PRIVATE_KEY_FILE), privateKeyPem, { encoding: 'utf8', flag: 'wx' });
      writeFileSync(join(dir, PUBLIC_KEY_FILE), publicKeyText + '\n', 'utf8');
      io.out(`Key pair created in ${dir}.`);
      io.out('Put this line in packages/licence/src/vendorPublicKey.ts, then rebuild:');
      io.out(`export const VENDOR_PUBLIC_KEY = '${publicKeyText}';`);
      io.out('Keep the key file and passphrase safe, with a copy offline. Without them no new keys can be issued.');
      return 0;
    }
    case 'public-key': {
      const file = join(dir, PUBLIC_KEY_FILE);
      if (!existsSync(file)) throw new UsageError(`No public key in ${dir}.`);
      io.out(`export const VENDOR_PUBLIC_KEY = '${readFileSync(file, 'utf8').trim()}';`);
      return 0;
    }
    case 'issue': {
      const machineCode = parseMachineCode(argument ?? '');
      if (!machineCode) throw new UsageError('Give the 20-character machine code shown on the activation page. Check it for typos.');
      if (!values.customer) throw new UsageError('Give --customer with the store name.');
      const replaces = values.replaces === undefined ? null : parseMachineCode(values.replaces);
      if (values.replaces !== undefined && !replaces) throw new UsageError('--replaces must be a valid machine code.');
      const seats = values.seats === undefined ? 2 : Number(values.seats);
      const pem = openPrivateKey(dir);
      const key = issueLicence(loadVendorPrivateKey(pem, await passphrase(io, 'Passphrase: ')), {
        machineCode,
        seats,
        issued: now.toISOString().slice(0, 10),
        expires: values.expires ?? null,
        customer: values.customer,
      });
      log(dir, [stamp, 'licence', machineCode, String(seats), values.expires ?? '', values.customer, replaces ?? '', values.note ?? '', key]);
      if (values.out) writeFileSync(values.out, key + '\n', 'utf8');
      io.out(`Licence key for ${formatMachineCode(machineCode)} (${seats} seats${values.expires ? `, until ${values.expires}` : ''}):`);
      io.out(key);
      return 0;
    }
    case 'reset': {
      const request = parseResetRequest(argument ?? '');
      if (!request) throw new UsageError('Give the 30-character reset request shown by the app. Check it for typos.');
      if (!values.confirmed) throw new UsageError('Confirm who is asking first, then add --confirmed.');
      const pem = openPrivateKey(dir);
      const code = issueResetCode(loadVendorPrivateKey(pem, await passphrase(io, 'Passphrase: ')), request);
      log(dir, [stamp, 'reset', request.slice(0, 20), '', '', '', '', values.note ?? '', code]);
      io.out('Reset code (works once, on that PC only):');
      io.out(code);
      return 0;
    }
    default:
      throw new UsageError(`Unknown command "${command}". Run with --help.`);
  }
}
