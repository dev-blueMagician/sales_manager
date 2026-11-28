/** A consignor's payout rule: they get, or we keep, a % of the price or a fixed amount per item (FR-N1). */
import { Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatPercent, PAYOUT_KINDS, PERCENT_SCALE, type PayoutKind, type PayoutRule } from '@sm/shared';
import { useMoney } from '../data';
import { MoneyInput, PercentInput } from './DecimalInput';

export interface PayoutValue {
  kind: PayoutKind;
  value: number | null;
}

export function PayoutRuleInput({ value, onChange, id }: { value?: PayoutValue; onChange?: (value: PayoutValue) => void; id?: string }) {
  const { t } = useTranslation();
  const current: PayoutValue = value ?? { kind: 'consignor_percent', value: null };
  const percent = current.kind.endsWith('_percent');
  return (
    <Space.Compact>
      <Select
        style={{ width: 250 }}
        value={current.kind}
        aria-label={t('consignment.ruleKind')}
        onChange={(kind: PayoutKind) => onChange?.({ kind, value: null })}
        options={PAYOUT_KINDS.map((kind) => ({ value: kind, label: t(`payoutKindNames.${kind}`) }))}
      />
      {percent ? (
        <PercentInput id={id} style={{ width: 100 }} value={current.value} onChange={(amount) => onChange?.({ ...current, value: amount })} aria-label={t('consignment.ruleValue')} />
      ) : (
        <MoneyInput id={id} style={{ width: 130 }} value={current.value} onChange={(amount) => onChange?.({ ...current, value: amount })} aria-label={t('consignment.ruleValue')} />
      )}
    </Space.Compact>
  );
}

export const isPayoutRule = (value: PayoutValue | null | undefined): value is PayoutRule =>
  Boolean(value) && value!.value !== null && !Number.isNaN(value!.value) && value!.value >= 0 && (!value!.kind.endsWith('_percent') || value!.value <= PERCENT_SCALE);

/** "Consignor gets 70% of the price", "We keep a fixed $ 300.00 per item". */
export function usePayoutText(): (rule: PayoutRule | null | undefined) => string {
  const { t } = useTranslation();
  const money = useMoney();
  return (rule) => (rule ? t(`payoutKinds.${rule.kind}`, { amount: rule.kind.endsWith('_percent') ? formatPercent(rule.value) : money(rule.value) }) : '—');
}
