/**
 * The sale screen (section 9.1): built for a scanner and the keyboard (NFR-6). F2 finds an item, F4 a customer, F9
 * completes the sale. It also finishes an exchange (FR-S15): the goods brought back pay part of the new sale.
 */
import { DeleteOutlined, PlusOutlined, PrinterOutlined, UserOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popover,
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  consignmentPriceProblem,
  consignorPayout,
  formatMoney,
  formatRate,
  fromHome,
  HEIGHT_CM,
  priceSale,
  RATE_SCALE,
  settle,
  WEIGHT_KG,
  type CustomerSummary,
  type DamageReport,
  type Discount,
  type ReceiptStore,
  type ReturnInput,
  type SaleDetail,
  type SalesSettings,
  type SizeAdvice,
  type VariantHit,
} from '@sm/shared';
import { api } from '../../api';
import { useApprovals } from '../../components/Approvals';
import { MoneyInput } from '../../components/DecimalInput';
import { PrintArea, printNow } from '../../components/Printing';
import { CustomerPicker, DiscountInput, Receipt } from '../../components/SaleParts';
import { VariantPicker } from '../../components/VariantPicker';
import { useCouriers, useCurrencies, useEshops, useHome, useIsAdmin, usePaymentMethods, variantLabel } from '../../data';
import { useAction } from '../../notify';

interface Line {
  key: string;
  hit: VariantHit;
  quantity: number;
  discount: Discount;
  damageReportId: number | null;
  damagedPrice: number | null;
  forName: string;
  forHeightCm: number | null;
  forWeightKg: number | null;
}

interface PaymentLine {
  key: string;
  methodId: number;
  currencyCode: string;
  amount: number | null;
}

interface Delivery {
  address: string;
  phone: string;
  courierId: number | null;
  fee: number | null;
  courierCost: number | null;
  note: string;
}

/** What the Returns page hands over for an exchange. */
export interface ExchangeState {
  return: Omit<ReturnInput, 'refunds'>;
  credit: number;
  label: string;
  customer: CustomerSummary | null;
}

const NO_DELIVERY: Delivery = { address: '', phone: '', courierId: null, fee: null, courierCost: null, note: '' };
let keys = 0;
const nextKey = () => String((keys += 1));

