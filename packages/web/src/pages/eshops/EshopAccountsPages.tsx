/**
 * What e-shops owe us (FR-E6, FR-E7): balances, one e-shop's open orders and payments, recording a payment with any
 * bank charges, and the statement.
 */
import { FileExcelOutlined, PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, DatePicker, Form, Input, Modal, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { formatRate, toHome, type EshopAccount, type EshopBalance, type EshopOpenOrder, type EshopSettlementSummary, type EshopStatement } from '@sm/shared';
import { api } from '../../api';
import { MoneyInput, RateInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { ReverseButton } from '../../components/ReverseButton';
import { useCurrencies, useFormatIn, useHome, useMoney, useMoneyAccounts } from '../../data';
import { downloadXlsx } from '../../exporting';
import { useAction } from '../../notify';
import { SaleDrawer } from '../selling/SalesPage';

const KEYS = [['eshop-accounts'], ['money-accounts']];

export function EshopAccountsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const money = useMoney();
  const balances = useQuery({ queryKey: ['eshop-accounts', 'balances'], queryFn: () => api.get<EshopBalance[]>('/eshop-balances') });
  return (
    <>
      <PageHeader title={t('eshopAccounts.title')}>{t('eshopAccounts.intro')}</PageHeader>
      <Table<EshopBalance>
        rowKey="eshopId"
        size="small"
        style={{ maxWidth: 1000 }}
        loading={balances.isLoading}
        dataSource={balances.data}
        pagination={false}
        onRow={(row) => ({ onClick: () => navigate(`/eshop-accounts/${row.eshopId}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: t('eshopAccounts.eshop'), dataIndex: 'eshopName' },
          { title: t('eshopAccounts.owed'), align: 'right', render: (_value, row) => (row.owed < 0 ? <Typography.Text type="secondary">{t('eshopAccounts.weOweIt', { amount: money(-row.owed) })}</Typography.Text> : money(row.owed)) },
          { title: t('eshopAccounts.openOrders'), dataIndex: 'openOrders', align: 'right' },
          { title: t('eshopAccounts.oldestOpen'), render: (_value, row) => row.oldestOpenDate ?? '—' },
          { title: t('eshopAccounts.lastPayment'), render: (_value, row) => row.lastSettlementDate ?? '—' },
        ]}
      />
    </>
  );
}

export function EshopAccountPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const eshopId = Number(id);
  const navigate = useNavigate();
  const money = useMoney();
  const formatIn = useFormatIn();
  const account = useQuery({ queryKey: ['eshop-accounts', 'account', eshopId], queryFn: () => api.get<EshopAccount>(`/eshops/${eshopId}/account`) });
  const data = account.data;
  const [paying, setPaying] = useState(false);
  const [order, setOrder] = useState<number | null>(null);
  return (
    <>
      <Button type="text" onClick={() => navigate('/eshop-accounts')} style={{ paddingLeft: 0 }}>
        ← {t('eshopAccounts.title')}
      </Button>
      <PageHeader
        title={data?.balance.eshopName ?? ''}
        extra={
          <Button type="primary" onClick={() => setPaying(true)} disabled={!data}>
            {t('eshopAccounts.record')}
          </Button>
        }
      />
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1200 }}>
        {data && (
          <Space size="large" wrap>
            <Statistic title={data.balance.owed < 0 ? t('eshopAccounts.weOwe') : t('eshopAccounts.owed')} value={money(Math.abs(data.balance.owed))} />
            <Statistic title={t('eshopAccounts.openOrders')} value={data.balance.openOrders} />
            <Statistic title={t('eshopAccounts.lastPayment')} value={data.balance.lastSettlementDate ?? '—'} />
          </Space>
        )}
        <Card title={t('eshopAccounts.openOrdersTitle')}>
          <Typography.Paragraph type="secondary">{t('eshopAccounts.openHelp')}</Typography.Paragraph>
          <Table<EshopOpenOrder>
            rowKey="saleId"
            size="small"
            pagination={false}
            dataSource={data?.openOrders}
            locale={{ emptyText: t('eshopAccounts.allPaid') }}
            onRow={(row) => ({ onClick: () => setOrder(row.saleId), style: { cursor: 'pointer' } })}
            columns={[
              { title: t('eshopAccounts.order'), render: (_value, row) => `${row.saleNumber}${row.orderNo ? ` · ${row.orderNo}` : ''}` },
              { title: t('consignment.date'), dataIndex: 'date' },
              { title: t('sales.total'), align: 'right', render: (_value, row) => money(row.total) },
              { title: t('eshopAccounts.commission'), align: 'right', render: (_value, row) => money(row.commission) },
              { title: t('eshopAccounts.due'), align: 'right', render: (_value, row) => money(row.due) },
              { title: t('eshopAccounts.left'), align: 'right', render: (_value, row) => <strong>{money(row.left)}</strong> },
            ]}
          />
        </Card>
        <Card title={t('eshopAccounts.payments')}>
          <Table<EshopSettlementSummary>
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data?.settlements}
            locale={{ emptyText: t('eshopAccounts.noPayments') }}
            columns={[
              { title: t('consignment.number'), dataIndex: 'number' },
              { title: t('consignment.date'), dataIndex: 'date' },
              { title: t('eshopAccounts.into'), render: (_value, row) => row.accountName ?? '—' },
              { title: t('consignment.reference'), render: (_value, row) => row.reference ?? '—' },
              { title: t('eshopAccounts.amount'), align: 'right', render: (_value, row) => (row.amount ? formatIn(row.amount, row.currencyCode) : '—') },
              { title: t('eshopAccounts.inHome'), align: 'right', render: (_value, row) => money(row.homeAmount) },
              { title: t('eshopAccounts.difference'), render: (_value, row) => (row.difference ? `${money(row.difference)} · ${row.differenceReason}` : '—') },
              {
                title: '',
                align: 'right',
                render: (_value, row) =>
                  row.reversedAt ? (
                    <Tag>{t('purchases.reversed')}</Tag>
                  ) : (
                    <ReverseButton what={row.number} blockedBecause={null} onReverse={(reason) => api.post(`/eshop-settlements/${row.id}/reverse`, { reason }).then(() => account.refetch())} />
                  ),
              },
            ]}
          />
        </Card>
        <StatementCard eshopId={eshopId} />
      </Space>
      {paying && data && <SettleDialog eshopId={eshopId} balance={data.balance} onClose={() => setPaying(false)} />}
      {order !== null && <SaleDrawer id={order} onClose={() => setOrder(null)} />}
    </>
  );
}

interface SettleValues {
  date: Dayjs;
  accountId: number;
  amount: number | null;
  rate: number | null;
  difference: number | null;
  differenceReason?: string;
  reference?: string;
  note?: string;
}

function SettleDialog({ eshopId, balance, onClose }: { eshopId: number; balance: EshopBalance; onClose: () => void }) {
  const { t } = useTranslation();
  const home = useHome();
  const money = useMoney();
  const accounts = useMoneyAccounts();
  const currencies = useCurrencies();
  const { busy, run } = useAction();
  const [form] = Form.useForm<SettleValues>();
  const accountId = Form.useWatch('accountId', form);
  const amount = Form.useWatch('amount', form);
  const rate = Form.useWatch('rate', form);
  const difference = Form.useWatch('difference', form);
  const usable = (accounts.data ?? []).filter((account) => account.active);
  const chosen = usable.find((account) => account.id === accountId);
  const currency = currencies.data?.find((item) => item.code === (chosen?.currencyCode ?? home.code));
  const foreign = Boolean(chosen && chosen.currencyCode !== home.code);
  const effectiveRate = foreign ? (rate ?? currency?.rate ?? null) : null;
  const received = amount && !Number.isNaN(amount) ? (foreign ? (currency && effectiveRate ? toHome(amount, currency.decimals, effectiveRate, home.decimals) : 0) : amount) : 0;
  const left = balance.owed - received - (difference && !Number.isNaN(difference) ? difference : 0);
  // The bank account in the e-shop's currency is the usual place it pays into; set once the accounts arrive.
  useEffect(() => {
    if (form.getFieldValue('accountId')) return;
    const all = (accounts.data ?? []).filter((account) => account.active);
    const bank = all.find((account) => account.kind === 'bank' && account.currencyCode === balance.currencyCode) ?? all.find((account) => account.currencyCode === balance.currencyCode);
    if (bank) form.setFieldValue('accountId', bank.id);
  }, [accounts.data, balance.currencyCode, form]);
  return (
    <Modal open width={620} title={t('eshopAccounts.settleTitle', { name: balance.eshopName })} okText={t('eshopAccounts.record')} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Typography.Paragraph>{t('eshopAccounts.owesNow', { amount: money(balance.owed) })}</Typography.Paragraph>
      <Form<SettleValues>
        name="eshopSettlement"
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{ date: dayjs(), amount: null, rate: null, difference: null }}
        onFinish={(values) =>
          run(
            () =>
              api.post('/eshop-settlements', {
                eshopId,
                date: values.date.format('YYYY-MM-DD'),
                accountId: values.amount ? values.accountId : null,
                amount: values.amount ?? 0,
                rate: foreign ? values.rate : null,
                difference: values.difference ?? 0,
                differenceReason: values.differenceReason || null,
                reference: values.reference || null,
                note: values.note || null,
              }),
            { form, success: t('eshopAccounts.recorded'), invalidate: KEYS, onDone: onClose },
          )
        }
      >
        <Space align="start" wrap>
          <Form.Item name="date" label={t('consignment.date')} rules={[{ required: true }]}>
            <DatePicker allowClear={false} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
          </Form.Item>
          <Form.Item name="accountId" label={t('eshopAccounts.into')}>
            <Select style={{ width: 220 }} options={usable.map((account) => ({ value: account.id, label: `${account.name} · ${account.currencyCode}` }))} />
          </Form.Item>
          <Form.Item name="amount" label={t('eshopAccounts.amount')}>
            <MoneyInput currency={currency} style={{ width: 160 }} />
          </Form.Item>
          {foreign && (
            <Form.Item name="rate" label={t('purchases.rate', { code: chosen!.currencyCode, home: home.code })}>
              <RateInput style={{ width: 140 }} placeholder={currency?.rate ? formatRate(currency.rate) : t('purchases.noRate')} />
            </Form.Item>
          )}
        </Space>
        <Space align="start" wrap>
          <Form.Item name="difference" label={t('eshopAccounts.difference')} extra={t('eshopAccounts.differenceHelp')}>
            <MoneyInput style={{ width: 160 }} />
          </Form.Item>
          <Form.Item name="differenceReason" label={t('eshopAccounts.differenceReason')}>
            <Input maxLength={200} style={{ width: 260 }} placeholder={t('eshopAccounts.differenceHint')} />
          </Form.Item>
        </Space>
        <Form.Item name="reference" label={t('consignment.reference')}>
          <Input maxLength={60} />
        </Form.Item>
        <Typography.Text strong>{left <= 0 ? t('eshopAccounts.settlesAll') : t('eshopAccounts.leftAfter', { amount: money(left) })}</Typography.Text>
      </Form>
    </Modal>
  );
}

function StatementCard({ eshopId }: { eshopId: number }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs().startOf('month').subtract(2, 'month'), dayjs()]);
  const params = new URLSearchParams();
  if (range) {
    params.set('from', range[0].format('YYYY-MM-DD'));
    params.set('to', range[1].format('YYYY-MM-DD'));
  }
  const statement = useQuery({ queryKey: ['eshop-accounts', 'statement', eshopId, params.toString()], queryFn: () => api.get<EshopStatement>(`/eshops/${eshopId}/statement?${params}`) });
  const data = statement.data;
  const home = useHome();
  const amount = (value: number | null) => (value ? money(value) : '');
  const exportExcel = () => {
    if (!data) return;
    const units = (value: number | null) => (value === null || value === 0 ? null : value / 10 ** home.decimals);
    downloadXlsx(`${data.eshopName} ${data.from ?? ''} ${data.to ?? ''}`.trim(), [
      {
        title: t('eshopAccounts.statement'),
        headings: [t('consignment.date'), t('consignment.what'), t('consignment.document'), t('supplierAccount.description'), t('sales.total'), t('eshopAccounts.commission'), t('supplierAccount.increase'), t('supplierAccount.decrease'), t('supplierAccount.balance')],
        formats: ['text', 'text', 'text', 'text', 'money', 'money', 'money', 'money', 'money'],
        rows: [
          [null, t('supplierAccount.opening'), null, null, null, null, null, null, data.opening / 10 ** home.decimals],
          ...data.rows.map((row) => [row.date, t(`eshopAccounts.kinds.${row.kind}`), `${row.number}${row.orderNo ? ` · ${row.orderNo}` : ''}`, row.description, units(row.total), units(row.commission), units(row.increase), units(row.decrease), row.balance / 10 ** home.decimals]),
          [null, t('eshopAccounts.closing'), null, null, null, null, null, null, data.closing / 10 ** home.decimals],
        ],
      },
    ]);
  };
  return (
    <Card
      className="printable"
      title={t('eshopAccounts.statement')}
      extra={
        <Space wrap className="no-print">
          <DatePicker.RangePicker value={range} onChange={(value) => setRange(value as [Dayjs, Dayjs] | null)} />
          <Button icon={<FileExcelOutlined />} disabled={!data} onClick={exportExcel}>
            {t('reports.excel')}
          </Button>
          <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
            {t('supplierAccount.print')}
          </Button>
        </Space>
      }
    >
      {data && (
        <>
          <Typography.Paragraph>
            <strong>{data.eshopName}</strong> · {data.from ?? '…'} – {data.to ?? '…'}
          </Typography.Paragraph>
          <Space size="large" wrap style={{ marginBottom: 16 }}>
            <Statistic title={t('eshopAccounts.totals.orders')} value={money(data.totals.orders)} />
            <Statistic title={t('eshopAccounts.totals.commission')} value={money(data.totals.commission)} />
            <Statistic title={t('eshopAccounts.totals.returns')} value={money(data.totals.returns)} />
            {data.totals.fees > 0 && <Statistic title={t('eshopAccounts.totals.fees')} value={money(data.totals.fees)} />}
            <Statistic title={t('eshopAccounts.totals.settled')} value={money(data.totals.settled)} />
          </Space>
          <Table
            rowKey={(row) => `${row.kind}-${row.number}-${row.balance}`}
            size="small"
            pagination={false}
            dataSource={data.rows}
            columns={[
              { title: t('consignment.date'), dataIndex: 'date' },
              { title: t('consignment.what'), render: (_value, row) => t(`eshopAccounts.kinds.${row.kind}`) },
              { title: t('consignment.document'), render: (_value, row) => `${row.number}${row.orderNo ? ` · ${row.orderNo}` : ''}` },
              { title: t('supplierAccount.description'), render: (_value, row) => row.description ?? '' },
              { title: t('sales.total'), align: 'right', render: (_value, row) => amount(row.total) },
              { title: t('eshopAccounts.commission'), align: 'right', render: (_value, row) => amount(row.commission) },
              { title: t('supplierAccount.increase'), align: 'right', render: (_value, row) => amount(row.increase) },
              { title: t('supplierAccount.decrease'), align: 'right', render: (_value, row) => amount(row.decrease) },
              { title: t('supplierAccount.balance'), align: 'right', render: (_value, row) => money(row.balance) },
            ]}
            summary={() => (
              <>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={8}>
                    {t('supplierAccount.opening')}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    {money(data.opening)}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={8}>
                    <strong>{t('eshopAccounts.closing')}</strong>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    <strong>{money(data.closing)}</strong>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              </>
            )}
          />
        </>
      )}
    </Card>
  );
}
