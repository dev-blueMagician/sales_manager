import { Alert, Button, Form, Input, Modal, Space, Steps, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StatusResponse } from '@sm/shared';
import { api, ApiError, refreshStatus, takeRestoredNote } from '../api';
import { CenteredCard } from '../components/CenteredCard';
import { useNotify } from '../notify';

export function SignInPage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ username: string; password: string }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [restored] = useState(takeRestoredNote);

  async function signIn(values: { username: string; password: string }) {
    setBusy(true);
    setProblem(null);
    try {
      await api.post('/auth/sign-in', values);
      await refreshStatus();
    } catch (error) {
      form.setFieldsValue({ password: '' });
      setProblem(error instanceof ApiError ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <CenteredCard title={status.storeName ?? t('signIn.title')}>
      <Form name="signIn" form={form} layout="vertical" onFinish={signIn} requiredMark={false}>
        {problem && <Alert type="error" showIcon message={problem} style={{ marginBottom: 16 }} />}
        {restored && !problem && <Alert type="info" showIcon message={t('signIn.restored')} style={{ marginBottom: 16 }} />}
        <Form.Item name="username" label={t('signIn.username')} rules={[{ required: true, message: t('common.required') }]}>
          <Input autoFocus autoComplete="username" />
        </Form.Item>
        <Form.Item name="password" label={t('signIn.password')} rules={[{ required: true, message: t('common.required') }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy} block>
          {t('signIn.submit')}
        </Button>
        <Button type="link" block onClick={() => setForgotOpen(true)} style={{ marginTop: 8 }}>
          {t('signIn.forgot')}
        </Button>
      </Form>
      <ForgotPasswordModal open={forgotOpen} onClose={() => setForgotOpen(false)} />
    </CenteredCard>
  );
}

/** The vendor reset (FR-A7): request code out, reset code in. */
function ForgotPasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<{ username: string; code: string; newPassword: string }>();
  const [request, setRequest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function getRequest() {
    setBusy(true);
    try {
      setRequest((await api.post<{ request: string }>('/auth/reset-request')).request);
    } catch (error) {
      notify.error(error);
    } finally {
      setBusy(false);
    }
  }

  async function reset(values: { username: string; code: string; newPassword: string }) {
    setBusy(true);
    try {
      await api.post('/auth/reset', values);
      notify.success(t('forgot.done'));
      form.resetFields();
      setRequest(null);
      onClose();
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title={t('forgot.title')} onCancel={onClose} footer={null} width={560} destroyOnClose>
      <Typography.Paragraph>{t('forgot.userHelp')}</Typography.Paragraph>
      <Typography.Paragraph strong>{t('forgot.adminHelp')}</Typography.Paragraph>
      <Steps direction="vertical" size="small" current={request ? 1 : 0} items={[{ title: t('forgot.step1') }, { title: t('forgot.step2') }]} />
      <Space direction="vertical" style={{ width: '100%', marginTop: 16 }}>
        <Button onClick={getRequest} loading={busy && !request}>
          {t('forgot.getRequest')}
        </Button>
        {request && (
          <Typography.Text className="code-text" copyable>
            {request}
          </Typography.Text>
        )}
      </Space>
      {request && (
        <Form name="vendorReset" form={form} layout="vertical" onFinish={reset} style={{ marginTop: 16 }} requiredMark={false}>
          <Form.Item name="code" label={t('forgot.code')} rules={[{ required: true, message: t('common.required') }]}>
            <Input.TextArea rows={2} spellCheck={false} />
          </Form.Item>
          <Form.Item name="username" label={t('forgot.username')} rules={[{ required: true, message: t('common.required') }]}>
            <Input autoComplete="username" />
          </Form.Item>
          <Form.Item name="newPassword" label={t('forgot.newPassword')} rules={[{ required: true, min: 8, message: t('firstRun.passwordHelp') }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>
            {t('forgot.submit')}
          </Button>
        </Form>
      )}
    </Modal>
  );
}
