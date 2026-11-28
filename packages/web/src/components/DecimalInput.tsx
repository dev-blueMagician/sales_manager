/**
 * Inputs for exact amounts (NFR-3): the person types "1,250.50", the form holds whole units (125050). Text that isn't a
 * valid amount holds NaN, which `decimalRule` reports, so nothing is ever rounded silently.
 */
import { Input, type InputProps } from 'antd';
import { useEffect, useState } from 'react';
import { formatDecimal, parseDecimal, PERCENT_DECIMALS, RATE_DECIMALS } from '@sm/shared';
import { useHome } from '../data';

interface DecimalInputProps extends Omit<InputProps, 'value' | 'onChange'> {
  value?: number | null;
  onChange?: (value: number | null) => void;
  decimals: number;
  /** Shown with as few decimal places as possible, as rates and percentages usually are. */
  trimZeros?: boolean;
}

function display(value: number | null | undefined, decimals: number, trimZeros: boolean): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '';
  const text = formatDecimal(value, decimals);
  return trimZeros && decimals > 0 ? text.replace(/\.?0+$/, '') : text;
}

export function DecimalInput({ value, onChange, decimals, trimZeros = false, onBlur, ...rest }: DecimalInputProps) {
  const [text, setText] = useState(() => display(value, decimals, trimZeros));
  // Follow changes made from outside, such as a form reset, but not the echo of what is being typed.
  useEffect(() => {
    if (typeof value === 'number' && Number.isNaN(value)) return;
    const typed = text.trim() === '' ? null : parseDecimal(text, decimals);
    if (typed !== (value ?? null)) setText(display(value, decimals, trimZeros));
  }, [value, decimals]);
  return (
    <Input
      {...rest}
      inputMode="decimal"
      value={text}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        if (next.trim() === '') onChange?.(null);
        else onChange?.(parseDecimal(next, decimals) ?? Number.NaN);
      }}
      onBlur={(event) => {
        if (value !== null && value !== undefined && !Number.isNaN(value)) setText(display(value, decimals, trimZeros));
        onBlur?.(event);
      }}
    />
  );
}

/** Money in the home currency, or in `currency` if given. */
export function MoneyInput(props: Omit<DecimalInputProps, 'decimals'> & { currency?: { symbol: string; decimals: number } }) {
  const home = useHome();
  const currency = props.currency ?? home;
  const { currency: _currency, ...rest } = props;
  return <DecimalInput prefix={<span className="input-affix">{currency.symbol}</span>} {...rest} decimals={currency.decimals} />;
}

/** A percentage in basis points: "7.5" is 750. */
export function PercentInput(props: Omit<DecimalInputProps, 'decimals'>) {
  return <DecimalInput suffix="%" trimZeros {...props} decimals={PERCENT_DECIMALS} />;
}

/** An exchange rate, scaled by 10^10. */
export function RateInput(props: Omit<DecimalInputProps, 'decimals'>) {
  return <DecimalInput trimZeros {...props} decimals={RATE_DECIMALS} />;
}

/**
 * The form rule for these inputs: required (unless `optional`), a valid amount, and within `min` and `max` (in whole
 * units). Messages come from the caller, so they are translated.
 */
export function decimalRule(messages: { required: string; invalid: string }, options: { optional?: boolean; min?: number; max?: number } = {}) {
  return {
    validator: async (_rule: unknown, value: number | null | undefined) => {
      if (value === null || value === undefined) {
        if (options.optional) return;
        throw new Error(messages.required);
      }
      if (Number.isNaN(value) || (options.min !== undefined && value < options.min) || (options.max !== undefined && value > options.max)) {
        throw new Error(messages.invalid);
      }
    },
  };
}