export function SalePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const exchange = (location.state as { exchange?: ExchangeState } | null)?.exchange ?? null;
  const home = useHome();
  const isAdmin = useIsAdmin();
  const currencies = useCurrencies();
  const methods = usePaymentMethods();
  const couriers = useCouriers();
  const eshops = useEshops();
  const settings = useQuery({ queryKey: ['settings', 'sales'], queryFn: () => api.get<SalesSettings>('/settings/sales') });
  const forSale = useQuery({ queryKey: ['damage', 'for_sale'], queryFn: () => api.get<DamageReport[]>('/damage-reports?status=for_sale') });
  const approvals = useApprovals();
  const { busy, run } = useAction();
  const pickerBox = useRef<HTMLDivElement>(null);
  const customerBox = useRef<HTMLDivElement>(null);

  const [lines, setLines] = useState<Line[]>([]);
  const [saleDiscount, setSaleDiscount] = useState<Discount>(null);
  const [customer, setCustomer] = useState<CustomerSummary | null>(exchange?.customer ?? null);
  const [heightCm, setHeightCm] = useState<number | null>(exchange?.customer?.heightCm ?? null);
  const [weightKg, setWeightKg] = useState<number | null>(exchange?.customer?.weightKg ?? null);
  const [channel, setChannel] = useState<'store' | 'delivery' | 'eshop'>('store');
  const [eshopId, setEshopId] = useState<number | null>(null);
  const [orderNo, setOrderNo] = useState('');
  const [delivery, setDelivery] = useState<Delivery>(NO_DELIVERY);
  const [payments, setPayments] = useState<PaymentLine[]>([]);
  const [changeCurrency, setChangeCurrency] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [done, setDone] = useState<{ sale: SaleDetail; store: ReceiptStore } | null>(null);

  // An e-shop order is at the e-shop's price for products listed there with one, else the store price (createSale).
  const eshopPrices = useQuery({
    queryKey: ['eshops', eshopId, 'prices'],
    queryFn: () => api.get<Record<number, number>>(`/eshops/${eshopId}/prices`),
    enabled: channel === 'eshop' && eshopId !== null,
  });
  const priceOf = useCallback(
    (line: Line) => line.damagedPrice ?? (channel === 'eshop' ? eshopPrices.data?.[line.hit.productId] : undefined) ?? line.hit.price,
    [channel, eshopPrices.data],
  );

  const cashMethod = methods.data?.find((method) => method.type === 'cash');
  // Each active currency has a cash drawer of its own (FR-C6).
  const cashCurrencies = (currencies.data ?? []).filter((currency) => currency.active).map((currency) => currency.code);
  const currencyOf = (code: string) => currencies.data?.find((currency) => currency.code === code);
  const rateOf = (code: string) => (code === home.code ? Number(RATE_SCALE) : (currencyOf(code)?.rate ?? null));

  // ---- Totals and payments, worked out as the server will (NFR-3) ----
  const totals = useMemo(
    () =>
      priceSale(
        lines.map((line) => {
          const price = priceOf(line);
          return { listPrice: price, unitPrice: price, quantity: line.quantity, discount: line.discount };
        }),
        saleDiscount,
        channel === 'store' ? 0 : (delivery.fee ?? 0),
      ),
    [lines, saleDiscount, channel, delivery.fee, priceOf],
  );
  const credit = exchange ? Math.min(exchange.credit, totals.total) : 0;
  const toPay = totals.total - credit;
  const creditLeft = exchange ? exchange.credit - credit : 0;
  const readyPayments = payments.filter((payment) => payment.amount !== null && !Number.isNaN(payment.amount) && payment.amount > 0 && rateOf(payment.currencyCode));
  const settlement = settle(
    toPay,
    readyPayments.map((payment) => ({
      cash: methods.data?.find((method) => method.id === payment.methodId)?.type === 'cash',
      amount: payment.amount!,
      decimals: currencyOf(payment.currencyCode)?.decimals ?? home.decimals,
      rate: rateOf(payment.currencyCode)!,
    })),
    home.decimals,
  );
  const limit = settings.data?.discountLimitBasisPoints ?? 1_000;
  const overLimit = !isAdmin && totals.lines.some((line) => line.discountBp > limit);
  const short = lines.filter((line) => line.quantity > line.hit.onHand);
  // A consignor's goods below their minimum price, or for less than a fixed payout, need the Admin (FR-N2).
  const priceProblem = (line: Line) => {
    const priced = totals.lines[lines.indexOf(line)];
    return line.hit.consigned && priced ? consignmentPriceProblem({ rule: line.hit.payoutRule ?? null, minPrice: line.hit.minPrice }, priced.net, line.quantity) : null;
  };
  const consignmentProblem = lines.some((line) => priceProblem(line) !== null);
  const activeEshops = (eshops.data ?? []).filter((item) => item.active);
  const eshopName = activeEshops.find((item) => item.id === eshopId)?.name ?? '';

  // ---- Editing ----
  const add = useCallback((hit: VariantHit) => {
    setLines((all) => {
      const same = all.find((line) => line.hit.variantId === hit.variantId && line.damageReportId === null);
      if (same) return all.map((line) => (line === same ? { ...line, quantity: line.quantity + 1 } : line));
      return [...all, { key: nextKey(), hit, quantity: 1, discount: null, damageReportId: null, damagedPrice: null, forName: '', forHeightCm: null, forWeightKg: null }];
    });
  }, []);
  const update = (key: string, change: Partial<Line>) => setLines((all) => all.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const updatePayment = (key: string, change: Partial<PaymentLine>) => setPayments((all) => all.map((payment) => (payment.key === key ? { ...payment, ...change } : payment)));
  const pickCustomer = (picked: CustomerSummary | null) => {
    setCustomer(picked);
    setHeightCm(picked?.heightCm ?? null);
    setWeightKg(picked?.weightKg ?? null);
  };

  /** A payment of what is still due, in a method and currency. */
  const payRest = (methodId: number, code: string) => {
    const due = settlement.due;
    const currency = currencyOf(code);
    const rate = rateOf(code);
    if (due <= 0 || !currency || !rate) return;
    const amount = code === home.code ? due : Math.ceil(fromHome(due, home.decimals, rate, currency.decimals));
    setPayments((all) => [...all, { key: nextKey(), methodId, currencyCode: code, amount }]);
  };

  function clear() {
    setLines([]);
    setSaleDiscount(null);
    pickCustomer(null);
    setChannel('store');
    setEshopId(null);
    setOrderNo('');
    setDelivery(NO_DELIVERY);
    setPayments([]);
    setChangeCurrency(null);
    setNote('');
    if (exchange) navigate('/sale', { replace: true, state: null });
  }

  // ---- Completing ----
  const problems: string[] = [];
  if (lines.length === 0) problems.push(t('sale.needItems'));
  if (heightCm === null || weightKg === null) problems.push(t('sale.needMeasurements'));
  if (channel === 'store' && settlement.due > 0) problems.push(t('sale.notPaid'));
  if (channel === 'eshop' && eshopId === null) problems.push(t('sale.needEshop'));
  if (channel !== 'store' && (!delivery.address.trim() || !delivery.phone.trim())) problems.push(t('sale.needAddress'));
  if (settlement.nonCashOver) problems.push(t('sale.cardOver'));
  if (payments.some((payment) => payment.amount !== null && Number.isNaN(payment.amount))) problems.push(t('common.amountInvalid'));

  const complete = () =>
    run(async () => {
      const sale = {
        customerId: customer?.id ?? null,
        heightCm,
        weightKg,
        channel,
        eshop: channel === 'eshop' ? { eshopId, orderNo: orderNo.trim() } : null,
        delivery:
          channel !== 'store'
            ? { address: delivery.address, phone: delivery.phone, courierId: delivery.courierId, fee: delivery.fee ?? 0, courierCost: delivery.courierCost ?? 0, note: delivery.note || null }
            : null,
        lines: lines.map((line) => ({
          variantId: line.hit.variantId,
          quantity: line.quantity,
          discount: line.discount,
          damageReportId: line.damageReportId,
          forName: line.forName || null,
          forHeightCm: line.forHeightCm,
          forWeightKg: line.forWeightKg,
        })),
        saleDiscount,
        payments: readyPayments.map((payment) => ({ methodId: payment.methodId, currencyCode: payment.currencyCode, amount: payment.amount })),
        changeCurrency,
        note: note || null,
      };
      const oversellReason = isAdmin && short.length ? window.prompt(t('sale.oversellPrompt')) : null;
      if (isAdmin && short.length && !oversellReason) return;
      const result = await approvals.run(async (approvalIds) => {
        if (!exchange) return api.post<{ id: number }>('/sales', { ...sale, approvalIds, oversellReason });
        const refunds = creditLeft > 0 && cashMethod ? [{ methodId: cashMethod.id, currencyCode: home.code, amount: creditLeft }] : [];
        // The approvals given count for both halves of the exchange.
        const made = await api.post<{ saleId: number }>('/exchanges', { return: { ...exchange.return, approvalId: null, refunds }, sale: { ...sale, approvalIds, oversellReason } });
        return { id: made.saleId };
      });
      if (!result) return;
      const receipt = await api.get<{ sale: SaleDetail; store: ReceiptStore }>(`/sales/${result.id}/receipt`);
      setDone(receipt);
      clear();
    }, { invalidate: [['sales'], ['stock'], ['products'], ['deliveries'], ['returns']] });

  // ---- Keyboard ----
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'F2') {
        event.preventDefault();
        pickerBox.current?.querySelector('input')?.focus();
      } else if (event.key === 'F4') {
        event.preventDefault();
        customerBox.current?.querySelector('input')?.focus();
      } else if (event.key === 'F9') {
        event.preventDefault();
        if (problems.length === 0 && !busy) void complete();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const money = (amount: number) => formatMoney(amount, home);
  const inCurrency = (amount: number, code: string) => formatMoney(amount, currencyOf(code) ?? { symbol: code, decimals: 2 });

  return (
    <>
      <Row gutter={16}>
        <Col xs={24} xl={15}>
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {exchange && <Alert type="info" showIcon message={t('sale.exchangeBanner', { label: exchange.label, credit: money(exchange.credit) })} />}
            <Card size="small">
              <div ref={pickerBox}>
                <VariantPicker autoFocus onPick={add} placeholder={t('sale.scan')} style={{ width: '100%' }} />
              </div>
            </Card>
            <Card size="small" title={t('sale.items', { count: lines.reduce<number>((sum, line) => sum + line.quantity, 0) })} extra={lines.length > 0 && <Button size="small" onClick={clear}>{t('sale.clear')}</Button>}>
              <Table<Line>
                rowKey="key"
                size="small"
                pagination={false}
                dataSource={lines}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('sale.empty')} /> }}
                columns={[
                  {
                    title: t('stock.item'),
                    render: (_value, line) => {
                      const report = forSale.data?.find((item) => item.variantId === line.hit.variantId);
                      return (
                        <Space align="start">
                          <Avatar shape="square" size={40} src={line.hit.thumbUrl ?? undefined} />
                          <div>
                            <div>{variantLabel(line.hit)}</div>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {line.hit.sku}
                              {line.hit.consigned && <Tag color="purple" style={{ marginLeft: 6 }}>{line.hit.consignorName ?? t('picker.consignedTag')}</Tag>}
                              {line.quantity > line.hit.onHand && <Tag color="red" style={{ marginLeft: 6 }}>{t('sale.onlyOnHand', { count: line.hit.onHand })}</Tag>}
                              {channel === 'eshop' && line.quantity <= line.hit.onHand && line.hit.onHand - line.quantity <= (line.hit.reorderLevel ?? 0) && (
                                <Tag color="gold" style={{ marginLeft: 6 }}>
                                  {line.hit.onHand - line.quantity === 0 ? t('sale.lastOne', { name: eshopName || t('sale.eshop') }) : t('sale.lowStock', { count: line.hit.onHand - line.quantity })}
                                </Tag>
                              )}
                              {priceProblem(line) === 'below_minimum' && <Tag color="orange" style={{ marginLeft: 6 }}>{t('sale.belowMinimum', { price: money(line.hit.minPrice ?? 0) })}</Tag>}
                              {priceProblem(line) === 'loss' && <Tag color="orange" style={{ marginLeft: 6 }}>{t('sale.belowPayout')}</Tag>}
                              {isAdmin && line.hit.consigned && line.hit.payoutRule && totals.lines[lines.indexOf(line)] && (
                                <span style={{ marginLeft: 6 }}>{t('sale.consignorGets', { amount: money(consignorPayout(line.hit.payoutRule, totals.lines[lines.indexOf(line)]!.net, line.quantity)) })}</span>
                              )}
                            </Typography.Text>
                            <Space size={4} wrap style={{ display: 'flex' }}>
                              {report && (
                                <Tooltip title={t('sale.damagedHelp', { price: money(report.salePrice ?? 0) })}>
                                  <Switch
                                    size="small"
                                    checked={line.damageReportId !== null}
                                    checkedChildren={t('sale.damaged')}
                                    unCheckedChildren={t('sale.damaged')}
                                    onChange={(on) => update(line.key, { damageReportId: on ? report.id : null, damagedPrice: on ? report.salePrice : null })}
                                  />
                                </Tooltip>
                              )}
                              <ForSomeoneElse line={line} onChange={(change) => update(line.key, change)} />
                            </Space>
                            {line.hit.sizeName && <SizeAdviceNote variantId={line.hit.variantId} sizeName={line.hit.sizeName} heightCm={line.forHeightCm ?? heightCm} weightKg={line.forWeightKg ?? weightKg} />}
                          </div>
                        </Space>
                      );
                    },
                  },
                  {
                    title: t('sale.quantity'),
                    width: 90,
                    render: (_value, line) => <InputNumber size="small" min={1} max={1000} precision={0} value={line.quantity} onChange={(value) => update(line.key, { quantity: value ?? 1 })} aria-label={t('sale.quantity')} style={{ width: 70 }} />,
                  },
                  { title: t('products.price'), align: 'right', width: 110, render: (_value, line) => money(priceOf(line)) },
                  {
                    title: t('sale.discount'),
                    width: 124,
                    render: (_value, line) => <DiscountInput value={line.discount} onChange={(discount) => update(line.key, { discount })} style={{ width: 110 }} />,
                  },
                  {
                    title: t('sale.lineTotal'),
                    align: 'right',
                    width: 120,
                    render: (_value, line) => {
                      const priced = totals.lines[lines.indexOf(line)];
                      return priced ? (
                        <Space direction="vertical" size={0} style={{ alignItems: 'flex-end' }}>
                          <strong>{money(priced.net)}</strong>
                          {priced.discountBp > 0 && (
                            <Typography.Text type={!isAdmin && priced.discountBp > limit ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>
                              −{(priced.discountBp / 100).toFixed(1)}%
                            </Typography.Text>
                          )}
                        </Space>
                      ) : null;
                    },
                  },
                  { title: '', width: 40, render: (_value, line) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
                ]}
              />
              <Space style={{ marginTop: 12 }} wrap>
                <Typography.Text>{t('sale.saleDiscount')}</Typography.Text>
                <DiscountInput value={saleDiscount} onChange={setSaleDiscount} style={{ width: 110 }} label={t('sale.saleDiscount')} />
                {overLimit && <Tag color="orange">{t('sale.overLimit', { limit: (limit / 100).toFixed(0) })}</Tag>}
                {!isAdmin && !overLimit && consignmentProblem && <Tag color="orange">{t('sale.adminAsked')}</Tag>}
                {short.length > 0 && <Tag color="red">{t('sale.notEnough')}</Tag>}
              </Space>
            </Card>
          </Space>
        </Col>

        <Col xs={24} xl={9}>
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Card size="small" title={t('sale.customer')}>
              {customer ? (
                <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                  <Space>
                    <Avatar src={customer.thumbUrl ?? undefined} icon={<UserOutlined />} />
                    <div>
                      <div>{customer.name ?? t('customers.noName')}</div>
                      <Typography.Text type="secondary">{customer.phone}</Typography.Text>
                    </div>
                  </Space>
                  <Button size="small" onClick={() => pickCustomer(null)}>
                    {t('sale.walkIn')}
                  </Button>
                </Space>
              ) : (
                <div ref={customerBox}>
                  <CustomerPicker onPick={pickCustomer} />
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {t('sale.walkInHelp')}
                  </Typography.Text>
                </div>
              )}
              <Space style={{ marginTop: 12 }} wrap>
                <InputNumber min={HEIGHT_CM.min} max={HEIGHT_CM.max} precision={0} value={heightCm} onChange={setHeightCm} addonBefore={t('sale.height')} addonAfter="cm" style={{ width: 170 }} aria-label={t('sale.height')} status={heightCm === null && lines.length > 0 ? 'warning' : undefined} />
                <InputNumber min={WEIGHT_KG.min} max={WEIGHT_KG.max} precision={0} value={weightKg} onChange={setWeightKg} addonBefore={t('sale.weight')} addonAfter="kg" style={{ width: 170 }} aria-label={t('sale.weight')} status={weightKg === null && lines.length > 0 ? 'warning' : undefined} />
              </Space>
            </Card>

            <Card size="small">
              <Segmented
                block
                value={channel}
                onChange={(value) => {
                  setChannel(value as typeof channel);
                  if (value === 'delivery' && !delivery.phone && customer?.phone) setDelivery((d) => ({ ...d, phone: customer.phone ?? '' }));
                }}
                options={[
                  { value: 'store', label: t('sale.inStore') },
                  { value: 'delivery', label: t('sale.forDelivery') },
                  ...(activeEshops.length > 0 && !exchange ? [{ value: 'eshop', label: t('sale.eshop') }] : []),
                ]}
              />
              {channel === 'eshop' && (
                <Space style={{ width: '100%', marginTop: 12 }} wrap>
                  <Select
                    placeholder={t('sale.eshop')}
                    aria-label={t('sale.eshop')}
                    style={{ width: 180 }}
                    value={eshopId ?? undefined}
                    onChange={(value: number) => setEshopId(value)}
                    options={activeEshops.map((item) => ({ value: item.id, label: item.name }))}
                  />
                  <Input placeholder={t('sale.orderNoOptional')} aria-label={t('sale.orderNo')} value={orderNo} maxLength={40} onChange={(event) => setOrderNo(event.target.value)} style={{ width: 230 }} />
                </Space>
              )}
              {channel !== 'store' && (
                <Space direction="vertical" style={{ width: '100%', marginTop: 12 }}>
                  <Input.TextArea placeholder={t('sale.address')} aria-label={t('sale.address')} value={delivery.address} autoSize={{ minRows: 2, maxRows: 3 }} onChange={(event) => setDelivery((d) => ({ ...d, address: event.target.value }))} />
                  <Input placeholder={t('sale.deliveryPhone')} aria-label={t('sale.deliveryPhone')} value={delivery.phone} onChange={(event) => setDelivery((d) => ({ ...d, phone: event.target.value }))} />
                  <Select
                    allowClear
                    placeholder={t('sale.courier')}
                    aria-label={t('sale.courier')}
                    style={{ width: '100%' }}
                    value={delivery.courierId ?? undefined}
                    onChange={(value?: number) => {
                      const courier = couriers.data?.find((item) => item.id === value);
                      setDelivery((d) => ({ ...d, courierId: value ?? null, courierCost: d.courierCost ?? courier?.defaultFee ?? null }));
                    }}
                    options={(couriers.data ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))}
                  />
                  <Space wrap>
                    <MoneyInput value={delivery.fee} onChange={(fee) => setDelivery((d) => ({ ...d, fee }))} addonBefore={t('sale.deliveryFee')} style={{ width: 200 }} aria-label={t('sale.deliveryFee')} />
                    <MoneyInput value={delivery.courierCost} onChange={(courierCost) => setDelivery((d) => ({ ...d, courierCost }))} addonBefore={t('sale.courierCost')} style={{ width: 200 }} aria-label={t('sale.courierCost')} />
                  </Space>
                </Space>
              )}
            </Card>

            <Card size="small" title={t('sale.payment')}>
              <div className="sale-totals">
                <span>{t('sale.goods')}</span>
                <span>{money(totals.listTotal)}</span>
                {totals.discount > 0 && (
                  <>
                    <span>{t('sale.discounts')}</span>
                    <span>−{money(totals.discount)}</span>
                  </>
                )}
                {totals.deliveryFee > 0 && (
                  <>
                    <span>{t('sale.deliveryFee')}</span>
                    <span>{money(totals.deliveryFee)}</span>
                  </>
                )}
                {credit > 0 && (
                  <>
                    <span>{t('sale.exchangeCredit')}</span>
                    <span>−{money(credit)}</span>
                  </>
                )}
                <strong className="sale-total-label">{t('sale.toPay')}</strong>
                <strong className="sale-total-value">{money(toPay)}</strong>
              </div>
              <Divider style={{ margin: '12px 0' }} />
              {payments.map((payment) => {
                const method = methods.data?.find((item) => item.id === payment.methodId);
                return (
                  <Space key={payment.key} style={{ width: '100%', marginBottom: 8 }} wrap>
                    <Select
                      style={{ width: 120 }}
                      value={payment.methodId}
                      aria-label={t('sale.method')}
                      onChange={(methodId: number) => {
                        const next = methods.data?.find((item) => item.id === methodId);
                        updatePayment(payment.key, { methodId, currencyCode: next?.currencyCode ?? payment.currencyCode });
                      }}
                      options={(methods.data ?? []).map((item) => ({ value: item.id, label: item.name }))}
                    />
                    {method?.type === 'cash' ? (
                      <Select style={{ width: 76 }} value={payment.currencyCode} aria-label={t('purchases.currency')} onChange={(code: string) => updatePayment(payment.key, { currencyCode: code })} options={cashCurrencies.map((code) => ({ value: code, label: code }))} />
                    ) : (
                      <Tag>{payment.currencyCode}</Tag>
                    )}
                    <MoneyInput currency={currencyOf(payment.currencyCode)} value={payment.amount} onChange={(amount) => updatePayment(payment.key, { amount })} style={{ width: 120 }} aria-label={t('sale.amount')} />
                    <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setPayments((all) => all.filter((item) => item.key !== payment.key))} />
                    {payment.currencyCode !== home.code && (
                      <RateNote code={payment.currencyCode} rate={rateOf(payment.currencyCode)} date={currencyOf(payment.currencyCode)?.rateDate ?? null} />
                    )}
                  </Space>
                );
              })}
              <>
                <Space wrap style={{ marginBottom: 8 }}>
                  {cashMethod && (
                    <Button size="small" icon={<PlusOutlined />} onClick={() => payRest(cashMethod.id, home.code)} disabled={settlement.due <= 0}>
                      {t('sale.restCash')}
                    </Button>
                  )}
                  {cashCurrencies
                    .filter((code) => code !== home.code)
                    .map((code) => (
                      <Button key={code} size="small" onClick={() => cashMethod && payRest(cashMethod.id, code)} disabled={settlement.due <= 0 || !rateOf(code)}>
                        {t('sale.restIn', { code })}
                      </Button>
                    ))}
                  {(methods.data ?? [])
                    .filter((method) => method.type !== 'cash')
                    .slice(0, 3)
                    .map((method) => (
                      <Button key={method.id} size="small" onClick={() => payRest(method.id, method.currencyCode!)} disabled={settlement.due <= 0}>
                        {method.name}
                      </Button>
                    ))}
                </Space>
                <div className="sale-totals">
                  <span>{t('sale.paid')}</span>
                  <span>{money(settlement.paid)}</span>
                  {settlement.due > 0 && (
                    <>
                      <strong>{channel === 'store' ? t('sale.due') : t('sale.cod')}</strong>
                      <strong className="sale-due">{money(settlement.due)}</strong>
                    </>
                  )}
                  {settlement.change > 0 && (
                    <>
                      <strong>{t('sale.change')}</strong>
                      <strong className="sale-change">
                        {changeCurrency && changeCurrency !== home.code && rateOf(changeCurrency)
                          ? inCurrency(fromHome(settlement.change, home.decimals, rateOf(changeCurrency)!, currencyOf(changeCurrency)?.decimals ?? 2), changeCurrency)
                          : money(settlement.change)}
                      </strong>
                    </>
                  )}
                  {creditLeft > 0 && (
                    <>
                      <strong>{t('sale.refundRest')}</strong>
                      <strong>{money(creditLeft)}</strong>
                    </>
                  )}
                </div>
                {settlement.change > 0 && cashCurrencies.length > 1 && (
                  <Space style={{ marginTop: 8 }}>
                    <Typography.Text>{t('sale.changeIn')}</Typography.Text>
                    <Select size="small" style={{ width: 90 }} value={changeCurrency ?? home.code} onChange={setChangeCurrency} options={cashCurrencies.map((code) => ({ value: code, label: code }))} />
                  </Space>
                )}
              </>
              <Input placeholder={t('sale.note')} value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} style={{ marginTop: 12 }} />
              {problems.length > 0 && lines.length > 0 && <Alert type="info" style={{ marginTop: 12 }} message={problems.join(' ')} />}
              <Button type="primary" size="large" block style={{ marginTop: 12 }} loading={busy} disabled={problems.length > 0} onClick={() => void complete()}>
                {exchange ? t('sale.completeExchange') : t('sale.complete')}
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('sale.keys')}
              </Typography.Text>
            </Card>
          </Space>
        </Col>
      </Row>
      {approvals.dialog}
      {done && <ReceiptDialog sale={done.sale} store={done.store} onClose={() => setDone(null)} />}
    </>
  );
}

