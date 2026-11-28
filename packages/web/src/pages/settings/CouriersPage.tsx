/** Couriers, the "deliverers" (section 9.2, D8): the store's own staff or a courier company. */
import { PlusOutlined } from '@ant-design/icons';
import { Button, Form, Input, Modal, Segmented, Space, Switch, Table, Tag } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CourierKind, CourierSummary } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { useCouriers, useMoney } from '../../data';
import { useAction } from '../../notify';

export function CouriersPage() {
  const { t } = useTranslation();
  const couriers = useCouriers();
  const money = useMoney();
  const [editing, setEditing] = useState<CourierSummary | 'new' | null>(null);
  return (
    <>
      <PageHeader
        title={t('couriers.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>
            {t('couriers.add')}
          </Button>
        }
      >
        {t('couriers.intro')}
      </PageHeader>
      <Table<CourierSummary>
        rowKey="id"
        loading={couriers.isLoading}
        dataSource={couriers.data}
        pagination={false}
        columns={[
          { title: t('couriers.name'), render: (_value, courier) => <Space>{courier.name}{!courier.active && <Tag>{t('common.inactive')}</Tag>}</Space> },
          { title: t('couriers.kind'), render: (_value, courier) => <Tag color={courier.kind === 'staff' ? 'green' : 'blue'}>{t(`courierKinds.${courier.kind}`)}</Tag> },
          { title: t('couriers.company'), render: (_value, courier) => courier.company ?? '—' },
          { title: t('couriers.phone'), render: (_value, courier) => courier.phone ?? '—' },
          { title: t('couriers.defaultFee'), align: 'right', render: (_value, courier) => money(courier.defaultFee) },
          {
            title: '',
            align: 'right',
            render: (_value, courier) => (
              <Button size="small" onClick={() => setEditing(courier)}>
                {t('common.edit')}
              </Button>
            ),
          },
        ]}
      />
      {editing && <CourierDialog courier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

interface CourierValues {
  name: string;
  kind: CourierKind;
  company?: string;
  phone?: string;
  defaultFee: number | null;
  notes?: string;
  active: boolean;
}

function CourierDialog({ courier, onClose }: { courier: CourierSummary | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<CourierValues>();
  const { busy, run } = useAction();
  const kind = Form.useWatch('kind', form);
  const save = (values: CourierValues) => {
    const body = { ...values, defaultFee: values.defaultFee ?? 0 };
    void run(() => (courier ? api.put(`/couriers/${courier.id}`, body) : api.post('/couriers', body)), {
      form,
      success: t('common.saved'),
      invalidate: [['couriers']],
      onDone: onClose,
    });
  };
  return (
    <Modal open title={courier ? t('couriers.editTitle', { name: courier.name }) : t('couriers.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form<CourierValues>
        name="courier"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={save}
        initialValues={
          courier
            ? { ...courier, company: courier.company ?? undefined, phone: courier.phone ?? undefined, notes: courier.notes ?? undefined }
            : { kind: 'staff', defaultFee: null, active: true }
        }
      >
        <Form.Item name="kind">
          <Segmented options={(['staff', 'company'] as const).map((value) => ({ value, label: t(`courierKinds.${value}`) }))} />
        </Form.Item>
        <Form.Item name="name" label={t('couriers.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={60} autoFocus />
        </Form.Item>
        <Space align="start" wrap>
          {kind === 'company' && (
            <Form.Item name="company" label={t('couriers.company')}>
              <Input maxLength={60} />
            </Form.Item>
          )}
          <Form.Item name="phone" label={t('couriers.phone')}>
            <Input maxLength={40} />
          </Form.Item>
          <Form.Item
            name="defaultFee"
            label={t('couriers.defaultFee')}
            extra={t('couriers.defaultFeeHelp')}
            rules={[decimalRule({ required: '', invalid: t('common.amountInvalid') }, { optional: true, min: 0 })]}
          >
            <MoneyInput style={{ width: 160 }} placeholder="0" />
          </Form.Item>
        </Space>
        <Form.Item name="notes" label={t('couriers.notes')}>
          <Input.TextArea maxLength={500} autoSize={{ minRows: 1, maxRows: 4 }} />
        </Form.Item>
        <Form.Item name="active" label={t('common.active')} valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
