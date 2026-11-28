/**
 * Customer returns (section 9.5): find the sale by its number, the customer's phone or an item's barcode; pick what
 * comes back and its condition; refund it, or exchange it on the sale screen.
 */
import { DeleteOutlined, PlusOutlined, SwapOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, Empty, Input, InputNumber, List, Row, Select, Space, Statistic, Switch, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatMoney, fromHome, RATE_SCALE, valueOut, type ReturnDetail, type SaleDetail, type SaleSummary, type VariantHit } from '@sm/shared';
import { api } from '../../api';
import { useApprovals } from '../../components/Approvals';
import { MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { VariantPicker } from '../../components/VariantPicker';
import { useCurrencies, useHome, useList, useMoney, usePaymentMethods, variantLabel } from '../../data';
import { useAction } from '../../notify';
import type { ExchangeState } from './SalePage';
import { SaleStatusTag } from './SalesPage';

interface BackLine {
  key: string;
  saleLineId: number | null;
  variantId: number;
  label: string;
  max: number;
  quantity: number;
  condition: 'resell' | 'damaged';
  /** For a return from a sale: what the line has left to refund, and how many. */
  leftNet: number;
  leftQuantity: number;
  unitRefund: number | null;
}

interface RefundLine {
  key: string;
  methodId: number;
  currencyCode: string;
  amount: number | null;
}

export function ReturnsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const home = useHome();
  const money = useMoney();
  const currencies = useCurrencies();
  const methods = usePaymentMethods();
  const reasons = useList('return-reasons');
  const approvals = useApprovals();
  const { busy, run } = useAction();
  const saleId = params.get('sale') ? Number(params.get('sale')) : null;
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<SaleSummary[] | null>(null);
  const [withoutSale, setWithoutSale] = useState(false);
  const [lines, setLines] = useState<BackLine[]>([]);
  const [reasonId, setReasonId] = useState<number>();
  const [note, setNote] = useState('');
  const [refunds, setRefunds] = useState<RefundLine[]>([]);
  const sale = useQuery({ queryKey: ['sales', saleId], queryFn: () => api.get<SaleDetail>(`/sales/${saleId}`), enabled: saleId !== null });
  const recent = useQuery({ queryKey: ['returns', 'list'], queryFn: () => api.get<ReturnDetail[]>('/returns') });

  // The sale's lines, with what is left of each to return.
  useEffect(() => {
    if (!sale.data) return;
    setWithoutSale(false);
    setLines(
      sale.data.lines
        .filter((line) => line.quantity > line.returned)
        .map((line) => {
          const leftQuantity = line.quantity - line.returned;
          const leftNet = line.refundLeft;
          return { key: `l${line.id}`, saleLineId: line.id, variantId: line.variantId, label: `${line.sku} · ${variantLabel(line)}`, max: leftQuantity, quantity: 0, condition: 'resell', leftNet, leftQuantity, unitRefund: null };
        }),
    );
  }, [sale.data]);

  const credit = useMemo(
    () =>
      lines.reduce((sum, line) => {
        if (line.quantity <= 0) return sum;
        if (line.saleLineId === null) return sum + line.quantity * (line.unitRefund ?? 0);
        return sum + (line.quantity === line.leftQuantity ? line.leftNet : valueOut({ quantity: line.leftQuantity, value: line.leftNet }, line.quantity, 0));
      }, 0),
    [lines],
  );

  // The refund goes back by the sale's first method by default (FR-S14).
  useEffect(() => {
    const first = sale.data?.payments.find((payment) => payment.kind === 'payment');
    const cash = methods.data?.find((method) => method.type === 'cash');
    const method = methods.data?.find((m) => m.name === first?.methodName) ?? cash;
    if (!method) return;
    const code = method.type === 'cash' ? (first?.currencyCode ?? home.code) : method.currencyCode!;
    const currency = currencies.data?.find((c) => c.code === code);
    const rate = code === home.code ? Number(RATE_SCALE) : currency?.rate;
    const amount = credit === 0 ? null : code === home.code || !rate || !currency ? credit : fromHome(credit, home.decimals, rate, currency.decimals);
    setRefunds([{ key: 'r0', methodId: method.id, currencyCode: code, amount }]);
  }, [credit, sale.data, methods.data, currencies.data, home]);

  const find = async () => {
    if (!query.trim()) return;
    const results = await api.get<SaleSummary[]>(`/sales/find?q=${encodeURIComponent(query.trim())}`);
    setFound(results);
    if (results.length === 1) setParams({ sale: String(results[0]!.id) });
  };
  const chosen = lines.filter((line) => line.quantity > 0);
  const returnBody = () => ({
    saleId: withoutSale ? null : saleId,
    customerId: withoutSale ? null : (sale.data?.customerId ?? null),
    reasonId,
    note: note || null,
    lines: chosen.map((line) => ({ saleLineId: line.saleLineId, variantId: line.variantId, quantity: line.quantity, condition: line.condition, unitRefund: line.saleLineId === null ? line.unitRefund : null })),
  });
  const reset = () => {
    setLines([]);
    setFound(null);
    setQuery('');
    setNote('');
    setParams({});
  };

  const refund = () =>
    run(
      async () => {
        const done = await approvals.run((ids) =>
          api.post('/returns', {
            ...returnBody(),
            approvalId: ids.at(-1) ?? null,
            refunds: eshopName ? [] : refunds.filter((r) => r.amount).map((r) => ({ methodId: r.methodId, currencyCode: r.currencyCode, amount: r.amount })),
          }),
        );
        if (done) reset();
      },
      { success: t('customerReturns.done'), invalidate: [['returns'], ['sales'], ['stock'], ['products'], ['consignment'], ['eshop-accounts']] },
    );

  const exchange = () => {
    const state: ExchangeState = {
      return: { ...returnBody(), reasonId: reasonId!, approvalId: null } as ExchangeState['return'],
      credit,
      label: chosen.map((line) => `${line.quantity} × ${line.label}`).join(', '),
      customer: sale.data?.customerId ? { id: sale.data.customerId, name: sale.data.customerName, phone: sale.data.customerPhone, heightCm: sale.data.heightCm, weightKg: sale.data.weightKg, tags: [], thumbUrl: null, erased: false } : null,
    };
    navigate('/sale', { state: { exchange: state } });
  };

  const cashCurrencies = (currencies.data ?? []).filter((currency) => currency.active).map((currency) => currency.code);
  // An e-shop order: the e-shop refunds its customer, so no money is paid back here and there is no exchange (FR-E5).
  const eshopName = withoutSale ? null : (sale.data?.eshopName ?? null);
  const ready = chosen.length > 0 && reasonId !== undefined && chosen.every((line) => line.saleLineId !== null || (line.unitRefund !== null && !Number.isNaN(line.unitRefund)));
  return (
    <>
      <PageHeader title={t('customerReturns.title')}>{t('customerReturns.intro')}</PageHeader>
      <Row gutter={16}>
        <Col xs={24} xl={15}>
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Card size="small">
              <Space wrap style={{ width: '100%' }}>
                <Input.Search
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onSearch={() => void find()}
                  placeholder={t('customerReturns.find')}
                  aria-label={t('customerReturns.find')}
                  style={{ width: 380 }}
                  enterButton
                />
                <Space>
                  <Switch
                    checked={withoutSale}
                    onChange={(on) => {
                      setWithoutSale(on);
                      setLines([]);
                      setParams({});
                    }}
                  />
                  <Typography.Text>{t('customerReturns.withoutSale')}</Typography.Text>
                </Space>
              </Space>
              {found && !saleId && (
                <List
                  style={{ marginTop: 12 }}
                  size="small"
                  dataSource={found}
                  locale={{ emptyText: t('customerReturns.noneFound') }}
                  renderItem={(item) => (
                    <List.Item actions={[<Button key="pick" size="small" disabled={item.status !== 'completed'} onClick={() => setParams({ sale: String(item.id) })}>{t('customerReturns.pick')}</Button>]}>
                      <Space wrap>
                        <strong>{item.number}</strong>
                        {dayjs(item.createdAt).format('YYYY-MM-DD HH:mm')}
                        {item.customerName ?? t('sales.walkIn')}
                        {money(item.total)}
                        <SaleStatusTag sale={item} />
                      </Space>
                    </List.Item>
                  )}
                />
              )}
            </Card>

            {sale.data && !withoutSale && (
              <Alert
                type="info"
                message={`${sale.data.number} · ${dayjs(sale.data.createdAt).format('YYYY-MM-DD')} · ${sale.data.customerName ?? t('sales.walkIn')} · ${money(sale.data.total)}`}
                action={<Button size="small" onClick={reset}>{t('customerReturns.another')}</Button>}
              />
            )}
            {withoutSale && (
              <Card size="small">
                <Typography.Paragraph type="secondary">{t('customerReturns.withoutSaleHelp')}</Typography.Paragraph>
                <VariantPicker
                  onPick={(hit: VariantHit) =>
                    setLines((all) => [
                      ...all,
                      { key: `v${hit.variantId}-${all.length}`, saleLineId: null, variantId: hit.variantId, label: `${hit.sku} · ${variantLabel(hit)}`, max: 1000, quantity: 1, condition: 'resell', leftNet: 0, leftQuantity: 0, unitRefund: hit.price },
                    ])
                  }
                />
              </Card>
            )}
            {(sale.data || withoutSale) && (
              <Card size="small" title={t('customerReturns.whatComesBack')}>
                <Table<BackLine>
                  rowKey="key"
                  size="small"
                  pagination={false}
                  dataSource={lines}
                  locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={withoutSale ? t('customerReturns.scanItems') : t('customerReturns.nothingLeft')} /> }}
                  columns={[
                    { title: t('stock.item'), dataIndex: 'label' },
                    {
                      title: t('customerReturns.quantity'),
                      width: 120,
                      render: (_value, line) => (
                        <Space size={4}>
                          <InputNumber
                            size="small"
                            min={0}
                            max={line.max}
                            precision={0}
                            value={line.quantity}
                            aria-label={t('customerReturns.quantityFor', { item: line.label })}
                            onChange={(value) => setLines((all) => all.map((item) => (item.key === line.key ? { ...item, quantity: value ?? 0 } : item)))}
                            style={{ width: 64 }}
                          />
                          {line.saleLineId !== null && <Typography.Text type="secondary">/ {line.max}</Typography.Text>}
                        </Space>
                      ),
                    },
                    {
                      title: t('customerReturns.condition'),
                      width: 160,
                      render: (_value, line) => (
                        <Select
                          size="small"
                          value={line.condition}
                          style={{ width: 150 }}
                          onChange={(condition: 'resell' | 'damaged') => setLines((all) => all.map((item) => (item.key === line.key ? { ...item, condition } : item)))}
                          options={[
                            { value: 'resell', label: t('customerReturns.conditions.resell') },
                            { value: 'damaged', label: t('customerReturns.conditions.damaged') },
                          ]}
                        />
                      ),
                    },
                    ...(withoutSale
                      ? [
                          {
                            title: t('customerReturns.pricePaid'),
                            width: 150,
                            render: (_value: unknown, line: BackLine) => (
                              <MoneyInput size="small" value={line.unitRefund} onChange={(unitRefund) => setLines((all) => all.map((item) => (item.key === line.key ? { ...item, unitRefund } : item)))} aria-label={t('customerReturns.pricePaid')} />
                            ),
                          },
                          { title: '', width: 40, render: (_value: unknown, line: BackLine) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
                        ]
                      : []),
                  ]}
                />
              </Card>
            )}
          </Space>
        </Col>
        <Col xs={24} xl={9}>
          <Card size="small" title={t('customerReturns.refundTitle')}>
            <Space direction="vertical" style={{ width: '100%' }}>
              <Select placeholder={t('customerReturns.why')} aria-label={t('customerReturns.why')} style={{ width: '100%' }} value={reasonId} onChange={setReasonId} options={(reasons.data ?? []).filter((r) => r.active).map((r) => ({ value: r.id, label: r.name }))} />
              <Input placeholder={t('sale.note')} value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
              <Statistic title={t('customerReturns.credit')} value={money(credit)} />
              {eshopName && <Alert type="info" showIcon message={t('customerReturns.eshopRefunds', { name: eshopName })} />}
              {!eshopName && refunds.map((line) => {
                const method = methods.data?.find((m) => m.id === line.methodId);
                return (
                  <Space key={line.key} wrap>
                    <Select
                      style={{ width: 130 }}
                      value={line.methodId}
                      aria-label={t('sale.method')}
                      onChange={(methodId: number) => {
                        const next = methods.data?.find((m) => m.id === methodId);
                        setRefunds((all) => all.map((r) => (r.key === line.key ? { ...r, methodId, currencyCode: next?.currencyCode ?? home.code } : r)));
                      }}
                      options={(methods.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
                    />
                    {method?.type === 'cash' ? (
                      <Select style={{ width: 80 }} value={line.currencyCode} onChange={(code: string) => setRefunds((all) => all.map((r) => (r.key === line.key ? { ...r, currencyCode: code } : r)))} options={cashCurrencies.map((code) => ({ value: code, label: code }))} />
                    ) : (
                      <Tag>{line.currencyCode}</Tag>
                    )}
                    <MoneyInput currency={currencies.data?.find((c) => c.code === line.currencyCode)} value={line.amount} onChange={(amount) => setRefunds((all) => all.map((r) => (r.key === line.key ? { ...r, amount } : r)))} style={{ width: 140 }} aria-label={t('customerReturns.refundAmount')} />
                    {refunds.length > 1 && <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => setRefunds((all) => all.filter((r) => r.key !== line.key))} />}
                  </Space>
                );
              })}
              {!eshopName && (
                <Button size="small" icon={<PlusOutlined />} onClick={() => methods.data?.[0] && setRefunds((all) => [...all, { key: `r${all.length + 1}`, methodId: methods.data![0]!.id, currencyCode: home.code, amount: null }])}>
                  {t('customerReturns.splitRefund')}
                </Button>
              )}
              <Button type="primary" block loading={busy} disabled={!ready} onClick={() => void refund()}>
                {eshopName ? t('customerReturns.takeBack') : t('customerReturns.refund', { amount: formatMoney(credit, home) })}
              </Button>
              <Button block icon={<SwapOutlined />} disabled={!ready || eshopName !== null} onClick={exchange}>
                {t('customerReturns.exchange')}
              </Button>
            </Space>
          </Card>
          <Card size="small" title={t('customerReturns.recent')} style={{ marginTop: 16 }}>
            <List
              size="small"
              dataSource={(recent.data ?? []).slice(0, 10)}
              locale={{ emptyText: t('customerReturns.noneToday') }}
              renderItem={(item) => (
                <List.Item>
                  <Space direction="vertical" size={0}>
                    <Space wrap>
                      <strong>{item.number}</strong>
                      {item.saleNumber && <Typography.Text type="secondary">{item.saleNumber}</Typography.Text>}
                      {item.exchangeSaleNumber && <Tag color="blue">{t('customerReturns.exchangedFor', { number: item.exchangeSaleNumber })}</Tag>}
                    </Space>
                    <Typography.Text type="secondary">
                      {item.lines.map((line) => `${line.quantity} × ${line.title}`).join(', ')} · {money(item.credit)}
                    </Typography.Text>
                  </Space>
                </List.Item>
              )}
            />
          </Card>
        </Col>
      </Row>
      {approvals.dialog}
    </>
  );
}
