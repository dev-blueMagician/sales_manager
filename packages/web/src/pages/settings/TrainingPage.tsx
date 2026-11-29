/** The training copy (FR-B5): a separate store with example data, for learning without touching the real one. */
import { ExperimentOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Popconfirm, Space, Typography } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import type { TrainingStatus } from '@sm/shared';
import { api } from '../../api';
import { useAction } from '../../notify';

export function TrainingPage() {
  const { t } = useTranslation();
  const action = useAction();
  const training = useQuery({ queryKey: ['training'], queryFn: () => api.get<TrainingStatus>('/training') });
  const data = training.data;
  const make = () => action.run(() => api.post('/training'), { success: t('training.made'), invalidate: [['training']] });
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 900 }}>
      <Typography.Title level={3} className="page-title">
        {t('training.title')}
      </Typography.Title>
      <Card>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Paragraph>{t('training.intro')}</Typography.Paragraph>
          {action.busy && <Alert type="info" showIcon message={t('training.making')} />}
          {data?.problem && <Alert type="error" showIcon message={data.problem} />}
          {data && !data.made && (
            <Button type="primary" icon={<ExperimentOutlined />} loading={action.busy} onClick={make}>
              {t('training.make')}
            </Button>
          )}
          {data?.made && (
            <>
              <Descriptions size="small" column={1} bordered>
                <Descriptions.Item label={t('training.madeAt')}>{data.madeAt ? dayjs(data.madeAt).format('YYYY-MM-DD HH:mm') : '—'}</Descriptions.Item>
                <Descriptions.Item label={t('training.open')}>
                  <Space direction="vertical" size={0}>
                    {data.addresses.map((address) => (
                      <Typography.Text key={address} copyable className="code-text">
                        {address}
                      </Typography.Text>
                    ))}
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label={t('training.adminAccount')}>
                  <Typography.Text code>{data.accounts.admin.username}</Typography.Text> / <Typography.Text code>{data.accounts.admin.password}</Typography.Text>
                </Descriptions.Item>
                <Descriptions.Item label={t('training.clerkAccount')}>
                  <Typography.Text code>{data.accounts.clerk.username}</Typography.Text> / <Typography.Text code>{data.accounts.clerk.password}</Typography.Text>
                </Descriptions.Item>
              </Descriptions>
              <Typography.Paragraph type="secondary">{t('training.howTo')}</Typography.Paragraph>
              <Space wrap>
                <Button type="primary" href={data.addresses[0]} target="_blank" disabled={!data.running}>
                  {t('training.openIt')}
                </Button>
                <Popconfirm title={t('training.makeAgainConfirm')} onConfirm={make}>
                  <Button loading={action.busy}>{t('training.makeAgain')}</Button>
                </Popconfirm>
                <Popconfirm title={t('training.removeConfirm')} onConfirm={() => action.run(() => api.delete('/training'), { success: t('training.removed'), invalidate: [['training']] })}>
                  <Button danger disabled={action.busy}>
                    {t('training.remove')}
                  </Button>
                </Popconfirm>
              </Space>
            </>
          )}
        </Space>
      </Card>
    </Space>
  );
}
