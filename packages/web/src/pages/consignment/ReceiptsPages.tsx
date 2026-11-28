/**
 * Consignment in (FR-N1, FR-N5): receipts of a consignor's goods, each line setting what the consignor gets; and
 * giving unsold goods back.
 */
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, DatePicker, Descriptions, Drawer, Empty, Input, InputNumber, Row, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ConsignmentReceiptDetail, ConsignmentReceiptSummary, ConsignorReturnDetail, ConsignorReturnSummary, ProductDetail, VariantHit } from '@sm/shared';
import { api } from '../../api';
import { MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { isPayoutRule, PayoutRuleInput, usePayoutText, type PayoutValue } from '../../components/PayoutRuleInput';
import { ReverseButton } from '../../components/ReverseButton';
import { VariantPicker } from '../../components/VariantPicker';
import { useLocations, useMoney, useSuppliers, variantLabel } from '../../data';
import { useAction } from '../../notify';
import { NewProductDialog } from '../ProductPage';

export const CONSIGNMENT_KEYS = [['consignment'], ['stock'], ['products']];

function ConsignorSelect({ value, onChange, allowClear, placeholder }: { value?: number; onChange: (id: number | undefined) => void; allowClear?: boolean; placeholder?: string }) {
  const { t } = useTranslation();
  const suppliers = useSuppliers();
  return (
    <Select
      showSearch
      allowClear={allowClear}
      optionFilterProp="label"
      placeholder={placeholder}
      style={{ width: '100%' }}
      value={value}
      aria-label={t('consignment.consignor')}
      onChange={onChange}
      options={(suppliers.data ?? []).filter((s) => s.consignsToUs && (s.active || s.id === value)).map((s) => ({ value: s.id, label: s.name }))}
    />
  );
}

// ---- Receipts ----

export function ConsignmentReceiptsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [consignorId, setConsignorId] = useState<number>();
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (consignorId) params.set('supplierId', String(consignorId));
  const receipts = useQuery({
    queryKey: ['consignment', 'receipts', params.toString()],
    queryFn: () => api.get<{ total: number; receipts: ConsignmentReceiptSummary[] }>(`/consignment-receipts?${params}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title={t('consignment.receipts')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/consignment/receipts/new')}>
            {t('consignment.receive')}
          </Button>
        }
      >
        {t('consignment.receiptsIntro')}
      </PageHeader>
      <div style={{ width: 260, marginBottom: 16 }}>
        <ConsignorSelect
          allowClear
          placeholder={t('consignment.anyConsignor')}
          value={consignorId}
          onChange={(id) => {
            setConsignorId(id);
            setPage(1);
          }}
        />
      </div>
      <Table<ConsignmentReceiptSummary>
        rowKey="id"
        size="small"
        loading={receipts.isLoading}
        dataSource={receipts.data?.receipts}
        onRow={(receipt) => ({ onClick: () => navigate(`/consignment/receipts/${receipt.id}`), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: 50, total: receipts.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('consignment.number'), dataIndex: 'number' },
          { title: t('consignment.date'), dataIndex: 'date' },
          { title: t('consignment.consignor'), dataIndex: 'consignorName' },
          { title: t('stock.items'), dataIndex: 'items', align: 'right' },
          { title: t('consignment.endDate'), render: (_value, receipt) => receipt.endDate ?? '—' },
          { title: '', render: (_value, receipt) => (receipt.reversed ? <Tag>{t('purchases.reversed')}</Tag> : null) },
        ]}
      />
    </>
  );
}

interface ReceiptLine {
  key: string;
  variantId: number;
  label: string;
  sku: string;
  price: number;
  quantity: number;
  rule: PayoutValue;
  minPrice: number | null;
}

export function NewConsignmentReceiptPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const money = useMoney();
  const payoutText = usePayoutText();
  const suppliers = useSuppliers();
  const { busy, run } = useAction();
  const [consignorId, setConsignorId] = useState<number | undefined>(query.get('consignor') ? Number(query.get('consignor')) : undefined);
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [endDate, setEndDate] = useState<Dayjs | null>(null);
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [newProduct, setNewProduct] = useState(false);
  const consignor = suppliers.data?.find((s) => s.id === consignorId);
  const usual: PayoutValue = consignor?.payoutRule ?? { kind: 'consignor_percent', value: null };

  const addLine = (variantId: number, label: string, sku: string, price: number) =>
    setLines((all) => {
      const existing = all.find((line) => line.variantId === variantId);
      if (existing) return all.map((line) => (line === existing ? { ...line, quantity: line.quantity + 1 } : line));
      return [...all, { key: `${variantId}-${all.length}`, variantId, label, sku, price, quantity: 1, rule: usual, minPrice: null }];
    });
  const update = (key: string, change: Partial<ReceiptLine>) => setLines((all) => all.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const invalid = lines.some((line) => !line.quantity || !isPayoutRule(line.rule) || (line.minPrice !== null && Number.isNaN(line.minPrice)));

  const post = () =>
    run(
      async () => {
        const created = await api.post<{ id: number }>('/consignment-receipts', {
          consignorId,
          date: date.format('YYYY-MM-DD'),
          endDate: endDate ? endDate.format('YYYY-MM-DD') : null,
          note: note || null,
          lines: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity, rule: line.rule, minPrice: line.minPrice })),
        });
        navigate(`/consignment/receipts/${created.id}`, { replace: true });
      },
      { success: t('consignment.posted'), invalidate: CONSIGNMENT_KEYS },
    );

  return (
    <>
      <PageHeader title={t('consignment.newReceipt')}>{t('consignment.newReceiptIntro')}</PageHeader>
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1200 }}>
        <Card>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Typography.Text strong>{t('consignment.consignor')}</Typography.Text>
              <ConsignorSelect
                value={consignorId}
                onChange={(id) => {
                  setConsignorId(id);
                  setLines([]);
                }}
              />
            </Col>
            <Col xs={12} md={5}>
              <Typography.Text strong>{t('consignment.date')}</Typography.Text>
              <DatePicker style={{ width: '100%' }} value={date} allowClear={false} onChange={(value) => value && setDate(value)} disabledDate={(day) => day.isAfter(dayjs(), 'day')} aria-label={t('consignment.date')} />
            </Col>
            <Col xs={12} md={5}>
              <Typography.Text strong>{t('consignment.endDate')}</Typography.Text>
              <DatePicker style={{ width: '100%' }} value={endDate} onChange={setEndDate} disabledDate={(day) => day.isBefore(date, 'day')} aria-label={t('consignment.endDate')} />
            </Col>
          </Row>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            {consignor ? t('consignment.usualRule', { rule: payoutText(consignor.payoutRule) }) : t('consignment.endDateHelp')}
          </Typography.Paragraph>
        </Card>

        <Card
          title={t('consignment.lines')}
          extra={
            consignorId && (
              <Button icon={<PlusOutlined />} onClick={() => setNewProduct(true)}>
                {t('consignment.newProduct')}
              </Button>
            )
          }
        >
          {consignorId ? (
            <VariantPicker autoFocus ownerId={consignorId} onPick={(hit: VariantHit) => addLine(hit.variantId, variantLabel(hit), hit.sku, hit.price)} />
          ) : (
            <Alert type="info" showIcon message={t('consignment.pickConsignor')} />
          )}
          <Table<ReceiptLine>
            style={{ marginTop: 12 }}
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={lines}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('consignment.noLines')} /> }}
            columns={[
              { title: t('stock.item'), render: (_value, line) => `${line.sku} · ${line.label}` },
              { title: t('consignment.price'), align: 'right', render: (_value, line) => money(line.price) },
              {
                title: t('consignment.quantity'),
                width: 100,
                render: (_value, line) => <InputNumber min={1} max={100000} precision={0} value={line.quantity} onChange={(value) => update(line.key, { quantity: value ?? 0 })} aria-label={t('consignment.quantity')} />,
              },
              { title: t('consignment.rule'), width: 370, render: (_value, line) => <PayoutRuleInput value={line.rule} onChange={(rule) => update(line.key, { rule })} /> },
              {
                title: t('consignment.minPrice'),
                width: 150,
                render: (_value, line) => <MoneyInput value={line.minPrice} onChange={(minPrice) => update(line.key, { minPrice })} placeholder={t('consignment.noMinimum')} aria-label={t('consignment.minPrice')} />,
              },
              { title: '', width: 50, render: (_value, line) => <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
            ]}
          />
          <Input.TextArea style={{ marginTop: 12 }} placeholder={t('consignment.note')} value={note} maxLength={1000} autoSize={{ minRows: 1, maxRows: 3 }} onChange={(event) => setNote(event.target.value)} />
        </Card>

        <Space>
          <Button type="primary" size="large" loading={busy} disabled={!consignorId || lines.length === 0 || invalid} onClick={() => void post()}>
            {t('consignment.post')}
          </Button>
          <Typography.Text type="secondary">{t('consignment.postHelp')}</Typography.Text>
        </Space>
      </Space>
      {newProduct && consignorId && (
        <NewProductDialog
          ownerId={consignorId}
          onClose={() => setNewProduct(false)}
          onCreated={(product: ProductDetail) => {
            for (const v of product.variants) addLine(v.id, variantLabel({ title: product.title, sizeName: v.sizeName, colourName: v.colourName }), v.sku, v.sellingPrice ?? product.sellingPrice);
          }}
        />
      )}
    </>
  );
}

export function ConsignmentReceiptPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const money = useMoney();
  const payoutText = usePayoutText();
  const receipt = useQuery({ queryKey: ['consignment', 'receipt', Number(id)], queryFn: () => api.get<ConsignmentReceiptDetail>(`/consignment-receipts/${id}`) });
  const data = receipt.data;
  if (!data) return <Card loading />;
  return (
    <>
      <Button type="text" onClick={() => navigate('/consignment/receipts')} style={{ paddingLeft: 0 }}>
        ← {t('consignment.receipts')}
      </Button>
      <PageHeader
        title={`${data.number} · ${data.consignorName}`}
        extra={
          <>
            {data.reversed && <Tag>{t('purchases.reversed')}</Tag>}
            {!data.reversed && <Button onClick={() => navigate(`/stock/labels?receipt=${data.id}`)}>{t('labels.forPurchase')}</Button>}
            {!data.reversed && (
              <ReverseButton what={data.number} blockedBecause={data.reverseBlock} onReverse={(reason) => api.post(`/consignment-receipts/${data.id}/reverse`, { reason }).then(() => receipt.refetch())} />
            )}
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
              { key: 'consignor', label: t('consignment.consignor'), children: <Link to={`/consignment/consignors/${data.consignorId}`}>{data.consignorName}</Link> },
              { key: 'date', label: t('consignment.date'), children: data.date },
              { key: 'end', label: t('consignment.endDate'), children: data.endDate ?? '—' },
              { key: 'by', label: t('damage.by'), children: data.createdBy ?? '—' },
              ...(data.note ? [{ key: 'note', label: t('consignment.note'), children: data.note }] : []),
            ]}
          />
        </Card>
        <Card title={t('consignment.lines')}>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data.lines}
            columns={[
              { title: t('stock.item'), render: (_value, line) => <Link to={`/products/${line.productId}`}>{`${line.sku} · ${variantLabel(line)}`}</Link> },
              { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' },
              { title: t('consignment.price'), align: 'right', render: (_value, line) => money(line.price) },
              { title: t('consignment.minPrice'), align: 'right', render: (_value, line) => (line.minPrice === null ? '—' : money(line.minPrice)) },
              { title: t('consignment.rule'), render: (_value, line) => payoutText(line.rule) },
            ]}
          />
        </Card>
      </Space>
    </>
  );
}

// ---- Giving goods back (FR-N5) ----

export function ConsignorReturnsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [consignorId, setConsignorId] = useState<number>();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (consignorId) params.set('supplierId', String(consignorId));
  const returns = useQuery({
    queryKey: ['consignment', 'returns', params.toString()],
    queryFn: () => api.get<{ total: number; returns: ConsignorReturnSummary[] }>(`/consignor-returns?${params}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title={t('consignment.givenBack')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/consignment/returns/new')}>
            {t('consignment.giveBack')}
          </Button>
        }
      >
        {t('consignment.givenBackIntro')}
      </PageHeader>
      <div style={{ width: 260, marginBottom: 16 }}>
        <ConsignorSelect
          allowClear
          placeholder={t('consignment.anyConsignor')}
          value={consignorId}
          onChange={(id) => {
            setConsignorId(id);
            setPage(1);
          }}
        />
      </div>
      <Table<ConsignorReturnSummary>
        rowKey="id"
        size="small"
        loading={returns.isLoading}
        dataSource={returns.data?.returns}
        onRow={(given) => ({ onClick: () => setOpen(given.id), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: 50, total: returns.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('consignment.number'), dataIndex: 'number' },
          { title: t('consignment.givenOn'), dataIndex: 'date' },
          { title: t('consignment.consignor'), dataIndex: 'consignorName' },
          { title: t('stock.items'), dataIndex: 'items', align: 'right' },
          { title: '', render: (_value, given) => (given.reversed ? <Tag>{t('purchases.reversed')}</Tag> : null) },
        ]}
      />
      {open !== null && <ConsignorReturnDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ConsignorReturnDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const given = useQuery({ queryKey: ['consignment', 'return', id], queryFn: () => api.get<ConsignorReturnDetail>(`/consignor-returns/${id}`) });
  const data = given.data;
  return (
    <Drawer
      open
      width={640}
      title={data ? `${data.number} · ${data.consignorName}` : ''}
      onClose={onClose}
      extra={data && !data.reversed && <ReverseButton what={data.number} blockedBecause={data.reverseBlock} onReverse={(reason) => api.post(`/consignor-returns/${id}/reverse`, { reason }).then(() => given.refetch())} />}
    >
      {data && (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {data.reversed && <Alert type="warning" showIcon message={t('purchases.reversedOn', { date: dayjs(data.reversedAt).format('YYYY-MM-DD'), reason: data.reversalReason })} />}
          <Descriptions
            size="small"
            column={1}
            items={[
              { key: 'date', label: t('consignment.givenOn'), children: data.date },
              { key: 'by', label: t('damage.by'), children: data.createdBy ?? '—' },
              ...(data.note ? [{ key: 'note', label: t('consignment.note'), children: data.note }] : []),
            ]}
          />
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data.lines}
            columns={[
              { title: t('stock.item'), render: (_value, line) => `${line.sku} · ${variantLabel(line)}` },
              { title: t('consignment.from'), dataIndex: 'locationName' },
              { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' },
            ]}
          />
        </Space>
      )}
    </Drawer>
  );
}

interface ReturnLine {
  key: string;
  variantId: number;
  label: string;
  sku: string;
  onHand: number;
  locationId: number;
  quantity: number;
}

export function NewConsignorReturnPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const locations = useLocations();
  const { busy, run } = useAction();
  const [consignorId, setConsignorId] = useState<number | undefined>(query.get('consignor') ? Number(query.get('consignor')) : undefined);
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<ReturnLine[]>([]);
  const store = locations.data?.find((location) => location.kind === 'store');
  const update = (key: string, change: Partial<ReturnLine>) => setLines((all) => all.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const post = () =>
    run(
      async () => {
        await api.post('/consignor-returns', {
          consignorId,
          date: date.format('YYYY-MM-DD'),
          note: note || null,
          lines: lines.map((line) => ({ variantId: line.variantId, locationId: line.locationId, quantity: line.quantity })),
        });
        navigate('/consignment/returns', { replace: true });
      },
      { success: t('consignment.givenBackDone'), invalidate: CONSIGNMENT_KEYS },
    );
  return (
    <>
      <PageHeader title={t('consignment.newReturn')}>{t('consignment.newReturnIntro')}</PageHeader>
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1000 }}>
        <Card>
          <Row gutter={16}>
            <Col xs={24} md={10}>
              <Typography.Text strong>{t('consignment.consignor')}</Typography.Text>
              <ConsignorSelect
                value={consignorId}
                onChange={(id) => {
                  setConsignorId(id);
                  setLines([]);
                }}
              />
            </Col>
            <Col xs={12} md={6}>
              <Typography.Text strong>{t('consignment.givenOn')}</Typography.Text>
              <DatePicker style={{ width: '100%' }} value={date} allowClear={false} onChange={(value) => value && setDate(value)} disabledDate={(day) => day.isAfter(dayjs(), 'day')} aria-label={t('consignment.givenOn')} />
            </Col>
          </Row>
        </Card>
        <Card title={t('consignment.lines')}>
          {consignorId && store ? (
            <VariantPicker
              autoFocus
              ownerId={consignorId}
              onPick={(hit: VariantHit) =>
                setLines((all) =>
                  all.some((line) => line.variantId === hit.variantId)
                    ? all
                    : [...all, { key: `${hit.variantId}-${all.length}`, variantId: hit.variantId, label: variantLabel(hit), sku: hit.sku, onHand: hit.onHand, locationId: store.id, quantity: Math.max(1, hit.onHand) }],
                )
              }
            />
          ) : (
            <Alert type="info" showIcon message={t('consignment.pickConsignor')} />
          )}
          <Table<ReturnLine>
            style={{ marginTop: 12 }}
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={lines}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('consignment.noLines')} /> }}
            columns={[
              { title: t('stock.item'), render: (_value, line) => `${line.sku} · ${line.label}` },
              { title: t('consignment.inStore'), align: 'right', render: (_value, line) => line.onHand },
              {
                title: t('consignment.from'),
                width: 160,
                render: (_value, line) => (
                  <Select
                    style={{ width: 140 }}
                    value={line.locationId}
                    aria-label={t('consignment.from')}
                    onChange={(locationId: number) => update(line.key, { locationId })}
                    options={(locations.data ?? []).map((location) => ({ value: location.id, label: location.name }))}
                  />
                ),
              },
              {
                title: t('consignment.quantity'),
                width: 110,
                render: (_value, line) => <InputNumber min={1} max={100000} precision={0} value={line.quantity} onChange={(value) => update(line.key, { quantity: value ?? 0 })} aria-label={t('consignment.quantity')} />,
              },
              { title: '', width: 50, render: (_value, line) => <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
            ]}
          />
          <Input.TextArea style={{ marginTop: 12 }} placeholder={t('consignment.note')} value={note} maxLength={1000} autoSize={{ minRows: 1, maxRows: 3 }} onChange={(event) => setNote(event.target.value)} />
        </Card>
        <Button type="primary" size="large" loading={busy} disabled={!consignorId || lines.length === 0 || lines.some((line) => !line.quantity)} onClick={() => void post()}>
          {t('consignment.giveBack')}
        </Button>
      </Space>
    </>
  );
}
