import { Card, Descriptions, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { StatusResponse } from '@sm/shared';
import { ActivationForm } from '../ActivationPage';

export function LicencePage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const licence = status.licence;
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 760 }}>
      <Typography.Title level={3} className="page-title">
        {t('licence.title')}
      </Typography.Title>
      <Card>
        <Descriptions column={1} bordered size="small">
          <Descriptions.Item label={t('licence.customer')}>{licence.customer}</Descriptions.Item>
          <Descriptions.Item label={t('licence.seats')}>{licence.seats}</Descriptions.Item>
          <Descriptions.Item label={t('licence.expires')}>{licence.expires ?? t('licence.permanent')}</Descriptions.Item>
          <Descriptions.Item label={t('licence.machineCode')}>
            <Typography.Text className="code-text" copyable={{ text: licence.machineCode }}>
              {licence.machineCode.replace(/(.{5})(?=.)/g, '$1-')}
            </Typography.Text>
          </Descriptions.Item>
        </Descriptions>
      </Card>
      <Card title={t('licence.replace')}>
        <Typography.Paragraph type="secondary">{t('licence.replaceHelp')}</Typography.Paragraph>
        <ActivationForm licence={licence} />
      </Card>
    </Space>
  );
}
