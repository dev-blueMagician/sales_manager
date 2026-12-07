/** One supplier's account (FR-P3, FR-P5): what we owe in each currency, open purchases, credits and the statement. */
import { FileExcelOutlined, PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Col, DatePicker, Empty, Row, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { PurchaseSummary, StatementRow, SupplierAccount, SupplierStatement, SupplierSummary } from '@sm/shared';
import { api } from '../../api';
import { PageHeader } from '../../components/PageHeader';
import { useCurrencies, useFormatIn } from '../../data';
import { downloadXlsx } from '../../exporting';
import { PayDialog } from './PaymentsPages';
import { PurchaseStatus } from './PurchasesPages';

export function SupplierAccountPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const supplierId = Number(id);
  const navigate = useNavigate();
  const formatIn = useFormatIn();
  const [paying, setPaying] = useState(false);
  const supplier = useQuery({ queryKey: ['suppliers', supplierId], queryFn: () => api.get<SupplierSummary>(`/suppliers/${supplierId}`) });
  const account = useQuery({ queryKey: ['payables', 'account', supplierId], queryFn: () => api.get<SupplierAccount>(`/suppliers/${supplierId}/account`) });
  const data = account.data;
  return (
    <>
      <Button type="text" onClick={() => navigate('/suppliers')} style={{ paddingLeft: 0 }}>
        ← {t('suppliers.title')}
      </Button>
      <PageHeader
        title={supplier.data?.name ?? ''}
        extra={
          <>
            {supplier.data?.consignsToUs && <Button onClick={() => navigate(`/consignment/consignors/${supplierId}`)}>{t('consignment.consignorAccount')}</Button>}
            {supplier.data?.sellsToUs && <Button onClick={() => navigate(`/purchases/new?supplier=${supplierId}`)}>{t('purchases.add')}</Button>}
            <Button onClick={() => navigate('/supplier-returns/new')}>{t('returns.returnGoods')}</Button>
            <Button type="primary" onClick={() => setPaying(true)}>
              {t('payments.pay')}
            </Button>
          </>
        }
      >
        {[supplier.data?.contactPerson, supplier.data?.phone, supplier.data?.email].filter(Boolean).join(' · ')}
      </PageHeader>
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1200 }}>
        {data && data.balances.length === 0 && <Empty description={t('supplierAccount.nothing')} />}
        <Row gutter={[16, 16]}>
          {data?.balances.map((balance) => (
            <Col key={balance.currencyCode} xs={24} md={12} lg={8}>
              <Card size="small" title={balance.currencyCode}>
                <Space size="large" wrap>
                  <Statistic title={balance.owed < 0 ? t('supplierAccount.theyOwe') : t('supplierAccount.weOwe')} value={formatIn(Math.abs(balance.owed), balance.currencyCode)} />
                  <Statistic title={t('supplierAccount.overdue')} value={formatIn(balance.overdue, balance.currencyCode)} valueStyle={balance.overdue > 0 ? { color: 'var(--sm-error)' } : undefined} />
                  <Statistic title={t('supplierAccount.dueSoon')} value={formatIn(balance.dueSoon, balance.currencyCode)} />
                  {balance.credit > 0 && <Statistic title={t('supplierAccount.credit')} value={formatIn(balance.credit, balance.currencyCode)} />}
                </Space>
              </Card>
            </Col>
          ))}
        </Row>
        <Card title={t('supplierAccount.openPurchases')}>
          <Table<PurchaseSummary>
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data?.openPurchases}
            locale={{ emptyText: t('supplierAccount.allPaid') }}
            columns={[
              { title: t('purchases.number'), render: (_value, p) => <Link to={`/purchases/${p.id}`}>{p.number}</Link> },
              { title: t('purchases.date'), dataIndex: 'date' },
              { title: t('purchases.invoice'), render: (_value, p) => p.invoiceNo ?? '—' },
              { title: t('purchases.due'), dataIndex: 'dueDate' },
              { title: t('purchases.total'), align: 'right', render: (_value, p) => formatIn(p.total, p.currencyCode) },
              { title: t('purchases.open'), align: 'right', render: (_value, p) => formatIn(p.open, p.currencyCode) },
              { title: '', render: (_value, p) => <PurchaseStatus purchase={p} /> },
            ]}
          />
        </Card>
        {data && data.credits.length > 0 && (
          <Card title={t('supplierAccount.credits')}>
            <Table
              rowKey={(credit) => `${credit.kind}${credit.id}`}
              size="small"
              pagination={false}
              dataSource={data.credits}
              columns={[
                { title: t('supplierAccount.document'), render: (_value, credit) => <Space>{credit.number}<Tag>{t(`payments.kinds.${credit.kind}`)}</Tag></Space> },
                { title: t('purchases.date'), dataIndex: 'date' },
                { title: t('payments.unallocated'), align: 'right', render: (_value, credit) => formatIn(credit.unallocated, credit.currencyCode) },
              ]}
            />
          </Card>
        )}
        <StatementCard supplierId={supplierId} currencies={[...new Set([...(data?.balances.map((b) => b.currencyCode) ?? []), supplier.data?.currencyCode].filter((c): c is string => Boolean(c)))]} />
      </Space>
      {paying && <PayDialog supplierId={supplierId} onClose={() => setPaying(false)} />}
    </>
  );
}

