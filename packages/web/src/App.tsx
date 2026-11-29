import { Alert, Button, Result, Spin } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { refreshStatus, useStatus } from './api';
import { AppShell } from './AppShell';
import { CenteredCard } from './components/CenteredCard';
import { useServerEvents } from './events';
import { ActivationPage } from './pages/ActivationPage';
import { FirstRunPage } from './pages/FirstRunPage';
import { ChangePasswordPage, LockScreen, RegisterDevicePage } from './pages/SessionPages';
import { SignInPage } from './pages/SignInPage';
import { useIdleLock } from './useIdleLock';

/**
 * Shows the one page the browser may see now, in the order of the start-up flow: activation, first run, sign in,
 * device registration, password change, then the app (with the lock screen over it when locked).
 */
export function App() {
  const { t } = useTranslation();
  const { data: status } = useStatus();
  const page = <Gate />;
  if (!status?.training) return page;
  return (
    <>
      <Alert banner className="training-banner" type="warning" message={t('training.banner')} style={{ textAlign: 'center', fontWeight: 600 }} />
      {page}
    </>
  );
}

function Gate(): ReactNode {
  const { t } = useTranslation();
  const { data: status, error, isLoading } = useStatus();
  const session = status?.session ?? null;
  const ready = Boolean(status?.licence.licensed && session && status.device.registered && !session.mustChangePassword);

  useServerEvents(session ? `${session.user.id}:${status?.device.id ?? 'new'}` : null);
  useIdleLock(status?.idleLockMinutes ?? 10, ready && !session?.locked);

  if (isLoading) return <Spin fullscreen />;
  if (!status) {
    return (
      <Result
        status="warning"
        title={t('errors.serverDown')}
        subTitle={error instanceof Error ? `${t('errors.serverDownHelp')} (${error.message})` : t('errors.serverDownHelp')}
        extra={
          <Button type="primary" onClick={() => void refreshStatus()}>
            {t('common.retry')}
          </Button>
        }
      />
    );
  }
  if (!status.licence.licensed) return <ActivationPage status={status} />;
  if (status.firstRunNeeded) {
    return status.isMainPc ? (
      <FirstRunPage />
    ) : (
      <CenteredCard title={t('firstRun.title')}>{t('firstRun.mainPcOnly')}</CenteredCard>
    );
  }
  if (!session) return <SignInPage status={status} />;
  if (!status.device.registered) return <RegisterDevicePage status={status} />;
  if (session.mustChangePassword) return <ChangePasswordPage />;
  return (
    <>
      <AppShell status={status} />
      {session.locked && <LockScreen status={status} />}
    </>
  );
}
