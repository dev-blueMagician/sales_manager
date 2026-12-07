import { CarOutlined, CheckCircleTwoTone, ClockCircleOutlined, IdcardOutlined, LockOutlined, RollbackOutlined, ShoppingCartOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Col, List, Row, Space, Statistic, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { Dashboard, DevicesResponse, MyDay, PayableDue, StatusResponse, UserSummary } from '@sm/shared';
import { api } from '../api';
import { Chart } from '../components/Chart';
import { useFormatIn, useMoney } from '../data';

export function HomePage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const user = status.session!.user;
  return (
    <>
      <Typography.Title level={3} className="page-title">
        {t('home.welcome', { name: user.displayName })}
      </Typography.Title>
      <Typography.Paragraph type="secondary">{t('home.today', { date: dayjs().format(t('dates.full')) })}</Typography.Paragraph>
      {user.role === 'admin' ? (
        <>
          <GettingStarted />
          <DashboardCards />
          <PaymentsDue />
        </>
      ) : (
        <MyDayCard />
      )}
    </>
  );
}

/** The User's home: their own day, and the buttons for the day's work (section 11). */
function MyDayCard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const money = useMoney();
  const day = useQuery({ queryKey: ['sales', 'my-day'], queryFn: () => api.get<MyDay>('/my-day') });
  const actions = [
    { to: '/sale', icon: <ShoppingCartOutlined />, label: t('shell.newSale'), primary: true },
    { to: '/returns', icon: <RollbackOutlined />, label: t('home.returnOrExchange') },
    { to: '/customers', icon: <IdcardOutlined />, label: t('shell.customers') },
    { to: '/deliveries', icon: <CarOutlined />, label: t('shell.deliveries') },
    { to: '/day-close', icon: <LockOutlined />, label: t('shell.dayClose') },
  ];
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 900 }}>
      <Card>
        <Row gutter={16}>
          <Col xs={12} md={6}><Statistic title={t('home.mySales')} value={day.data?.sales ?? 0} /></Col>
          <Col xs={12} md={6}><Statistic title={t('home.myTotal')} value={money(day.data?.total ?? 0)} /></Col>
          <Col xs={12} md={6}><Statistic title={t('home.deliveriesWaiting')} value={day.data?.deliveriesWaiting ?? 0} /></Col>
          <Col xs={12} md={6}><Statistic title={t('home.deliveriesOut')} value={day.data?.deliveriesOut ?? 0} /></Col>
        </Row>
      </Card>
      <Space wrap size="middle">
        {actions.map((action) => (
          <Button key={action.to} type={action.primary ? 'primary' : 'default'} size="large" icon={action.icon} onClick={() => navigate(action.to)} style={{ minWidth: 180, height: 56 }}>
            {action.label}
          </Button>
        ))}
      </Space>
    </Space>
  );
}

