/**
 * Codes that people copy by hand: machine codes and reset requests (FR-L1, FR-A7).
 *
 * They use Crockford's base 32 alphabet, which has no I, L, O or U, and end in a Luhn mod 32 check character, so
 * a mistyped character or two swapped neighbours are caught.
 */

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BASE = CODE_ALPHABET.length;

function valueOf(char: string): number {
  const value = CODE_ALPHABET.indexOf(char);
  if (value < 0) throw new Error(`"${char}" is not a code character`);
  return value;
}

/** Encodes bytes, 5 bits per character, most significant bit first. The last character is padded with zero bits. */
export function base32Encode(bytes: Uint8Array): string {
  let result = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      result += CODE_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) result += CODE_ALPHABET[(buffer << (5 - bits)) & 31];
  return result;
}

/**
 * Normalises typed or pasted code text: upper case, without spaces or dashes, and with the letters people confuse
 * read as the characters they look like (O as 0, I and L as 1, U as V).
 */
export function normaliseCode(text: string): string {
  return text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
}

/** True if every character is in the code alphabet. */
export function isCodeText(text: string): boolean {
  return [...text].every((char) => CODE_ALPHABET.includes(char));
}

function luhnSum(text: string, firstFactor: number): number {
  let factor = firstFactor;
  let sum = 0;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    let addend = factor * valueOf(text.charAt(i));
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / BASE) + (addend % BASE);
    sum += addend;
  }
  return sum;
}

/** The Luhn mod 32 check character for `body`. */
export function luhn32Check(body: string): string {
  const remainder = luhnSum(body, 2) % BASE;
  return CODE_ALPHABET.charAt((BASE - remainder) % BASE);
}

/** True if the last character of `code` is the right check character for the rest. */
export function luhn32Valid(code: string): boolean {
  if (code.length < 2 || !isCodeText(code)) return false;
  return luhnSum(code, 1) % BASE === 0;
}

/** Splits a code into groups for display: "7KD2MQ9X4T" becomes "7KD2M-Q9X4T". */
export function groupCode(code: string, size = 5): string {
  const groups: string[] = [];
  for (let i = 0; i < code.length; i += size) groups.push(code.slice(i, i + size));
  return groups.join('-');
}

// ---- Barcodes (FR-G2) ----

/** The GS1 check digit for the digits before it (EAN-8, UPC-A, EAN-13 or GTIN-14 without its last digit). */
export function gtinCheckDigit(body: string): string {
  if (!/^\d+$/.test(body)) throw new Error('A barcode body must be digits');
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    // Weights are 3, 1, 3, 1, ... counted from the right-hand end of the body.
    const weight = (body.length - i) % 2 === 1 ? 3 : 1;
    sum += weight * Number(body.charAt(i));
  }
  return String((10 - (sum % 10)) % 10);
}

const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/**
 * True if `code` can be stored as a barcode: 4 to 32 letters, digits, dots or dashes (what a scanner types). A code
 * of 8, 12, 13 or 14 digits is an EAN or UPC number, so its check digit must be right; that catches typing mistakes.
 */
export function isValidBarcode(code: string): boolean {
  if (!/^[0-9A-Za-z.-]{4,32}$/.test(code)) return false;
  if (/^\d+$/.test(code) && GTIN_LENGTHS.has(code.length)) return gtinCheckDigit(code.slice(0, -1)) === code.slice(-1);
  return true;
}

/**
 * The in-store EAN-13 for `sequence`: "2", the sequence in 11 digits, then the check digit. GS1 keeps prefixes 200 to
 * 299 for numbers a store makes for itself, so these never clash with a manufacturer's barcode.
 */
export function inStoreEan13(sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 99_999_999_999) throw new Error('Barcode sequence out of range');
  const body = `2${String(sequence).padStart(11, '0')}`;
  return body + gtinCheckDigit(body);
}
