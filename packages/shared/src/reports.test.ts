import { describe, expect, it } from 'vitest';
import { daysBetween, periodKey, periodKeys, presetPeriod, previousPeriod, sameLastYear } from './reports';

describe('report periods (section 11)', () => {
  it('puts a date in its day, week, month, quarter and year', () => {
    // 27 November 2026 is a Friday; its week starts on Monday the 23rd.
    expect(['day', 'week', 'month', 'quarter', 'year'].map((group) => periodKey('2026-11-27', group as never))).toEqual(['2026-11-27', '2026-11-23', '2026-11', '2026-Q4', '2026']);
    expect(periodKey('2026-11-23', 'week')).toBe('2026-11-23');
    expect(periodKey('2026-11-29', 'week')).toBe('2026-11-23');
    expect(periodKey('2027-01-01', 'week')).toBe('2026-12-28');
    expect(periodKey('2026-03-31', 'quarter')).toBe('2026-Q1');
    expect(periodKey('2026-04-01', 'quarter')).toBe('2026-Q2');
  });

  it('lists every period of a range, empty ones too', () => {
    expect(periodKeys('2026-11-27', '2026-12-02', 'day')).toEqual(['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(periodKeys('2026-11-27', '2026-12-14', 'week')).toEqual(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
    expect(periodKeys('2026-01-31', '2026-04-01', 'month')).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    expect(periodKeys('2025-12-15', '2026-07-01', 'quarter')).toEqual(['2025-Q4', '2026-Q1', '2026-Q2', '2026-Q3']);
    expect(periodKeys('2024-06-01', '2026-02-01', 'year')).toEqual(['2024', '2025', '2026']);
  });

  it('finds the periods to compare with', () => {
    expect(daysBetween('2026-11-01', '2026-11-30')).toBe(30);
    expect(previousPeriod('2026-11-01', '2026-11-30')).toEqual({ from: '2026-10-02', to: '2026-10-31' });
    expect(sameLastYear('2028-02-01', '2028-02-29')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('works out the usual periods from today', () => {
    expect(presetPeriod('today', '2026-11-27')).toEqual({ from: '2026-11-27', to: '2026-11-27' });
    expect(presetPeriod('week', '2026-11-27')).toEqual({ from: '2026-11-23', to: '2026-11-27' });
    expect(presetPeriod('month', '2026-11-27')).toEqual({ from: '2026-11-01', to: '2026-11-27' });
    expect(presetPeriod('lastMonth', '2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(presetPeriod('lastMonth', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetPeriod('quarter', '2026-11-27')).toEqual({ from: '2026-10-01', to: '2026-11-27' });
    expect(presetPeriod('year', '2026-11-27')).toEqual({ from: '2026-01-01', to: '2026-11-27' });
  });
});