/** The Admin's live dashboard (section 11): today, this month, and what needs looking at. */
function DashboardCards() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const money = useMoney();
  const board = useQuery({ queryKey: ['reports', 'dashboard'], queryFn: () => api.get<Dashboard>('/dashboard'), refetchInterval: 60_000 });
  const data = board.data;
  if (!data) return <Card loading style={{ maxWidth: 1200, marginTop: 16 }} />;
  const change = data.month.lastMonth ? Math.round(((data.month.net - data.month.lastMonth) * 1_000) / Math.abs(data.month.lastMonth)) / 10 : null;
  const mixTotal = data.paymentMix.reduce((sum, row) => sum + row.amount, 0);
  const watch: Array<{ key: string; text: string; to: string; tone?: 'warning' | 'danger' }> = [];
  const backups = data.backups;
  if (backups?.failure) watch.push({ key: 'backup-failed', text: t('dashboard.backupFailed', { when: dayjs(backups.failure.at).format('YYYY-MM-DD HH:mm'), message: backups.failure.message }), to: '/settings/backups', tone: 'danger' });
  else if (backups?.overdue) watch.push({ key: 'backup-old', text: backups.last ? t('dashboard.backupOld', { date: dayjs(backups.last.madeAt).format('YYYY-MM-DD') }) : t('dashboard.noBackup'), to: '/settings/backups', tone: 'danger' });
  if (backups && !backups.drive) watch.push({ key: 'backup-drive', text: t('dashboard.noBackupDrive'), to: '/settings/backups', tone: 'warning' });
  else if (backups?.copyOverdue) watch.push({ key: 'backup-copy', text: backups.lastCopy ? t('dashboard.copyOld', { drive: backups.drive!.label, date: dayjs(backups.lastCopy.at).format('YYYY-MM-DD') }) : t('dashboard.noCopy', { drive: backups.drive!.label }), to: '/settings/backups', tone: 'warning' });
  if (data.approvalsPending) watch.push({ key: 'approvals', text: t('dashboard.approvals', { count: data.approvalsPending }), to: '/', tone: 'warning' });
  if (data.lowStock) watch.push({ key: 'low', text: t('dashboard.lowStock', { count: data.lowStock }), to: '/stock' });
  if (data.deliveries.waiting || data.deliveries.out) watch.push({ key: 'deliveries', text: t('dashboard.deliveries', { waiting: data.deliveries.waiting, out: data.deliveries.out }), to: '/deliveries' });
  if (data.courierCash) watch.push({ key: 'cod', text: t('dashboard.courierCash', { amount: money(data.courierCash) }), to: '/deliveries' });
  for (const eshop of data.eshopsOwed) watch.push({ key: `eshop-${eshop.eshopId}`, text: t('dashboard.eshopOwes', { name: eshop.name, amount: money(eshop.owed), date: eshop.oldestOpenDate ?? '—' }), to: `/eshop-accounts/${eshop.eshopId}` });
  for (const consignor of data.consignorsOwed) watch.push({ key: `consignor-${consignor.consignorId}`, text: t('dashboard.consignorOwed', { name: consignor.name, amount: money(consignor.owed) }), to: `/consignment/consignors/${consignor.consignorId}` });
  if (data.payablesDue.count) watch.push({ key: 'payables', text: t('dashboard.payables', { count: data.payablesDue.count, overdue: data.payablesDue.overdue }), to: '/supplier-payments', tone: data.payablesDue.overdue ? 'danger' : undefined });
  for (const rate of data.oldRates) watch.push({ key: `rate-${rate.code}`, text: rate.rateDate ? t('dashboard.oldRate', { code: rate.code, date: rate.rateDate }) : t('dashboard.noRate', { code: rate.code }), to: '/settings/currencies', tone: 'warning' });
  if (data.slowMovers.length) watch.push({ key: 'slow', text: t('dashboard.slowMovers', { names: data.slowMovers.map((item) => item.title).join(', ') }), to: '/reports/sellThrough' });
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1200, marginTop: 16 }}>
      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}>
          <Card size="small">
            <Statistic title={t('dashboard.today')} value={money(data.salesToday.net)} />
            <Typography.Text type="secondary">{t('dashboard.salesCount', { count: data.salesToday.count })}</Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card size="small">
            <Statistic title={t('dashboard.month')} value={money(data.month.net)} />
            <Typography.Text type={change === null ? 'secondary' : change >= 0 ? 'success' : 'danger'}>
              {change === null ? t('dashboard.noLastMonth') : t('dashboard.againstLastMonth', { change: `${change >= 0 ? '+' : ''}${change}`, amount: money(data.month.lastMonth) })}
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card size="small">
            <Statistic title={t('dashboard.profit')} value={money(data.month.profit)} valueStyle={data.month.profit < 0 ? { color: 'var(--sm-error)' } : undefined} />
            <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate('/reports/profit')}>
              {t('dashboard.seeProfit')}
            </Button>
          </Card>
        </Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={16}>
          <Card size="small" title={t('dashboard.lastDays')}>
            <Chart type="bar" height={220} labels={data.lastDays.map((day) => dayjs(day.date).format(t('dates.dayMonth')))} series={[{ name: t('dashboard.netSales'), values: data.lastDays.map((day) => day.net) }]} format={(value) => money(Math.round(value)).replace(/\.\d+$/, '')} />
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card size="small" title={t('dashboard.paymentMix')}>
            {data.paymentMix.length === 0 ? (
              <Typography.Text type="secondary">{t('dashboard.noPayments')}</Typography.Text>
            ) : (
              <List
                size="small"
                dataSource={data.paymentMix}
                renderItem={(row) => (
                  <List.Item extra={mixTotal ? `${Math.round((row.amount * 100) / mixTotal)}%` : ''}>
                    <List.Item.Meta title={i18n.exists(row.method) ? t(row.method) : row.method} description={money(row.amount)} />
                  </List.Item>
                )}
              />
            )}
          </Card>
        </Col>
      </Row>
      <Card size="small" title={t('dashboard.watch')}>
        {watch.length === 0 ? (
          <Typography.Text type="secondary">{t('dashboard.allClear')}</Typography.Text>
        ) : (
          <List
            size="small"
            dataSource={watch}
            renderItem={(item) => (
              <List.Item
                actions={
                  item.to === '/'
                    ? []
                    : [
                        <Button key="go" size="small" onClick={() => navigate(item.to)}>
                          {t('home.go')}
                        </Button>,
                      ]
                }
              >
                <Typography.Text type={item.tone}>{item.text}</Typography.Text>
              </List.Item>
            )}
          />
        )}
      </Card>
    </Space>
  );
}

