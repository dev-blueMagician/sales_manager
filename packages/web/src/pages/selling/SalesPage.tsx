/** Sales: the Admin sees them all, a User their own today (FR-A3). A sale's receipt, void and return start here. */
import { PrinterOutlined, RollbackOutlined, StopOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, DatePicker, Descriptions, Drawer, Form, Input, Modal, Segmented, Space, Statistic, Table, Tag, Tooltip, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import type { ReceiptStore, SaleDetail, SaleListResponse, SaleSummary } from '@sm/shared';
import { api } from '../../api';
import { useApprovals } from '../../components/Approvals';
import { PrintArea, printNow } from '../../components/Printing';
import { Receipt } from '../../components/SaleParts';
import { useFormatIn, useIsAdmin, useMoney, variantLabel } from '../../data';
import { PageHeader } from '../../components/PageHeader';
import { useAction } from '../../notify';

export const SALE_STATUS_COLOURS = { completed: 'green', voided: 'default', failed: 'red' } as const;

/** The sale's status; the list leaves out "Completed", the usual case, unless `full`. */
export function SaleStatusTag({ sale, full = false }: { sale: SaleSummary; full?: boolean }) {
  const { t } = useTranslation();
  return (
    <Space size={4} wrap>
      {(full || sale.status !== 'completed') && <Tag color={SALE_STATUS_COLOURS[sale.status]}>{t(`saleStatus.${sale.status}`)}</Tag>}
      {sale.channel !== 'store' && <Tag color="blue">{sale.eshopName ? `${sale.eshopName}${sale.eshopOrderNo ? ` · ${sale.eshopOrderNo}` : ''}` : t(`channels.${sale.channel}`)}</Tag>}
      {sale.deliveryStatus && sale.status === 'completed' && <Tag>{t(`deliveryStatus.${sale.deliveryStatus}`)}</Tag>}
      {sale.returned && <Tag color="orange">{t('sales.returned')}</Tag>}
    </Space>
  );
}

export function SalesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs(), dayjs()]);
  const [channel, setChannel] = useState<'all' | 'store' | 'delivery' | 'eshop'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (range && isAdmin) {
    params.set('from', range[0].format('YYYY-MM-DD'));
    params.set('to', range[1].format('YYYY-MM-DD'));
  }
  if (channel !== 'all') params.set('channel', channel);
  if (search) params.set('search', search);
  const sales = useQuery({ queryKey: ['sales', 'list', params.toString()], queryFn: () => api.get<SaleListResponse>(`/sales?${params}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader
        title={t('sales.title')}
        extra={
          <Button type="primary" onClick={() => navigate('/sale')}>
            {t('shell.newSale')}
          </Button>
        }
      >
        {isAdmin ? t('sales.introAdmin') : t('sales.introUser')}
      </PageHeader>
      <Space wrap style={{ marginBottom: 16 }}>
        {isAdmin && <DatePicker.RangePicker value={range} onChange={(value) => { setRange(value as [Dayjs, Dayjs] | null); setPage(1); }} />}
        <Segmented
          value={channel}
          onChange={(value) => { setChannel(value as typeof channel); setPage(1); }}
          options={[
            { value: 'all', label: t('common.all') },
            { value: 'store', label: t('channels.store') },
            { value: 'delivery', label: t('channels.delivery') },
            { value: 'eshop', label: t('channels.eshop') },
          ]}
        />
        <Input.Search allowClear placeholder={t('sales.search')} aria-label={t('sales.search')} style={{ width: 260 }} onChange={(event) => { setSearch(event.target.value.trim()); setPage(1); }} />
        {sales.data && (
          <Space size="large">
            <Statistic title={t('sales.count')} value={sales.data.totals.count} />
            <Statistic title={t('sales.amount')} value={money(sales.data.totals.amount)} />
          </Space>
        )}
      </Space>
      <Table<SaleSummary>
        rowKey="id"
        size="small"
        loading={sales.isLoading}
        dataSource={sales.data?.sales}
        onRow={(sale) => ({ onClick: () => setOpen(sale.id), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: 50, total: sales.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: t('sales.number'), dataIndex: 'number' },
          { title: t('sales.time'), render: (_value, sale) => dayjs(sale.createdAt).format(isAdmin ? 'YYYY-MM-DD HH:mm' : 'HH:mm') },
          { title: t('sale.customer'), render: (_value, sale) => sale.customerName ?? t('sales.walkIn') },
          { title: t('stock.items'), dataIndex: 'items', align: 'right' },
          { title: t('sales.total'), align: 'right', render: (_value, sale) => <span style={sale.status === 'completed' ? undefined : { textDecoration: 'line-through' }}>{money(sale.total)}</span> },
          ...(isAdmin ? [{ title: t('sales.by'), render: (_value: unknown, sale: SaleSummary) => sale.createdBy ?? '—' }] : []),
          { title: '', render: (_value, sale) => <SaleStatusTag sale={sale} /> },
        ]}
      />
      {open !== null && <SaleDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export function SaleDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const formatIn = useFormatIn();
  const [voiding, setVoiding] = useState(false);
  const sale = useQuery({ queryKey: ['sales', id], queryFn: () => api.get<SaleDetail>(`/sales/${id}`) });
  const receipt = useQuery({ queryKey: ['sales', id, 'receipt'], queryFn: () => api.get<{ sale: SaleDetail; store: ReceiptStore }>(`/sales/${id}/receipt`) });
  const data = sale.data;
  const returnable = data && data.status === 'completed' && (!data.delivery || data.delivery.status === 'delivered') && data.lines.some((line) => line.quantity > line.returned);
  return (
    <Drawer
      open
      width={720}
      title={data ? `${data.number}` : t('sales.title')}
      onClose={onClose}
      extra={
        data && (
          <Space>
            <Button icon={<PrinterOutlined />} onClick={printNow} disabled={!receipt.data}>
              {t('sale.print')}
            </Button>
            {returnable && (
              <Button icon={<RollbackOutlined />} onClick={() => navigate(`/returns?sale=${data.id}`)}>
                {t('customerReturns.take')}
              </Button>
            )}
            <Tooltip title={data.voidBlock}>
              <Button danger icon={<StopOutlined />} disabled={data.voidBlock !== null} onClick={() => setVoiding(true)}>
                {t('sales.void')}
              </Button>
            </Tooltip>
          </Space>
        )
      }
    >
      {data && (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          {data.status === 'voided' && <Alert type="warning" showIcon message={t('sales.voidedBecause', { reason: data.voidReason })} />}
          <Descriptions
            size="small"
            column={2}
            items={[
              { key: 'when', label: t('sales.time'), children: dayjs(data.createdAt).format('YYYY-MM-DD HH:mm') },
              { key: 'by', label: t('sales.by'), children: data.createdBy ?? '—' },
              { key: 'customer', label: t('sale.customer'), children: data.customerId ? <Link to={`/customers?open=${data.customerId}`}>{data.customerName ?? data.customerPhone}</Link> : t('sales.walkIn') },
              { key: 'size', label: t('sales.measurements'), children: `${data.heightCm} cm · ${data.weightKg} kg` },
              { key: 'status', label: t('damage.status'), children: <SaleStatusTag sale={data} full /> },
              ...(data.note ? [{ key: 'note', label: t('sale.note'), children: data.note }] : []),
            ]}
          />
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data.lines}
            columns={[
              {
                title: t('stock.item'),
                render: (_value, line) => (
                  <Space direction="vertical" size={0}>
                    <Link to={`/products/${line.productId}`}>{variantLabel(line)}</Link>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {line.sku}
                      {line.damaged && <Tag color="orange" style={{ marginLeft: 6 }}>{t('sale.damaged')}</Tag>}
                      {line.consignorName && <Tag color="purple" style={{ marginLeft: 6 }}>{line.consignorName}</Tag>}
                      {line.forName && ` · ${t('sale.forPerson', { name: line.forName })}`}
                    </Typography.Text>
                  </Space>
                ),
              },
              { title: t('sale.quantity'), dataIndex: 'quantity', align: 'right' },
              { title: t('products.price'), align: 'right', render: (_value, line) => money(line.unitPrice) },
              { title: t('sale.discount'), align: 'right', render: (_value, line) => (line.lineDiscount + line.saleDiscount ? `−${money(line.lineDiscount + line.saleDiscount)}` : '') },
              { title: t('sale.lineTotal'), align: 'right', render: (_value, line) => money(line.net) },
              ...(isAdmin ? [{ title: t('sales.cost'), align: 'right' as const, render: (_value: unknown, line: SaleDetail['lines'][number]) => money(line.cost) }] : []),
              ...(isAdmin && data.channel === 'eshop'
                ? [{ title: t('eshopAccounts.commission'), align: 'right' as const, render: (_value: unknown, line: SaleDetail['lines'][number]) => money(line.commission ?? 0) }]
                : []),
              { title: t('customerReturns.returned'), align: 'right', render: (_value, line) => line.returned || '' },
            ]}
          />
          <Space size="large" wrap>
            <Statistic title={t('sale.goods')} value={money(data.listTotal)} />
            {data.discount > 0 && <Statistic title={t('sale.discounts')} value={`−${money(data.discount)}`} />}
            {data.deliveryFee > 0 && <Statistic title={t('sale.deliveryFee')} value={money(data.deliveryFee)} />}
            <Statistic title={t('sales.total')} value={money(data.total)} />
            {data.cod > 0 && <Statistic title={t('sale.cod')} value={money(data.cod)} />}
            {data.eshopCommission !== undefined && <Statistic title={t('eshopAccounts.weOweForIt', { name: data.eshopName })} value={money(data.eshopCommission + (data.eshopOrderFee ?? 0))} />}
            {data.eshopDue !== undefined && <Statistic title={t('eshopAccounts.owedForItBefore', { name: data.eshopName })} value={money(data.eshopDue)} />}
          </Space>
          {data.payments.length > 0 && (
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={data.payments}
              columns={[
                { title: t('sales.payment'), render: (_value, p) => `${t(`paymentKinds.${p.kind}`)}${p.methodName ? ` · ${p.methodName}` : ''}` },
                { title: t('payments.amount'), align: 'right', render: (_value, p) => formatIn(p.amount, p.currencyCode) },
                { title: t('purchases.totalHome'), align: 'right', render: (_value, p) => money(p.homeAmount) },
              ]}
            />
          )}
          {data.delivery && (
            <Descriptions
              size="small"
              column={1}
              title={t('deliveries.one')}
              items={[
                { key: 'address', label: t('sale.address'), children: data.delivery.address },
                { key: 'phone', label: t('sale.deliveryPhone'), children: data.delivery.phone },
                { key: 'courier', label: t('sale.courier'), children: data.delivery.courierName ?? '—' },
                { key: 'status', label: t('damage.status'), children: <Tag>{t(`deliveryStatus.${data.delivery.status}`)}</Tag> },
                ...(data.delivery.failReason ? [{ key: 'reason', label: t('deliveries.failReason'), children: data.delivery.failReason }] : []),
              ]}
            />
          )}
          {data.returns.length > 0 && (
            <Descriptions size="small" column={1} title={t('customerReturns.title')} items={data.returns.map((r) => ({ key: String(r.id), label: `${r.number} · ${r.date}`, children: money(r.credit) }))} />
          )}
        </Space>
      )}
      {receipt.data && (
        <PrintArea paper={receipt.data.store.paper}>
          <Receipt sale={receipt.data.sale} store={receipt.data.store} />
        </PrintArea>
      )}
      {voiding && data && <VoidDialog sale={data} onClose={() => setVoiding(false)} />}
    </Drawer>
  );
}

function VoidDialog({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ reason: string }>();
  const approvals = useApprovals();
  const { busy, run } = useAction();
  const save = (values: { reason: string }) =>
    run(
      async () => {
        const done = await approvals.run((ids) => api.post(`/sales/${sale.id}/void`, { reason: values.reason, approvalId: ids.at(-1) ?? null }));
        if (done) onClose();
      },
      { form, invalidate: [['sales'], ['stock'], ['products'], ['deliveries']] },
    );
  return (
    <Modal open title={t('sales.voidTitle', { number: sale.number })} okText={t('sales.void')} okButtonProps={{ danger: true }} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Typography.Paragraph type="secondary">{t('sales.voidHelp')}</Typography.Paragraph>
      <Form name="voidSale" form={form} layout="vertical" requiredMark={false} onFinish={save}>
        <Form.Item name="reason" label={t('reverse.reason')} rules={[{ required: true, min: 3, message: t('reverse.reasonHelp') }]}>
          <Input maxLength={200} autoFocus />
        </Form.Item>
      </Form>
      {approvals.dialog}
    </Modal>
  );
}
