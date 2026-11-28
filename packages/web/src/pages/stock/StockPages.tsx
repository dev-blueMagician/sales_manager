/** Stock on hand (FR-G10), damaged goods (FR-G8) and opening stock. */
import { CameraOutlined, DeleteOutlined, PlusOutlined, WarningOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Image,
  Input,
  InputNumber,
  Modal,
  Radio,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  TreeSelect,
  Typography,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import type { DamageReport, DamageStatus, StockAdjustmentSummary, StockListResponse, StockRow, VariantHit } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { PhotoButtons } from '../../components/Photos';
import { VariantPicker } from '../../components/VariantPicker';
import { categoryTree, useCategories, useIsAdmin, useList, useLocations, useMoney, variantLabel } from '../../data';
import { useAction } from '../../notify';

const PAGE_SIZE = 50;
const STOCK_KEYS = [['stock'], ['products'], ['damage']];

export const DAMAGE_COLOURS: Record<DamageStatus, string> = { open: 'orange', written_off: 'red', returned: 'blue', for_sale: 'purple', repaired: 'green' };

// ---- Stock on hand ----

export function StockPage() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const navigate = useNavigate();
  const categories = useCategories();
  const brands = useList('brands');
  const locations = useLocations();
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState<number>();
  const [brandId, setBrandId] = useState<number>();
  const [show, setShow] = useState<'stock' | 'low' | 'all'>('stock');
  const [page, setPage] = useState(1);
  const [damage, setDamage] = useState<StockRow | null>(null);

  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), low: String(show === 'low'), all: String(show === 'all') });
  if (search) params.set('search', search);
  if (categoryId) params.set('categoryId', String(categoryId));
  if (brandId) params.set('brandId', String(brandId));
  const stock = useQuery({ queryKey: ['stock', 'list', params.toString()], queryFn: () => api.get<StockListResponse>(`/stock?${params}`), placeholderData: keepPreviousData });
  const filter = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setPage(1);
  };
  const store = locations.data?.find((location) => location.kind === 'store');
  const damaged = locations.data?.find((location) => location.kind === 'damaged');

  return (
    <>
      <PageHeader title={t('stock.title')}>{t('stock.intro')}</PageHeader>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search allowClear placeholder={t('products.search')} aria-label={t('products.search')} style={{ width: 280 }} onChange={(event) => filter(setSearch)(event.target.value.trim())} />
        <TreeSelect allowClear style={{ width: 200 }} placeholder={t('products.anyCategory')} treeData={categoryTree(categories.data)} treeDefaultExpandAll treeNodeLabelProp="label" value={categoryId} onChange={filter(setCategoryId)} />
        <Select allowClear showSearch optionFilterProp="label" style={{ width: 160 }} placeholder={t('products.anyBrand')} value={brandId} onChange={filter(setBrandId)} options={(brands.data ?? []).map((brand) => ({ value: brand.id, label: brand.name }))} />
        <Segmented
          value={show}
          onChange={(value) => filter(setShow)(value as typeof show)}
          options={[
            { value: 'stock', label: t('stock.inStock') },
            { value: 'low', label: t('stock.low') },
            { value: 'all', label: t('stock.everything') },
          ]}
        />
      </Space>
      {stock.data && (
        <Space size="large" style={{ marginBottom: 16 }}>
          <Statistic title={t('stock.items')} value={stock.data.totalQuantity} />
          {isAdmin && stock.data.totalValue !== undefined && <Statistic title={t('stock.valueAtCost')} value={money(stock.data.totalValue)} />}
        </Space>
      )}
      <Table<StockRow>
        rowKey="variantId"
        size="small"
        loading={stock.isLoading}
        dataSource={stock.data?.rows}
        pagination={{ current: page, pageSize: PAGE_SIZE, total: stock.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          {
            title: t('stock.item'),
            render: (_value, row) => (
              <Space direction="vertical" size={0}>
                <Link to={`/products/${row.productId}`}>{variantLabel(row)}</Link>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {row.sku}
                  {row.consigned && <Tag color="purple" style={{ marginLeft: 6 }}>{t('picker.consignedTag')}</Tag>}
                </Typography.Text>
              </Space>
            ),
          },
          { title: t('products.category'), render: (_value, row) => row.categoryName ?? '—' },
          ...(isAdmin ? [{ title: t('stock.supplier'), render: (_value: unknown, row: StockRow) => row.supplierName ?? '—' }] : []),
          {
            title: store?.name ?? t('stock.store'),
            align: 'right',
            render: (_value, row) => {
              const quantity = store ? (row.onHand[store.id] ?? 0) : 0;
              const low = row.reorderLevel !== null && quantity <= row.reorderLevel;
              return <Typography.Text type={low ? 'danger' : undefined} strong>{quantity}</Typography.Text>;
            },
          },
          { title: damaged?.name ?? t('stock.damaged'), align: 'right', render: (_value, row) => (damaged && row.onHand[damaged.id]) || '—' },
          { title: t('products.reorderLevel'), align: 'right', render: (_value, row) => row.reorderLevel ?? '—' },
          { title: t('products.price'), align: 'right', render: (_value, row) => money(row.price) },
          ...(isAdmin
            ? [
                { title: t('stock.unitCost'), align: 'right' as const, render: (_value: unknown, row: StockRow) => money(row.unitCost) },
                { title: t('stock.value'), align: 'right' as const, render: (_value: unknown, row: StockRow) => money(row.value) },
              ]
            : []),
          {
            title: '',
            align: 'right',
            render: (_value, row) =>
              store && (row.onHand[store.id] ?? 0) > 0 ? (
                <Button size="small" icon={<WarningOutlined />} onClick={() => setDamage(row)}>
                  {t('damage.report')}
                </Button>
              ) : null,
          },
        ]}
        onRow={(row) => ({ onDoubleClick: () => navigate(`/products/${row.productId}`) })}
      />
      {damage && (
        <ReportDamageDialog
          item={{ variantId: damage.variantId, title: damage.title, sizeName: damage.sizeName, colourName: damage.colourName, sku: damage.sku, onHand: store ? (damage.onHand[store.id] ?? 0) : 0 }}
          onClose={() => setDamage(null)}
        />
      )}
    </>
  );
}

