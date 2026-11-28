/** The standard currency list (ISO 4217, D7), from the browser's own Intl data, so nothing is fetched. */
export interface CurrencyOption {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
}

const FALLBACK = ['USD', 'EUR', 'GBP', 'CNY', 'JPY', 'KRW', 'TWD', 'HKD', 'SGD', 'RUB', 'TRY', 'AED', 'INR', 'MNT', 'KZT', 'UZS', 'THB', 'VND'];

let cache: CurrencyOption[] | null = null;

export function currencyOptions(): CurrencyOption[] {
  if (cache) return cache;
  const codes = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : FALLBACK;
  const names = new Intl.DisplayNames(['en'], { type: 'currency' });
  cache = codes.map((code) => {
    const format = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });
    const symbol = format.formatToParts(0).find((part) => part.type === 'currency')?.value ?? code;
    const decimals = Math.min(format.resolvedOptions().maximumFractionDigits ?? 2, 3);
    return { code, name: names.of(code) ?? code, symbol, decimals };
  });
  return cache;
}