function RateNote({ code, rate, date }: { code: string; rate: number | null; date: string | null }) {
  const { t } = useTranslation();
  const home = useHome();
  if (!rate) return <Tag color="red">{t('sale.noRate', { code })}</Tag>;
  const age = date ? dayjs().startOf('day').diff(dayjs(date), 'day') : 0;
  return (
    <Typography.Text type={age > 1 ? 'warning' : 'secondary'} style={{ fontSize: 12 }}>
      {t('sale.rate', { code, rate: formatRate(rate), home: home.code })}
      {age > 0 && ` · ${t('currencies.rateAge', { count: age })}`}
    </Typography.Text>
  );
}

/** The sizes people of a similar height and weight kept in this category and brand (FR-K4). */
function SizeAdviceNote({ variantId, sizeName, heightCm, weightKg }: { variantId: number; sizeName: string; heightCm: number | null; weightKg: number | null }) {
  const { t } = useTranslation();
  const advice = useQuery({
    queryKey: ['sales', 'size-advice', variantId, heightCm, weightKg],
    queryFn: () => api.get<SizeAdvice>(`/size-advice?variantId=${variantId}&heightCm=${heightCm}&weightKg=${weightKg}`),
    enabled: heightCm !== null && weightKg !== null,
    staleTime: 60_000,
  });
  const sizes = advice.data?.sizes ?? [];
  if (sizes.length === 0) return null;
  const fits = sizes[0]!.sizeName === sizeName;
  return (
    <Typography.Text type={fits ? 'success' : 'warning'} style={{ fontSize: 12, display: 'block' }}>
      {t('sale.sizeAdvice', { sizes: sizes.map((size) => `${size.sizeName} (${size.count})`).join(', ') })}
    </Typography.Text>
  );
}

