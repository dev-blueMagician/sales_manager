import { CheckCircleTwoTone, ClockCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, List, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { DevicesResponse, StatusResponse, UserSummary } from '@sm/shared';
import { api } from '../api';

export function HomePage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const user = status.session!.user;
  return (
    <>
      <Typography.Title level={3} className="page-title">
        {t('home.welcome', { name: user.displayName })}
      </Typography.Title>
      <Typography.Paragraph type="secondary">{t('home.today', { date: dayjs().format('dddd, D MMMM YYYY') })}</Typography.Paragraph>
      {user.role === 'admin' ? <GettingStarted /> : <Typography.Paragraph>{t('home.userIntro')}</Typography.Paragraph>}
    </>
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
