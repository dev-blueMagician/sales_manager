/** The day close (FR-C7): the day's takings by payment method, and counting the cash in each drawer. */
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, Input, Row, Space, Statistic, Table, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DayCloseDraft, DayCloseSummary } from '@sm/shared';
import { api } from '../../api';
import { useApprovals } from '../../components/Approvals';
import { MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { useCurrencies, useFormatIn, useIsAdmin, useMoney } from '../../data';
import { useAction } from '../../notify';

export function DayClosePage() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const formatIn = useFormatIn();
  const currencies = useCurrencies();
  const approvals = useApprovals();
  const { busy, run } = useAction();
  const draft = useQuery({ queryKey: ['day-close', 'draft'], queryFn: () => api.get<DayCloseDraft>('/day-close') });
  const history = useQuery({ queryKey: ['day-close', 'history'], queryFn: () => api.get<DayCloseSummary[]>('/day-closes'), enabled: isAdmin });
  const [counted, setCounted] = useState<Map<number, number | null>>(new Map());
  const [note, setNote] = useState('');
  const data = draft.data;
  if (!data) return <Card loading />;

  const differences = data.cash.map((drawer) => {
    const value = counted.get(drawer.accountId);
    return value === null || value === undefined || Number.isNaN(value) ? null : value - drawer.expected;
  });
  const allCounted = differences.every((difference) => difference !== null);
  const close = () =>
    run(
      async () => {
        const done = await approvals.run((ids) =>
          api.post('/day-close', { counts: data.cash.map((drawer) => ({ accountId: drawer.accountId, counted: counted.get(drawer.accountId) })), note: note || null, approvalId: ids.at(-1) ?? null }),
        );
        if (done) {
          setCounted(new Map());
          setNote('');
        }
      },
      { success: t('dayClose.done'), invalidate: [['day-close'], ['money-accounts']] },
    );

  return (
    <>
      <PageHeader title={t('dayClose.title', { date: dayjs(data.date).format(t('dates.weekdayDayMonth')) })}>{t('dayClose.intro')}</PageHeader>
      {data.closed && <Alert type="success" showIcon style={{ marginBottom: 16 }} message={t('dayClose.closedAt', { time: dayjs(data.closed.closedAt).format('HH:mm'), name: data.closed.closedBy ?? '' })} />}
      <Row gutter={16}>
        <Col xs={24} lg={12}>
          <Card size="small" title={t('dayClose.takings')}>
            <Space size="large" wrap style={{ marginBottom: 12 }}>
              <Statistic title={t('sales.count')} value={data.sales.count} />
              <Statistic title={t('sales.amount')} value={money(data.sales.total)} />
              <Statistic title={t('sale.discounts')} value={money(data.sales.discount)} />
              <Statistic title={t('dayClose.refunded')} value={money(data.returns.refunded)} />
            </Space>
            <Table
              rowKey={(row) => `${row.methodName}-${row.currencyCode}`}
              size="small"
              pagination={false}
              dataSource={data.byMethod}
              locale={{ emptyText: t('dayClose.nothing') }}
              columns={[
                { title: t('sale.method'), render: (_value, row) => row.methodName ?? t('dayClose.handedOver') },
                { title: t('payments.amount'), align: 'right', render: (_value, row) => formatIn(row.amount, row.currencyCode) },
                { title: t('purchases.totalHome'), align: 'right', render: (_value, row) => money(row.homeAmount) },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title={t('dayClose.count')}>
            <Typography.Paragraph type="secondary">{t('dayClose.countHelp')}</Typography.Paragraph>
            <Table
              rowKey="accountId"
              size="small"
              pagination={false}
              dataSource={data.cash}
              columns={[
                { title: t('dayClose.drawer'), dataIndex: 'accountName' },
                { title: t('dayClose.expected'), align: 'right', render: (_value, drawer) => formatIn(drawer.expected, drawer.currencyCode) },
                {
                  title: t('dayClose.counted'),
                  render: (_value, drawer) => (
                    <MoneyInput
                      currency={currencies.data?.find((c) => c.code === drawer.currencyCode)}
                      value={counted.get(drawer.accountId) ?? null}
                      onChange={(value) => setCounted((map) => new Map(map).set(drawer.accountId, value))}
                      style={{ width: 150 }}
                      aria-label={t('dayClose.countedIn', { name: drawer.accountName })}
                    />
                  ),
                },
                {
                  title: t('dayClose.difference'),
                  align: 'right',
                  render: (_value, drawer, index) => {
                    const difference = differences[index];
                    if (difference === null || difference === undefined) return '—';
                    return <Typography.Text type={difference === 0 ? 'success' : 'danger'}>{formatIn(difference, drawer.currencyCode)}</Typography.Text>;
                  },
                },
              ]}
            />
            <Input.TextArea style={{ marginTop: 12 }} placeholder={t('dayClose.note')} value={note} maxLength={500} autoSize={{ minRows: 1, maxRows: 3 }} onChange={(event) => setNote(event.target.value)} />
            <Button type="primary" block style={{ marginTop: 12 }} loading={busy} disabled={!allCounted} onClick={() => void close()}>
              {t('dayClose.close')}
            </Button>
          </Card>
        </Col>
      </Row>
      {isAdmin && (history.data ?? []).length > 0 && (
        <Card size="small" title={t('dayClose.history')} style={{ marginTop: 16 }}>
          <Table<DayCloseSummary>
            rowKey="id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            dataSource={history.data}
            columns={[
              { title: t('purchases.date'), dataIndex: 'date' },
              { title: t('dayClose.closedBy'), render: (_value, row) => `${row.closedBy ?? '—'}, ${dayjs(row.closedAt).format('HH:mm')}` },
              { title: t('sales.count'), dataIndex: 'salesCount', align: 'right' },
              { title: t('sales.amount'), align: 'right', render: (_value, row) => money(row.salesTotal) },
              {
                title: t('dayClose.differences'),
                render: (_value, row) =>
                  row.counts
                    .filter((count) => count.difference !== 0)
                    .map((count) => formatIn(count.difference, count.currencyCode))
                    .join(', ') || t('dayClose.exact'),
              },
              { title: t('dayClose.note'), render: (_value, row) => row.note ?? '' },
            ]}
          />
        </Card>
      )}
      {approvals.dialog}
    </>
  );
}
