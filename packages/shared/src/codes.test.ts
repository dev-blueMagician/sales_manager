import { describe, expect, it } from 'vitest';
import { base32Encode, CODE_ALPHABET, groupCode, luhn32Check, luhn32Valid, normaliseCode } from './codes';

describe('base32Encode', () => {
  it('encodes 5 bits per character, padding the last one', () => {
    expect(base32Encode(new Uint8Array([0xff]))).toBe('ZW');
    expect(base32Encode(new Uint8Array([0, 0, 0, 0, 0]))).toBe('00000000');
    expect(base32Encode(new Uint8Array(12)).length).toBe(20);
  });
});

describe('luhn32', () => {
  const body = '7KD2MQ9X4TAB3CDEFGH';

  it('accepts a code with its own check character', () => {
    expect(luhn32Valid(body + luhn32Check(body))).toBe(true);
  });

  it('catches any single mistyped character', () => {
    const code = body + luhn32Check(body);
    for (let i = 0; i < code.length; i += 1) {
      for (const char of CODE_ALPHABET) {
        if (char === code[i]) continue;
        const typo = code.slice(0, i) + char + code.slice(i + 1);
        expect(luhn32Valid(typo)).toBe(false);
      }
    }
  });

  it('refuses text with characters outside the alphabet', () => {
    expect(luhn32Valid('7KD2MQ9X4TAB3CDEFGHI')).toBe(false);
  });
});

describe('normaliseCode and groupCode', () => {
  it('reads confusable letters as the characters they look like', () => {
    expect(normaliseCode('7kd2m-q9x4t oil u')).toBe('7KD2MQ9X4T011V');
  });

  it('groups codes for display', () => {
    expect(groupCode('7KD2MQ9X4T0123456789')).toBe('7KD2M-Q9X4T-01234-56789');
  });
});
