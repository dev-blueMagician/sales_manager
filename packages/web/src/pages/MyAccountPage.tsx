import { Button, Card, Form, Input, Space, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StatusResponse } from '@sm/shared';
import { api, queryClient } from '../api';
import { AppearanceForm } from '../components/AppearanceForm';
import { useNotify } from '../notify';
import { ChangePasswordForm } from './SessionPages';

export function MyAccountPage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const isAdmin = status.session!.user.role === 'admin';
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 760 }}>
      <Typography.Title level={3} className="page-title">
        {t('account.title')}
      </Typography.Title>
      <Card title={t('appearance.title')}>
        <AppearanceForm />
      </Card>
      <Card title={t('account.password')}>
        <ChangePasswordForm />
      </Card>
      {isAdmin && (
        <Card title={t('account.pin')}>
          <PinForm />
        </Card>
      )}
    </Space>
  );
}

function PinForm() {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<{ currentPassword: string; pin: string }>();
  const [busy, setBusy] = useState(false);

  async function save(values: { currentPassword: string; pin: string }) {
    setBusy(true);
    try {
      await api.post('/me/pin', values);
      notify.success(t('account.pinSet'));
      form.resetFields();
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form name="pin" form={form} layout="vertical" onFinish={save} requiredMark={false} style={{ maxWidth: 400 }}>
      <Typography.Paragraph type="secondary">{t('account.pinHelp')}</Typography.Paragraph>
      <Form.Item name="pin" label={t('account.newPin')} rules={[{ required: true, pattern: /^\d{4,6}$/, message: t('account.pinHelp') }]}>
        <Input.Password inputMode="numeric" maxLength={6} autoComplete="off" />
      </Form.Item>
      <Form.Item name="currentPassword" label={t('account.currentPassword')} rules={[{ required: true, message: t('common.required') }]}>
        <Input.Password autoComplete="current-password" />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>
        {t('common.save')}
      </Button>
    </Form>
  );
}
