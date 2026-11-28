import { useQuery } from '@tanstack/react-query';
import { Button, Card, Form, Input, InputNumber, Space, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StoreSettings } from '@sm/shared';
import { api, queryClient, refreshStatus } from '../../api';
import { useNotify } from '../../notify';

export function StorePage() {
  const { t } = useTranslation();
  const notify = useNotify();
  const settings = useQuery({ queryKey: ['store-settings'], queryFn: () => api.get<StoreSettings>('/settings/store') });
  const [form] = Form.useForm<StoreSettings>();
  const [busy, setBusy] = useState(false);

  async function save(values: StoreSettings) {
    setBusy(true);
    try {
      await api.put('/settings/store', values);
      notify.success(t('common.saved'));
      await queryClient.invalidateQueries({ queryKey: ['store-settings'] });
      await refreshStatus();
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 760 }}>
      <Typography.Title level={3} className="page-title">
        {t('store.title')}
      </Typography.Title>
      <Card loading={settings.isLoading}>
        {settings.data && (
          <Form name="store" form={form} layout="vertical" onFinish={save} initialValues={settings.data} requiredMark={false} style={{ maxWidth: 420 }}>
            <Form.Item name="storeName" label={t('store.storeName')} rules={[{ required: true, message: t('common.required') }]}>
              <Input maxLength={80} />
            </Form.Item>
            <Form.Item label={t('store.idleLock')}>
              <Space>
                <Form.Item name="idleLockMinutes" noStyle rules={[{ required: true, message: t('common.required') }]}>
                  <InputNumber min={1} max={60} precision={0} />
                </Form.Item>
                <Typography.Text>{t('store.minutes')}</Typography.Text>
              </Space>
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={busy}>
              {t('common.save')}
            </Button>
          </Form>
        )}
      </Card>
    </Space>
  );
}
