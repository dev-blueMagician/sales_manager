/**
 * Deliveries (FR-S10 to FR-S12): what is waiting and what is out, moving each one on, and the cash each courier holds
 * until it is handed over.
 */
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Form, Input, Modal, Segmented, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CourierBalance, DeliveryDetail } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { useCouriers, useMoney } from '../../data';
import { useAction } from '../../notify';
import { SaleDrawer } from './SalesPage';

const KEYS = [['deliveries'], ['sales'], ['stock'], ['products'], ['money-accounts']];
const STATUS_COLOURS = { waiting: 'gold', out: 'blue', delivered: 'green', failed: 'red', cancelled: 'default' } as const;

export function DeliveriesPage() {
  const { t } = useTranslation();
  const money = useMoney();
  const couriers = useCouriers();
  const { run } = useAction();
  const [view, setView] = useState<'open' | 'delivered' | 'failed'>('open');
  const [failing, setFailing] = useState<DeliveryDetail | null>(null);
  const [handover, setHandover] = useState<CourierBalance | null>(null);
  const [sale, setSale] = useState<number | null>(null);
  const deliveries = useQuery({ queryKey: ['deliveries', view], queryFn: () => api.get<DeliveryDetail[]>(`/deliveries?status=${view}`) });
  const balances = useQuery({ queryKey: ['deliveries', 'balances'], queryFn: () => api.get<CourierBalance[]>('/courier-balances') });
  const move = (delivery: DeliveryDetail, body: Record<string, unknown>) => run(() => api.patch(`/deliveries/${delivery.id}`, body), { invalidate: KEYS });

  return (
    <>
      <PageHeader title={t('deliveries.title')}>{t('deliveries.intro')}</PageHeader>
      {(balances.data ?? []).length > 0 && (
        <Card size="small" title={t('deliveries.couriersCash')} style={{ marginBottom: 16 }}>
          <Table<CourierBalance>
            rowKey="courierId"
            size="small"
            pagination={false}
            dataSource={balances.data}
            columns={[
              { title: t('couriers.name'), dataIndex: 'courierName' },
              { title: t('deliveries.out'), dataIndex: 'out', align: 'right' },
              { title: t('deliveries.held'), align: 'right', render: (_value, b) => <strong>{money(b.held)}</strong> },
              { title: t('deliveries.since'), render: (_value, b) => (b.heldSince ? dayjs(b.heldSince).format('YYYY-MM-DD HH:mm') : '—') },
              { title: t('deliveries.feesOwed'), align: 'right', render: (_value, b) => money(b.feesOwed) },
              {
                title: '',
                align: 'right',
                render: (_value, b) =>
                  b.held > 0 && (
                    <Button size="small" type="primary" onClick={() => setHandover(b)}>
                      {t('deliveries.handover')}
                    </Button>
                  ),
              },
            ]}
          />
        </Card>
      )}
      <Segmented
        style={{ marginBottom: 16 }}
        value={view}
        onChange={(value) => setView(value as typeof view)}
        options={[
          { value: 'open', label: t('deliveries.toDo') },
          { value: 'delivered', label: t('deliveryStatus.delivered') },
          { value: 'failed', label: t('deliveryStatus.failed') },
        ]}
      />
      <Table<DeliveryDetail>
        rowKey="id"
        size="small"
        loading={deliveries.isLoading}
        dataSource={deliveries.data}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        columns={[
          { title: t('sales.number'), render: (_value, d) => <a onClick={() => setSale(d.saleId)}>{d.saleNumber}</a> },
          { title: t('sale.customer'), render: (_value, d) => (d.eshopName ? <Tag color="blue">{`${d.eshopName}${d.eshopOrderNo ? ` · ${d.eshopOrderNo}` : ''}`}</Tag> : (d.customerName ?? '—')) },
          {
            title: t('sale.address'),
            render: (_value, d) => (
              <Space direction="vertical" size={0}>
                <span>{d.address}</span>
                <Typography.Text type="secondary">{d.phone}</Typography.Text>
              </Space>
            ),
          },
          { title: t('stock.items'), dataIndex: 'items', align: 'right' },
          { title: t('sale.cod'), align: 'right', render: (_value, d) => (d.cod ? money(d.cod) : '—') },
          {
            title: t('sale.courier'),
            render: (_value, d) =>
              d.status === 'waiting' ? (
                <Select
                  size="small"
                  allowClear
                  style={{ width: 140 }}
                  placeholder={t('sale.courier')}
                  value={d.courierId ?? undefined}
                  aria-label={t('deliveries.courierFor', { number: d.saleNumber })}
                  onChange={(courierId?: number) => void move(d, { status: 'waiting', courierId: courierId ?? null })}
                  options={(couriers.data ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))}
                />
              ) : (
                (d.courierName ?? '—')
              ),
          },
          { title: t('damage.status'), render: (_value, d) => <Tag color={STATUS_COLOURS[d.status]}>{t(`deliveryStatus.${d.status}`)}</Tag> },
          {
            title: '',
            align: 'right',
            render: (_value, d) => (
              <Space wrap>
                {d.status === 'waiting' && (
                  <Button size="small" disabled={!d.courierId} onClick={() => void move(d, { status: 'out' })}>
                    {t('deliveries.sendOut')}
                  </Button>
                )}
                {d.status === 'out' && (
                  <>
                    <Button size="small" type="primary" onClick={() => void move(d, { status: 'delivered' })}>
                      {t('deliveries.delivered')}
                    </Button>
                    <Button size="small" onClick={() => void move(d, { status: 'waiting' })}>
                      {t('deliveries.backToWaiting')}
                    </Button>
                  </>
                )}
                {(d.status === 'waiting' || d.status === 'out') && (
                  <Button size="small" danger onClick={() => setFailing(d)}>
                    {t('deliveries.failed')}
                  </Button>
                )}
                {d.failReason && <Typography.Text type="secondary">{d.failReason}</Typography.Text>}
              </Space>
            ),
          },
        ]}
      />
      {failing && <FailDialog delivery={failing} onClose={() => setFailing(null)} />}
      {handover && <HandoverDialog balance={handover} onClose={() => setHandover(null)} />}
      {sale !== null && <SaleDrawer id={sale} onClose={() => setSale(null)} />}
    </>
  );
}

