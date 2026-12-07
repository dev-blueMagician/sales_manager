/** The standard currency list (ISO 4217, D7), from the browser's own Intl data, so nothing is fetched. */
import { clearSymbol } from '@sm/shared';
import i18n from './i18n';

export interface CurrencyOption {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
}

const FALLBACK = ['USD', 'EUR', 'GBP', 'CNY', 'JPY', 'KRW', 'TWD', 'HKD', 'SGD', 'RUB', 'TRY', 'AED', 'INR', 'MNT', 'KZT', 'UZS', 'THB', 'VND'];

const cache = new Map<string, CurrencyOption[]>();

/** The currencies, named in the screen's language. */
export function currencyOptions(): CurrencyOption[] {
  const language = i18n.language;
  const cached = cache.get(language);
  if (cached) return cached;
  const codes = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : FALLBACK;
  const names = new Intl.DisplayNames([language, 'en'], { type: 'currency' });
  const options = codes.map((code) => {
    const format = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });
    // The short symbol, unless other currencies share it ("$" for HKD would read as US dollars).
    const symbol = clearSymbol(code, format.formatToParts(0).find((part) => part.type === 'currency')?.value ?? code);
    const decimals = Math.min(format.resolvedOptions().maximumFractionDigits ?? 2, 3);
    return { code, name: names.of(code) ?? code, symbol, decimals };
  });
  cache.set(language, options);
  return options;
}
