/**
 * Currency symbols that can't be mistaken for another currency's.
 *
 * Browsers' short ("narrow") symbols are shared: "$" is the symbol of 30 currencies, "¥" of both CNY and JPY, "kr"
 * and "£" of several. A price in Hong Kong dollars shown as "$ 100.00" reads as 100 US dollars, so for these
 * currencies the longer standard symbol (HK$, CN¥) is used, or the code where that is shared too. USD, JPY, GBP and
 * KRW keep their own symbols.
 *
 * Each entry is [the ambiguous short symbol, the one to use]. Generated from the browser's currency data (Intl, in
 * English); migration 7 uses the same table to correct the symbols stores have already saved.
 */
export const AMBIGUOUS_SYMBOLS: Readonly<Record<string, readonly [string, string]>> = {
  ARS: ['$', 'ARS'],
  AUD: ['$', 'A$'],
  BBD: ['$', 'BBD'],
  BMD: ['$', 'BMD'],
  BND: ['$', 'BND'],
  BSD: ['$', 'BSD'],
  BZD: ['$', 'BZD'],
  CAD: ['$', 'CA$'],
  CLP: ['$', 'CLP'],
  CNY: ['¥', 'CN¥'],
  COP: ['$', 'COP'],
  CUC: ['$', 'CUC'],
  CUP: ['$', 'CUP'],
  DKK: ['kr', 'DKK'],
  DOP: ['$', 'DOP'],
  FJD: ['$', 'FJD'],
  FKP: ['£', 'FKP'],
  GIP: ['£', 'GIP'],
  GYD: ['$', 'GYD'],
  HKD: ['$', 'HK$'],
  ISK: ['kr', 'ISK'],
  JMD: ['$', 'JMD'],
  KPW: ['₩', 'KPW'],
  KYD: ['$', 'KYD'],
  LKR: ['Rs', 'LKR'],
  LRD: ['$', 'LRD'],
  MUR: ['Rs', 'MUR'],
  MXN: ['$', 'MX$'],
  NAD: ['$', 'NAD'],
  NOK: ['kr', 'NOK'],
  NPR: ['Rs', 'NPR'],
  NZD: ['$', 'NZ$'],
  PKR: ['Rs', 'PKR'],
  SBD: ['$', 'SBD'],
  SEK: ['kr', 'SEK'],
  SGD: ['$', 'SGD'],
  SHP: ['£', 'SHP'],
  SRD: ['$', 'SRD'],
  SSP: ['£', 'SSP'],
  SYP: ['£', 'SYP'],
  TTD: ['$', 'TTD'],
  TWD: ['$', 'NT$'],
  UYU: ['$', 'UYU'],
  XCD: ['$', 'EC$'],
};

/** The symbol to suggest for a currency, given the browser's short symbol for it. */
export function clearSymbol(code: string, narrow: string): string {
  const entry = AMBIGUOUS_SYMBOLS[code];
  return entry && entry[0] === narrow ? entry[1] : narrow;
}
