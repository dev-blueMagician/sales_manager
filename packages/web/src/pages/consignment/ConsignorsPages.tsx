/**
 * What we owe consignors (FR-N3, FR-N4, FR-N7, FR-N8): balances, one consignor's account with what is unpaid and the
 * payouts, their statement, and consigned goods unsold for too long.
 */
import { FileExcelOutlined, PrinterOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, DatePicker, Form, Input, Modal, Select, Space, Statistic, Table, Tag, Typography, type TableProps } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { AgeingRow, ConsignorAccount, ConsignorBalance, ConsignorEntry, ConsignorPayoutSummary, ConsignorStatement } from '@sm/shared';
import { api } from '../../api';
import { PageHeader } from '../../components/PageHeader';
import { ReverseButton } from '../../components/ReverseButton';
import { useHome, useMoney, useMoneyAccounts, variantLabel } from '../../data';
import { downloadXlsx, type ExportTable } from '../../exporting';
import { useAction } from '../../notify';

const KEYS = [['consignment'], ['money-accounts']];

export function ConsignorsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const money = useMoney();
  const balances = useQuery({ queryKey: ['consignment', 'balances'], queryFn: () => api.get<ConsignorBalance[]>('/consignor-balances') });
  const owed = (balances.data ?? []).reduce((sum, row) => sum + Math.max(0, row.owed), 0);
  return (
    <>
      <PageHeader title={t('consignment.consignors')}>{t('consignment.consignorsIntro')}</PageHeader>
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1000 }}>
        <Statistic title={t('consignment.owedAll')} value={money(owed)} />
        <Table<ConsignorBalance>
          rowKey="consignorId"
          size="small"
          loading={balances.isLoading}
          dataSource={balances.data}
          onRow={(row) => ({ onClick: () => navigate(`/consignment/consignors/${row.consignorId}`), style: { cursor: 'pointer' } })}
          pagination={false}
          columns={[
            { title: t('consignment.consignor'), dataIndex: 'consignorName' },
            {
              title: t('consignment.owed'),
              align: 'right',
              render: (_value, row) => (row.owed < 0 ? <Typography.Text type="secondary">{t('consignment.takenOff', { amount: money(-row.owed) })}</Typography.Text> : money(row.owed)),
            },
            { title: t('consignment.inStock'), dataIndex: 'inStock', align: 'right' },
            { title: t('consignment.lastPayout'), render: (_value, row) => row.lastPayoutDate ?? '—' },
          ]}
        />
      </Space>
    </>
  );
}

