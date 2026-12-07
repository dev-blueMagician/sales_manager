import { describe, expect, it } from 'vitest';
import {
  allocate,
  convertCurrency,
  divRound,
  formatDecimal,
  formatMoney,
  formatPercent,
  formatRate,
  fromHome,
  impliedRate,
  MoneyError,
  parseDecimal,
  parsePercent,
  parseRate,
  percentOf,
  toHome,
} from './money';

describe('divRound', () => {
  it('rounds half away from zero', () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(-5n, 2n)).toBe(-3n);
    expect(divRound(7n, 2n)).toBe(4n);
    expect(divRound(-7n, 2n)).toBe(-4n);
    expect(divRound(4n, 3n)).toBe(1n);
    expect(divRound(-4n, 3n)).toBe(-1n);
    expect(divRound(1n, 3n)).toBe(0n);
    expect(divRound(0n, 7n)).toBe(0n);
  });

  it('refuses a divisor that is not positive', () => {
    expect(() => divRound(1n, 0n)).toThrow(MoneyError);
    expect(() => divRound(1n, -1n)).toThrow(MoneyError);
  });
});

describe('toHome and fromHome', () => {
  const usdToTwd = 324_500_000_000; // 1 USD = 32.45 TWD

  it('converts between currencies with different decimal places', () => {
    expect(toHome(10_000, 2, usdToTwd, 0)).toBe(3245); // USD 100.00 = TWD 3,245
    expect(fromHome(3245, 0, usdToTwd, 2)).toBe(10_000);
    expect(toHome(1000, 0, 67_000_000, 2)).toBe(670); // JPY 1,000 at 0.0067 = USD 6.70
  });

  it('gives exactly the negative for a negative amount, so reversals cancel out', () => {
    for (const amount of [1, 3, 17, 12_345, 999_999]) {
      expect(toHome(-amount, 2, usdToTwd, 0) + toHome(amount, 2, usdToTwd, 0)).toBe(0);
    }
  });

  it('rounds half away from zero', () => {
    expect(toHome(1, 2, 5_000_000_000, 2)).toBe(1); // 0.01 at 0.5 = 0.005, rounds to 0.01
    expect(toHome(-1, 2, 5_000_000_000, 2)).toBe(-1);
  });

  it('refuses bad input', () => {
    expect(() => toHome(1.5, 2, usdToTwd, 0)).toThrow(MoneyError);
    expect(() => toHome(100, 2, 0, 0)).toThrow(MoneyError);
    expect(() => toHome(100, 4, usdToTwd, 0)).toThrow(MoneyError);
  });
});

describe('convertCurrency and impliedRate', () => {
  // The home currency is MNT (no decimals): 1 USD = 3,450 MNT, 1 CNY = 480.5 MNT.
  const usd = { decimals: 2, rate: Number(parseRate('3450')) };
  const cny = { decimals: 2, rate: Number(parseRate('480.5')) };

  it('converts between two foreign currencies in one rounding', () => {
    // USD 100.00 is 345,000 MNT, which is CNY 718.0020...: 71,800 fen.
    expect(convertCurrency(10_000, usd, cny)).toBe(71_800);
    expect(convertCurrency(71_800, cny, usd)).toBe(10_000);
    // Into and out of the home currency, as toHome and fromHome.
    const mnt = { decimals: 0, rate: Number(parseRate('1')) };
    expect(convertCurrency(10_000, usd, mnt)).toBe(toHome(10_000, 2, usd.rate, 0));
    expect(convertCurrency(345_000, mnt, usd)).toBe(fromHome(345_000, 0, usd.rate, 2));
    expect(() => convertCurrency(100, usd, { decimals: 2, rate: 0 })).toThrow(MoneyError);
  });

  it('works out the rate an exchange was made at', () => {
    // A supplier takes USD 100.00 for CNY 720.00: 1 CNY = 479.1666... MNT.
    const rate = impliedRate(10_000, usd, 72_000, 2);
    expect(rate).toBe(Number(parseRate('479.1666666667')));
    expect(toHome(72_000, 2, rate, 0)).toBe(345_000);
    expect(() => impliedRate(10_000, usd, 0, 2)).toThrow(MoneyError);
  });
});

