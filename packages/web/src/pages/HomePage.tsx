import { CarOutlined, CheckCircleTwoTone, ClockCircleOutlined, IdcardOutlined, LockOutlined, RollbackOutlined, ShoppingCartOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Col, List, Row, Space, Statistic, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { DevicesResponse, MyDay, PayableDue, StatusResponse, UserSummary } from '@sm/shared';
import { api } from '../api';
import { useFormatIn, useMoney } from '../data';

export function HomePage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const user = status.session!.user;
  return (
    <>
      <Typography.Title level={3} className="page-title">
        {t('home.welcome', { name: user.displayName })}
      </Typography.Title>
      <Typography.Paragraph type="secondary">{t('home.today', { date: dayjs().format('dddd, D MMMM YYYY') })}</Typography.Paragraph>
      {user.role === 'admin' ? (
        <>
          <GettingStarted />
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
