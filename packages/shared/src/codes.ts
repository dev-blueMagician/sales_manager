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
