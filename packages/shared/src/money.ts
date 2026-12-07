/**
 * Exact money arithmetic (NFR-3).
 *
 * - Money is a whole number of minor units (such as cents), held in a JavaScript number that is always a safe integer.
 * - An exchange rate is the number of home-currency units per 1 unit of the other currency, scaled by 10^10.
 * - A percentage is in basis points: 1% = 100, 100% = 10000.
 *
 * Every calculation that divides goes through BigInt and rounds half away from zero, in `divRound`, so the browser and
 * the server always get the same answer and reversing an entry gives exactly the negative of its conversion.
 */

export const RATE_DECIMALS = 10;
export const RATE_SCALE = 10n ** 10n;
export const PERCENT_DECIMALS = 2;
export const PERCENT_SCALE = 10_000;
export const MAX_CURRENCY_DECIMALS = 3;

export class MoneyError extends Error {
  override name = 'MoneyError';
}

function big(value: number, what: string): bigint {
  if (!Number.isSafeInteger(value)) throw new MoneyError(`${what} must be a whole number, got ${value}`);
  return BigInt(value);
}

function small(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new MoneyError('The result is too large');
  return result;
}

function checkDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_CURRENCY_DECIMALS) {
    throw new MoneyError(`Decimal places must be 0 to ${MAX_CURRENCY_DECIMALS}`);
  }
}

/** `numerator / denominator`, rounded half away from zero. The denominator must be positive. */
export function divRound(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new MoneyError('The divisor must be positive');
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const quotient = magnitude / denominator;
  const remainder = magnitude % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/** Converts an amount in another currency to the home currency at `rate` (home units per 1 unit, scaled by 10^10). */
export function toHome(amount: number, fromDecimals: number, rate: number, homeDecimals: number): number {
  checkDecimals(fromDecimals);
  checkDecimals(homeDecimals);
  if (!(rate > 0)) throw new MoneyError('The rate must be positive');
  const numerator = big(amount, 'The amount') * big(rate, 'The rate') * 10n ** BigInt(homeDecimals);
  const denominator = RATE_SCALE * 10n ** BigInt(fromDecimals);
  return small(divRound(numerator, denominator));
}

/** The amount of another currency worth `homeAmount` at `rate`, such as what is still due in USD. */
export function fromHome(homeAmount: number, homeDecimals: number, rate: number, toDecimals: number): number {
  checkDecimals(homeDecimals);
  checkDecimals(toDecimals);
  if (!(rate > 0)) throw new MoneyError('The rate must be positive');
  const numerator = big(homeAmount, 'The amount') * RATE_SCALE * 10n ** BigInt(toDecimals);
  const denominator = big(rate, 'The rate') * 10n ** BigInt(homeDecimals);
  return small(divRound(numerator, denominator));
}

/**
 * Converts an amount from one currency to another through their rates to the home currency, in one rounding: such as
 * what USD 100.00 pays off of a purchase in CNY.
 */
export function convertCurrency(amount: number, from: { decimals: number; rate: number }, to: { decimals: number; rate: number }): number {
  checkDecimals(from.decimals);
  checkDecimals(to.decimals);
  if (!(from.rate > 0) || !(to.rate > 0)) throw new MoneyError('The rate must be positive');
  const numerator = big(amount, 'The amount') * big(from.rate, 'The rate') * 10n ** BigInt(to.decimals);
  const denominator = big(to.rate, 'The rate') * 10n ** BigInt(from.decimals);
  return small(divRound(numerator, denominator));
}

/**
 * The rate of `to` that makes `toAmount` worth as much as `fromAmount` at `from.rate`: the rate an exchange worked out
 * at, such as when a supplier takes USD 100.00 for CNY 720.00. At least the smallest rate.
 */
export function impliedRate(fromAmount: number, from: { decimals: number; rate: number }, toAmount: number, toDecimals: number): number {
  checkDecimals(from.decimals);
  checkDecimals(toDecimals);
  if (!(toAmount > 0)) throw new MoneyError('The amount must be positive');
  const numerator = big(fromAmount, 'The amount') * big(from.rate, 'The rate') * 10n ** BigInt(toDecimals);
  const denominator = big(toAmount, 'The amount') * 10n ** BigInt(from.decimals);
  const rate = small(divRound(numerator, denominator));
  return Math.max(1, rate);
}

/** `basisPoints` per 10,000 of `amount`, rounded half away from zero. 8% of 1,000.00 is percentOf(100000, 800). */
export function percentOf(amount: number, basisPoints: number): number {
  return small(divRound(big(amount, 'The amount') * big(basisPoints, 'The percentage'), BigInt(PERCENT_SCALE)));
}

/**
 * Splits `total` over `weights` in proportion, so that the parts add up to exactly `total`. Remainders go to the
 * largest fractions first, and to the earliest weight on a tie. All-zero weights split the total equally.
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) {
    if (total !== 0) throw new MoneyError('There is nothing to share the amount over');
    return [];
  }
  for (const weight of weights) {
    if (!Number.isSafeInteger(weight) || weight < 0) throw new MoneyError('Weights must be whole numbers of 0 or more');
  }
  const sign = total < 0 ? -1n : 1n;
  const magnitude = big(Math.abs(total), 'The total');
  const effective = weights.every((weight) => weight === 0) ? weights.map(() => 1) : weights;
  const sum = effective.reduce((a, b) => a + BigInt(b), 0n);
  const parts = effective.map((weight) => (magnitude * BigInt(weight)) / sum);
  const fractions = effective.map((weight, index) => ({ index, rest: (magnitude * BigInt(weight)) % sum }));
  let left = magnitude - parts.reduce((a, b) => a + b, 0n);
  fractions.sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1));
  for (const fraction of fractions) {
    if (left === 0n) break;
    parts[fraction.index] = (parts[fraction.index] ?? 0n) + 1n;
    left -= 1n;
  }
  return parts.map((part) => small(part * sign));
}

const DECIMAL_TEXT = /^(-)?(\d{1,3}(?:[, ]\d{3})+|\d+)?(?:\.(\d*))?$/;

/**
 * Reads typed decimal text, such as "1,234.50", into a whole number of units with `decimals` places.
 * Thousands separators (comma or space) are allowed. Returns null for anything else, including more decimal places
 * than allowed, because a typed amount is never rounded silently.
 */
export function parseDecimal(text: string, decimals: number): number | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > RATE_DECIMALS) return null;
  const match = DECIMAL_TEXT.exec(text.trim());
  if (!match) return null;
  const [, minus, whole = '', fraction = ''] = match;
  if (whole === '' && fraction === '') return null;
  if (fraction.length > decimals) return null;
  const digits = whole.replace(/[, ]/g, '') + fraction.padEnd(decimals, '0');
  const value = BigInt(digits === '' ? '0' : digits);
  const result = Number(minus ? -value : value);
  return Number.isSafeInteger(result) ? (Object.is(result, -0) ? 0 : result) : null;
}

