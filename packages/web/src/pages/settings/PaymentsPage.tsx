/** Payment methods, the "card names" the clerk picks from (FR-C3), and the money accounts they pay into (FR-C6). */
import { PlusOutlined } from '@ant-design/icons';
import { Button, DatePicker, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney, formatPercent, type MoneyAccountSummary, type PaymentMethodSummary, type PaymentType } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, MoneyInput, PercentInput } from '../../components/DecimalInput';
import { OrderButtons, PageHeader } from '../../components/PageHeader';
import { useCurrencies, useHome, useMoneyAccounts, usePaymentMethods } from '../../data';
import { useAction } from '../../notify';

const KEYS = [['payment-methods'], ['money-accounts']];
const TYPE_COLOURS: Record<PaymentType, string> = { cash: 'green', card: 'blue', bank: 'purple', ewallet: 'cyan', other: 'default' };

export function PaymentMethodsPage() {
  const { t } = useTranslation();
  const methods = usePaymentMethods();
  const { run } = useAction();
  const [editing, setEditing] = useState<PaymentMethodSummary | 'new' | null>(null);
  const list = methods.data ?? [];

  return (
    <>
      <PageHeader
        title={t('paymentMethods.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>
            {t('paymentMethods.add')}
          </Button>
        }
      >
        {t('paymentMethods.intro')}
      </PageHeader>
      <Table<PaymentMethodSummary>
        rowKey="id"
        loading={methods.isLoading}
        dataSource={list}
        pagination={false}
        columns={[
          {
            title: '',
            width: 80,
            render: (_value, method) => (
              <OrderButtons items={list} item={method} onMove={(ids) => void run(() => api.put('/payment-methods/order', { ids }), { invalidate: KEYS })} />
            ),
          },
          { title: t('paymentMethods.name'), dataIndex: 'name' },
          { title: t('paymentMethods.type'), render: (_value, method) => <Tag color={TYPE_COLOURS[method.type]}>{t(`paymentTypes.${method.type}`)}</Tag> },
          { title: t('paymentMethods.currency'), render: (_value, method) => method.currencyCode ?? t('paymentMethods.anyCurrency') },
          { title: t('paymentMethods.account'), render: (_value, method) => method.accountName ?? t('paymentMethods.cashDrawer') },
          { title: t('paymentMethods.fee'), render: (_value, method) => (method.feeBasisPoints ? formatPercent(method.feeBasisPoints) : '—') },
          {
            title: t('common.active'),
            render: (_value, method) => (
              <Switch
                size="small"
                checked={method.active}
                disabled={method.type === 'cash'}
                aria-label={t('common.active')}
                onChange={(active) => void run(() => api.patch(`/payment-methods/${method.id}`, { active }), { invalidate: KEYS })}
              />
            ),
          },
          {
            title: '',
            align: 'right',
            render: (_value, method) => (
              <Space>
                <Button size="small" onClick={() => setEditing(method)}>
                  {t('common.edit')}
                </Button>
                {method.type !== 'cash' && (
                  <Popconfirm title={t('paymentMethods.removeConfirm', { name: method.name })} onConfirm={() => run(() => api.delete(`/payment-methods/${method.id}`), { invalidate: KEYS })}>
                    <Button size="small" danger>
                      {t('common.remove')}
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />
      {editing && <PaymentMethodDialog method={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

interface MethodValues {
  type: Exclude<PaymentType, 'cash'>;
  name: string;
  currencyCode: string;
  feeBasisPoints: number | null;
  accountId: number | 'new';
}

function PaymentMethodDialog({ method, onClose }: { method: PaymentMethodSummary | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<MethodValues>();
  const { busy, run } = useAction();
  const currencies = useCurrencies();
  const home = useHome();
  const accounts = useMoneyAccounts();
  const currency = Form.useWatch('currencyCode', form) ?? method?.currencyCode;
  const isCash = method?.type === 'cash';
  const accountOptions = [
    ...(method ? [] : [{ value: 'new' as const, label: t('paymentMethods.newAccount') }]),
    ...(accounts.data ?? [])
      .filter((account) => account.kind !== 'cash' && account.active && account.currencyCode === currency)
      .map((account) => ({ value: account.id, label: account.name })),
  ];

  function save(values: MethodValues) {
    const fee = values.feeBasisPoints ?? 0;
    const action = method
      ? () => api.patch(`/payment-methods/${method.id}`, isCash ? { name: values.name } : { name: values.name, feeBasisPoints: fee, accountId: values.accountId })
      : () => api.post('/payment-methods', { ...values, feeBasisPoints: fee, accountId: values.accountId === 'new' ? null : values.accountId });
    void run(action, { form, success: t('common.saved'), invalidate: KEYS, onDone: onClose });
  }

  return (
    <Modal
      open
      title={method ? t('paymentMethods.editTitle', { name: method.name }) : t('paymentMethods.addTitle')}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={t('common.save')}
      confirmLoading={busy}
    >
      <Form<MethodValues>
        name="paymentMethod"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={save}
        initialValues={
          method
            ? { type: method.type === 'cash' ? undefined : method.type, name: method.name, currencyCode: method.currencyCode ?? undefined, feeBasisPoints: method.feeBasisPoints, accountId: method.accountId ?? undefined }
            : { type: 'card', currencyCode: home.code, feeBasisPoints: null, accountId: 'new' }
        }
      >
        <Form.Item name="name" label={t('paymentMethods.name')} extra={t('paymentMethods.nameHelp')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={40} autoFocus />
        </Form.Item>
        {!isCash && (
          <>
            <Space align="start" wrap>
              <Form.Item name="type" label={t('paymentMethods.type')}>
                <Select
                  disabled={Boolean(method)}
                  style={{ width: 170 }}
                  options={(['card', 'bank', 'ewallet', 'other'] as const).map((type) => ({ value: type, label: t(`paymentTypes.${type}`) }))}
                />
              </Form.Item>
              <Form.Item name="currencyCode" label={t('paymentMethods.currency')} rules={[{ required: true, message: t('common.required') }]}>
                <Select
                  disabled={Boolean(method)}
                  style={{ width: 120 }}
                  options={(currencies.data ?? []).filter((c) => c.active).map((c) => ({ value: c.code, label: c.code }))}
                  onChange={() => form.setFieldValue('accountId', method ? undefined : 'new')}
                />
              </Form.Item>
              <Form.Item
                name="feeBasisPoints"
                label={t('paymentMethods.fee')}
                rules={[decimalRule({ required: '', invalid: t('common.percentInvalid') }, { optional: true, min: 0, max: 10_000 })]}
              >
                <PercentInput style={{ width: 110 }} placeholder="0" />
              </Form.Item>
            </Space>
            <Form.Item name="accountId" label={t('paymentMethods.account')} extra={t('paymentMethods.accountHelp')} rules={[{ required: true, message: t('common.required') }]}>
              <Select options={accountOptions} />
            </Form.Item>
          </>
        )}
        {isCash && <Typography.Paragraph type="secondary">{t('paymentMethods.cashHelp')}</Typography.Paragraph>}
      </Form>
    </Modal>
  );
}

// ---- Money accounts ----

export function MoneyAccountsPage() {
  const { t } = useTranslation();
  const accounts = useMoneyAccounts();
  const currencies = useCurrencies();
  const { run } = useAction();
  const [editing, setEditing] = useState<MoneyAccountSummary | 'new' | null>(null);
  const currencyOf = (code: string) => currencies.data?.find((c) => c.code === code) ?? { symbol: code, decimals: 2 };

  return (
    <>
      <PageHeader
        title={t('moneyAccounts.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>
            {t('moneyAccounts.add')}
          </Button>
        }
      >
        {t('moneyAccounts.intro')}
      </PageHeader>
      <Table<MoneyAccountSummary>
        rowKey="id"
        loading={accounts.isLoading}
        dataSource={accounts.data}
        pagination={false}
        columns={[
          { title: t('moneyAccounts.name'), dataIndex: 'name' },
          { title: t('moneyAccounts.kind'), render: (_value, account) => <Tag color={TYPE_COLOURS[account.kind]}>{t(`accountKinds.${account.kind}`)}</Tag> },
          { title: t('moneyAccounts.currency'), dataIndex: 'currencyCode' },
          {
            title: t('moneyAccounts.opening'),
            align: 'right',
            render: (_value, account) => (
              <Space direction="vertical" size={0} style={{ alignItems: 'flex-end' }}>
                <span>{formatMoney(account.openingBalance, currencyOf(account.currencyCode))}</span>
                {account.openingDate && <Typography.Text type="secondary">{account.openingDate}</Typography.Text>}
              </Space>
            ),
          },
          { title: t('moneyAccounts.balance'), align: 'right', render: (_value, account) => <strong>{formatMoney(account.balance, currencyOf(account.currencyCode))}</strong> },
          { title: t('moneyAccounts.methods'), render: (_value, account) => account.methods.join(', ') || '—' },
          {
            title: t('common.active'),
            render: (_value, account) => (
              <Switch
                size="small"
                checked={account.active}
                disabled={account.kind === 'cash'}
                aria-label={t('common.active')}
                onChange={(active) => void run(() => api.patch(`/money-accounts/${account.id}`, { active }), { invalidate: KEYS })}
              />
            ),
          },
          {
            title: '',
            align: 'right',
            render: (_value, account) => (
              <Space>
                <Button size="small" onClick={() => setEditing(account)}>
                  {t('common.edit')}
                </Button>
                {account.kind !== 'cash' && account.methods.length === 0 && (
                  <Popconfirm title={t('moneyAccounts.removeConfirm', { name: account.name })} onConfirm={() => run(() => api.delete(`/money-accounts/${account.id}`), { invalidate: KEYS })}>
                    <Button size="small" danger>
                      {t('common.remove')}
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />
      {editing && <MoneyAccountDialog account={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

interface AccountValues {
  name: string;
  kind: Exclude<PaymentType, 'cash'>;
  currencyCode: string;
  openingBalance: number | null;
  openingDate: Dayjs | null;
}

function MoneyAccountDialog({ account, onClose }: { account: MoneyAccountSummary | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<AccountValues>();
  const { busy, run } = useAction();
  const currencies = useCurrencies();
  const home = useHome();
  const code = Form.useWatch('currencyCode', form) ?? account?.currencyCode;
  const currency = currencies.data?.find((c) => c.code === code);

  function save(values: AccountValues) {
    const common = { name: values.name, openingBalance: values.openingBalance ?? 0, openingDate: values.openingDate ? values.openingDate.format('YYYY-MM-DD') : null };
    const action = account
      ? () => api.patch(`/money-accounts/${account.id}`, common)
      : () => api.post('/money-accounts', { ...common, kind: values.kind, currencyCode: values.currencyCode });
    void run(action, { form, success: t('common.saved'), invalidate: KEYS, onDone: onClose });
  }

  return (
    <Modal open title={account ? t('moneyAccounts.editTitle', { name: account.name }) : t('moneyAccounts.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form<AccountValues>
        name="moneyAccount"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={save}
        initialValues={
          account
            ? { name: account.name, openingBalance: account.openingBalance, openingDate: account.openingDate ? dayjs(account.openingDate) : null }
            : { kind: 'bank', currencyCode: home.code, openingBalance: null, openingDate: null }
        }
      >
        <Form.Item name="name" label={t('moneyAccounts.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={40} autoFocus />
        </Form.Item>
        {!account && (
          <Space align="start" wrap>
            <Form.Item name="kind" label={t('moneyAccounts.kind')}>
              <Select style={{ width: 170 }} options={(['bank', 'card', 'ewallet', 'other'] as const).map((kind) => ({ value: kind, label: t(`accountKinds.${kind}`) }))} />
            </Form.Item>
            <Form.Item name="currencyCode" label={t('moneyAccounts.currency')} rules={[{ required: true, message: t('common.required') }]}>
              <Select style={{ width: 120 }} options={(currencies.data ?? []).filter((c) => c.active).map((c) => ({ value: c.code, label: c.code }))} />
            </Form.Item>
          </Space>
        )}
        <Space align="start" wrap>
          <Form.Item
            name="openingBalance"
            label={t('moneyAccounts.opening')}
            rules={[decimalRule({ required: '', invalid: t('common.amountInvalid') }, { optional: true })]}
          >
            <MoneyInput currency={currency} style={{ width: 200 }} placeholder="0" />
          </Form.Item>
          <Form.Item name="openingDate" label={t('moneyAccounts.openingDate')}>
            <DatePicker />
          </Form.Item>
        </Space>
        <Typography.Paragraph type="secondary">{t('moneyAccounts.openingHelp')}</Typography.Paragraph>
      </Form>
    </Modal>
  );
}