// ---- Damaged goods ----

interface PickedItem {
  variantId: number;
  title: string;
  sizeName: string | null;
  colourName: string | null;
  sku: string;
  onHand: number;
}

function ReportDamageDialog({ item, onClose }: { item: PickedItem | null; onClose: () => void }) {
  const { t } = useTranslation();
  const reasons = useList('damage-reasons');
  const [picked, setPicked] = useState<PickedItem | null>(item);
  const [form] = Form.useForm<{ quantity: number; reasonId: number; note?: string }>();
  const { busy, run } = useAction();
  const save = (values: { quantity: number; reasonId: number; note?: string }) =>
    run(() => api.post('/damage-reports', { ...values, variantId: picked!.variantId }), { form, success: t('damage.reported'), invalidate: STOCK_KEYS, onDone: onClose });
  return (
    <Modal open title={t('damage.reportTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('damage.report')} okButtonProps={{ disabled: !picked }} confirmLoading={busy}>
      {picked ? (
        <Alert
          type="info"
          style={{ marginBottom: 16 }}
          message={`${picked.sku} · ${variantLabel(picked)}`}
          description={t('damage.onHand', { count: picked.onHand })}
          action={!item && <Button size="small" onClick={() => setPicked(null)}>{t('damage.another')}</Button>}
        />
      ) : (
        <div style={{ marginBottom: 16 }}>
          <VariantPicker autoFocus onPick={(hit: VariantHit) => setPicked(hit)} />
        </div>
      )}
      <Typography.Paragraph type="secondary">{t('damage.help')}</Typography.Paragraph>
      <Form name="reportDamage" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={{ quantity: 1 }}>
        <Space align="start" wrap>
          <Form.Item name="quantity" label={t('damage.quantity')} rules={[{ required: true, message: t('common.required') }]}>
            <InputNumber min={1} max={picked?.onHand || 1} precision={0} style={{ width: 100 }} />
          </Form.Item>
          <Form.Item name="reasonId" label={t('damage.reason')} rules={[{ required: true, message: t('common.required') }]}>
            <Select style={{ width: 220 }} options={(reasons.data ?? []).filter((r) => r.active).map((r) => ({ value: r.id, label: r.name }))} />
          </Form.Item>
        </Space>
        <Form.Item name="note" label={t('damage.note')}>
          <Input.TextArea maxLength={500} autoSize={{ minRows: 1, maxRows: 3 }} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

export function DamagedPage() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const [status, setStatus] = useState<'open' | 'all'>('open');
  const [reporting, setReporting] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const reports = useQuery({ queryKey: ['damage', status], queryFn: () => api.get<DamageReport[]>(`/damage-reports?status=${status}`) });
  return (
    <>
      <PageHeader
        title={t('damage.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setReporting(true)}>
            {t('damage.report')}
          </Button>
        }
      >
        {t('damage.intro')}
      </PageHeader>
      <Segmented
        style={{ marginBottom: 16 }}
        value={status}
        onChange={(value) => setStatus(value as typeof status)}
        options={[
          { value: 'open', label: t('damage.waiting') },
          { value: 'all', label: t('common.all') },
        ]}
      />
      <Table<DamageReport>
        rowKey="id"
        size="small"
        loading={reports.isLoading}
        dataSource={reports.data}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        onRow={(report) => ({ onClick: () => setOpen(report.id), style: { cursor: 'pointer' } })}
        columns={[
          { title: t('damage.number'), dataIndex: 'number' },
          { title: t('damage.date'), render: (_value, report) => dayjs(report.createdAt).format('YYYY-MM-DD') },
          { title: t('stock.item'), render: (_value, report) => `${report.sku} · ${variantLabel(report)}` },
          { title: t('damage.quantity'), dataIndex: 'quantity', align: 'right' },
          { title: t('damage.reason'), dataIndex: 'reasonName' },
          { title: t('damage.by'), render: (_value, report) => report.createdBy ?? '—' },
          { title: t('damage.status'), render: (_value, report) => <Tag color={DAMAGE_COLOURS[report.status]}>{t(`damageStatus.${report.status}`)}</Tag> },
          ...(isAdmin ? [{ title: t('stock.value'), align: 'right' as const, render: (_value: unknown, report: DamageReport) => money(report.value) }] : []),
          { title: '', render: (_value, report) => (report.thumbUrl ? <CameraOutlined /> : null) },
        ]}
      />
      {reporting && <ReportDamageDialog item={null} onClose={() => setReporting(false)} />}
      {open !== null && <DamageDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

interface DecisionValues {
  decision: 'write_off' | 'repaired' | 'for_sale' | 'return' | 'return_consignor' | 'pay_consignor';
  salePrice: number | null;
  amount: number | null;
  note?: string;
}

function DamageDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const navigate = useNavigate();
  const { busy, run } = useAction();
  const [form] = Form.useForm<DecisionValues>();
  const report = useQuery({ queryKey: ['damage', 'one', id], queryFn: () => api.get<DamageReport>(`/damage-reports/${id}`) });
  const decision = Form.useWatch('decision', form);
  const data = report.data;
  // A consignor's goods are given back or paid for, never written off (FR-N6); our own can go back to a supplier.
  const choices = data?.consignorId ? (['return_consignor', 'pay_consignor', 'repaired', 'for_sale'] as const) : (['write_off', 'repaired', 'for_sale', 'return'] as const);
  useEffect(() => {
    if (data) form.setFieldValue('decision', data.consignorId ? 'return_consignor' : 'write_off');
  }, [data, form]);
  const decide = (values: DecisionValues) => {
    if (values.decision === 'return') {
      navigate(`/supplier-returns/new?damage=${id}`);
      return;
    }
    void run(() => api.post(`/damage-reports/${id}/decision`, values), { form, success: t('common.saved'), invalidate: [...STOCK_KEYS, ['consignment']], onDone: onClose });
  };
  return (
    <Drawer open width={560} title={data ? `${data.number} · ${data.sku}` : t('damage.title')} onClose={onClose}>
      {data && (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <Descriptions
            column={1}
            size="small"
            items={[
              { key: 'item', label: t('stock.item'), children: <Link to={`/products/${data.productId}`}>{variantLabel(data)}</Link> },
              { key: 'quantity', label: t('damage.quantity'), children: data.quantity },
              { key: 'reason', label: t('damage.reason'), children: data.reasonName },
              ...(data.note ? [{ key: 'note', label: t('damage.note'), children: data.note }] : []),
              ...(data.consignorName ? [{ key: 'consignor', label: t('consignment.consignor'), children: data.consignorName }] : []),
              { key: 'by', label: t('damage.by'), children: `${data.createdBy ?? '—'}, ${dayjs(data.createdAt).format('YYYY-MM-DD HH:mm')}` },
              { key: 'status', label: t('damage.status'), children: <Tag color={DAMAGE_COLOURS[data.status]}>{t(`damageStatus.${data.status}`)}</Tag> },
              ...(data.salePrice !== null ? [{ key: 'price', label: t('damage.salePrice'), children: money(data.salePrice) }] : []),
              ...(data.decidedAt ? [{ key: 'decided', label: t('damage.decided'), children: `${data.decidedBy ?? '—'}, ${dayjs(data.decidedAt).format('YYYY-MM-DD HH:mm')}${data.decisionNote ? ` — ${data.decisionNote}` : ''}` }] : []),
              ...(isAdmin ? [{ key: 'value', label: t('stock.value'), children: money(data.value) }] : []),
            ]}
          />
          <Space direction="vertical">
            {data.photoUrl && <Image src={data.thumbUrl ?? undefined} preview={{ src: data.photoUrl }} width={200} />}
            <PhotoButtons onPhoto={(photo) => run(() => api.post(`/damage-reports/${id}/photo`, photo), { invalidate: [['damage']] })} />
          </Space>
          {isAdmin && data.status === 'open' && (
            <Card title={t('damage.decide')} size="small">
              <Form name="damageDecision" form={form} layout="vertical" requiredMark={false} onFinish={decide} initialValues={{ decision: 'write_off', salePrice: null, amount: null }}>
                <Form.Item name="decision">
                  <Radio.Group>
                    <Space direction="vertical">
                      {choices.map((value) => (
                        <Radio key={value} value={value}>
                          {t(`damage.decisions.${value}`)}
                        </Radio>
                      ))}
                    </Space>
                  </Radio.Group>
                </Form.Item>
                {decision === 'for_sale' && (
                  <Form.Item name="salePrice" label={t('damage.salePrice')} rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { min: 0 })]}>
                    <MoneyInput style={{ width: 180 }} />
                  </Form.Item>
                )}
                {decision === 'pay_consignor' && (
                  <Form.Item
                    name="amount"
                    label={t('damage.payAmount')}
                    extra={data.fixedPayout ? t('damage.payFixed', { amount: money(data.fixedPayout) }) : t('damage.payAgreed')}
                    rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { min: 0, optional: Boolean(data.fixedPayout) })]}
                  >
                    <MoneyInput style={{ width: 180 }} placeholder={data.fixedPayout ? money(data.fixedPayout) : undefined} />
                  </Form.Item>
                )}
                {decision !== 'return' && (
                  <Form.Item name="note" label={t('damage.note')}>
                    <Input maxLength={500} />
                  </Form.Item>
                )}
                <Button type="primary" htmlType="submit" loading={busy}>
                  {decision === 'return' ? t('damage.toReturn') : t('damage.saveDecision')}
                </Button>
              </Form>
            </Card>
          )}
        </Space>
      )}
    </Drawer>
  );
}

