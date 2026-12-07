/**
 * Stock counts (FR-G9): start a count of everything, a category or a brand; scan or type what is on the shelves; post
 * it, and the differences become gains and losses at cost.
 */
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, Form, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Space, Statistic, Table, Tag, TreeSelect, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { StockCountDetail, StockCountLine, StockCountSummary, VariantHit } from '@sm/shared';
import { api } from '../../api';
import { PageHeader } from '../../components/PageHeader';
import { VariantPicker } from '../../components/VariantPicker';
import { categoryTree, useCategories, useList, useLocations, useMoney, variantLabel } from '../../data';
import { useAction, useNotify } from '../../notify';

const STATUS_COLOURS = { draft: 'orange', posted: 'green', cancelled: 'default' } as const;

export function CountsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const counts = useQuery({ queryKey: ['stock-counts'], queryFn: () => api.get<StockCountSummary[]>('/stock-counts') });
  return (
    <>
      <PageHeader
        title={t('counts.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setStarting(true)}>
            {t('counts.start')}
          </Button>
        }
      >
        {t('counts.intro')}
      </PageHeader>
      <Table<StockCountSummary>
        rowKey="id"
        size="small"
        loading={counts.isLoading}
        dataSource={counts.data}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        onRow={(count) => ({ onClick: () => navigate(`/stock/counts/${count.id}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: t('counts.number'), dataIndex: 'number' },
          { title: t('counts.started'), render: (_value, count) => dayjs(count.createdAt).format('YYYY-MM-DD HH:mm') },
          { title: t('opening.location'), dataIndex: 'locationName' },
          { title: t('counts.scope'), render: (_value, count) => (count.scope === 'all' ? t('counts.everything') : `${t(`counts.scopes.${count.scope}`)}: ${count.scopeName ?? '—'}`) },
          { title: t('counts.progress'), render: (_value, count) => t('counts.countedOf', { counted: count.counted, lines: count.lines }) },
          { title: t('damage.status'), render: (_value, count) => <Tag color={STATUS_COLOURS[count.status]}>{t(`counts.statuses.${count.status}`)}</Tag> },
        ]}
      />
      {starting && <StartCountDialog onClose={() => setStarting(false)} />}
    </>
  );
}

function StartCountDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locations = useLocations();
  const categories = useCategories();
  const brands = useList('brands');
  const [form] = Form.useForm<{ locationId: number; scope: 'all' | 'category' | 'brand'; scopeId: number | null; note?: string }>();
  const scope = Form.useWatch('scope', form);
  const { busy, run } = useAction();
  // The locations may arrive after the dialog opens: then start with the Store.
  const store = locations.data?.find((item) => item.kind === 'store')?.id;
  useEffect(() => {
    if (store !== undefined && form.getFieldValue('locationId') === undefined) form.setFieldValue('locationId', store);
  }, [store, form]);
  return (
    <Modal open title={t('counts.start')} onCancel={onClose} onOk={() => form.submit()} okText={t('counts.start')} confirmLoading={busy}>
      <Form
        name="startCount"
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{ locationId: store, scope: 'all', scopeId: null }}
        onFinish={(values) =>
          run(
            async () => {
              const created = await api.post<{ id: number }>('/stock-counts', { ...values, scopeId: values.scope === 'all' ? null : values.scopeId });
              navigate(`/stock/counts/${created.id}`);
            },
            { form, invalidate: [['stock-counts']] },
          )
        }
      >
        <Form.Item name="locationId" label={t('opening.location')} rules={[{ required: true, message: t('common.required') }]}>
          <Select options={(locations.data ?? []).map((item) => ({ value: item.id, label: item.name }))} />
        </Form.Item>
        <Form.Item name="scope" label={t('counts.scope')}>
          <Segmented
            options={(['all', 'category', 'brand'] as const).map((value) => ({ value, label: value === 'all' ? t('counts.everything') : t(`counts.scopes.${value}`) }))}
            onChange={() => form.setFieldValue('scopeId', null)}
          />
        </Form.Item>
        {scope === 'category' && (
          <Form.Item name="scopeId" label={t('products.category')} rules={[{ required: true, message: t('common.required') }]}>
            <TreeSelect treeData={categoryTree(categories.data)} treeDefaultExpandAll treeNodeLabelProp="label" />
          </Form.Item>
        )}
        {scope === 'brand' && (
          <Form.Item name="scopeId" label={t('products.brand')} rules={[{ required: true, message: t('common.required') }]}>
            <Select showSearch optionFilterProp="label" options={(brands.data ?? []).map((brand) => ({ value: brand.id, label: brand.name }))} />
          </Form.Item>
        )}
        <Form.Item name="note" label={t('opening.note')}>
          <Input maxLength={500} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

export function CountPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const money = useMoney();
  const notify = useNotify();
  const navigate = useNavigate();
  const { busy, run } = useAction();
  const count = useQuery({ queryKey: ['stock-counts', Number(id)], queryFn: () => api.get<StockCountDetail>(`/stock-counts/${id}`) });
  const [counted, setCounted] = useState<Map<number, number | null>>(new Map());
  const [dirty, setDirty] = useState(false);
  const [view, setView] = useState<'all' | 'differences' | 'uncounted'>('all');
  const [search, setSearch] = useState('');
  const [posting, setPosting] = useState(false);
  const data = count.data;

  useEffect(() => {
    if (data && !dirty) setCounted(new Map(data.rows.map((row) => [row.variantId, row.counted])));
  }, [data, dirty]);

  const isDraft = data?.status === 'draft';
  const valueOf = (row: StockCountLine) => counted.get(row.variantId) ?? null;
  const rows = useMemo(() => {
    const text = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((row) => {
      const value = counted.get(row.variantId) ?? null;
      if (view === 'uncounted' && value !== null) return false;
      if (view === 'differences' && (value === null || value === row.expected)) return false;
      return !text || [row.sku, row.title, row.barcode ?? ''].some((field) => field.toLowerCase().includes(text));
    });
  }, [data, counted, view, search]);
  const totals = useMemo(() => {
    let gain = 0;
    let loss = 0;
    for (const row of data?.rows ?? []) {
      const value = counted.get(row.variantId);
      if (value === null || value === undefined) continue;
      const difference = (value - row.expected) * row.unitCost;
      if (difference > 0) gain += difference;
      else loss -= difference;
    }
    return { gain, loss };
  }, [data, counted]);

  const set = (variantId: number, value: number | null) => {
    setCounted((map) => new Map(map).set(variantId, value));
    setDirty(true);
  };
  const scan = (hit: VariantHit) => {
    if (!data?.rows.some((row) => row.variantId === hit.variantId)) {
      notify.error(t('counts.notInCount', { sku: hit.sku }));
      return;
    }
    set(hit.variantId, (counted.get(hit.variantId) ?? 0) + 1);
  };
  const lines = () => [...counted.entries()].map(([variantId, value]) => ({ variantId, counted: value }));
  const save = () => run(() => api.put(`/stock-counts/${id}/lines`, { lines: lines() }), { success: t('common.saved'), invalidate: [['stock-counts']], onDone: () => setDirty(false) });

  if (!data) return <Card loading />;
  return (
    <>
      <Button type="text" onClick={() => navigate('/stock/counts')} style={{ paddingLeft: 0 }}>
        ← {t('counts.title')}
      </Button>
      <PageHeader
        title={`${data.number} · ${data.locationName}`}
        extra={
          isDraft && (
            <>
              <Popconfirm title={t('counts.cancelConfirm')} onConfirm={() => run(() => api.post(`/stock-counts/${id}/cancel`), { invalidate: [['stock-counts']] })}>
                <Button>{t('counts.cancel')}</Button>
              </Popconfirm>
              <Button onClick={() => void save()} loading={busy} disabled={!dirty}>
                {t('counts.saveDraft')}
              </Button>
              <Button type="primary" onClick={() => setPosting(true)}>
                {t('counts.post')}
              </Button>
            </>
          )
        }
      >
        {data.scope === 'all' ? t('counts.everything') : `${t(`counts.scopes.${data.scope}`)}: ${data.scopeName ?? '—'}`} · <Tag color={STATUS_COLOURS[data.status]}>{t(`counts.statuses.${data.status}`)}</Tag>
      </PageHeader>
      {isDraft && (
        <Card size="small" style={{ marginBottom: 16 }}>
          <Space direction="vertical" style={{ width: '100%' }}>
            <Typography.Text>{t('counts.scanHelp')}</Typography.Text>
            <VariantPicker autoFocus onPick={scan} placeholder={t('counts.scan')} />
          </Space>
        </Card>
      )}
      <Space size="large" wrap style={{ marginBottom: 16 }}>
        <Statistic title={t('counts.progress')} value={`${[...counted.values()].filter((value) => value !== null).length} / ${data.rows.length}`} />
        <Statistic title={t('counts.gains')} value={money(totals.gain)} valueStyle={{ color: 'var(--sm-success)' }} />
        <Statistic title={t('counts.losses')} value={money(totals.loss)} valueStyle={{ color: 'var(--sm-error)' }} />
      </Space>
      <Space wrap style={{ marginBottom: 12 }}>
        <Segmented
          value={view}
          onChange={(value) => setView(value as typeof view)}
          options={[
            { value: 'all', label: t('common.all') },
            { value: 'uncounted', label: t('counts.uncounted') },
            { value: 'differences', label: t('counts.differences') },
          ]}
        />
        <Input.Search allowClear placeholder={t('products.search')} style={{ width: 260 }} onChange={(event) => setSearch(event.target.value)} />
      </Space>
      {dirty && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={t('counts.unsaved')} />}
      <Table<StockCountLine>
        rowKey="variantId"
        size="small"
        dataSource={rows}
        pagination={{ pageSize: 100, hideOnSinglePage: true }}
        columns={[
          { title: t('stock.item'), render: (_value, row) => <Link to={`/products/${row.productId}`}>{variantLabel(row)}</Link> },
          { title: t('products.sku'), dataIndex: 'sku' },
          { title: t('counts.expected'), dataIndex: 'expected', align: 'right' },
          {
            title: t('counts.counted'),
            align: 'right',
            render: (_value, row) =>
              isDraft ? (
                <InputNumber
                  min={0}
                  max={1_000_000}
                  precision={0}
                  value={valueOf(row)}
                  onChange={(value) => set(row.variantId, value)}
                  aria-label={t('counts.countFor', { sku: row.sku })}
                  style={{ width: 90 }}
                />
              ) : (
                (row.counted ?? '—')
              ),
          },
          {
            title: t('counts.difference'),
            align: 'right',
            render: (_value, row) => {
              const value = valueOf(row);
              if (value === null) return '—';
              const difference = value - row.expected;
              return <Typography.Text type={difference < 0 ? 'danger' : difference > 0 ? 'success' : undefined}>{difference > 0 ? `+${difference}` : difference}</Typography.Text>;
            },
          },
          {
            title: t('stock.value'),
            align: 'right',
            render: (_value, row) => {
              const value = valueOf(row);
              return value === null ? '—' : money((value - row.expected) * row.unitCost);
            },
          },
        ]}
      />
      {posting && <PostCountDialog id={Number(id)} lines={lines()} dirty={dirty} onClose={() => setPosting(false)} onPosted={() => setDirty(false)} />}
    </>
  );
}

function PostCountDialog({ id, lines, dirty, onClose, onPosted }: { id: number; lines: Array<{ variantId: number; counted: number | null }>; dirty: boolean; onClose: () => void; onPosted: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [zero, setZero] = useState(false);
  const { busy, run } = useAction();
  const [result, setResult] = useState<{ gained: number; lost: number; value: number } | null>(null);
  const post = () =>
    run(
      async () => {
        if (dirty) await api.put(`/stock-counts/${id}/lines`, { lines });
        setResult(await api.post<{ gained: number; lost: number; value: number }>(`/stock-counts/${id}/post`, { zeroUncounted: zero }));
        onPosted();
      },
      { invalidate: [['stock-counts'], ['stock'], ['products']] },
    );
  return (
    <Modal
      open
      title={t('counts.post')}
      onCancel={onClose}
      onOk={() => (result ? onClose() : void post())}
      okText={result ? t('common.close') : t('counts.post')}
      confirmLoading={busy}
      cancelButtonProps={{ style: result ? { display: 'none' } : undefined }}
    >
      {result ? (
        <Alert type="success" showIcon message={t('counts.posted', { gained: result.gained, lost: result.lost, value: money(result.value) })} />
      ) : (
        <Space direction="vertical">
          <Typography.Paragraph>{t('counts.postHelp')}</Typography.Paragraph>
          <Checkbox checked={zero} onChange={(event) => setZero(event.target.checked)}>
            {t('counts.zeroUncounted')}
          </Checkbox>
        </Space>
      )}
    </Modal>
  );
}