function FailDialog({ delivery, onClose }: { delivery: DeliveryDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ reason: string }>();
  const { busy, run } = useAction();
  return (
    <Modal open title={t('deliveries.failTitle', { number: delivery.saleNumber })} okText={t('deliveries.failed')} okButtonProps={{ danger: true }} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Typography.Paragraph type="secondary">{t('deliveries.failHelp')}</Typography.Paragraph>
      <Form
        name="failDelivery"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={(values) => run(() => api.patch(`/deliveries/${delivery.id}`, { status: 'failed', reason: values.reason }), { form, invalidate: KEYS, onDone: onClose, success: t('common.saved') })}
      >
        <Form.Item name="reason" label={t('deliveries.failReason')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={200} autoFocus />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function HandoverDialog({ balance, onClose }: { balance: CourierBalance; onClose: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [form] = Form.useForm<{ cashAmount: number | null; feesKept: number | null; note?: string }>();
  const { busy, run } = useAction();
  const fees = Math.max(0, Math.min(balance.feesOwed, balance.held));
  const messages = { required: t('common.required'), invalid: t('common.amountInvalid') };
  return (
    <Modal open title={t('deliveries.handoverTitle', { name: balance.courierName })} okText={t('deliveries.handover')} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Typography.Paragraph>{t('deliveries.holds', { amount: money(balance.held) })}</Typography.Paragraph>
      <Form
        name="handover"
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{ cashAmount: balance.held - fees, feesKept: fees }}
        onFinish={(values) =>
          run(() => api.post('/courier-handovers', { courierId: balance.courierId, cashAmount: values.cashAmount ?? 0, feesKept: values.feesKept ?? 0, note: values.note || null }), {
            form,
            invalidate: KEYS,
            onDone: onClose,
            success: t('common.saved'),
          })
        }
      >
        <Space align="start" wrap>
          <Form.Item name="cashAmount" label={t('deliveries.cashHanded')} rules={[decimalRule(messages, { min: 0 })]}>
            <MoneyInput style={{ width: 170 }} />
          </Form.Item>
          <Form.Item name="feesKept" label={t('deliveries.feesKept')} extra={t('deliveries.feesKeptHelp')} rules={[decimalRule(messages, { optional: true, min: 0 })]}>
            <MoneyInput style={{ width: 170 }} />
          </Form.Item>
        </Space>
        <Form.Item name="note" label={t('sale.note')}>
          <Input maxLength={200} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
