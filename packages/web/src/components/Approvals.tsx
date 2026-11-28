/**
 * Approvals (FR-A4). `useApprovals` wraps an action: when the server answers that the Admin must approve, it asks for
 * the approval — the Admin's PIN on this screen, or a request to the Admin's PC — and then tries again with it.
 * `ApprovalsInbox` is the Admin's side: requests appear at once, to approve or decline.
 */
import { BellOutlined, CheckOutlined, CloseOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Drawer, Empty, Input, List, Modal, Space, Spin, Tabs, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApprovalKind, ApprovalRequest } from '@sm/shared';
import { api, ApiError } from '../api';
import { useAction } from '../notify';

interface Need {
  kind: ApprovalKind;
  value: number;
  subjectId: number | null;
  message: string;
}

/** Runs actions that may need the Admin's approval. Render `dialog` somewhere on the page. */
export function useApprovals(): { run: <T>(action: (approvalIds: number[]) => Promise<T>) => Promise<T | null>; dialog: ReactNode } {
  const [need, setNeed] = useState<Need | null>(null);
  const resolver = useRef<((id: number | null) => void) | null>(null);

  async function run<T>(action: (approvalIds: number[]) => Promise<T>): Promise<T | null> {
    const ids: number[] = [];
    for (;;) {
      try {
        return await action(ids);
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'APPROVAL_REQUIRED') throw error;
        const details = error.details as unknown as { kind: ApprovalKind; value: number; subjectId: number | null };
        const id = await new Promise<number | null>((resolve) => {
          resolver.current = resolve;
          setNeed({ kind: details.kind, value: details.value, subjectId: details.subjectId ?? null, message: error.message });
        });
        setNeed(null);
        if (id === null) return null;
        ids.push(id);
      }
    }
  }

  const dialog = need ? <ApprovalDialog need={need} onDone={(id) => resolver.current?.(id)} /> : null;
  return { run, dialog };
}

function ApprovalDialog({ need, onDone }: { need: Need; onDone: (id: number | null) => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'pin' | 'ask'>('pin');
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const [asked, setAsked] = useState<number | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const { busy, run } = useAction();
  const summary = () => (reason.trim() ? `${need.message} ${t('approvals.reasonPrefix')} ${reason.trim()}` : need.message);
  const request = useQuery({
    queryKey: ['approvals', 'one', asked],
    queryFn: () => api.get<ApprovalRequest>(`/approvals/${asked}`),
    enabled: asked !== null,
    refetchInterval: (query) => (query.state.data?.status === 'pending' || !query.state.data ? 2000 : false),
  });
  useEffect(() => {
    if (request.data?.status === 'approved' && asked !== null) onDone(asked);
  }, [request.data, asked, onDone]);

  const byPin = () =>
    run(async () => {
      setPinError(null);
      try {
        const approval = await api.post<{ id: number }>('/approvals/pin', { kind: need.kind, value: need.value, subjectId: need.subjectId, summary: summary(), pin });
        onDone(approval.id);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'WRONG_PIN') setPinError(error.message);
        else throw error;
      }
    });
  const ask = () =>
    run(async () => {
      const created = await api.post<{ id: number }>('/approvals', { kind: need.kind, value: need.value, subjectId: need.subjectId, summary: summary() });
      setAsked(created.id);
    });

  return (
    <Modal open title={t('approvals.title')} onCancel={() => onDone(null)} footer={null} width={480}>
      <Alert type="warning" showIcon message={need.message} style={{ marginBottom: 16 }} />
      <Input.TextArea placeholder={t('approvals.reason')} value={reason} maxLength={150} autoSize={{ minRows: 1, maxRows: 3 }} onChange={(event) => setReason(event.target.value)} disabled={asked !== null} />
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as typeof tab)}
        items={[
          {
            key: 'pin',
            label: t('approvals.adminHere'),
            disabled: asked !== null,
            children: (
              <Space direction="vertical" style={{ width: '100%' }}>
                <Typography.Text type="secondary">{t('approvals.pinHelp')}</Typography.Text>
                <Input.Password
                  autoFocus
                  inputMode="numeric"
                  maxLength={6}
                  value={pin}
                  aria-label={t('approvals.pin')}
                  placeholder={t('approvals.pin')}
                  status={pinError ? 'error' : undefined}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
                  onPressEnter={() => pin.length >= 4 && void byPin()}
                  style={{ maxWidth: 200 }}
                />
                {pinError && <Typography.Text type="danger">{pinError}</Typography.Text>}
                <Button type="primary" loading={busy} disabled={pin.length < 4} onClick={() => void byPin()}>
                  {t('approvals.approve')}
                </Button>
              </Space>
            ),
          },
          {
            key: 'ask',
            label: t('approvals.askAdmin'),
            children:
              asked === null ? (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <Typography.Text type="secondary">{t('approvals.askHelp')}</Typography.Text>
                  <Button type="primary" loading={busy} onClick={() => void ask()}>
                    {t('approvals.send')}
                  </Button>
                </Space>
              ) : request.data?.status === 'declined' ? (
                <Alert type="error" showIcon message={t('approvals.declined')} description={request.data.note} />
              ) : (
                <Space>
                  <Spin />
                  <Typography.Text>{t('approvals.waiting')}</Typography.Text>
                </Space>
              ),
          },
        ]}
      />
    </Modal>
  );
}

