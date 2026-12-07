import { Card, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguagePicker } from './AppearanceForm';

/** The single card shown before the main screens (activation, first run, sign in), with the language picker. */
export function CenteredCard({ title, width = 440, languages = true, children }: { title: ReactNode; width?: number; languages?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="centered-page">
      <div style={{ width, maxWidth: '100%' }}>
        <Typography.Title level={4} className="brand">
          {t('app.name')}
        </Typography.Title>
        <Card title={title}>{children}</Card>
        {languages && (
          <div style={{ textAlign: 'right', marginTop: 8 }}>
            <LanguagePicker />
          </div>
        )}
      </div>
    </div>
  );
}
