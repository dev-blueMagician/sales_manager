/** Parts of the sale screen used elsewhere too: the customer picker, the discount input and the receipt. */
import { PlusOutlined, UserOutlined } from '@ant-design/icons';
import { AutoComplete, Avatar, Button, Form, Input, InputNumber, Modal, Space, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatDecimal,
  formatMoney,
  formatPercent,
  HEIGHT_CM,
  parseDecimal,
  parsePercent,
  WEIGHT_KG,
  type CustomerListResponse,
  type CustomerSummary,
  type Discount,
  type ReceiptStore,
  type SaleDetail,
} from '@sm/shared';
import { api } from '../api';
import { useFormatIn, useHome } from '../data';
import { useAction } from '../notify';

// ---- Customer ----

/** Finds a customer by phone or name as you type (FR-S3), or adds one without leaving the screen. */
export function CustomerPicker({ onPick, autoFocus }: { onPick: (customer: CustomerSummary) => void; autoFocus?: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [found, setFound] = useState<CustomerSummary[]>([]);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const query = text.trim();
    if (query.length < 2) {
      setFound([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      api
        .get<CustomerListResponse>(`/customers?search=${encodeURIComponent(query)}&pageSize=10`)
        .then((list) => setFound(list.customers))
        .catch(() => undefined);
    }, 200);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <Space.Compact style={{ width: '100%' }}>
      <AutoComplete
        value={text}
        style={{ width: '100%' }}
        onChange={setText}
        options={found.map((customer) => ({
          value: String(customer.id),
          label: (
            <Space>
              <Avatar size="small" src={customer.thumbUrl ?? undefined} icon={<UserOutlined />} />
              <span>{customer.name ?? t('customers.noName')}</span>
              <Typography.Text type="secondary">{customer.phone}</Typography.Text>
            </Space>
          ),
        }))}
        onSelect={(value: string) => {
          const customer = found.find((item) => String(item.id) === value);
          if (customer) onPick(customer);
          setText('');
        }}
      >
        <Input autoFocus={autoFocus} placeholder={t('sale.customerSearch')} aria-label={t('sale.customerSearch')} />
      </AutoComplete>
      <Button icon={<PlusOutlined />} onClick={() => setAdding(true)} aria-label={t('customers.add')} />
      {adding && (
        <QuickCustomer
          onClose={() => setAdding(false)}
          onCreated={(customer) => {
            setAdding(false);
            onPick(customer);
          }}
        />
      )}
    </Space.Compact>
  );
}

function QuickCustomer({ onClose, onCreated }: { onClose: () => void; onCreated: (customer: CustomerSummary) => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ name?: string; phone?: string; heightCm: number | null; weightKg: number | null }>();
  const { busy, run } = useAction();
  const save = (values: { name?: string; phone?: string; heightCm: number | null; weightKg: number | null }) =>
    run(
      async () => {
        const created = await api.post<{ id: number }>('/customers', { ...values, heightCm: values.heightCm ?? null, weightKg: values.weightKg ?? null });
        onCreated({ id: created.id, name: values.name ?? null, phone: values.phone ?? null, heightCm: values.heightCm ?? null, weightKg: values.weightKg ?? null, tags: [], thumbUrl: null, erased: false });
      },
      { form, invalidate: [['customers']] },
    );
  return (
    <Modal open title={t('customers.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.add')} confirmLoading={busy}>
      <Form name="quickCustomer" form={form} layout="vertical" requiredMark={false} onFinish={save}>
        <Typography.Paragraph type="secondary">{t('customers.nameOrPhone')}</Typography.Paragraph>
        <Space align="start" wrap>
          <Form.Item name="name" label={t('customers.name')}>
            <Input maxLength={80} autoFocus />
          </Form.Item>
          <Form.Item name="phone" label={t('customers.phone')}>
            <Input maxLength={40} />
          </Form.Item>
        </Space>
        <Space align="start" wrap>
          <Form.Item name="heightCm" label={t('customers.height')}>
            <InputNumber min={HEIGHT_CM.min} max={HEIGHT_CM.max} precision={0} addonAfter="cm" />
          </Form.Item>
          <Form.Item name="weightKg" label={t('customers.weight')}>
            <InputNumber min={WEIGHT_KG.min} max={WEIGHT_KG.max} precision={0} addonAfter="kg" />
          </Form.Item>
        </Space>
      </Form>
    </Modal>
  );
}

// ---- Discount ----

/** "10%" for a percentage, "5.00" for an amount (FR-S2). */
export function DiscountInput({ value, onChange, label, style }: { value: Discount; onChange: (value: Discount) => void; label?: string; style?: React.CSSProperties }) {
  const { t } = useTranslation();
  const home = useHome();
  const show = (discount: Discount) => (discount === null ? '' : discount.kind === 'percent' ? formatPercent(discount.value) : formatDecimal(discount.value, home.decimals));
  const [text, setText] = useState(show(value));
  const [bad, setBad] = useState(false);
  const read = (input: string): Discount | undefined => {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (trimmed.endsWith('%')) {
      const bp = parsePercent(trimmed);
      return bp === null ? undefined : bp === 0 ? null : { kind: 'percent', value: bp };
    }
    const amount = parseDecimal(trimmed, home.decimals);
    return amount === null || amount < 0 ? undefined : amount === 0 ? null : { kind: 'amount', value: amount };
  };
  // Follow changes made from outside, such as a cleared sale, but not the echo of what is being typed.
  useEffect(() => {
    if (JSON.stringify(read(text) ?? null) !== JSON.stringify(value)) setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Input
      value={text}
      style={style}
      status={bad ? 'error' : undefined}
      placeholder={t('sale.discountHint')}
      aria-label={label ?? t('sale.discount')}
      onChange={(event) => {
        setText(event.target.value);
        const parsed = read(event.target.value);
        setBad(parsed === undefined);
        if (parsed !== undefined) onChange(parsed);
      }}
      onBlur={() => !bad && setText(show(value))}
    />
  );
}

// ---- Receipt (FR-S7) ----

export function Receipt({ sale, store }: { sale: SaleDetail; store: ReceiptStore }) {
  const { t } = useTranslation();
  const money = (amount: number) => formatMoney(amount, store.currency);
  const formatIn = useFormatIn();
  const kinds: Record<string, string> = { payment: '', change: t('receipt.change'), cod: t('receipt.cod'), exchange: t('receipt.exchange'), refund: t('receipt.refund') };
  return (
    <div className={`receipt receipt-${store.paper}`}>
      <div className="receipt-head">
        <div className="receipt-store">{store.name}</div>
        {store.address && <div>{store.address}</div>}
        {store.phone && <div>{store.phone}</div>}
      </div>
      <div className="receipt-meta">
        <span>{sale.number}</span>
        <span>{dayjs(sale.createdAt).format('YYYY-MM-DD HH:mm')}</span>
      </div>
      {sale.customerName && <div>{t('receipt.customer', { name: sale.customerName })}</div>}
      <table className="receipt-lines">
        <tbody>
          {sale.lines.map((line) => (
            <tr key={line.id}>
              <td>
                {line.title}
                {[line.sizeName, line.colourName].filter(Boolean).length > 0 && ` · ${[line.sizeName, line.colourName].filter(Boolean).join(' / ')}`}
                {line.damaged && ` (${t('receipt.damaged')})`}
                <div className="receipt-small">
                  {line.quantity} × {money(line.unitPrice)}
                  {line.lineDiscount + line.saleDiscount > 0 && ` − ${money(line.lineDiscount + line.saleDiscount)}`}
                </div>
              </td>
              <td className="receipt-amount">{money(line.net)}</td>
            </tr>
          ))}
          {sale.deliveryFee > 0 && (
            <tr>
              <td>{t('receipt.delivery')}</td>
              <td className="receipt-amount">{money(sale.deliveryFee)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="receipt-total">
        <span>{t('receipt.total')}</span>
        <span>{money(sale.total)}</span>
      </div>
      {sale.discount > 0 && <div className="receipt-small">{t('receipt.youSaved', { amount: money(sale.discount) })}</div>}
      <table className="receipt-lines">
        <tbody>
          {sale.payments
            .filter((payment) => payment.kind !== 'cod')
            .map((payment) => (
              <tr key={payment.id}>
                <td>{kinds[payment.kind] || payment.methodName}</td>
                <td className="receipt-amount">
                  {payment.currencyCode === store.currency.code ? money(payment.amount) : formatIn(payment.amount, payment.currencyCode)}
                </td>
              </tr>
            ))}
          {sale.cod > 0 && (
            <tr>
              <td>{t('receipt.cod')}</td>
              <td className="receipt-amount">{money(sale.cod)}</td>
            </tr>
          )}
          {sale.eshopName && (
            <tr>
              {/* Before e-shops became introducers the customer paid the e-shop; now they pay us, as above. */}
              <td colSpan={sale.paidToEshop ? 1 : 2}>{t(sale.paidToEshop ? 'receipt.paidTo' : 'receipt.orderedOn', { name: sale.eshopName, order: sale.eshopOrderNo ?? '' })}</td>
              {sale.paidToEshop && <td className="receipt-amount">{money(sale.total)}</td>}
            </tr>
          )}
        </tbody>
      </table>
      {store.returnPolicy && <div className="receipt-policy">{store.returnPolicy}</div>}
      {store.footer && <div className="receipt-foot">{store.footer}</div>}
    </div>
  );
}
