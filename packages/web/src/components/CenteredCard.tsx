import { Card, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** The single card shown before the main screens: activation, first run, sign in. */
export function CenteredCard({ title, width = 440, children }: { title: ReactNode; width?: number; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="centered-page">
      <div style={{ width, maxWidth: '100%' }}>
        <Typography.Title level={4} className="brand">
          {t('app.name')}
        </Typography.Title>
        <Card title={title}>{children}</Card>
      </div>
    </div>
  );
}
