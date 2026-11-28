/** A commission rule: a % of the price, or a fixed amount per item (FR-E2). */
import { Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatPercent, PERCENT_SCALE, type CommissionKind, type CommissionRule } from '@sm/shared';
import { MoneyInput, PercentInput } from './DecimalInput';

export interface CommissionValue {
  kind: CommissionKind;
  value: number | null;
}

export function CommissionInput({ value, onChange, id }: { value?: CommissionValue; onChange?: (value: CommissionValue) => void; id?: string }) {
  const { t } = useTranslation();
  const current: CommissionValue = value ?? { kind: 'percent', value: null };
  return (
    <Space.Compact>
      <Select
        style={{ width: 130 }}
        value={current.kind}
        aria-label={t('commission.kind')}
        onChange={(kind: CommissionKind) => onChange?.({ kind, value: null })}
        options={[
          { value: 'percent', label: t('commission.percent') },
          { value: 'fixed', label: t('commission.fixed') },
        ]}
      />
      {current.kind === 'percent' ? (
        <PercentInput id={id} style={{ width: 120 }} value={current.value} onChange={(amount) => onChange?.({ ...current, value: amount })} aria-label={t('commission.value')} />
      ) : (
        <MoneyInput id={id} style={{ width: 150 }} value={current.value} onChange={(amount) => onChange?.({ ...current, value: amount })} aria-label={t('commission.value')} />
      )}
    </Space.Compact>
  );
}

/** The form rule: a value is needed, and a % can't be over 100. */
export function commissionRule(messages: { required: string; invalid: string }, optional = false) {
  return {
    validator: async (_rule: unknown, value: CommissionValue | undefined) => {
      if (!value || value.value === null) {
        if (optional) return;
        throw new Error(messages.required);
      }
      if (Number.isNaN(value.value) || value.value < 0 || (value.kind === 'percent' && value.value > PERCENT_SCALE)) throw new Error(messages.invalid);
    },
  };
}

/** "8%" or "$ 50.00 per item". */
export function useCommissionText(): (rule: CommissionRule, money: (amount: number) => string) => string {
  const { t } = useTranslation();
  return (rule, money) => (rule.kind === 'percent' ? formatPercent(rule.value) : t('commission.perItem', { amount: money(rule.value) }));
}
