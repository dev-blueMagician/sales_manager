/**
 * E-shops (FR-E1, FR-E2): online shops and marketplaces that sell our goods, take the customer's money and pay us
 * later, less their commission. The commission can be set per product (on the product), per category, or by default.
 */
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Checkbox, Col, Form, Input, InputNumber, Modal, Row, Segmented, Select, Space, Switch, Table, Tag, TreeSelect, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EshopSummary, SettlementPeriod } from '@sm/shared';
import { api } from '../api';
import { CommissionInput, commissionRule, useCommissionText, type CommissionValue } from '../components/CommissionInput';
import { decimalRule, MoneyInput, PercentInput } from '../components/DecimalInput';
import { PageHeader } from '../components/PageHeader';
import { categoryTree, useCategories, useCurrencies, useEshops, useHome, useMoney } from '../data';
import { useAction } from '../notify';

export function EshopsPage() {
  const { t } = useTranslation();
  const eshops = useEshops();
  const money = useMoney();
  const commissionText = useCommissionText();
  const [editing, setEditing] = useState<EshopSummary | 'new' | null>(null);
  return (
    <>
      <PageHeader
        title={t('eshops.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>
            {t('eshops.add')}
          </Button>
        }
      >
        {t('eshops.intro')}
      </PageHeader>
      <Table<EshopSummary>
        rowKey="id"
        loading={eshops.isLoading}
        dataSource={eshops.data}
        pagination={false}
        columns={[
          { title: t('eshops.name'), render: (_value, eshop) => <Space>{eshop.name}{!eshop.active && <Tag>{t('common.inactive')}</Tag>}</Space> },
          { title: t('eshops.commission'), render: (_value, eshop) => (eshop.commission ? commissionText(eshop.commission, money) : '—') },
          { title: t('eshops.categoryRules'), render: (_value, eshop) => eshop.categoryRules?.length || '—' },
          { title: t('eshops.orderFee'), align: 'right', render: (_value, eshop) => (eshop.orderFee ? money(eshop.orderFee) : '—') },
          { title: t('eshops.settlement'), render: (_value, eshop) => (eshop.settlementPeriod ? t(`settlement.${eshop.settlementPeriod}`) : '—') },
          { title: t('eshops.currency'), dataIndex: 'currencyCode' },
          {
            title: '',
            align: 'right',
            render: (_value, eshop) => (
              <Button size="small" onClick={() => setEditing(eshop)}>
                {t('common.edit')}
              </Button>
            ),
          },
        ]}
      />
      {editing && <EshopDialog eshop={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

interface EshopValues {
  name: string;
  contact?: string;
  phone?: string;
  website?: string;
  currencyCode: string;
  settlementPeriod: SettlementPeriod;
  paymentTermsDays: number;
  commission: CommissionValue;
  orderFee: number | null;
  commissionOnDelivery: boolean;
  returnKeepBasisPoints: number | null;
  notes?: string;
  active: boolean;
  categoryRules: Array<{ categoryId?: number; rule: CommissionValue }>;
}

function EshopDialog({ eshop, onClose }: { eshop: EshopSummary | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<EshopValues>();
  const { busy, run } = useAction();
  const currencies = useCurrencies();
  const categories = useCategories();
  const home = useHome();
  const messages = { required: t('common.required'), invalid: t('common.percentInvalid') };

  function save(values: EshopValues) {
    const { categoryRules, ...terms } = values;
    const body = { ...terms, orderFee: terms.orderFee ?? 0, returnKeepBasisPoints: terms.returnKeepBasisPoints ?? 0 };
    const rules = categoryRules.filter((row) => row.categoryId !== undefined && row.rule.value !== null).map((row) => ({ categoryId: row.categoryId, rule: row.rule }));
    void run(
      async () => {
        const id = eshop ? eshop.id : (await api.post<{ id: number }>('/eshops', body)).id;
        if (eshop) await api.put(`/eshops/${id}`, body);
        await api.put(`/eshops/${id}/category-commissions`, { rules });
      },
      { form, success: t('common.saved'), invalidate: [['eshops'], ['products']], onDone: onClose },
    );
  }

  const initial: Partial<EshopValues> = eshop
    ? {
        name: eshop.name,
        contact: eshop.contact ?? undefined,
        phone: eshop.phone ?? undefined,
        website: eshop.website ?? undefined,
        currencyCode: eshop.currencyCode,
        settlementPeriod: eshop.settlementPeriod,
        paymentTermsDays: eshop.paymentTermsDays,
        commission: eshop.commission,
        orderFee: eshop.orderFee ?? null,
        commissionOnDelivery: eshop.commissionOnDelivery,
        returnKeepBasisPoints: eshop.returnKeepBasisPoints ?? null,
        notes: eshop.notes ?? undefined,
        active: eshop.active,
        categoryRules: eshop.categoryRules ?? [],
      }
    : {
        currencyCode: home.code,
        settlementPeriod: 'monthly',
        paymentTermsDays: 0,
        commission: { kind: 'percent', value: null },
        orderFee: null,
        commissionOnDelivery: false,
        returnKeepBasisPoints: null,
        active: true,
        categoryRules: [],
      };

  return (
    <Modal open width={720} title={eshop ? t('eshops.editTitle', { name: eshop.name }) : t('eshops.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form<EshopValues> name="eshop" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={initial}>
        <Space align="start" wrap>
          <Form.Item name="name" label={t('eshops.name')} rules={[{ required: true, message: t('common.required') }]}>
            <Input maxLength={60} autoFocus style={{ width: 240 }} />
          </Form.Item>
          <Form.Item name="website" label={t('eshops.website')}>
            <Input maxLength={200} style={{ width: 260 }} />
          </Form.Item>
        </Space>
        <Space align="start" wrap>
          <Form.Item name="contact" label={t('eshops.contact')}>
            <Input maxLength={60} />
          </Form.Item>
          <Form.Item name="phone" label={t('eshops.phone')}>
            <Input maxLength={40} />
          </Form.Item>
        </Space>
        <Typography.Title level={5}>{t('eshops.terms')}</Typography.Title>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item name="commission" label={t('eshops.defaultCommission')} rules={[commissionRule(messages)]}>
              <CommissionInput />
            </Form.Item>
          </Col>
          <Col xs={12} md={6}>
            <Form.Item name="orderFee" label={t('eshops.orderFee')} rules={[decimalRule({ required: '', invalid: t('common.amountInvalid') }, { optional: true, min: 0 })]}>
              <MoneyInput placeholder="0" />
            </Form.Item>
          </Col>
          <Col xs={12} md={6}>
            <Form.Item
              name="returnKeepBasisPoints"
              label={t('eshops.returnKeep')}
              tooltip={t('eshops.returnKeepHelp')}
              rules={[decimalRule({ required: '', invalid: t('common.percentInvalid') }, { optional: true, min: 0, max: 10_000 })]}
            >
              <PercentInput placeholder="0" />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="commissionOnDelivery" valuePropName="checked" extra={t('eshops.onDeliveryHelp')}>
          <Checkbox>{t('eshops.onDelivery')}</Checkbox>
        </Form.Item>
        <Row gutter={16}>
          <Col xs={24} md={8}>
            <Form.Item name="settlementPeriod" label={t('eshops.settlement')}>
              <Segmented options={(['weekly', 'monthly'] as const).map((value) => ({ value, label: t(`settlement.${value}`) }))} />
            </Form.Item>
          </Col>
          <Col xs={12} md={8}>
            <Form.Item name="paymentTermsDays" label={t('eshops.paymentTerms')}>
              <InputNumber min={0} max={365} precision={0} addonAfter={t('suppliers.days')} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col xs={12} md={8}>
            <Form.Item name="currencyCode" label={t('eshops.currency')} tooltip={t('eshops.currencyHelp')}>
              <Select options={(currencies.data ?? []).filter((c) => c.active || c.code === eshop?.currencyCode).map((c) => ({ value: c.code, label: c.code }))} />
            </Form.Item>
          </Col>
        </Row>

        <Typography.Title level={5}>{t('eshops.categoryRules')}</Typography.Title>
        <Typography.Paragraph type="secondary">{t('eshops.categoryRulesHelp')}</Typography.Paragraph>
        <Form.List name="categoryRules">
          {(fields, { add, remove }) => (
            <>
              {fields.map((field) => (
                <Space key={field.key} align="baseline" wrap>
                  <Form.Item name={[field.name, 'categoryId']} rules={[{ required: true, message: t('common.required') }]} style={{ marginBottom: 8 }}>
                    <TreeSelect style={{ width: 240 }} treeData={categoryTree(categories.data)} treeDefaultExpandAll placeholder={t('eshops.pickCategory')} treeNodeLabelProp="label" />
                  </Form.Item>
                  <Form.Item name={[field.name, 'rule']} rules={[commissionRule(messages)]} style={{ marginBottom: 8 }}>
                    <CommissionInput />
                  </Form.Item>
                  <Button danger icon={<DeleteOutlined />} onClick={() => remove(field.name)} aria-label={t('common.remove')} />
                </Space>
              ))}
              <Button icon={<PlusOutlined />} onClick={() => add({ rule: { kind: 'percent', value: null } })}>
                {t('eshops.addCategoryRule')}
              </Button>
            </>
          )}
        </Form.List>

        <Form.Item name="notes" label={t('eshops.notes')} style={{ marginTop: 16 }}>
          <Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} />
        </Form.Item>
        <Form.Item name="active" label={t('common.active')} valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