function ForSomeoneElse({ line, onChange }: { line: Line; onChange: (change: Partial<Line>) => void }) {
  const { t } = useTranslation();
  const set = line.forHeightCm !== null || line.forWeightKg !== null || line.forName !== '';
  return (
    <Popover
      trigger="click"
      title={t('sale.forSomeoneElse')}
      content={
        <Space direction="vertical">
          <Input placeholder={t('sale.forName')} value={line.forName} maxLength={60} onChange={(event) => onChange({ forName: event.target.value })} />
          <InputNumber min={HEIGHT_CM.min} max={HEIGHT_CM.max} precision={0} value={line.forHeightCm} onChange={(value) => onChange({ forHeightCm: value })} addonBefore={t('sale.height')} addonAfter="cm" />
          <InputNumber min={WEIGHT_KG.min} max={WEIGHT_KG.max} precision={0} value={line.forWeightKg} onChange={(value) => onChange({ forWeightKg: value })} addonBefore={t('sale.weight')} addonAfter="kg" />
        </Space>
      }
    >
      <Button size="small" type={set ? 'primary' : 'dashed'}>
        {set ? t('sale.forPerson', { name: line.forName || t('sale.someoneElse') }) : t('sale.forSomeoneElse')}
      </Button>
    </Popover>
  );
}

/** After a sale: the receipt, ready to print (FR-S7). */
export function ReceiptDialog({ sale, store, onClose }: { sale: SaleDetail; store: ReceiptStore; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      title={t('sale.done', { number: sale.number })}
      onCancel={onClose}
      footer={[
        <Button key="print" icon={<PrinterOutlined />} onClick={printNow}>
          {t('sale.print')}
        </Button>,
        <Button key="new" type="primary" autoFocus onClick={onClose}>
          {t('sale.next')}
        </Button>,
      ]}
    >
      <div className="receipt-preview">
        <Receipt sale={sale} store={store} />
      </div>
      <PrintArea paper={store.paper}>
        <Receipt sale={sale} store={store} />
      </PrintArea>
    </Modal>
  );
}