/** The Admin's inbox: a bell in the header, and a notice the moment a request arrives. */
export function ApprovalsInbox() {
  const { t } = useTranslation();
  const { notification } = App.useApp();
  const [open, setOpen] = useState(false);
  const pending = useQuery({ queryKey: ['approvals', 'pending'], queryFn: () => api.get<ApprovalRequest[]>('/approvals/pending'), refetchInterval: 30_000 });
  const seen = useRef<Set<number>>(new Set());
  const { run } = useAction();

  // The notices sit over the drawer, so opening it puts them away: the drawer lists the same requests.
  const shown = useRef<Set<number>>(new Set());
  const openInbox = () => {
    for (const id of shown.current) notification.destroy(`approval-${id}`);
    shown.current.clear();
    setOpen(true);
  };

  useEffect(() => {
    const waiting = new Set((pending.data ?? []).map((request) => request.id));
    // A request answered elsewhere, or no longer waiting, loses its notice.
    for (const id of shown.current) {
      if (waiting.has(id)) continue;
      notification.destroy(`approval-${id}`);
      shown.current.delete(id);
    }
    for (const request of pending.data ?? []) {
      if (seen.current.has(request.id)) continue;
      seen.current.add(request.id);
      shown.current.add(request.id);
      notification.warning({
        key: `approval-${request.id}`,
        message: t('approvals.incoming', { name: request.requestedBy }),
        description: request.summary,
        duration: 0,
        btn: (
          <Button type="primary" size="small" onClick={openInbox}>
            {t('approvals.open')}
          </Button>
        ),
      });
    }
  }, [pending.data, notification, t]);

  const decide = (request: ApprovalRequest, approve: boolean) =>
    run(() => api.post(`/approvals/${request.id}/decide`, { approve }), { invalidate: [['approvals']] });
  const count = pending.data?.length ?? 0;
  return (
    <>
      <Badge count={count} size="small">
        <Button icon={<BellOutlined />} onClick={openInbox} aria-label={t('approvals.inbox')} />
      </Badge>
      <Drawer open={open} onClose={() => setOpen(false)} title={t('approvals.inbox')} width={440}>
        {count === 0 ? (
          <Empty description={t('approvals.none')} />
        ) : (
          <List
            dataSource={pending.data}
            renderItem={(request) => (
              <List.Item>
                <List.Item.Meta
                  title={
                    <Space wrap>
                      {request.requestedBy}
                      <Tag>{t(`approvals.kinds.${request.kind}`)}</Tag>
                    </Space>
                  }
                  description={
                    <>
                      <div>{request.summary}</div>
                      <Typography.Text type="secondary">
                        {request.deviceName ?? ''} · {dayjs(request.createdAt).format('HH:mm')}
                      </Typography.Text>
                      <Space style={{ display: 'flex', marginTop: 8 }}>
                        <Button type="primary" icon={<CheckOutlined />} onClick={() => void decide(request, true)}>
                          {t('approvals.approve')}
                        </Button>
                        <Button danger icon={<CloseOutlined />} onClick={() => void decide(request, false)}>
                          {t('approvals.decline')}
                        </Button>
                      </Space>
                    </>
                  }
                />
              </List.Item>
            )}
          />
        )}
      </Drawer>
    </>
  );
}

