/** Suppliers ("providers") and consignors (FR-P1). One supplier can do both. */
import { PlusOutlined } from '@ant-design/icons';
import { Button, Checkbox, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { formatPercent, PAYOUT_KINDS, type PayoutKind, type SupplierBalance, type SupplierSummary } from '@sm/shared';
import { api } from '../api';
import { decimalRule, MoneyInput, PercentInput } from '../components/DecimalInput';
import { PageHeader } from '../components/PageHeader';
import { useCurrencies, useFormatIn, useHome, useMoney, useSuppliers } from '../data';
import { useAction } from '../notify';

export function SuppliersPage() {
  const { t } = useTranslation();
  const suppliers = useSuppliers();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<'all' | 'sells' | 'consigns'>('all');
  const [editing, setEditing] = useState<SupplierSummary | 'new' | null>(null);
  const money = useMoney();
  const formatIn = useFormatIn();
  const payables = useQuery({ queryKey: ['payables'], queryFn: () => api.get<SupplierBalance[]>('/payables') });

  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return (suppliers.data ?? []).filter(
      (supplier) =>
        (role === 'all' || (role === 'sells' ? supplier.sellsToUs : supplier.consignsToUs)) &&
        (!text || [supplier.name, supplier.contactPerson, supplier.phone].some((field) => field?.toLowerCase().includes(text))),
    );
  }, [suppliers.data, search, role]);

  return (
    <>
      <PageHeader
        title={t('suppliers.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>
            {t('suppliers.add')}
          </Button>
        }
      >
        {t('suppliers.intro')}
      </PageHeader>
      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search allowClear placeholder={t('suppliers.search')} aria-label={t('suppliers.search')} onChange={(event) => setSearch(event.target.value)} style={{ width: 280 }} />
        <Select
          value={role}
          onChange={setRole}
          style={{ width: 200 }}
          options={[
            { value: 'all', label: t('suppliers.everyone') },
            { value: 'sells', label: t('suppliers.sellsToUs') },
            { value: 'consigns', label: t('suppliers.consignsToUs') },
          ]}
        />
      </Space>
      <Table<SupplierSummary>
        rowKey="id"
        loading={suppliers.isLoading}
        dataSource={shown}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        onRow={(supplier) => ({ onDoubleClick: () => setEditing(supplier) })}
        columns={[
          {
            title: t('suppliers.name'),
            render: (_value, supplier) => (
              <Space>
                <Link to={`/suppliers/${supplier.id}`}>{supplier.name}</Link>
                {!supplier.active && <Tag>{t('common.inactive')}</Tag>}
              </Space>
            ),
          },
          {
            title: t('suppliers.role'),
            render: (_value, supplier) => (
              <Space size={4} wrap>
                {supplier.sellsToUs && <Tag color="blue">{t('suppliers.sells')}</Tag>}
                {supplier.consignsToUs && <Tag color="purple">{t('suppliers.consigns')}</Tag>}
              </Space>
            ),
          },
          { title: t('suppliers.contact'), render: (_value, supplier) => [supplier.contactPerson, supplier.phone].filter(Boolean).join(', ') || '—' },
          { title: t('suppliers.currency'), dataIndex: 'currencyCode' },
          {
            title: t('suppliers.owed'),
            align: 'right',
            render: (_value, supplier) => {
              const owed = (payables.data ?? []).filter((b) => b.supplierId === supplier.id && b.owed !== 0);
              return owed.length ? (
                <Space direction="vertical" size={0}>
                  {owed.map((b) => (
                    <Typography.Text key={b.currencyCode} type={b.overdue > 0 ? 'danger' : undefined}>
                      {formatIn(b.owed, b.currencyCode)}
                    </Typography.Text>
                  ))}
                </Space>
              ) : (
                '—'
              );
            },
          },
          { title: t('suppliers.terms'), render: (_value, supplier) => (supplier.sellsToUs ? t('suppliers.termsDays', { count: supplier.paymentTermsDays }) : '—') },
          {
            title: t('suppliers.payout'),
            render: (_value, supplier) => {
              const rule = supplier.payoutRule;
              if (!rule) return '—';
              const amount = rule.kind.endsWith('_percent') ? formatPercent(rule.value) : money(rule.value);
              return t(`payoutKinds.${rule.kind}`, { amount });
            },
          },
          {
            title: '',
            align: 'right',
            render: (_value, supplier) => (
              <Button size="small" onClick={() => setEditing(supplier)}>
                {t('common.edit')}
              </Button>
            ),
          },
        ]}
      />
      {editing && <SupplierDialog supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

interface SupplierValues {
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  currencyCode: string;
  paymentTermsDays: number;
  roles: Array<'sells' | 'consigns'>;
  payoutKind?: PayoutKind;
  payoutValue?: number | null;
  notes?: string;
  active: boolean;
}

function SupplierDialog({ supplier, onClose }: { supplier: SupplierSummary | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<SupplierValues>();
  const { busy, run } = useAction();
  const currencies = useCurrencies();
  const home = useHome();
  const roles = Form.useWatch('roles', form) ?? [];
  const consigns = roles.includes('consigns');
  const sells = roles.includes('sells');
  const payoutKind = Form.useWatch('payoutKind', form);
  const isPercent = payoutKind?.endsWith('_percent') ?? true;

  function save(values: SupplierValues) {
    const { payoutKind: kind, payoutValue, roles: picked, ...rest } = values;
    const consignsToUs = picked.includes('consigns');
    const body = { ...rest, sellsToUs: picked.includes('sells'), consignsToUs, payoutRule: consignsToUs && kind && payoutValue !== null && payoutValue !== undefined ? { kind, value: payoutValue } : null };
    void run(() => (supplier ? api.put(`/suppliers/${supplier.id}`, body) : api.post('/suppliers', body)), {
      form,
      success: t('common.saved'),
      invalidate: [['suppliers']],
      onDone: onClose,
    });
  }

  const initial: Partial<SupplierValues> = supplier
    ? {
        ...supplier,
        contactPerson: supplier.contactPerson ?? undefined,
        phone: supplier.phone ?? undefined,
        email: supplier.email ?? undefined,
        address: supplier.address ?? undefined,
        notes: supplier.notes ?? undefined,
        roles: [...(supplier.sellsToUs ? (['sells'] as const) : []), ...(supplier.consignsToUs ? (['consigns'] as const) : [])],
        payoutKind: supplier.payoutRule?.kind ?? 'consignor_percent',
        payoutValue: supplier.payoutRule?.value ?? null,
      }
    : { currencyCode: home.code, paymentTermsDays: 0, roles: ['sells'], payoutKind: 'consignor_percent', payoutValue: null, active: true };

  return (
    <Modal open width={640} title={supplier ? t('suppliers.editTitle', { name: supplier.name }) : t('suppliers.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form<SupplierValues> name="supplier" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={initial}>
        <Form.Item name="name" label={t('suppliers.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={80} autoFocus />
        </Form.Item>
        <Form.Item name="roles" label={t('suppliers.role')} rules={[{ type: 'array', min: 1, message: t('suppliers.pickRole') }]}>
          <Checkbox.Group
            options={[
              { value: 'sells', label: t('suppliers.sellsToUs') },
              { value: 'consigns', label: t('suppliers.consignsToUs') },
            ]}
          />
        </Form.Item>
        <Space align="start" wrap>
          <Form.Item name="contactPerson" label={t('suppliers.contactPerson')}>
            <Input maxLength={60} />
          </Form.Item>
          <Form.Item name="phone" label={t('suppliers.phone')}>
            <Input maxLength={40} />
          </Form.Item>
          <Form.Item name="email" label={t('suppliers.email')}>
            <Input maxLength={80} />
          </Form.Item>
        </Space>
        <Form.Item name="address" label={t('suppliers.address')}>
          <Input.TextArea maxLength={300} autoSize={{ minRows: 1, maxRows: 3 }} />
        </Form.Item>
        <Space align="start" wrap>
          <Form.Item name="currencyCode" label={t('suppliers.currency')} rules={[{ required: true, message: t('common.required') }]}>
            <Select style={{ width: 120 }} options={(currencies.data ?? []).filter((c) => c.active || c.code === supplier?.currencyCode).map((c) => ({ value: c.code, label: c.code }))} />
          </Form.Item>
          {sells && (
            <Form.Item name="paymentTermsDays" label={t('suppliers.terms')} extra={t('suppliers.termsHelp')}>
              <InputNumber min={0} max={365} precision={0} addonAfter={t('suppliers.days')} style={{ width: 160 }} />
            </Form.Item>
          )}
        </Space>
        {consigns && (
          <div>
            <Typography.Text strong>{t('suppliers.payoutTitle')}</Typography.Text>
            <Typography.Paragraph type="secondary">{t('suppliers.payoutHelp')}</Typography.Paragraph>
            <Space align="start" wrap>
              <Form.Item name="payoutKind">
                <Select
                  style={{ width: 260 }}
                  options={PAYOUT_KINDS.map((kind) => ({ value: kind, label: t(`payoutKindNames.${kind}`) }))}
                  onChange={() => form.setFieldValue('payoutValue', null)}
                />
              </Form.Item>
              <Form.Item
                name="payoutValue"
                rules={[decimalRule({ required: '', invalid: isPercent ? t('common.percentInvalid') : t('common.amountInvalid') }, { optional: true, min: 0, max: isPercent ? 10_000 : undefined })]}
              >
                {isPercent ? <PercentInput style={{ width: 120 }} aria-label={t('suppliers.payoutValue')} /> : <MoneyInput style={{ width: 160 }} aria-label={t('suppliers.payoutValue')} />}
              </Form.Item>
            </Space>
          </div>
        )}
        <Form.Item name="notes" label={t('suppliers.notes')}>
          <Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} />
        </Form.Item>
        <Form.Item name="active" label={t('common.active')} valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
