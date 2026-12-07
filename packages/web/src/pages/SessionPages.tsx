/** Pages for a signed-in person who can't go on yet: register the device, choose a password, or unlock. */
import { LockOutlined } from '@ant-design/icons';
import { Button, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StatusResponse } from '@sm/shared';
import { api, refreshStatus } from '../api';
import { CenteredCard } from '../components/CenteredCard';
import { useNotify } from '../notify';

async function signOut() {
  await api.post('/auth/sign-out');
  await refreshStatus();
}

export function RegisterDevicePage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<{ name: string }>();
  const [busy, setBusy] = useState(false);

  async function register(values: { name: string }) {
    setBusy(true);
    try {
      await api.post('/devices/register', values);
      notify.success(t('registerDevice.done'));
      await refreshStatus();
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CenteredCard title={t('registerDevice.title')}>
      <Typography.Paragraph>{t('registerDevice.intro', { seats: status.licence.seats ?? 2 })}</Typography.Paragraph>
      <Form name="registerDevice" form={form} layout="vertical" onFinish={register} requiredMark={false} initialValues={{ name: 'Counter PC' }}>
        <Form.Item name="name" label={t('registerDevice.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={40} autoFocus />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy} block>
          {t('registerDevice.submit')}
        </Button>
        <Button type="link" block onClick={() => void signOut()} style={{ marginTop: 8 }}>
          {t('common.signOut')}
        </Button>
      </Form>
    </CenteredCard>
  );
}

/** Change-password form, used when the Admin set the password (forced) and on My account. */
export function ChangePasswordForm({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<{ currentPassword: string; newPassword: string; confirm: string }>();
  const [busy, setBusy] = useState(false);

  async function change(values: { currentPassword: string; newPassword: string }) {
    setBusy(true);
    try {
      await api.post('/me/password', { currentPassword: values.currentPassword, newPassword: values.newPassword });
      notify.success(t('changePassword.done'));
      form.resetFields();
      await refreshStatus();
      onDone?.();
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form name="changePassword" form={form} layout="vertical" onFinish={change} requiredMark={false} style={{ maxWidth: 400 }}>
      <Form.Item name="currentPassword" label={t('changePassword.current')} rules={[{ required: true, message: t('common.required') }]}>
        <Input.Password autoComplete="current-password" />
      </Form.Item>
      <Form.Item
        name="newPassword"
        label={t('changePassword.new')}
        extra={t('firstRun.passwordHelp')}
        rules={[{ required: true, min: 8, message: t('firstRun.passwordHelp') }]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Form.Item
        name="confirm"
        label={t('changePassword.confirm')}
        dependencies={['newPassword']}
        rules={[
          { required: true, message: t('common.required') },
          ({ getFieldValue }) => ({
            validator: (_rule, value) =>
              value === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error(t('common.passwordsDiffer'))),
          }),
        ]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>
        {t('changePassword.submit')}
      </Button>
    </Form>
  );
}

export function ChangePasswordPage() {
  const { t } = useTranslation();
  return (
    <CenteredCard title={t('changePassword.title')}>
      <Typography.Paragraph>{t('changePassword.intro')}</Typography.Paragraph>
      <ChangePasswordForm />
      <Button type="link" onClick={() => void signOut()} style={{ paddingLeft: 0, marginTop: 8 }}>
        {t('common.signOut')}
      </Button>
    </CenteredCard>
  );
}

/** Covers the screen while locked (FR-A6); what is underneath stays as it was. */
export function LockScreen({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ password: string }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function unlock(values: { password: string }) {
    setBusy(true);
    setProblem(null);
    try {
      await api.post('/auth/unlock', values);
      form.resetFields();
      await refreshStatus();
    } catch (error) {
      form.resetFields();
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lock-overlay">
      <CenteredCard
        title={
          <span>
            <LockOutlined /> {t('lock.title')}
          </span>
        }
        width={380}
        languages={false}
      >
        <Typography.Paragraph>{t('lock.intro', { name: status.session?.user.displayName })}</Typography.Paragraph>
        {problem && <Typography.Paragraph type="danger">{problem}</Typography.Paragraph>}
        <Form name="unlock" form={form} layout="vertical" onFinish={unlock} requiredMark={false}>
          <Form.Item name="password" label={t('lock.password')} rules={[{ required: true, message: t('common.required') }]}>
            <Input.Password autoFocus autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy} block>
            {t('lock.unlock')}
          </Button>
          <Button type="link" block onClick={() => void signOut()} style={{ marginTop: 8 }}>
            {t('lock.otherPerson')}
          </Button>
        </Form>
      </CenteredCard>
    </div>
  );
}