/** Supplier payments overdue or due within 7 days (FR-P3). */
function PaymentsDue() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const formatIn = useFormatIn();
  const due = useQuery({ queryKey: ['payables', 'due'], queryFn: () => api.get<PayableDue[]>('/payables/due') });
  if (!due.data || due.data.length === 0) return null;
  return (
    <Card title={t('home.paymentsDue')} style={{ maxWidth: 760, marginTop: 16 }}>
      <List
        dataSource={due.data}
        renderItem={(item) => (
          <List.Item
            actions={[
              <Button key="open" size="small" onClick={() => navigate(`/purchases/${item.purchaseId}`)}>
                {t('home.go')}
              </Button>,
            ]}
          >
            <List.Item.Meta
              title={`${item.supplierName} · ${formatIn(item.open, item.currencyCode)}`}
              description={
                item.daysOverdue > 0 ? (
                  <Tag color="red">{t('home.overdueDays', { count: item.daysOverdue })}</Tag>
                ) : (
                  t('home.dueOn', { date: item.dueDate, number: item.number })
                )
              }
            />
          </List.Item>
        )}
      />
    </Card>
  );
}

/** The Admin's first steps after setup, ticked off from the real data. */
function GettingStarted() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => api.get<DevicesResponse>('/devices') });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<UserSummary[]>('/users') });
  if (!devices.data || !users.data) return null;

  const steps = [
    { text: t('home.registerClerkPc'), done: devices.data.devices.some((device) => !device.isMain), to: '/settings/devices' },
    { text: t('home.createClerk'), done: users.data.some((user) => user.role === 'user' && user.active), to: '/settings/users' },
    { text: t('home.setPin'), done: users.data.some((user) => user.role === 'admin' && user.hasPin), to: '/account' },
  ];
  if (steps.every((step) => step.done)) return null;

  return (
    <Card title={t('home.gettingStarted')} style={{ maxWidth: 760 }}>
      <List
        dataSource={steps}
        renderItem={(step) => (
          <List.Item
            actions={[
              step.done ? (
                <Tag color="green">{t('home.done')}</Tag>
              ) : (
                <Button size="small" onClick={() => navigate(step.to)}>
                  {t('home.go')}
                </Button>
              ),
            ]}
          >
            <List.Item.Meta avatar={step.done ? <CheckCircleTwoTone twoToneColor="#52c41a" /> : <ClockCircleOutlined />} title={step.text} />
          </List.Item>
        )}
      />
    </Card>
  );
}