describe('percentOf', () => {
  it('works out percentages in basis points', () => {
    expect(percentOf(100_000, 800)).toBe(8000); // 8% of 1,000.00
    expect(percentOf(125, 800)).toBe(10);
    expect(percentOf(5, 1000)).toBe(1); // 10% of 0.05 is 0.005, rounded up
    expect(percentOf(-5, 1000)).toBe(-1);
    expect(percentOf(100_000, 0)).toBe(0);
  });
});

describe('allocate', () => {
  it('splits so that the parts add up exactly', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocate(1000, [300, 700])).toEqual([300, 700]);
    expect(allocate(10, [0, 0])).toEqual([5, 5]);
    expect(allocate(0, [])).toEqual([]);
  });

  it('gives the remainder to the largest fractions', () => {
    expect(allocate(10, [1, 2])).toEqual([3, 7]); // 3.33 and 6.67
  });

  it('always adds up to the total', () => {
    const weights = [17, 3, 0, 999, 42, 1];
    for (const total of [0, 1, 7, 1001, 123_457, -98_765]) {
      expect(allocate(total, weights).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });

  it('refuses negative weights', () => {
    expect(() => allocate(10, [1, -1])).toThrow(MoneyError);
  });
});

describe('parseDecimal', () => {
  it('reads typed amounts', () => {
    expect(parseDecimal('1,234.50', 2)).toBe(123_450);
    expect(parseDecimal('1234.5', 2)).toBe(123_450);
    expect(parseDecimal(' 1 234 ', 0)).toBe(1234);
    expect(parseDecimal('-12', 2)).toBe(-1200);
    expect(parseDecimal('.5', 2)).toBe(50);
    expect(parseDecimal('12.', 2)).toBe(1200);
    expect(parseDecimal('-0', 2)).toBe(0);
  });

  it('refuses anything else, including too many decimal places', () => {
    for (const text of ['', '-', 'abc', '1,23', '1.2.3', '0.005', '12a', '++1']) {
      expect(parseDecimal(text, 2)).toBeNull();
    }
  });
});

describe('formatting', () => {
  it('formats decimals and money', () => {
    expect(formatDecimal(123_450, 2)).toBe('1,234.50');
    expect(formatDecimal(-5, 2)).toBe('-0.05');
    expect(formatDecimal(0, 0)).toBe('0');
    expect(formatDecimal(1_234_567, 0)).toBe('1,234,567');
    expect(formatDecimal(1_234_567, 0, { grouping: false })).toBe('1234567');
    expect(formatMoney(123_450, { symbol: 'USD', decimals: 2 })).toBe('USD 1,234.50');
    expect(formatMoney(-500, { symbol: '$', decimals: 2 })).toBe('-$ 5.00');
  });

  it('reads and writes rates', () => {
    expect(parseRate('32.45')).toBe(324_500_000_000);
    expect(formatRate(324_500_000_000)).toBe('32.45');
    expect(formatRate(1_000_000_000_000)).toBe('100');
    expect(formatRate(67_000_000)).toBe('0.0067');
    expect(parseRate('0')).toBeNull();
    expect(parseRate('-1')).toBeNull();
  });

  it('reads and writes percentages', () => {
    expect(parsePercent('7.5')).toBe(750);
    expect(parsePercent('8%')).toBe(800);
    expect(parsePercent('100')).toBe(10_000);
    expect(parsePercent('100.01')).toBeNull();
    expect(parsePercent('-1')).toBeNull();
    expect(formatPercent(750)).toBe('7.5%');
    expect(formatPercent(800)).toBe('8%');
    expect(formatPercent(1000)).toBe('10%');
    expect(formatPercent(0)).toBe('0%');
  });
});
