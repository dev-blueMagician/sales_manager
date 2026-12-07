/** Payments to suppliers (FR-P3): paying, choosing which purchases a payment pays, and undoing that. */
import { PlusOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, DatePicker, Descriptions, Drawer, Form, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { convertCurrency, type Allocation, type SupplierAccount, type SupplierPaymentSummary } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { ReverseButton } from '../../components/ReverseButton';
import { useCurrencies, useFormatIn, useMoneyAccounts, useSuppliers } from '../../data';
import { useAction } from '../../notify';

const KEYS = [['payables'], ['purchases'], ['money-accounts']];

/** Which purchases a payment or credit pays, with a button to undo each. */
export function AllocationsTable({ allocations, currency, show }: { allocations: Allocation[]; currency: string; show: 'doc' | 'purchase' }) {
  const { t } = useTranslation();
  const formatIn = useFormatIn();
  const { run } = useAction();
  if (allocations.length === 0) return <Typography.Text type="secondary">{t('payments.noAllocations')}</Typography.Text>;
  return (
    <Table<Allocation>
      rowKey="id"
      size="small"
      pagination={false}
      dataSource={allocations}
      columns={[
        show === 'doc'
          ? { title: t('payments.paidBy'), render: (_value, a) => <Space>{a.docNumber}<Tag>{t(`payments.kinds.${a.kind}`)}</Tag></Space> }
          : { title: t('purchases.number'), render: (_value, a) => <Link to={`/purchases/${a.purchaseId}`}>{a.purchaseNumber}</Link> },
        { title: t('purchases.date'), dataIndex: 'date' },
        { title: t('payments.amount'), align: 'right', render: (_value, a) => formatIn(a.amount, currency) },
        {
          title: '',
          align: 'right',
          render: (_value, a) => (
            <Popconfirm title={t('payments.undoConfirm')} onConfirm={() => run(() => api.delete(`/supplier-allocations/${a.id}`), { invalidate: KEYS })}>
              <Button size="small">{t('payments.undo')}</Button>
            </Popconfirm>
          ),
        },
      ]}
    />
  );
}

export function SupplierPaymentsPage() {
  const { t } = useTranslation();
  const formatIn = useFormatIn();
  const suppliers = useSuppliers();
  const [supplierId, setSupplierId] = useState<number>();
  const [page, setPage] = useState(1);
  const [paying, setPaying] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (supplierId) params.set('supplierId', String(supplierId));
  const payments = useQuery({
    queryKey: ['payables', 'payments', params.toString()],
    queryFn: () => api.get<{ total: number; payments: SupplierPaymentSummary[] }>(`/supplier-payments?${params}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title={t('payments.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setPaying(true)}>
            {t('payments.pay')}
          </Button>
        }
      >
        {t('payments.intro')}
      </PageHeader>
      <Select
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder={t('purchases.anySupplier')}
        style={{ width: 260, marginBottom: 16 }}
        value={supplierId}
        onChange={(value) => {
          setSupplierId(value);
          setPage(1);
        }}
        options={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
      />
      <Table<SupplierPaymentSummary>
        rowKey="id"
        size="small"
        loading={payments.isLoading}
        dataSource={payments.data?.payments}
        onRow={(payment) => ({ onClick: () => setOpen(payment.id), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: 50, total: payments.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('payments.number'), dataIndex: 'number' },
          { title: t('purchases.date'), dataIndex: 'date' },
          { title: t('purchases.supplier'), dataIndex: 'supplierName' },
          { title: t('payments.from'), dataIndex: 'accountName' },
          { title: t('payments.reference'), render: (_value, p) => p.reference ?? '—' },
          {
            title: t('payments.amount'),
            align: 'right',
            render: (_value, p) => (
              <Space direction="vertical" size={0} style={{ alignItems: 'flex-end' }}>
                {formatIn(p.amount, p.currencyCode)}
                {p.accountAmount !== null && p.accountCurrencyCode && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {t('payments.paidOut')}: {formatIn(p.accountAmount, p.accountCurrencyCode)}
                  </Typography.Text>
                )}
              </Space>
            ),
          },
          { title: t('payments.unallocated'), align: 'right', render: (_value, p) => (p.unallocated ? formatIn(p.unallocated, p.currencyCode) : '—') },
          { title: '', render: (_value, p) => (p.reversed ? <Tag>{t('purchases.reversed')}</Tag> : null) },
        ]}
      />
      {paying && <PayDialog supplierId={supplierId} onClose={() => setPaying(false)} />}
      {open !== null && <PaymentDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PaymentDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const formatIn = useFormatIn();
  const payment = useQuery({ queryKey: ['payables', 'payment', id], queryFn: () => api.get<SupplierPaymentSummary>(`/supplier-payments/${id}`) });
  const data = payment.data;
  return (
    <Drawer
      open
      width={640}
      title={data ? `${data.number} · ${data.supplierName}` : t('payments.title')}
      onClose={onClose}
      extra={data && !data.reversed && <ReverseButton what={data.number} blockedBecause={null} onReverse={(reason) => api.post(`/supplier-payments/${id}/reverse`, { reason }).then(() => payment.refetch())} />}
    >
      {data && (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          {data.reversed && <Alert type="warning" showIcon message={t('payments.reversed', { reason: data.reversalReason })} />}
          <Descriptions
            size="small"
            column={1}
            items={[
              { key: 'date', label: t('purchases.date'), children: data.date },
              { key: 'supplier', label: t('purchases.supplier'), children: <Link to={`/suppliers/${data.supplierId}`}>{data.supplierName}</Link> },
              { key: 'from', label: t('payments.from'), children: data.accountName },
              ...(data.accountAmount !== null && data.accountCurrencyCode ? [{ key: 'paidOut', label: t('payments.paidOut'), children: formatIn(data.accountAmount, data.accountCurrencyCode) }] : []),
              { key: 'amount', label: data.accountAmount !== null ? t('payments.paysOff') : t('payments.amount'), children: formatIn(data.amount, data.currencyCode) },
              { key: 'left', label: t('payments.unallocated'), children: formatIn(data.unallocated, data.currencyCode) },
              ...(data.reference ? [{ key: 'reference', label: t('payments.reference'), children: data.reference }] : []),
              ...(data.note ? [{ key: 'note', label: t('purchases.note'), children: data.note }] : []),
            ]}
          />
          <Typography.Title level={5}>{t('payments.allocations')}</Typography.Title>
          <AllocationsTable allocations={data.allocations} currency={data.currencyCode} show="purchase" />
          {!data.reversed && data.unallocated > 0 && <AllocateCredit supplierId={data.supplierId} currency={data.currencyCode} left={data.unallocated} credit={{ paymentId: id }} />}
        </Space>
      )}
    </Drawer>
  );
}

/** Sets what is left of a payment or credit note against one open purchase. */
export function AllocateCredit({ supplierId, currency, left, credit }: { supplierId: number; currency: string; left: number; credit: { paymentId?: number; returnId?: number } }) {
  const { t } = useTranslation();
  const formatIn = useFormatIn();
  const currencies = useCurrencies();
  const { busy, run } = useAction();
  const account = useQuery({ queryKey: ['payables', 'account', supplierId], queryFn: () => api.get<SupplierAccount>(`/suppliers/${supplierId}/account`) });
  const open = (account.data?.openPurchases ?? []).filter((p) => p.currencyCode === currency);
  const [purchaseId, setPurchaseId] = useState<number>();
  const [amount, setAmount] = useState<number | null>(null);
  if (open.length === 0) return <Typography.Text type="secondary">{t('payments.nothingOpen')}</Typography.Text>;
  return (
    <Space wrap>
      <Select
        style={{ width: 280 }}
        placeholder={t('payments.pickPurchase')}
        value={purchaseId}
        onChange={(value: number) => {
          setPurchaseId(value);
          setAmount(Math.min(left, open.find((p) => p.id === value)?.open ?? left));
        }}
        options={open.map((p) => ({ value: p.id, label: `${p.number} · ${formatIn(p.open, currency)}` }))}
      />
      <MoneyInput currency={currencies.data?.find((c) => c.code === currency)} value={amount} onChange={setAmount} style={{ width: 150 }} />
      <Button
        loading={busy}
        disabled={!purchaseId || !amount || Number.isNaN(amount)}
        onClick={() => void run(() => api.post('/supplier-allocations', { purchaseId, amount, ...credit }), { invalidate: KEYS, success: t('common.saved') })}
      >
        {t('payments.setAgainst')}
      </Button>
    </Space>
  );
}

// ---- Paying a supplier ----

interface PayValues {
  supplierId: number;
  date: Dayjs;
  accountId: number;
  amount: number | null;
  /** The currency of the purchases it pays, and what it pays off in it when that isn't the account's. */
  currencyCode?: string;
  settles: number | null;
  reference?: string;
  note?: string;
}

/** Pays a supplier from a money account; the payment is set against their oldest purchases due, or chosen ones. */
export function PayDialog({ supplierId, purchaseId, onClose }: { supplierId?: number; purchaseId?: number; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const formatIn = useFormatIn();
  const currencies = useCurrencies();
  const suppliers = useSuppliers();
  const accounts = useMoneyAccounts();
  const [form] = Form.useForm<PayValues>();
  const { busy, run } = useAction();
  const chosenSupplier = Form.useWatch('supplierId', form) ?? supplierId;
  const accountId = Form.useWatch('accountId', form);
  const account = accounts.data?.find((item) => item.id === accountId);
  const currency = currencies.data?.find((item) => item.code === account?.currencyCode);
  const amount = Form.useWatch('amount', form) as number | null | undefined;
  const settles = Form.useWatch('settles', form) as number | null | undefined;
  const debtCode = (Form.useWatch('currencyCode', form) as string | undefined) ?? account?.currencyCode;
  const debtCurrency = currencies.data?.find((item) => item.code === debtCode);
  const foreign = Boolean(account && debtCurrency && debtCurrency.code !== account.currencyCode);
  // What the payment pays off in the purchases' currency: the amount itself, what was agreed, or the amount at the rates.
  const atRates =
    foreign && currency?.rate && debtCurrency?.rate && amount && !Number.isNaN(amount)
      ? convertCurrency(amount, { decimals: currency.decimals, rate: currency.rate }, { decimals: debtCurrency.decimals, rate: debtCurrency.rate })
      : null;
  const paysOff = !foreign ? (amount ?? 0) : settles && !Number.isNaN(settles) ? settles : (atRates ?? 0);
  const supplierAccount = useQuery({
    queryKey: ['payables', 'account', chosenSupplier],
    queryFn: () => api.get<SupplierAccount>(`/suppliers/${chosenSupplier}/account`),
    enabled: chosenSupplier !== undefined,
  });
  const [mode, setMode] = useState<'auto' | 'choose'>(purchaseId ? 'choose' : 'auto');
  const [chosen, setChosen] = useState<Map<number, number | null>>(new Map());
  const open = useMemo(() => (supplierAccount.data?.openPurchases ?? []).filter((p) => p.currencyCode === debtCode), [supplierAccount.data, debtCode]);
  const balances = supplierAccount.data?.balances ?? [];
  const owedIn = balances.filter((b) => b.owed > 0).map((b) => b.currencyCode);
  /** The account's currency if the supplier is owed in it; otherwise the first one they are owed in. */
  const debtFor = (code: string | undefined) => (code && (owedIn.includes(code) || owedIn.length === 0) ? code : owedIn[0]);

  // Suggest the account and amount from what the supplier is owed.
  useEffect(() => {
    if (!supplierAccount.data || form.getFieldValue('accountId')) return;
    const target = purchaseId ? supplierAccount.data.openPurchases.find((p) => p.id === purchaseId) : supplierAccount.data.openPurchases[0];
    const code = target?.currencyCode ?? suppliers.data?.find((s) => s.id === chosenSupplier)?.currencyCode;
    const suggested = accounts.data?.find((a) => a.active && a.currencyCode === code && a.kind === 'bank') ?? accounts.data?.find((a) => a.active && a.currencyCode === code);
    if (suggested) form.setFieldsValue({ accountId: suggested.id, currencyCode: suggested.currencyCode });
    if (target) {
      form.setFieldValue('amount', target.open);
      if (purchaseId) setChosen(new Map([[purchaseId, target.open]]));
    }
  }, [supplierAccount.data, accounts.data, suppliers.data, chosenSupplier, purchaseId, form]);

  function save(values: PayValues) {
    const allocations =
      mode === 'choose'
        ? [...chosen.entries()].filter(([, amount]) => amount !== null && amount > 0).map(([id, amount]) => ({ purchaseId: id, amount }))
        : null;
    void run(
      () =>
        api.post('/supplier-payments', {
          supplierId: values.supplierId ?? supplierId,
          date: values.date.format('YYYY-MM-DD'),
          accountId: values.accountId,
          amount: values.amount,
          currencyCode: foreign ? debtCode : null,
          settles: foreign ? (values.settles ?? null) : null,
          reference: values.reference || null,
          note: values.note || null,
          allocations,
        }),
      { form, success: t('payments.done'), invalidate: KEYS, onDone: onClose },
    );
  }

  const chosenTotal = [...chosen.values()].reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  return (
    <Modal open width={720} title={t('payments.payTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('payments.pay')} confirmLoading={busy}>
      <Form<PayValues> name="pay" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={{ supplierId, date: dayjs(), amount: null, settles: null }}>
        <Space align="start" wrap>
          <Form.Item name="supplierId" label={t('purchases.supplier')} rules={[{ required: true, message: t('common.required') }]}>
            <Select
              showSearch
              optionFilterProp="label"
              style={{ width: 260 }}
              disabled={supplierId !== undefined}
              onChange={() => {
                form.setFieldsValue({ accountId: undefined, currencyCode: undefined, amount: null, settles: null });
                setChosen(new Map());
              }}
              options={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            />
          </Form.Item>
          <Form.Item name="date" label={t('purchases.date')} rules={[{ required: true, message: t('common.required') }]}>
            <DatePicker allowClear={false} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
          </Form.Item>
        </Space>
        {balances.length > 0 && (
          <Typography.Paragraph type="secondary">
            {t('payments.owed')}: {balances.map((b) => formatIn(b.owed, b.currencyCode)).join(', ')}
          </Typography.Paragraph>
        )}
        <Space align="start" wrap>
          <Form.Item name="accountId" label={t('payments.from')} rules={[{ required: true, message: t('common.required') }]}>
            <Select
              style={{ width: 260 }}
              onChange={(id: number) => {
                setChosen(new Map());
                form.setFieldsValue({ currencyCode: debtFor(accounts.data?.find((a) => a.id === id)?.currencyCode), settles: null });
              }}
              options={(accounts.data ?? []).filter((a) => a.active).map((a) => ({ value: a.id, label: `${a.name} (${a.currencyCode})` }))}
            />
          </Form.Item>
          {account && (
            <Form.Item name="currencyCode" label={t('payments.paysIn')}>
              <Select
                style={{ width: 120 }}
                onChange={() => {
                  setChosen(new Map());
                  form.setFieldValue('settles', null);
                }}
                options={[...new Set([account.currencyCode, ...owedIn])].map((code) => ({ value: code, label: code }))}
              />
            </Form.Item>
          )}
          <Form.Item name="amount" label={t('payments.amount')} rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { min: 1 })]}>
            <MoneyInput currency={currency} style={{ width: 180 }} />
          </Form.Item>
          {foreign && (
            <Form.Item
              name="settles"
              label={t('payments.paysOff')}
              extra={atRates !== null ? t('payments.paysOffHelp', { amount: formatIn(atRates, debtCode!) }) : t('payments.paysOffNoRate', { code: account?.currencyCode })}
              rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { optional: atRates !== null, min: 1 })]}
            >
              <MoneyInput currency={debtCurrency} style={{ width: 180 }} placeholder={atRates !== null ? formatIn(atRates, debtCode!) : undefined} />
            </Form.Item>
          )}
          <Form.Item name="reference" label={t('payments.reference')}>
            <Input maxLength={60} style={{ width: 180 }} />
          </Form.Item>
        </Space>
        <Form.Item name="note" label={t('purchases.note')}>
          <Input maxLength={500} />
        </Form.Item>
        <Segmented
          value={mode}
          onChange={(value) => {
            setMode(value as typeof mode);
            if (value !== 'choose' || chosen.size > 0) return;
            // Start from what "oldest due first" would do, so only the changes need typing.
            let left = paysOff;
            const plan = new Map<number, number | null>();
            for (const purchase of open) {
              const amount = Math.max(0, Math.min(left, purchase.open));
              plan.set(purchase.id, amount || null);
              left -= amount;
            }
            setChosen(plan);
          }}
          options={[
            { value: 'auto', label: t('payments.auto') },
            { value: 'choose', label: t('payments.choose') },
          ]}
        />
        <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
          {mode === 'auto' ? t('payments.autoHelp') : t('payments.chooseHelp')}
        </Typography.Paragraph>
        {mode === 'choose' && account && (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={open}
            locale={{ emptyText: t('payments.nothingOpen') }}
            columns={[
              { title: t('purchases.number'), render: (_value, p) => <a onClick={() => navigate(`/purchases/${p.id}`)}>{p.number}</a> },
              { title: t('purchases.due'), dataIndex: 'dueDate' },
              { title: t('purchases.open'), align: 'right', render: (_value, p) => formatIn(p.open, p.currencyCode) },
              {
                title: t('payments.amount'),
                render: (_value, p) => (
                  <MoneyInput currency={debtCurrency} value={chosen.get(p.id) ?? null} onChange={(value) => setChosen((map) => new Map(map).set(p.id, value))} style={{ width: 150 }} aria-label={t('payments.amountFor', { number: p.number })} />
                ),
              },
            ]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={3}>
                  {t('payments.chosenTotal')}
                </Table.Summary.Cell>
                <Table.Summary.Cell index={1}>{debtCode ? formatIn(chosenTotal, debtCode) : ''}</Table.Summary.Cell>
              </Table.Summary.Row>
            )}
          />
        )}
      </Form>
    </Modal>
  );
}
