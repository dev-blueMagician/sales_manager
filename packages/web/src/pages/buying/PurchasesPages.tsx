/** Purchases (FR-P2, FR-P6): the list, a new purchase (goods received, on credit or partly paid), and one purchase. */
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Empty,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { convertCurrency, formatRate, fromHome, toHome, type ProductDetail, type PurchaseDetail, type PurchaseListResponse, type PurchaseSummary, type VariantHit } from '@sm/shared';
import { api } from '../../api';
import { MoneyInput, RateInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { ReverseButton } from '../../components/ReverseButton';
import { VariantPicker } from '../../components/VariantPicker';
import { useCurrencies, useFormatIn, useHome, useMoney, useMoneyAccounts, useSuppliers, variantLabel } from '../../data';
import { useAction } from '../../notify';
import { NewProductDialog } from '../ProductPage';
import { AllocationsTable, PayDialog } from './PaymentsPages';

export const BUYING_KEYS = [['purchases'], ['payables'], ['stock'], ['products'], ['money-accounts']];

export function PurchaseStatus({ purchase }: { purchase: PurchaseSummary }) {
  const { t } = useTranslation();
  if (purchase.reversed) return <Tag>{t('purchases.reversed')}</Tag>;
  if (purchase.open === 0) return <Tag color="green">{t('purchases.paid')}</Tag>;
  const overdue = purchase.dueDate < dayjs().format('YYYY-MM-DD');
  return <Tag color={overdue ? 'red' : purchase.open < purchase.total ? 'gold' : 'orange'}>{overdue ? t('purchases.overdue') : purchase.open < purchase.total ? t('purchases.partlyPaid') : t('purchases.unpaid')}</Tag>;
}

export function PurchasesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const formatIn = useFormatIn();
  const suppliers = useSuppliers();
  const [supplierId, setSupplierId] = useState<number>();
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (supplierId) params.set('supplierId', String(supplierId));
  const purchases = useQuery({ queryKey: ['purchases', 'list', params.toString()], queryFn: () => api.get<PurchaseListResponse>(`/purchases?${params}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader
        title={t('purchases.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/purchases/new')}>
            {t('purchases.add')}
          </Button>
        }
      >
        {t('purchases.intro')}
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
        options={(suppliers.data ?? []).filter((s) => s.sellsToUs).map((s) => ({ value: s.id, label: s.name }))}
      />
      <Table<PurchaseSummary>
        rowKey="id"
        size="small"
        loading={purchases.isLoading}
        dataSource={purchases.data?.purchases}
        onRow={(purchase) => ({ onClick: () => navigate(`/purchases/${purchase.id}`), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: 50, total: purchases.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('purchases.number'), dataIndex: 'number' },
          { title: t('purchases.date'), dataIndex: 'date' },
          { title: t('purchases.supplier'), dataIndex: 'supplierName' },
          { title: t('purchases.invoice'), render: (_value, p) => p.invoiceNo ?? '—' },
          { title: t('stock.items'), dataIndex: 'quantity', align: 'right' },
          { title: t('purchases.total'), align: 'right', render: (_value, p) => formatIn(p.total, p.currencyCode) },
          { title: t('purchases.open'), align: 'right', render: (_value, p) => (p.open ? formatIn(p.open, p.currencyCode) : '—') },
          { title: t('purchases.due'), dataIndex: 'dueDate' },
          { title: '', render: (_value, p) => <PurchaseStatus purchase={p} /> },
        ]}
      />
    </>
  );
}

// ---- A new purchase ----

/** Money paid at once from one account, in its currency; `settles` is what it pays off when that isn't the purchase's. */
interface PayLine {
  key: string;
  accountId: number | undefined;
  amount: number | null;
  settles: number | null;
  reference: string;
}

interface Line {
  key: string;
  variantId: number;
  label: string;
  sku: string;
  quantity: number;
  unitCost: number | null;
}

export function NewPurchasePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const home = useHome();
  const currencies = useCurrencies();
  const suppliers = useSuppliers();
  const accounts = useMoneyAccounts();
  const formatIn = useFormatIn();
  const { busy, run } = useAction();
  const [supplierId, setSupplierId] = useState<number | undefined>(query.get('supplier') ? Number(query.get('supplier')) : undefined);
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [invoiceNo, setInvoiceNo] = useState('');
  const [currencyCode, setCurrencyCode] = useState<string>();
  const [rate, setRate] = useState<number | null>(null);
  const [discount, setDiscount] = useState<number | null>(null);
  const [extraCosts, setExtraCosts] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [payments, setPayments] = useState<PayLine[]>([]);
  const [newProduct, setNewProduct] = useState(false);

  const supplier = suppliers.data?.find((item) => item.id === supplierId);
  const code = currencyCode ?? supplier?.currencyCode ?? home.code;
  const currency = currencies.data?.find((item) => item.code === code);
  const isHome = code === home.code;
  const effectiveRate = isHome ? null : (rate ?? currency?.rate ?? null);
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * (line.unitCost ?? 0), 0);
  const total = subtotal - (discount ?? 0) + (extraCosts ?? 0);
  const totalHome = currency && effectiveRate ? toHome(total, currency.decimals, effectiveRate, home.decimals) : null;
  const payAccounts = (accounts.data ?? []).filter((account) => account.active);
  const currencyOf = (accountId: number | undefined) => currencies.data?.find((item) => item.code === payAccounts.find((account) => account.id === accountId)?.currencyCode);
  /** What a payment pays off, in the purchase's currency: itself, what was agreed, or its amount at the rates (null: no rate). */
  const paysOff = (payment: PayLine): number | null => {
    const from = currencyOf(payment.accountId);
    if (!from || payment.amount === null || Number.isNaN(payment.amount)) return null;
    if (from.code === code) return payment.amount;
    if (payment.settles !== null && !Number.isNaN(payment.settles)) return payment.settles;
    const purchaseRate = isHome ? currency?.rate : effectiveRate;
    if (!currency || !from.rate || !purchaseRate) return null;
    return convertCurrency(payment.amount, { decimals: from.decimals, rate: from.rate }, { decimals: currency.decimals, rate: purchaseRate });
  };
  const paidNow = payments.reduce((sum, payment) => sum + (paysOff(payment) ?? 0), 0);
  const unconverted = payments.some((payment) => payment.accountId !== undefined && payment.amount !== null && paysOff(payment) === null);
  const invalid =
    lines.some((line) => !line.quantity || line.unitCost === null || Number.isNaN(line.unitCost)) ||
    [discount, extraCosts].some((value) => value !== null && Number.isNaN(value)) ||
    payments.some((payment) => payment.accountId === undefined || !payment.amount || Number.isNaN(payment.amount) || (payment.settles !== null && Number.isNaN(payment.settles))) ||
    unconverted;

  /** A payment of what is still owed, from the usual account: the bank in the purchase's currency, else any in it. */
  const addPayment = () => {
    const usual =
      payAccounts.find((account) => account.kind === 'bank' && account.currencyCode === code) ?? payAccounts.find((account) => account.currencyCode === code) ?? payAccounts[0];
    const left = total - paidNow;
    setPayments((all) => [...all, { key: `pay-${Date.now()}-${all.length}`, accountId: usual?.id, amount: usual?.currencyCode === code && left > 0 ? left : null, settles: null, reference: '' }]);
  };
  const updatePayment = (key: string, change: Partial<PayLine>) => setPayments((all) => all.map((payment) => (payment.key === key ? { ...payment, ...change } : payment)));

  /** A suggested cost in the purchase's currency: the item's cost now, converted. */
  const suggestCost = (homeCost: number | undefined): number | null => {
    if (homeCost === undefined) return null;
    if (isHome || !currency || !effectiveRate) return isHome ? homeCost : null;
    return fromHome(homeCost, home.decimals, effectiveRate, currency.decimals);
  };
  const addLine = (variantId: number, label: string, sku: string, homeCost: number | undefined) =>
    setLines((all) => {
      const existing = all.find((line) => line.variantId === variantId);
      if (existing) return all.map((line) => (line === existing ? { ...line, quantity: line.quantity + 1 } : line));
      return [...all, { key: `${variantId}-${all.length}`, variantId, label, sku, quantity: 1, unitCost: suggestCost(homeCost) }];
    });
  const update = (key: string, change: Partial<Line>) => setLines((all) => all.map((line) => (line.key === key ? { ...line, ...change } : line)));

  const post = () =>
    run(
      async () => {
        const created = await api.post<{ id: number }>('/purchases', {
          supplierId,
          date: date.format('YYYY-MM-DD'),
          invoiceNo: invoiceNo || null,
          currencyCode: code,
          rate: isHome ? null : rate,
          discount: discount ?? 0,
          extraCosts: extraCosts ?? 0,
          note: note || null,
          lines: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity, unitCost: line.unitCost })),
          payments: payments.map((payment) => ({
            accountId: payment.accountId,
            amount: payment.amount,
            settles: currencyOf(payment.accountId)?.code !== code ? payment.settles : null,
            reference: payment.reference || null,
          })),
        });
        navigate(`/purchases/${created.id}`, { replace: true });
      },
      { success: t('purchases.posted'), invalidate: BUYING_KEYS },
    );

  return (
    <>
      <PageHeader title={t('purchases.addTitle')}>{t('purchases.addIntro')}</PageHeader>
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1200 }}>
        <Card>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Typography.Text strong>{t('purchases.supplier')}</Typography.Text>
              <Select
                showSearch
                optionFilterProp="label"
                style={{ width: '100%' }}
                value={supplierId}
                aria-label={t('purchases.supplier')}
                onChange={(value: number) => {
                  setSupplierId(value);
                  setCurrencyCode(undefined);
                }}
                options={(suppliers.data ?? []).filter((s) => s.sellsToUs && s.active).map((s) => ({ value: s.id, label: s.name }))}
              />
            </Col>
            <Col xs={12} md={4}>
              <Typography.Text strong>{t('purchases.date')}</Typography.Text>
              <DatePicker style={{ width: '100%' }} value={date} allowClear={false} onChange={(value) => value && setDate(value)} disabledDate={(day) => day.isAfter(dayjs(), 'day')} aria-label={t('purchases.date')} />
            </Col>
            <Col xs={12} md={4}>
              <Typography.Text strong>{t('purchases.invoice')}</Typography.Text>
              <Input value={invoiceNo} maxLength={40} onChange={(event) => setInvoiceNo(event.target.value)} aria-label={t('purchases.invoice')} />
            </Col>
            <Col xs={12} md={3}>
              <Typography.Text strong>{t('purchases.currency')}</Typography.Text>
              <Select
                style={{ width: '100%' }}
                value={code}
                aria-label={t('purchases.currency')}
                onChange={(value: string) => {
                  setCurrencyCode(value);
                  setRate(null);
                  setPayments((all) => all.map((payment) => ({ ...payment, settles: null })));
                }}
                options={(currencies.data ?? []).filter((c) => c.active).map((c) => ({ value: c.code, label: c.code }))}
              />
            </Col>
            {!isHome && (
              <Col xs={12} md={5}>
                <Typography.Text strong>{t('purchases.rate', { code, home: home.code })}</Typography.Text>
                <RateInput value={rate} onChange={setRate} placeholder={currency?.rate ? formatRate(currency.rate) : t('purchases.noRate')} aria-label={t('purchases.rate', { code, home: home.code })} />
              </Col>
            )}
          </Row>
          {supplier && <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>{t('purchases.terms', { count: supplier.paymentTermsDays, date: date.add(supplier.paymentTermsDays, 'day').format('YYYY-MM-DD') })}</Typography.Paragraph>}
        </Card>

        <Card
          title={t('purchases.lines')}
          extra={
            <Button icon={<PlusOutlined />} onClick={() => setNewProduct(true)}>
              {t('purchases.newProduct')}
            </Button>
          }
        >
          <VariantPicker ownOnly autoFocus onPick={(hit: VariantHit) => addLine(hit.variantId, variantLabel(hit), hit.sku, hit.unitCost)} />
          <Table<Line>
            style={{ marginTop: 12 }}
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={lines}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('purchases.noLines')} /> }}
            columns={[
              { title: t('stock.item'), render: (_value, line) => `${line.sku} · ${line.label}` },
              {
                title: t('purchases.quantity'),
                width: 110,
                render: (_value, line) => <InputNumber min={1} max={100000} precision={0} value={line.quantity} onChange={(value) => update(line.key, { quantity: value ?? 0 })} aria-label={t('purchases.quantity')} />,
              },
              {
                title: t('purchases.unitCost'),
                width: 170,
                render: (_value, line) => <MoneyInput currency={currency} value={line.unitCost} onChange={(value) => update(line.key, { unitCost: value })} aria-label={t('purchases.unitCost')} />,
              },
              { title: t('purchases.lineTotal'), align: 'right', render: (_value, line) => formatIn(line.quantity * (line.unitCost ?? 0), code) },
              { title: '', width: 50, render: (_value, line) => <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
            ]}
          />
        </Card>

        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Card title={t('purchases.totals')}>
              <Space direction="vertical" style={{ width: '100%' }}>
                <Space wrap>
                  <span style={{ width: 160, display: 'inline-block' }}>{t('purchases.discount')}</span>
                  <MoneyInput currency={currency} value={discount} onChange={setDiscount} style={{ width: 170 }} placeholder="0" aria-label={t('purchases.discount')} />
                </Space>
                <Space wrap>
                  <span style={{ width: 160, display: 'inline-block' }}>{t('purchases.extraCosts')}</span>
                  <MoneyInput currency={currency} value={extraCosts} onChange={setExtraCosts} style={{ width: 170 }} placeholder="0" aria-label={t('purchases.extraCosts')} />
                </Space>
                <Typography.Text type="secondary">{t('purchases.extraHelp')}</Typography.Text>
                <Space size="large" wrap>
                  <Statistic title={t('purchases.subtotal')} value={formatIn(subtotal, code)} />
                  <Statistic title={t('purchases.total')} value={formatIn(total, code)} />
                  {!isHome && totalHome !== null && <Statistic title={t('purchases.totalHome')} value={formatIn(totalHome, home.code)} />}
                </Space>
                <Input.TextArea placeholder={t('purchases.note')} value={note} maxLength={1000} autoSize={{ minRows: 1, maxRows: 3 }} onChange={(event) => setNote(event.target.value)} />
              </Space>
            </Card>
          </Col>
          <Col xs={24} md={12}>
            <Card
              title={t('purchases.payment')}
              extra={
                <Button icon={<PlusOutlined />} onClick={addPayment}>
                  {t('purchases.addPayment')}
                </Button>
              }
            >
              <Space direction="vertical" style={{ width: '100%' }}>
                {payments.length === 0 && <Typography.Text type="secondary">{t('purchases.onCredit')}</Typography.Text>}
                {payments.length > 0 && <Typography.Text type="secondary">{t('purchases.paymentsHelp')}</Typography.Text>}
                {payments.map((payment, index) => {
                  const from = currencyOf(payment.accountId);
                  const foreign = from !== undefined && from.code !== code;
                  const atRates = foreign ? paysOff({ ...payment, settles: null }) : null;
                  return (
                    <Space key={payment.key} wrap align="start" style={{ borderTop: index ? '1px dashed var(--sm-border)' : undefined, paddingTop: index ? 8 : 0 }}>
                      <Select
                        style={{ width: 200 }}
                        placeholder={t('purchases.paidFrom')}
                        value={payment.accountId}
                        onChange={(accountId: number) => updatePayment(payment.key, { accountId, settles: null })}
                        options={payAccounts.map((account) => ({ value: account.id, label: `${account.name} · ${account.currencyCode}` }))}
                        aria-label={`${t('purchases.paidFrom')} ${index + 1}`}
                      />
                      <MoneyInput currency={from} value={payment.amount} onChange={(amount) => updatePayment(payment.key, { amount })} style={{ width: 150 }} aria-label={`${t('purchases.paidAmount')} ${index + 1}`} />
                      {foreign && (
                        <MoneyInput
                          currency={currency}
                          value={payment.settles}
                          onChange={(settles) => updatePayment(payment.key, { settles })}
                          style={{ width: 190 }}
                          addonBefore={t('purchases.paysOff')}
                          placeholder={atRates !== null ? formatIn(atRates, code) : t('purchases.noRateFor', { code: from!.code })}
                          aria-label={`${t('purchases.paysOff')} ${index + 1}`}
                        />
                      )}
                      <Input placeholder={t('purchases.reference')} value={payment.reference} maxLength={60} onChange={(event) => updatePayment(payment.key, { reference: event.target.value })} style={{ width: 140 }} />
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setPayments((all) => all.filter((item) => item.key !== payment.key))} />
                    </Space>
                  );
                })}
                {unconverted && <Alert type="warning" showIcon message={t('purchases.needPaysOff')} />}
                {payments.length > 0 && (
                  <Space size="large" wrap>
                    <Statistic title={t('purchases.paidTotal')} value={formatIn(paidNow, code)} />
                    <Statistic title={total - paidNow >= 0 ? t('purchases.stillOwed') : t('purchases.overpaid')} value={formatIn(Math.abs(total - paidNow), code)} />
                  </Space>
                )}
              </Space>
            </Card>
          </Col>
        </Row>

        <Space>
          <Button type="primary" size="large" loading={busy} disabled={!supplierId || lines.length === 0 || invalid} onClick={() => void post()}>
            {t('purchases.post')}
          </Button>
          <Typography.Text type="secondary">{t('purchases.postHelp')}</Typography.Text>
        </Space>
      </Space>
      {newProduct && (
        <NewProductDialog
          defaultSupplierId={supplierId}
          onClose={() => setNewProduct(false)}
          onCreated={(product: ProductDetail) => {
            for (const v of product.variants) {
              addLine(v.id, variantLabel({ title: product.title, sizeName: v.sizeName, colourName: v.colourName }), v.sku, v.costPrice ?? product.costPrice);
            }
          }}
        />
      )}
    </>
  );
}

// ---- One purchase ----

export function PurchasePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const formatIn = useFormatIn();
  const money = useMoney();
  const home = useHome();
  const [paying, setPaying] = useState(false);
  const purchase = useQuery({ queryKey: ['purchases', Number(id)], queryFn: () => api.get<PurchaseDetail>(`/purchases/${id}`) });
  const data = purchase.data;
  const returnable = useMemo(() => (data ? data.lines.some((line) => line.quantity > line.returned) : false), [data]);
  if (!data) return <Card loading />;
  const inCur = (amount: number) => formatIn(amount, data.currencyCode);
  return (
    <>
      <Button type="text" onClick={() => navigate('/purchases')} style={{ paddingLeft: 0 }}>
        ← {t('purchases.title')}
      </Button>
      <PageHeader
        title={`${data.number} · ${data.supplierName}`}
        extra={
          <>
            <PurchaseStatus purchase={data} />
            {!data.reversed && data.open > 0 && (
              <Button type="primary" onClick={() => setPaying(true)}>
                {t('payments.pay')}
              </Button>
            )}
            {!data.reversed && <Button onClick={() => navigate(`/stock/labels?purchase=${data.id}`)}>{t('labels.forPurchase')}</Button>}
            {!data.reversed && returnable && <Button onClick={() => navigate(`/supplier-returns/new?purchase=${data.id}`)}>{t('returns.returnGoods')}</Button>}
            {!data.reversed && <ReverseButton what={data.number} blockedBecause={data.reverseBlock} onReverse={(reason) => api.post(`/purchases/${data.id}/reverse`, { reason }).then(() => purchase.refetch())} />}
          </>
        }
      />
      {data.reversed && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={t('purchases.reversedOn', { date: dayjs(data.reversedAt).format('YYYY-MM-DD'), reason: data.reversalReason })} />}
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1100 }}>
        <Card>
          <Descriptions
            size="small"
            column={{ xs: 1, md: 3 }}
            items={[
              { key: 'supplier', label: t('purchases.supplier'), children: <Link to={`/suppliers/${data.supplierId}`}>{data.supplierName}</Link> },
              { key: 'date', label: t('purchases.date'), children: data.date },
              { key: 'due', label: t('purchases.due'), children: data.dueDate },
              { key: 'invoice', label: t('purchases.invoice'), children: data.invoiceNo ?? '—' },
              { key: 'currency', label: t('purchases.currency'), children: data.currencyCode === home.code ? data.currencyCode : `${data.currencyCode} (${t('purchases.rate', { code: data.currencyCode, home: home.code })} ${formatRate(data.rate)})` },
              { key: 'by', label: t('damage.by'), children: data.createdBy ?? '—' },
              ...(data.note ? [{ key: 'note', label: t('purchases.note'), children: data.note }] : []),
            ]}
          />
        </Card>
        <Card title={t('purchases.lines')}>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data.lines}
            columns={[
              { title: t('stock.item'), render: (_value, line) => <Link to={`/products/${line.productId}`}>{`${line.sku} · ${variantLabel(line)}`}</Link> },
              { title: t('purchases.quantity'), dataIndex: 'quantity', align: 'right' },
              { title: t('purchases.returned'), align: 'right', render: (_value, line) => line.returned || '—' },
              { title: t('purchases.unitCost'), align: 'right', render: (_value, line) => inCur(line.unitCost) },
              { title: t('purchases.lineTotal'), align: 'right', render: (_value, line) => inCur(line.lineTotal) },
              { title: t('purchases.landed'), align: 'right', render: (_value, line) => money(Math.round(line.valueHome / line.quantity)) },
            ]}
          />
          <Space size="large" wrap style={{ marginTop: 16 }}>
            <Statistic title={t('purchases.subtotal')} value={inCur(data.subtotal)} />
            {data.discount > 0 && <Statistic title={t('purchases.discount')} value={`− ${inCur(data.discount)}`} />}
            {data.extraCosts > 0 && <Statistic title={t('purchases.extraCosts')} value={inCur(data.extraCosts)} />}
            <Statistic title={t('purchases.total')} value={inCur(data.total)} />
            {data.currencyCode !== home.code && <Statistic title={t('purchases.totalHome')} value={money(data.totalHome)} />}
            <Statistic title={t('purchases.open')} value={inCur(data.open)} valueStyle={data.open > 0 ? { color: 'var(--sm-error)' } : undefined} />
          </Space>
        </Card>
        <Card title={t('payments.allocations')}>
          <AllocationsTable allocations={data.allocations} currency={data.currencyCode} show="doc" />
        </Card>
      </Space>
      {paying && <PayDialog supplierId={data.supplierId} purchaseId={data.id} onClose={() => setPaying(false)} />}
    </>
  );
}