export function ConsignorAccountPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const consignorId = Number(id);
  const navigate = useNavigate();
  const money = useMoney();
  const account = useQuery({ queryKey: ['consignment', 'account', consignorId], queryFn: () => api.get<ConsignorAccount>(`/consignors/${consignorId}/account`) });
  const data = account.data;
  const [picked, setPicked] = useState<number[]>([]);
  const [paying, setPaying] = useState(false);
  // Everything owed is picked to start with; deductions are always taken off (FR-N4).
  useEffect(() => {
    if (data) setPicked(data.unpaid.filter((entry) => entry.amount > 0).map((entry) => entry.id));
  }, [data]);
  const deductions = (data?.unpaid ?? []).filter((entry) => entry.amount < 0);
  const total = (data?.unpaid ?? []).filter((entry) => entry.amount < 0 || picked.includes(entry.id)).reduce((sum, entry) => sum + entry.amount, 0);
  return (
    <>
      <Button type="text" onClick={() => navigate('/consignment/consignors')} style={{ paddingLeft: 0 }}>
        ← {t('consignment.consignors')}
      </Button>
      <PageHeader
        title={data?.balance.consignorName ?? ''}
        extra={
          <>
            <Button onClick={() => navigate(`/consignment/receipts/new?consignor=${consignorId}`)}>{t('consignment.receive')}</Button>
            <Button onClick={() => navigate(`/consignment/returns/new?consignor=${consignorId}`)}>{t('consignment.giveBack')}</Button>
          </>
        }
      />
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1200 }}>
        {data && (
          <Space size="large" wrap>
            <Statistic title={data.balance.owed < 0 ? t('consignment.toTakeOff') : t('consignment.owed')} value={money(Math.abs(data.balance.owed))} />
            <Statistic title={t('consignment.inStock')} value={data.balance.inStock} />
            <Statistic title={t('consignment.lastPayout')} value={data.balance.lastPayoutDate ?? '—'} />
          </Space>
        )}
        <Card
          title={t('consignment.unpaid')}
          extra={
            <Button type="primary" disabled={total <= 0} onClick={() => setPaying(true)}>
              {t('consignment.payAmount', { amount: money(Math.max(0, total)) })}
            </Button>
          }
        >
          <Typography.Paragraph type="secondary">{t('consignment.unpaidHelp')}</Typography.Paragraph>
          {deductions.length > 0 && total <= 0 && <Alert type="info" showIcon style={{ marginBottom: 12 }} message={t('consignment.deductionsFirst')} />}
          <EntriesTable
            entries={data?.unpaid ?? []}
            selection={{
              selectedRowKeys: [...picked, ...deductions.map((entry) => entry.id)],
              onChange: (keys) => setPicked((keys as number[]).filter((key) => !deductions.some((entry) => entry.id === key))),
              getCheckboxProps: (entry: ConsignorEntry) => ({ disabled: entry.amount < 0 }),
            }}
          />
        </Card>
        <Card title={t('consignment.payouts')}>
          <Table<ConsignorPayoutSummary>
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data?.payouts}
            locale={{ emptyText: t('consignment.noPayouts') }}
            columns={[
              { title: t('consignment.number'), dataIndex: 'number' },
              { title: t('consignment.date'), dataIndex: 'date' },
              { title: t('consignment.payFrom'), dataIndex: 'accountName' },
              { title: t('consignment.reference'), render: (_value, payout) => payout.reference ?? '—' },
              { title: t('consignment.entries'), dataIndex: 'entries', align: 'right' },
              { title: t('payments.amount'), align: 'right', render: (_value, payout) => money(payout.amount) },
              {
                title: '',
                align: 'right',
                render: (_value, payout) =>
                  payout.reversedAt ? (
                    <Tag>{t('purchases.reversed')}</Tag>
                  ) : (
                    <ReverseButton what={payout.number} blockedBecause={null} onReverse={(reason) => api.post(`/consignor-payouts/${payout.id}/reverse`, { reason }).then(() => account.refetch())} />
                  ),
              },
            ]}
          />
        </Card>
        <StatementCard consignorId={consignorId} />
      </Space>
      {paying && data && (
        <PayDialog
          consignorId={consignorId}
          name={data.balance.consignorName}
          total={total}
          entryIds={picked}
          onClose={() => setPaying(false)}
        />
      )}
    </>
  );
}

function EntriesTable({ entries, selection }: { entries: ConsignorEntry[]; selection?: TableProps<ConsignorEntry>['rowSelection'] }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <Table<ConsignorEntry>
      rowKey="id"
      size="small"
      pagination={false}
      dataSource={entries}
      rowSelection={selection}
      locale={{ emptyText: t('consignment.nothingOwed') }}
      columns={[
        { title: t('consignment.date'), dataIndex: 'date' },
        { title: t('consignment.what'), render: (_value, entry) => <Tag>{t(`consignment.entryKinds.${entry.kind}`)}</Tag> },
        { title: t('consignment.document'), render: (_value, entry) => entry.docNumber ?? '—' },
        { title: t('stock.item'), render: (_value, entry) => (entry.title ? `${entry.quantity ?? ''} × ${entry.title}` : '—') },
        { title: t('consignment.soldFor'), align: 'right', render: (_value, entry) => (entry.price === null ? '—' : money(entry.price)) },
        { title: t('consignment.amount'), align: 'right', render: (_value, entry) => <Typography.Text type={entry.amount < 0 ? 'danger' : undefined}>{money(entry.amount)}</Typography.Text> },
      ]}
    />
  );
}