/** Writes a whole number of units with `decimals` places, such as 123450 with 2 places as "1,234.50". */
export function formatDecimal(value: number, decimals: number, options: { grouping?: boolean } = {}): string {
  const grouping = options.grouping ?? true;
  const negative = value < 0;
  const digits = big(Math.abs(value), 'The value').toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals);
  const groupedWhole = grouping ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  return (negative ? '-' : '') + groupedWhole + (decimals > 0 ? '.' + fraction : '');
}

/** Formats minor units as money, such as "USD 1,234.50", with a minus before the symbol: "-USD 5.00". */
export function formatMoney(amount: number, currency: { symbol: string; decimals: number }): string {
  const text = `${currency.symbol} ${formatDecimal(Math.abs(amount), currency.decimals)}`;
  return amount < 0 ? `-${text}` : text;
}

/** Reads an exchange rate with up to 10 decimal places, such as "32.45". Only positive rates are valid. */
export function parseRate(text: string): number | null {
  const value = parseDecimal(text, RATE_DECIMALS);
  return value !== null && value > 0 ? value : null;
}

/** Writes an exchange rate without trailing zeros, such as "32.45". */
export function formatRate(rate: number): string {
  return formatDecimal(rate, RATE_DECIMALS, { grouping: false }).replace(/\.?0+$/, '');
}

/** Reads a percentage with up to 2 decimal places, from 0 to 100, into basis points: "7.5" is 750. */
export function parsePercent(text: string): number | null {
  const value = parseDecimal(text.replace(/%\s*$/, ''), PERCENT_DECIMALS);
  return value !== null && value >= 0 && value <= PERCENT_SCALE ? value : null;
}

/** Writes basis points as a percentage without trailing zeros: 750 is "7.5%". */
export function formatPercent(basisPoints: number): string {
  return formatDecimal(basisPoints, PERCENT_DECIMALS, { grouping: false }).replace(/\.?0+$/, '') + '%';
}
