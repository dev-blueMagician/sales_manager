/**
 * Money (Phase 6): expenses (section 10), money moved between accounts or by the owner (FR-C6, FR-X3), and each money
 * account's balance and history.
 */
import { PlusOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, DatePicker, Descriptions, Drawer, Form, Image, Input, Modal, Segmented, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatRate, toHome, type AccountHistory, type ExpenseListResponse, type ExpenseSummary, type MoneyAccountSummary, type MoneyMovementKind, type MoneyMovementSummary } from '@sm/shared';
import { api } from '../../api';
import { MoneyInput, RateInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { PhotoButtons } from '../../components/Photos';
import { ReverseButton } from '../../components/ReverseButton';
import { useCurrencies, useFormatIn, useHome, useIsAdmin, useList, useMoney, useMoneyAccounts, useSuppliers } from '../../data';
import { useAction } from '../../notify';

const KEYS = [['expenses'], ['money-accounts'], ['reports']];

// ---- Expenses (FR-X1, FR-X2) ----

export function ExpensesPage() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const formatIn = useFormatIn();
  const categories = useList('expense-categories');
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs().startOf('month'), dayjs()]);
  const [categoryId, setCategoryId] = useState<number>();
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (range && isAdmin) {
    params.set('from', range[0].format('YYYY-MM-DD'));
    params.set('to', range[1].format('YYYY-MM-DD'));
  }
  if (categoryId) params.set('categoryId', String(categoryId));
  const expenses = useQuery({ queryKey: ['expenses', 'list', params.toString()], queryFn: () => api.get<ExpenseListResponse>(`/expenses?${params}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader
        title={t('expenses.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
            {t('expenses.add')}
          </Button>
        }
      >
        {isAdmin ? t('expenses.intro') : t('expenses.introUser')}
      </PageHeader>
      {isAdmin && (
        <Space wrap style={{ marginBottom: 16 }}>
          <DatePicker.RangePicker value={range} onChange={(value) => setRange(value as [Dayjs, Dayjs] | null)} />
          <Select allowClear style={{ width: 200 }} placeholder={t('expenses.anyCategory')} value={categoryId} onChange={setCategoryId} options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
          <Statistic title={t('expenses.total')} value={money(expenses.data?.totalHome ?? 0)} />
        </Space>
      )}
      <Table<ExpenseSummary>
        rowKey="id"
        size="small"
        loading={expenses.isLoading}
        dataSource={expenses.data?.expenses}
        onRow={(row) => ({ onClick: () => setOpen(row.id), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: 50, total: expenses.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('expenses.number'), dataIndex: 'number' },
          { title: t('expenses.date'), dataIndex: 'date' },
          { title: t('expenses.category'), dataIndex: 'categoryName' },
          { title: t('expenses.description'), dataIndex: 'description' },
          { title: t('expenses.paidFrom'), dataIndex: 'accountName' },
          { title: t('expenses.amount'), align: 'right', render: (_value, row) => <span style={row.voidedAt ? { textDecoration: 'line-through' } : undefined}>{formatIn(row.amount, row.currencyCode)}</span> },
          { title: '', render: (_value, row) => (row.voidedAt ? <Tag>{t('expenses.voided')}</Tag> : row.thumbUrl ? <Tag>{t('expenses.billPhoto')}</Tag> : null) },
        ]}
      />
      {adding && <ExpenseDialog onClose={() => setAdding(false)} />}
      {open !== null && <ExpenseDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

interface ExpenseValues {
  date: Dayjs;
  categoryId: number;
  description: string;
  accountId: number;
  amount: number | null;
  rate: number | null;
  supplierId?: number;
}

function ExpenseDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const home = useHome();
  const categories = useList('expense-categories');
  // The accounts are the Admin's; a User pays from the drawer, which the server picks.
  const accounts = useMoneyAccounts(isAdmin);
  const currencies = useCurrencies();
  const suppliers = useSuppliers(isAdmin);
  const { busy, run } = useAction();
  const [form] = Form.useForm<ExpenseValues>();
  const accountId = Form.useWatch('accountId', form);
  // A User pays only from a cash drawer, in the home currency (FR-A3); the Admin from any account.
  const usable = isAdmin ? (accounts.data ?? []).filter((account) => account.active) : [];
  const account = usable.find((item) => item.id === accountId);
  const currency = currencies.data?.find((item) => item.code === (account?.currencyCode ?? home.code));
  useEffect(() => {
    if (form.getFieldValue('accountId')) return;
    const drawer = (accounts.data ?? []).find((item) => item.kind === 'cash' && item.currencyCode === home.code);
    if (drawer) form.setFieldValue('accountId', drawer.id);
  }, [accounts.data, home.code, form]);
  return (
    <Modal open title={t('expenses.addTitle')} okText={t('common.save')} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Form<ExpenseValues>
        name="expense"
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{ date: dayjs(), amount: null, rate: null }}
        onFinish={(values) =>
          run(
            async () => {
              const created = await api.post<{ id: number }>('/expenses', {
                date: values.date.format('YYYY-MM-DD'),
                categoryId: values.categoryId,
                description: values.description,
                accountId: isAdmin ? values.accountId : null,
                amount: values.amount,
                rate: isAdmin && account && account.currencyCode !== home.code ? values.rate : null,
                supplierId: values.supplierId ?? null,
              });
              return created;
            },
            { form, success: t('common.saved'), invalidate: KEYS, onDone: onClose },
          )
        }
      >
        <Space align="start" wrap>
          <Form.Item name="date" label={t('expenses.date')} rules={[{ required: true }]}>
            <DatePicker allowClear={false} disabled={!isAdmin} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
          </Form.Item>
          <Form.Item name="categoryId" label={t('expenses.category')} rules={[{ required: true, message: t('common.required') }]}>
            <Select style={{ width: 220 }} options={(categories.data ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))} />
          </Form.Item>
        </Space>
        <Form.Item name="description" label={t('expenses.description')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={200} />
        </Form.Item>
        <Space align="start" wrap>
          {isAdmin ? (
            <Form.Item name="accountId" label={t('expenses.paidFrom')} rules={[{ required: true, message: t('common.required') }]}>
              <Select style={{ width: 220 }} options={usable.map((item) => ({ value: item.id, label: `${item.name} · ${item.currencyCode}` }))} />
            </Form.Item>
          ) : (
            <Typography.Paragraph type="secondary">{t('expenses.fromDrawer')}</Typography.Paragraph>
          )}
          <Form.Item name="amount" label={t('expenses.amount')} rules={[{ required: true, message: t('common.required') }]}>
            <MoneyInput currency={currency} style={{ width: 160 }} />
          </Form.Item>
          {isAdmin && account && account.currencyCode !== home.code && (
            <Form.Item name="rate" label={t('purchases.rate', { code: account.currencyCode, home: home.code })}>
              <RateInput style={{ width: 140 }} placeholder={currency?.rate ? formatRate(currency.rate) : t('purchases.noRate')} />
            </Form.Item>
          )}
        </Space>
        {isAdmin && (
          <Form.Item name="supplierId" label={t('expenses.supplier')}>
            <Select allowClear showSearch optionFilterProp="label" style={{ width: 260 }} options={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

function ExpenseDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const formatIn = useFormatIn();
  const { run } = useAction();
  const expense = useQuery({ queryKey: ['expenses', id], queryFn: () => api.get<ExpenseSummary>(`/expenses/${id}`) });
  const data = expense.data;
  return (
    <Drawer
      open
      width={560}
      title={data ? `${data.number} · ${data.categoryName}` : ''}
      onClose={onClose}
      extra={data && isAdmin && !data.voidedAt && <ReverseButton label={t('expenses.void')} what={data.number} blockedBecause={null} onReverse={(reason) => api.post(`/expenses/${id}/void`, { reason }).then(() => expense.refetch())} />}
    >
      {data && (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          {data.voidedAt && <Alert type="warning" showIcon message={t('expenses.voidedBecause', { reason: data.voidReason })} />}
          <Descriptions
            size="small"
            column={1}
            items={[
              { key: 'date', label: t('expenses.date'), children: data.date },
              { key: 'description', label: t('expenses.description'), children: data.description },
              { key: 'account', label: t('expenses.paidFrom'), children: data.accountName },
              { key: 'amount', label: t('expenses.amount'), children: `${formatIn(data.amount, data.currencyCode)}${data.homeAmount !== data.amount ? ` · ${money(data.homeAmount)}` : ''}` },
              ...(data.supplierName ? [{ key: 'supplier', label: t('expenses.supplier'), children: data.supplierName }] : []),
              { key: 'by', label: t('damage.by'), children: data.createdBy ?? '—' },
            ]}
          />
          <Space direction="vertical">
            <Typography.Text strong>{t('expenses.billPhoto')}</Typography.Text>
            {data.photoUrl && <Image src={data.thumbUrl ?? undefined} preview={{ src: data.photoUrl }} width={200} />}
            {!data.voidedAt && <PhotoButtons onPhoto={(photo) => run(() => api.post(`/expenses/${id}/photo`, photo), { invalidate: [['expenses']] })} />}
          </Space>
        </Space>
      )}
    </Drawer>
  );
}

// ---- Transfers and the owner's money (FR-C6, FR-X3) ----

export function MoneyMovementsPage() {
  const { t } = useTranslation();
  const money = useMoney();
  const formatIn = useFormatIn();
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const movements = useQuery({
    queryKey: ['money-accounts', 'movements', page],
    queryFn: () => api.get<{ total: number; movements: MoneyMovementSummary[] }>(`/money-movements?page=${page}&pageSize=50`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title={t('movements.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
            {t('movements.add')}
          </Button>
        }
      >
        {t('movements.intro')}
      </PageHeader>
      <Table<MoneyMovementSummary>
        rowKey="id"
        size="small"
        loading={movements.isLoading}
        dataSource={movements.data?.movements}
        pagination={{ current: page, pageSize: 50, total: movements.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('movements.number'), dataIndex: 'number' },
          { title: t('movements.date'), dataIndex: 'date' },
          { title: t('movements.kind'), render: (_value, row) => <Tag>{t(`movements.kinds.${row.kind}`)}</Tag> },
          { title: t('movements.from'), render: (_value, row) => (row.fromAccountName ? `${row.fromAccountName} · ${formatIn(row.fromAmount, row.fromCurrency!)}` : '—') },
          { title: t('movements.to'), render: (_value, row) => (row.toAccountName ? `${row.toAccountName} · ${formatIn(row.toAmount, row.toCurrency!)}` : '—') },
          { title: t('movements.inHome'), align: 'right', render: (_value, row) => money(row.homeAmount) },
          { title: t('movements.note'), render: (_value, row) => row.note ?? '' },
          {
            title: '',
            align: 'right',
            render: (_value, row) =>
              row.reversedAt ? (
                <Tag>{t('purchases.reversed')}</Tag>
              ) : (
                <ReverseButton what={row.number} blockedBecause={null} onReverse={(reason) => api.post(`/money-movements/${row.id}/reverse`, { reason }).then(() => movements.refetch())} />
              ),
          },
        ]}
      />
      {adding && <MovementDialog onClose={() => setAdding(false)} />}
    </>
  );
}

interface MovementValues {
  date: Dayjs;
  fromAccountId?: number;
  fromAmount: number | null;
  toAccountId?: number;
  toAmount: number | null;
  note?: string;
}

function MovementDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const home = useHome();
  const money = useMoney();
  const accounts = useMoneyAccounts();
  const currencies = useCurrencies();
  const { busy, run } = useAction();
  const [kind, setKind] = useState<MoneyMovementKind>('transfer');
  const [form] = Form.useForm<MovementValues>();
  const fromId = Form.useWatch('fromAccountId', form);
  const toId = Form.useWatch('toAccountId', form);
  const fromAmount = Form.useWatch('fromAmount', form);
  const usable = (accounts.data ?? []).filter((account) => account.active);
  const from = usable.find((account) => account.id === fromId);
  const to = usable.find((account) => account.id === toId);
  const currencyOf = (account?: MoneyAccountSummary) => currencies.data?.find((item) => item.code === (account?.currencyCode ?? home.code));
  // Between currencies it is an exchange: what arrives is typed too.
  const askArrived = kind === 'owner_in' || (kind === 'transfer' && from && to && from.currencyCode !== to.currencyCode);
  const fromCurrency = currencyOf(from);
  const fromHome = from && fromAmount && fromCurrency?.rate ? toHome(fromAmount, fromCurrency.decimals, fromCurrency.rate, home.decimals) : null;
  return (
    <Modal open width={620} title={t('movements.add')} okText={t('common.save')} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Segmented
        block
        value={kind}
        onChange={(value) => setKind(value as MoneyMovementKind)}
        options={(['transfer', 'owner_in', 'owner_out'] as const).map((value) => ({ value, label: t(`movements.kinds.${value}`) }))}
        style={{ marginBottom: 16 }}
      />
      <Typography.Paragraph type="secondary">{t(`movements.help.${kind}`)}</Typography.Paragraph>
      <Form<MovementValues>
        name="moneyMovement"
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{ date: dayjs(), fromAmount: null, toAmount: null }}
        onFinish={(values) =>
          run(
            () =>
              api.post('/money-movements', {
                kind,
                date: values.date.format('YYYY-MM-DD'),
                fromAccountId: kind === 'owner_in' ? null : values.fromAccountId,
                fromAmount: kind === 'owner_in' ? null : values.fromAmount,
                toAccountId: kind === 'owner_out' ? null : values.toAccountId,
                toAmount: askArrived ? values.toAmount : null,
                note: values.note || null,
              }),
            { form, success: t('common.saved'), invalidate: KEYS, onDone: onClose },
          )
        }
      >
        <Form.Item name="date" label={t('movements.date')} rules={[{ required: true }]}>
          <DatePicker allowClear={false} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
        </Form.Item>
        {kind !== 'owner_in' && (
          <Space align="start" wrap>
            <Form.Item name="fromAccountId" label={t('movements.from')} rules={[{ required: true, message: t('common.required') }]}>
              <Select style={{ width: 240 }} options={usable.map((account) => ({ value: account.id, label: `${account.name} · ${account.currencyCode}` }))} />
            </Form.Item>
            <Form.Item name="fromAmount" label={t('movements.amount')} rules={[{ required: true, message: t('common.required') }]} extra={from && from.currencyCode !== home.code && fromHome !== null ? money(fromHome) : undefined}>
              <MoneyInput currency={fromCurrency} style={{ width: 160 }} />
            </Form.Item>
          </Space>
        )}
        {kind !== 'owner_out' && (
          <Space align="start" wrap>
            <Form.Item name="toAccountId" label={t('movements.to')} rules={[{ required: true, message: t('common.required') }]}>
              <Select style={{ width: 240 }} options={usable.filter((account) => account.id !== fromId).map((account) => ({ value: account.id, label: `${account.name} · ${account.currencyCode}` }))} />
            </Form.Item>
            {askArrived && (
              <Form.Item name="toAmount" label={kind === 'owner_in' ? t('movements.amount') : t('movements.arrived')} rules={[{ required: true, message: t('common.required') }]}>
                <MoneyInput currency={currencyOf(to)} style={{ width: 160 }} />
              </Form.Item>
            )}
          </Space>
        )}
        <Form.Item name="note" label={t('movements.note')}>
          <Input maxLength={300} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

// ---- Accounts and their history (FR-C6) ----

export function AccountsPage() {
  const { t } = useTranslation();
  const home = useHome();
  const money = useMoney();
  const formatIn = useFormatIn();
  const accounts = useMoneyAccounts();
  const currencies = useCurrencies();
  const [open, setOpen] = useState<number | null>(null);
  const inHome = (account: MoneyAccountSummary) => {
    if (account.currencyCode === home.code) return account.balance;
    const currency = currencies.data?.find((item) => item.code === account.currencyCode);
    return currency?.rate ? toHome(account.balance, currency.decimals, currency.rate, home.decimals) : null;
  };
  const rows = accounts.data ?? [];
  const total = rows.reduce((sum, account) => sum + (inHome(account) ?? 0), 0);
  return (
    <>
      <PageHeader title={t('accounts.title')}>{t('accounts.intro')}</PageHeader>
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 900 }}>
        <Statistic title={t('accounts.total')} value={money(total)} />
        <Table<MoneyAccountSummary>
          rowKey="id"
          size="small"
          loading={accounts.isLoading}
          dataSource={rows}
          pagination={false}
          onRow={(row) => ({ onClick: () => setOpen(row.id), style: { cursor: 'pointer' } })}
          columns={[
            { title: t('accounts.name'), render: (_value, row) => <Space>{row.name}{!row.active && <Tag>{t('common.inactive')}</Tag>}</Space> },
            { title: t('accounts.kind'), render: (_value, row) => t(`accountKinds.${row.kind}`) },
            { title: t('accounts.balance'), align: 'right', render: (_value, row) => <Typography.Text type={row.balance < 0 ? 'danger' : undefined}>{formatIn(row.balance, row.currencyCode)}</Typography.Text> },
            { title: t('accounts.inHome'), align: 'right', render: (_value, row) => (row.currencyCode === home.code ? '' : money(inHome(row))) },
          ]}
        />
      </Space>
      {open !== null && <HistoryDrawer accountId={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function HistoryDrawer({ accountId, onClose }: { accountId: number; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const formatIn = useFormatIn();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs().startOf('month'), dayjs()]);
  const params = new URLSearchParams();
  if (range) {
    params.set('from', range[0].format('YYYY-MM-DD'));
    params.set('to', range[1].format('YYYY-MM-DD'));
  }
  const history = useQuery({ queryKey: ['money-accounts', 'history', accountId, params.toString()], queryFn: () => api.get<AccountHistory>(`/money-accounts/${accountId}/history?${params}`) });
  const data = history.data;
  const amount = (value: number) => formatIn(value, data!.currencyCode);
  return (
    <Drawer open width={820} title={data?.accountName ?? ''} onClose={onClose} extra={<DatePicker.RangePicker value={range} onChange={(value) => setRange(value as [Dayjs, Dayjs] | null)} />}>
      {data && (
        <Card size="small" className="printable">
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data.rows}
            locale={{ emptyText: t('accounts.nothing') }}
            columns={[
              { title: t('accounts.date'), dataIndex: 'date' },
              { title: t('accounts.what'), render: (_value, row) => (i18n.exists(`accountEntryKinds.${row.kind}`) ? t(`accountEntryKinds.${row.kind}`) : row.kind) },
              { title: t('accounts.document'), render: (_value, row) => row.docNumber ?? '—' },
              { title: t('accounts.in'), align: 'right', render: (_value, row) => (row.amount > 0 ? amount(row.amount) : '') },
              { title: t('accounts.out'), align: 'right', render: (_value, row) => (row.amount < 0 ? amount(-row.amount) : '') },
              { title: t('accounts.balance'), align: 'right', render: (_value, row) => amount(row.balance) },
            ]}
            summary={() => (
              <>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}>
                    {t('supplierAccount.opening')}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    {amount(data.opening)}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}>
                    <strong>{t('accounts.closing')}</strong>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    <strong>{amount(data.closing)}</strong>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              </>
            )}
          />
        </Card>
      )}
    </Drawer>
  );
}