function StatementCard({ supplierId, currencies }: { supplierId: number; currencies: string[] }) {
  const { t } = useTranslation();
  const formatIn = useFormatIn();
  const [currency, setCurrency] = useState<string>();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs().startOf('month').subtract(2, 'month'), dayjs()]);
  useEffect(() => {
    if (!currency && currencies[0]) setCurrency(currencies[0]);
  }, [currency, currencies]);
  const params = new URLSearchParams({ currency: currency ?? '' });
  if (range) {
    params.set('from', range[0].format('YYYY-MM-DD'));
    params.set('to', range[1].format('YYYY-MM-DD'));
  }
  const statement = useQuery({
    queryKey: ['payables', 'statement', supplierId, params.toString()],
    queryFn: () => api.get<SupplierStatement>(`/suppliers/${supplierId}/statement?${params}`),
    enabled: Boolean(currency),
  });
  const data = statement.data;
  const currencyList = useCurrencies();
  const amount = (value: number) => (value ? formatIn(value, data!.currencyCode) : '');
  const exportExcel = () => {
    if (!data) return;
    const units = (value: number) => value / 10 ** (currencyList.data?.find((c) => c.code === data.currencyCode)?.decimals ?? 2);
    downloadXlsx(`${data.supplierName} ${data.from ?? ''} ${data.to ?? ''}`.trim(), [
      {
        title: t('supplierAccount.statement'),
        headings: [t('purchases.date'), t('supplierAccount.document'), t('supplierAccount.description'), t('supplierAccount.increase'), t('supplierAccount.decrease'), t('supplierAccount.balance')],
        formats: ['text', 'text', 'text', 'money', 'money', 'money'],
        rows: [
          [null, t('supplierAccount.opening'), null, null, null, units(data.opening)],
          ...data.rows.map((row) => [row.date, `${t(`statement.${row.kind}`)} ${row.number}`, row.description, row.increase ? units(row.increase) : null, row.decrease ? units(row.decrease) : null, units(row.balance)]),
          [null, t('supplierAccount.closing'), null, null, null, units(data.closing)],
        ],
      },
    ]);
  };
  return (
    <Card
      className="printable"
      title={t('supplierAccount.statement')}
      extra={
        <Space wrap className="no-print">
          <Select style={{ width: 100 }} value={currency} onChange={setCurrency} options={currencies.map((code) => ({ value: code, label: code }))} aria-label={t('purchases.currency')} />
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
            <strong>{data.supplierName}</strong> · {data.currencyCode} · {data.from ?? '…'} – {data.to ?? '…'}
          </Typography.Paragraph>
          <Table<StatementRow>
            rowKey={(row) => `${row.number}-${row.kind}`}
            size="small"
            pagination={false}
            dataSource={data.rows}
            columns={[
              { title: t('purchases.date'), dataIndex: 'date' },
              { title: t('supplierAccount.document'), render: (_value, row) => `${t(`statement.${row.kind}`)} ${row.number}` },
              { title: t('supplierAccount.description'), render: (_value, row) => row.description ?? '' },
              { title: t('supplierAccount.increase'), align: 'right', render: (_value, row) => amount(row.increase) },
              { title: t('supplierAccount.decrease'), align: 'right', render: (_value, row) => amount(row.decrease) },
              { title: t('supplierAccount.balance'), align: 'right', render: (_value, row) => formatIn(row.balance, data.currencyCode) },
            ]}
            summary={() => (
              <>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}>
                    {t('supplierAccount.opening')}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    {formatIn(data.opening, data.currencyCode)}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}>
                    <strong>{t('supplierAccount.closing')}</strong>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    <strong>{formatIn(data.closing, data.currencyCode)}</strong>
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