// ---- Opening stock ----

interface OpeningLine {
  key: number;
  hit: VariantHit;
  quantity: number;
  unitCost: number | null;
}

export function OpeningStockPage() {
  const { t } = useTranslation();
  const money = useMoney();
  const [entering, setEntering] = useState(false);
  const adjustments = useQuery({ queryKey: ['stock', 'adjustments'], queryFn: () => api.get<StockAdjustmentSummary[]>('/stock/adjustments') });
  return (
    <>
      <PageHeader
        title={t('opening.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEntering(true)}>
            {t('opening.add')}
          </Button>
        }
      >
        {t('opening.intro')}
      </PageHeader>
      <Table<StockAdjustmentSummary>
        rowKey="id"
        size="small"
        loading={adjustments.isLoading}
        dataSource={adjustments.data}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        columns={[
          { title: t('opening.number'), dataIndex: 'number' },
          { title: t('opening.date'), dataIndex: 'date' },
          { title: t('opening.location'), dataIndex: 'locationName' },
          { title: t('opening.lines'), dataIndex: 'lines', align: 'right' },
          { title: t('stock.items'), dataIndex: 'quantity', align: 'right' },
          { title: t('stock.value'), align: 'right', render: (_value, row) => money(row.value) },
          { title: t('opening.note'), render: (_value, row) => row.note ?? '' },
          { title: t('damage.by'), render: (_value, row) => row.createdBy ?? '—' },
        ]}
      />
      {entering && <OpeningStockDrawer onClose={() => setEntering(false)} />}
    </>
  );
}

function OpeningStockDrawer({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const locations = useLocations();
  const [lines, setLines] = useState<OpeningLine[]>([]);
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [locationId, setLocationId] = useState<number>();
  const [note, setNote] = useState('');
  const { busy, run } = useAction();
  const location = locationId ?? locations.data?.find((item) => item.kind === 'store')?.id;
  const update = (key: number, change: Partial<OpeningLine>) => setLines((all) => all.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const add = (hit: VariantHit) =>
    setLines((all) => {
      const existing = all.find((line) => line.hit.variantId === hit.variantId);
      if (existing) return all.map((line) => (line === existing ? { ...line, quantity: line.quantity + 1 } : line));
      return [...all, { key: Date.now() + Math.random(), hit, quantity: 1, unitCost: hit.consigned ? 0 : (hit.unitCost ?? null) }];
    });
  const total = lines.reduce((sum, line) => sum + line.quantity * (line.unitCost ?? 0), 0);
  const save = () =>
    run(
      () =>
        api.post('/stock/adjustments', {
          kind: 'opening',
          date: date.format('YYYY-MM-DD'),
          locationId: location,
          note: note || null,
          lines: lines.map((line) => ({ variantId: line.hit.variantId, quantity: line.quantity, unitCost: line.unitCost })),
        }),
      { success: t('opening.saved'), invalidate: STOCK_KEYS, onDone: onClose },
    );
  return (
    <Drawer
      open
      width={920}
      title={t('opening.add')}
      onClose={onClose}
      extra={
        <Button type="primary" loading={busy} disabled={lines.length === 0 || lines.some((line) => !line.quantity || (line.unitCost === null && !line.hit.consigned) || Number.isNaN(line.unitCost))} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      }
    >
      <Space wrap style={{ marginBottom: 16 }}>
        <DatePicker value={date} onChange={(value) => value && setDate(value)} allowClear={false} aria-label={t('opening.date')} />
        <Select style={{ width: 160 }} value={location} onChange={setLocationId} options={(locations.data ?? []).map((item) => ({ value: item.id, label: item.name }))} aria-label={t('opening.location')} />
        <Input style={{ width: 300 }} placeholder={t('opening.note')} value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
      </Space>
      <VariantPicker autoFocus onPick={add} />
      <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
        {t('opening.help')}
      </Typography.Paragraph>
      <Table<OpeningLine>
        rowKey="key"
        size="small"
        pagination={false}
        dataSource={lines}
        columns={[
          { title: t('stock.item'), render: (_value, line) => `${line.hit.sku} · ${variantLabel(line.hit)}` },
          {
            title: t('opening.quantity'),
            width: 120,
            render: (_value, line) => <InputNumber min={1} max={100000} precision={0} value={line.quantity} onChange={(value) => update(line.key, { quantity: value ?? 0 })} aria-label={t('opening.quantity')} />,
          },
          {
            title: t('opening.unitCost'),
            width: 180,
            render: (_value, line) =>
              line.hit.consigned ? (
                <Tag color="purple">{t('picker.consignedTag')}</Tag>
              ) : (
                <MoneyInput value={line.unitCost} onChange={(value) => update(line.key, { unitCost: value })} aria-label={t('opening.unitCost')} />
              ),
          },
          { title: t('stock.value'), align: 'right', render: (_value, line) => money(line.quantity * (line.unitCost ?? 0)) },
          { title: '', width: 50, render: (_value, line) => <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
        ]}
        summary={() =>
          lines.length > 0 && (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={3}>
                <strong>{t('opening.total')}</strong>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right">
                <strong>{money(total)}</strong>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={2} />
            </Table.Summary.Row>
          )
        }
      />
    </Drawer>
  );
}