function PayDialog({ consignorId, name, total, entryIds, onClose }: { consignorId: number; name: string; total: number; entryIds: number[]; onClose: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const home = useHome();
  const accounts = useMoneyAccounts();
  const { busy, run } = useAction();
  const [form] = Form.useForm<{ date: Dayjs; accountId: number; reference?: string; note?: string }>();
  const usable = (accounts.data ?? []).filter((account) => account.active && account.currencyCode === home.code);
  // The cash drawer is the usual place to pay from; set once the accounts arrive.
  useEffect(() => {
    const own = (accounts.data ?? []).filter((account) => account.active && account.currencyCode === home.code);
    if (!form.getFieldValue('accountId')) form.setFieldValue('accountId', own.find((account) => account.kind === 'cash')?.id ?? own[0]?.id);
  }, [accounts.data, home.code, form]);
  return (
    <Modal open title={t('consignment.payTitle', { name })} okText={t('consignment.payAmount', { amount: money(total) })} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Form
        name="consignorPayout"
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{ date: dayjs() }}
        onFinish={(values) =>
          run(
            () =>
              api.post('/consignor-payouts', {
                consignorId,
                date: values.date.format('YYYY-MM-DD'),
                accountId: values.accountId,
                entryIds,
                reference: values.reference || null,
                note: values.note || null,
              }),
            { form, success: t('consignment.paid'), invalidate: KEYS, onDone: onClose },
          )
        }
      >
        <Typography.Paragraph>{t('consignment.payHelp', { amount: money(total) })}</Typography.Paragraph>
        <Space align="start" wrap>
          <Form.Item name="date" label={t('consignment.date')} rules={[{ required: true }]}>
            <DatePicker allowClear={false} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
          </Form.Item>
          <Form.Item name="accountId" label={t('consignment.payFrom')} rules={[{ required: true, message: t('common.required') }]}>
            <Select style={{ width: 220 }} options={usable.map((account) => ({ value: account.id, label: account.name }))} />
          </Form.Item>
        </Space>
        <Form.Item name="reference" label={t('consignment.reference')}>
          <Input maxLength={60} />
        </Form.Item>
        <Form.Item name="note" label={t('consignment.note')}>
          <Input maxLength={500} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function StatementCard({ consignorId }: { consignorId: number }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs().startOf('month').subtract(2, 'month'), dayjs()]);
  const params = new URLSearchParams();
  if (range) {
    params.set('from', range[0].format('YYYY-MM-DD'));
    params.set('to', range[1].format('YYYY-MM-DD'));
  }
  const statement = useQuery({ queryKey: ['consignment', 'statement', consignorId, params.toString()], queryFn: () => api.get<ConsignorStatement>(`/consignors/${consignorId}/statement?${params}`) });
  const data = statement.data;
  const home = useHome();
  const exportExcel = () => {
    if (!data) return;
    const units = (value: number) => value / 10 ** home.decimals;
    const item = (row: { sku: string; title: string; sizeName: string | null; colourName: string | null }) => `${row.sku} · ${variantLabel(row)}`;
    const sheets: ExportTable[] = [
      { title: t('consignment.received'), headings: [t('consignment.date'), t('consignment.document'), t('stock.item'), t('consignment.quantity'), t('consignment.price')], formats: ['text', 'text', 'text', 'count', 'money'], rows: data.received.map((row) => [row.date, row.number, item(row), row.quantity, units(row.price)]) },
      { title: t('consignment.sold'), headings: [t('consignment.date'), t('consignment.document'), t('stock.item'), t('consignment.quantity'), t('consignment.soldFor'), t('consignment.theyGet')], formats: ['text', 'text', 'text', 'count', 'money', 'money'], rows: data.sold.map((row) => [row.date, row.number, item(row), row.quantity, units(row.price), units(row.payout)]) },
      { title: t('consignment.broughtBack'), headings: [t('consignment.date'), t('consignment.document'), t('stock.item'), t('consignment.quantity'), t('consignment.takenOffColumn')], formats: ['text', 'text', 'text', 'count', 'money'], rows: data.broughtBack.map((row) => [row.date, row.number, item(row), row.quantity, units(row.payout)]) },
      { title: t('consignment.givenBack'), headings: [t('consignment.date'), t('consignment.document'), t('stock.item'), t('consignment.quantity')], formats: ['text', 'text', 'text', 'count'], rows: data.givenBack.map((row) => [row.date, row.number, item(row), row.quantity]) },
      { title: t('consignment.stillHere'), headings: [t('stock.item'), t('consignment.quantity'), t('consignment.price')], formats: ['text', 'count', 'money'], rows: data.inStock.map((row) => [item(row), row.quantity, units(row.price)]) },
      {
        title: t('consignment.money'),
        headings: [t('consignment.date'), t('consignment.what'), t('consignment.document'), t('stock.item'), t('consignment.amount'), t('supplierAccount.balance')],
        formats: ['text', 'text', 'text', 'text', 'money', 'money'],
        rows: [
          [null, t('supplierAccount.opening'), null, null, null, units(data.opening)],
          ...data.entries.map((entry) => [entry.date, t(`consignment.entryKinds.${entry.kind}`), entry.docNumber, entry.title, units(entry.amount), units(entry.balance)]),
          [null, t('consignment.closing'), null, null, null, units(data.closing)],
        ],
      },
    ];
    downloadXlsx(`${data.consignorName} ${data.from ?? ''} ${data.to ?? ''}`.trim(), sheets);
  };
  const item = { title: t('stock.item'), render: (_value: unknown, row: { sku: string; title: string; sizeName: string | null; colourName: string | null }) => `${row.sku} · ${variantLabel(row)}` };
  const section = (title: string, count: number, table: React.ReactNode) => (
    <>
      <Typography.Title level={5} style={{ marginTop: 16 }}>
        {title}
      </Typography.Title>
      {count === 0 ? <Typography.Text type="secondary">{t('consignment.none')}</Typography.Text> : table}
    </>
  );
  return (
    <Card
      className="printable"
      title={t('consignment.statement')}
      extra={
        <Space wrap className="no-print">
          <DatePicker.RangePicker value={range} onChange={(value) => setRange(value as [Dayjs, Dayjs] | null)} />
          <Button icon={<FileExcelOutlined />} disabled={!data} onClick={exportExcel}>
            {t('reports.excel')}
          </Button>
          <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
            {t('supplierAccount.print')}
          </Button>
        </Space>
      }
    >
      {data && (
        <>
          <Typography.Paragraph>
            <strong>{data.consignorName}</strong> · {data.from ?? '…'} – {data.to ?? '…'}
          </Typography.Paragraph>
          {section(
            t('consignment.received'),
            data.received.length,
            <Table rowKey="id" size="small" pagination={false} dataSource={data.received} columns={[{ title: t('consignment.date'), dataIndex: 'date' }, { title: t('consignment.document'), dataIndex: 'number' }, item, { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' }, { title: t('consignment.price'), align: 'right', render: (_v, row) => money(row.price) }]} />,
          )}
          {section(
            t('consignment.sold'),
            data.sold.length,
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={data.sold}
              columns={[
                { title: t('consignment.date'), dataIndex: 'date' },
                { title: t('consignment.document'), dataIndex: 'number' },
                item,
                { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' },
                { title: t('consignment.soldFor'), align: 'right', render: (_v, row) => money(row.price) },
                { title: t('consignment.theyGet'), align: 'right', render: (_v, row) => money(row.payout) },
              ]}
            />,
          )}
          {section(
            t('consignment.broughtBack'),
            data.broughtBack.length,
            <Table rowKey="id" size="small" pagination={false} dataSource={data.broughtBack} columns={[{ title: t('consignment.date'), dataIndex: 'date' }, { title: t('consignment.document'), dataIndex: 'number' }, item, { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' }, { title: t('consignment.takenOffColumn'), align: 'right', render: (_v, row) => money(row.payout) }]} />,
          )}
          {section(
            t('consignment.givenBack'),
            data.givenBack.length,
            <Table rowKey="id" size="small" pagination={false} dataSource={data.givenBack} columns={[{ title: t('consignment.date'), dataIndex: 'date' }, { title: t('consignment.document'), dataIndex: 'number' }, item, { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' }]} />,
          )}
          {section(
            t('consignment.stillHere'),
            data.inStock.length,
            <Table rowKey="id" size="small" pagination={false} dataSource={data.inStock} columns={[item, { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' }, { title: t('consignment.price'), align: 'right', render: (_v, row) => money(row.price) }]} />,
          )}
          <Typography.Title level={5} style={{ marginTop: 16 }}>
            {t('consignment.money')}
          </Typography.Title>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={data.entries}
            columns={[
              { title: t('consignment.date'), dataIndex: 'date' },
              { title: t('consignment.what'), render: (_value, entry) => t(`consignment.entryKinds.${entry.kind}`) },
              { title: t('consignment.document'), render: (_value, entry) => entry.docNumber ?? '—' },
              { title: t('stock.item'), render: (_value, entry) => entry.title ?? '' },
              { title: t('consignment.amount'), align: 'right', render: (_value, entry) => money(entry.amount) },
              { title: t('supplierAccount.balance'), align: 'right', render: (_value, entry) => money(entry.balance) },
            ]}
            summary={() => (
              <>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}>
                    {t('supplierAccount.opening')}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    {money(data.opening)}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}>
                    <strong>{t('consignment.closing')}</strong>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    <strong>{money(data.closing)}</strong>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              </>
            )}
          />
        </>
      )}
    </Card>
  );
}

// ---- Ageing (FR-N8) ----

export function ConsignmentAgeingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const money = useMoney();
  const ageing = useQuery({ queryKey: ['consignment', 'ageing'], queryFn: () => api.get<AgeingRow[]>('/consignment-ageing') });
  const settings = useQuery({ queryKey: ['settings', 'sales'], queryFn: () => api.get<{ consignmentAgeDays: number }>('/settings/sales') });
  const consignors = useMemo(() => [...new Set((ageing.data ?? []).map((row) => row.consignorId))], [ageing.data]);
  return (
    <>
      <PageHeader title={t('consignment.ageing')}>{t('consignment.ageingIntro', { count: settings.data?.consignmentAgeDays ?? 90 })}</PageHeader>
      <Table<AgeingRow>
        rowKey="id"
        size="small"
        loading={ageing.isLoading}
        dataSource={ageing.data}
        pagination={false}
        locale={{ emptyText: t('consignment.noneAged') }}
        style={{ maxWidth: 1200 }}
        columns={[
          { title: t('consignment.consignor'), render: (_value, row) => <Link to={`/consignment/consignors/${row.consignorId}`}>{row.consignorName}</Link> },
          { title: t('stock.item'), render: (_value, row) => <Link to={`/products/${row.productId}`}>{`${row.sku} · ${variantLabel(row)}`}</Link> },
          { title: t('consignment.quantity'), dataIndex: 'quantity', align: 'right' },
          { title: t('consignment.price'), align: 'right', render: (_value, row) => money(row.price) },
          { title: t('consignment.receivedOn'), dataIndex: 'receivedDate' },
          { title: t('consignment.days'), dataIndex: 'days', align: 'right' },
          { title: t('consignment.endDate'), render: (_value, row) => row.endDate ?? '—' },
          { title: '', render: (_value, row) => <Tag color={row.why === 'ended' ? 'red' : 'orange'}>{t(`consignment.why.${row.why}`)}</Tag> },
          {
            title: '',
            align: 'right',
            render: (_value, row) => (
              <Button size="small" onClick={() => navigate(`/consignment/returns/new?consignor=${row.consignorId}`)}>
                {t('consignment.giveBack')}
              </Button>
            ),
          },
        ]}
      />
      {consignors.length > 0 && <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>{t('consignment.ageingHelp')}</Typography.Paragraph>}
    </>
  );
}
