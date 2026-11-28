/** Returns to suppliers (FR-P4): goods go back at average cost; the supplier gives a credit note or a refund. */
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, DatePicker, Descriptions, Drawer, Input, InputNumber, Radio, Row, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { SUPPLIER_RETURN_REASONS, type DamageReport, type PurchaseDetail, type PurchaseListResponse, type SupplierReturnReason, type SupplierReturnSummary, type VariantHit } from '@sm/shared';
import { api } from '../../api';
import { MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { ReverseButton } from '../../components/ReverseButton';
import { VariantPicker } from '../../components/VariantPicker';
import { useCurrencies, useFormatIn, useHome, useLocations, useMoneyAccounts, useSuppliers, variantLabel } from '../../data';
import { useAction } from '../../notify';
import { AllocateCredit, AllocationsTable } from './PaymentsPages';
import { BUYING_KEYS } from './PurchasesPages';

export function SupplierReturnsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const formatIn = useFormatIn();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const returns = useQuery({
    queryKey: ['payables', 'returns', page],
    queryFn: () => api.get<{ total: number; returns: SupplierReturnSummary[] }>(`/supplier-returns?page=${page}&pageSize=50`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title={t('returns.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/supplier-returns/new')}>
            {t('returns.returnGoods')}
          </Button>
        }
      >
        {t('returns.intro')}
      </PageHeader>
      <Table<SupplierReturnSummary>
        rowKey="id"
        size="small"
        loading={returns.isLoading}
        dataSource={returns.data?.returns}
        onRow={(record) => ({ onClick: () => setOpen(record.id), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: 50, total: returns.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('returns.number'), dataIndex: 'number' },
          { title: t('purchases.date'), dataIndex: 'date' },
          { title: t('purchases.supplier'), dataIndex: 'supplierName' },
          { title: t('returns.purchase'), render: (_value, r) => r.purchaseNumber ?? '—' },
          { title: t('returns.reason'), render: (_value, r) => t(`returns.reasons.${r.reason}`) },
          { title: t('stock.items'), align: 'right', render: (_value, r) => r.lines.reduce((sum, line) => sum + line.quantity, 0) },
          { title: t('payments.amount'), align: 'right', render: (_value, r) => formatIn(r.amount, r.currencyCode) },
          { title: t('returns.settlement'), render: (_value, r) => (r.refundAccountName ? t('returns.refundTo', { account: r.refundAccountName }) : t('returns.creditNote')) },
          { title: '', render: (_value, r) => (r.reversed ? <Tag>{t('purchases.reversed')}</Tag> : null) },
        ]}
      />
      {open !== null && <ReturnDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ReturnDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const formatIn = useFormatIn();
  const record = useQuery({ queryKey: ['payables', 'return', id], queryFn: () => api.get<SupplierReturnSummary>(`/supplier-returns/${id}`) });
  const data = record.data;
  return (
    <Drawer
      open
      width={720}
      title={data ? `${data.number} · ${data.supplierName}` : t('returns.title')}
      onClose={onClose}
      extra={data && !data.reversed && <ReverseButton what={data.number} blockedBecause={null} onReverse={(reason) => api.post(`/supplier-returns/${id}/reverse`, { reason }).then(() => record.refetch())} />}
    >
      {data && (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          {data.reversed && <Alert type="warning" showIcon message={t('payments.reversed', { reason: data.reversalReason })} />}
          <Descriptions
            size="small"
            column={1}
            items={[
              { key: 'date', label: t('purchases.date'), children: data.date },
              { key: 'purchase', label: t('returns.purchase'), children: data.purchaseId ? <Link to={`/purchases/${data.purchaseId}`}>{data.purchaseNumber}</Link> : '—' },
              { key: 'reason', label: t('returns.reason'), children: t(`returns.reasons.${data.reason}`) },
              { key: 'amount', label: t('payments.amount'), children: formatIn(data.amount, data.currencyCode) },
              { key: 'settlement', label: t('returns.settlement'), children: data.refundAccountName ? t('returns.refundTo', { account: data.refundAccountName }) : t('returns.creditNote') },
              ...(data.note ? [{ key: 'note', label: t('purchases.note'), children: data.note }] : []),
            ]}
          />
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data.lines}
            columns={[
              { title: t('stock.item'), render: (_value, line) => `${line.sku} · ${variantLabel(line)}` },
              { title: t('opening.location'), dataIndex: 'locationName' },
              { title: t('purchases.quantity'), dataIndex: 'quantity', align: 'right' },
              { title: t('returns.unitPrice'), align: 'right', render: (_value, line) => formatIn(line.unitPrice, data.currencyCode) },
              { title: t('purchases.lineTotal'), align: 'right', render: (_value, line) => formatIn(line.amount, data.currencyCode) },
            ]}
          />
          {!data.refundAccountName && (
            <>
              <Typography.Title level={5}>{t('payments.allocations')}</Typography.Title>
              <AllocationsTable allocations={data.allocations} currency={data.currencyCode} show="purchase" />
              {!data.reversed && data.unallocated > 0 && <AllocateCredit supplierId={data.supplierId} currency={data.currencyCode} left={data.unallocated} credit={{ returnId: id }} />}
            </>
          )}
        </Space>
      )}
    </Drawer>
  );
}

// ---- A new return ----

interface Line {
  key: string;
  variantId: number;
  label: string;
  locationId: number;
  quantity: number;
  max: number | null;
  unitPrice: number | null;
  fixed?: boolean;
}

export function NewReturnPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const home = useHome();
  const formatIn = useFormatIn();
  const currencies = useCurrencies();
  const suppliers = useSuppliers();
  const accounts = useMoneyAccounts();
  const locations = useLocations();
  const { busy, run } = useAction();
  const fromPurchase = query.get('purchase') ? Number(query.get('purchase')) : undefined;
  const damageId = query.get('damage') ? Number(query.get('damage')) : null;
  const [supplierId, setSupplierId] = useState<number>();
  const [purchaseId, setPurchaseId] = useState<number | undefined>(fromPurchase);
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [reason, setReason] = useState<SupplierReturnReason>(damageId ? 'damaged' : 'unsold');
  const [settlement, setSettlement] = useState<'credit' | 'refund'>('credit');
  const [refundAccountId, setRefundAccountId] = useState<number>();
  const [currencyCode, setCurrencyCode] = useState<string>();
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);

  const store = locations.data?.find((l) => l.kind === 'store')?.id;
  const damaged = locations.data?.find((l) => l.kind === 'damaged')?.id;
  const purchase = useQuery({ queryKey: ['purchases', purchaseId], queryFn: () => api.get<PurchaseDetail>(`/purchases/${purchaseId}`), enabled: purchaseId !== undefined });
  const purchases = useQuery({
    queryKey: ['purchases', 'list', 'supplier', supplierId],
    queryFn: () => api.get<PurchaseListResponse>(`/purchases?supplierId=${supplierId}&pageSize=100`),
    enabled: supplierId !== undefined,
  });
  const damage = useQuery({ queryKey: ['damage', 'one', damageId], queryFn: () => api.get<DamageReport>(`/damage-reports/${damageId}`), enabled: damageId !== null });

  // A return from a purchase takes its supplier, currency and prices.
  useEffect(() => {
    const data = purchase.data;
    if (!data || store === undefined) return;
    setSupplierId(data.supplierId);
    setCurrencyCode(data.currencyCode);
    setLines(
      data.lines
        .filter((line) => line.quantity > line.returned)
        .map((line) => ({ key: `p${line.id}`, variantId: line.variantId, label: `${line.sku} · ${variantLabel(line)}`, locationId: store, quantity: 0, max: line.quantity - line.returned, unitPrice: line.unitCost })),
    );
  }, [purchase.data, store]);

  // Damaged goods being sent back: their line is fixed, from the Damaged location.
  useEffect(() => {
    const data = damage.data;
    if (!data || damaged === undefined) return;
    setLines((all) => {
      const others = all.filter((line) => line.variantId !== data.variantId);
      return [...others, { key: `d${data.id}`, variantId: data.variantId, label: `${data.sku} · ${variantLabel(data)}`, locationId: damaged, quantity: data.quantity, max: data.quantity, unitPrice: all.find((line) => line.variantId === data.variantId)?.unitPrice ?? null, fixed: true }];
    });
  }, [damage.data, damaged, purchase.data]);

  const supplier = suppliers.data?.find((s) => s.id === supplierId);
  const code = currencyCode ?? supplier?.currencyCode ?? home.code;
  const currency = currencies.data?.find((c) => c.code === code);
  const chosen = lines.filter((line) => line.quantity > 0);
  const amount = chosen.reduce((sum, line) => sum + line.quantity * (line.unitPrice ?? 0), 0);
  const update = (key: string, change: Partial<Line>) => setLines((all) => all.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const invalid = chosen.length === 0 || chosen.some((line) => line.unitPrice === null || Number.isNaN(line.unitPrice)) || (settlement === 'refund' && !refundAccountId);

  const save = () =>
    run(
      async () => {
        await api.post('/supplier-returns', {
          supplierId,
          purchaseId: purchaseId ?? null,
          date: date.format('YYYY-MM-DD'),
          reason,
          note: note || null,
          currencyCode: code,
          settlement,
          refundAccountId: settlement === 'refund' ? refundAccountId : null,
          damageReportId: damageId,
          lines: chosen.map((line) => ({ variantId: line.variantId, locationId: line.locationId, quantity: line.quantity, unitPrice: line.unitPrice })),
        });
        navigate('/supplier-returns', { replace: true });
      },
      { success: t('returns.saved'), invalidate: [...BUYING_KEYS, ['damage']] },
    );

  return (
    <>
      <PageHeader title={t('returns.newTitle')}>{t('returns.newIntro')}</PageHeader>
      {damage.data && <Alert type="info" showIcon style={{ marginBottom: 16 }} message={t('returns.fromDamage', { number: damage.data.number })} />}
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1100 }}>
        <Card>
          <Row gutter={16}>
            <Col xs={24} md={7}>
              <Typography.Text strong>{t('purchases.supplier')}</Typography.Text>
              <Select
                showSearch
                optionFilterProp="label"
                style={{ width: '100%' }}
                value={supplierId}
                disabled={purchaseId !== undefined}
                aria-label={t('purchases.supplier')}
                onChange={(value: number) => {
                  setSupplierId(value);
                  setCurrencyCode(undefined);
                }}
                options={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
              />
            </Col>
            <Col xs={24} md={7}>
              <Typography.Text strong>{t('returns.purchase')}</Typography.Text>
              <Select
                allowClear
                style={{ width: '100%' }}
                value={purchaseId}
                placeholder={t('returns.noPurchase')}
                aria-label={t('returns.purchase')}
                onChange={(value?: number) => {
                  setPurchaseId(value);
                  if (value === undefined) setLines((all) => all.filter((line) => line.fixed));
                }}
                options={(purchases.data?.purchases ?? []).filter((p) => !p.reversed).map((p) => ({ value: p.id, label: `${p.number} · ${p.date}` }))}
              />
            </Col>
            <Col xs={12} md={4}>
              <Typography.Text strong>{t('purchases.date')}</Typography.Text>
              <DatePicker style={{ width: '100%' }} value={date} allowClear={false} onChange={(value) => value && setDate(value)} aria-label={t('purchases.date')} />
            </Col>
            <Col xs={12} md={6}>
              <Typography.Text strong>{t('returns.reason')}</Typography.Text>
              <Select style={{ width: '100%' }} value={reason} onChange={setReason} aria-label={t('returns.reason')} options={SUPPLIER_RETURN_REASONS.map((value) => ({ value, label: t(`returns.reasons.${value}`) }))} />
            </Col>
          </Row>
          {purchaseId === undefined && (
            <Space style={{ marginTop: 12 }}>
              <Typography.Text strong>{t('purchases.currency')}</Typography.Text>
              <Select style={{ width: 110 }} value={code} onChange={setCurrencyCode} options={(currencies.data ?? []).filter((c) => c.active).map((c) => ({ value: c.code, label: c.code }))} />
            </Space>
          )}
        </Card>
        <Card title={t('returns.lines')}>
          {purchaseId === undefined && <VariantPicker onPick={(hit: VariantHit) => store !== undefined && setLines((all) => [...all, { key: `v${hit.variantId}-${all.length}`, variantId: hit.variantId, label: `${hit.sku} · ${variantLabel(hit)}`, locationId: store, quantity: 1, max: null, unitPrice: null }])} />}
          <Table<Line>
            style={{ marginTop: 12 }}
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={lines}
            locale={{ emptyText: purchaseId ? t('returns.allReturned') : t('purchases.noLines') }}
            columns={[
              { title: t('stock.item'), dataIndex: 'label' },
              {
                title: t('opening.location'),
                width: 150,
                render: (_value, line) => <Select value={line.locationId} disabled={line.fixed} style={{ width: 130 }} onChange={(value: number) => update(line.key, { locationId: value })} options={(locations.data ?? []).map((l) => ({ value: l.id, label: l.name }))} />,
              },
              {
                title: t('returns.quantity'),
                width: 130,
                render: (_value, line) => (
                  <Space size={4}>
                    <InputNumber min={0} max={line.max ?? 100000} precision={0} value={line.quantity} disabled={line.fixed} onChange={(value) => update(line.key, { quantity: value ?? 0 })} aria-label={t('returns.quantity')} style={{ width: 80 }} />
                    {line.max !== null && !line.fixed && <Typography.Text type="secondary">/ {line.max}</Typography.Text>}
                  </Space>
                ),
              },
              { title: t('returns.unitPrice'), width: 170, render: (_value, line) => <MoneyInput currency={currency} value={line.unitPrice} onChange={(value) => update(line.key, { unitPrice: value })} aria-label={t('returns.unitPrice')} /> },
              { title: t('purchases.lineTotal'), align: 'right', render: (_value, line) => formatIn(line.quantity * (line.unitPrice ?? 0), code) },
              { title: '', width: 50, render: (_value, line) => !line.fixed && purchaseId === undefined && <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
            ]}
          />
        </Card>
        <Card title={t('returns.settlement')}>
          <Space direction="vertical">
            <Radio.Group value={settlement} onChange={(event) => setSettlement(event.target.value as typeof settlement)}>
              <Space direction="vertical">
                <Radio value="credit">{t('returns.creditHelp')}</Radio>
                <Radio value="refund">{t('returns.refundHelp')}</Radio>
              </Space>
            </Radio.Group>
            {settlement === 'refund' && (
              <Select
                style={{ width: 280 }}
                placeholder={t('returns.refundAccount')}
                value={refundAccountId}
                onChange={setRefundAccountId}
                aria-label={t('returns.refundAccount')}
                options={(accounts.data ?? []).filter((a) => a.active && a.currencyCode === code).map((a) => ({ value: a.id, label: a.name }))}
              />
            )}
            <Input.TextArea placeholder={t('purchases.note')} value={note} maxLength={500} autoSize={{ minRows: 1, maxRows: 3 }} onChange={(event) => setNote(event.target.value)} style={{ width: 480 }} />
            <Statistic title={t('returns.total')} value={formatIn(amount, code)} />
          </Space>
        </Card>
        <Button type="primary" size="large" loading={busy} disabled={!supplierId || invalid} onClick={() => void save()}>
          {t('returns.save')}
        </Button>
      </Space>
    </>
  );
}
