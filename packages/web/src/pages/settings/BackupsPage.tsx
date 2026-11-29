/** Backups (section 13): the daily backups, the copy on the Admin's drive, and restoring one. */
import { CloudUploadOutlined, SaveOutlined, UploadOutlined, UsbOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Empty, Form, Input, Modal, Popconfirm, Radio, Segmented, Space, Table, Tag, Typography, Upload } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BackupFile, BackupInspection, BackupKind, BackupsResponse, DriveChoice } from '@sm/shared';
import { api, noteRestored } from '../../api';
import { useAction, useNotify } from '../../notify';

const when = (iso: string) => dayjs(iso).format('YYYY-MM-DD HH:mm');

export function sizeText(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

const KIND_COLOURS: Record<BackupKind, string> = { daily: 'blue', manual: 'green', 'before-restore': 'orange', 'before-update': 'purple' };

export function BackupsPage() {
  const { t } = useTranslation();
  const notify = useNotify();
  const action = useAction();
  const backups = useQuery({ queryKey: ['backups'], queryFn: () => api.get<BackupsResponse>('/backups'), refetchInterval: 30_000 });
  const [where, setWhere] = useState<'here' | 'drive'>('here');
  const [choosing, setChoosing] = useState(false);
  const [inspection, setInspection] = useState<BackupInspection | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const data = backups.data;
  const status = data?.status;

  async function inspect(file: BackupFile) {
    setChecking(file.name);
    try {
      setInspection(await api.post<BackupInspection>('/backups/inspect', { name: file.name, onDrive: where === 'drive' }));
    } catch (error) {
      notify.error(error);
    } finally {
      setChecking(null);
    }
  }

  async function upload(file: File) {
    setUploading(true);
    try {
      setInspection(await api.upload<BackupInspection>(`/backups/upload?name=${encodeURIComponent(file.name)}`, file));
    } catch (error) {
      notify.error(error);
    } finally {
      setUploading(false);
    }
  }

  const files = where === 'drive' ? data?.driveFiles : data?.files;
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1100 }}>
      <Typography.Title level={3} className="page-title">
        {t('backups.title')}
      </Typography.Title>

      <Card
        title={t('backups.daily')}
        extra={
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={action.busy}
            onClick={() => action.run(() => api.post('/backups'), { success: t('backups.made'), invalidate: [['backups']] })}
          >
            {t('backups.backUpNow')}
          </Button>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          {status?.failure && <Alert type="error" showIcon message={t('backups.failed', { when: when(status.failure.at) })} description={status.failure.message} />}
          {status && !status.last && <Alert type="warning" showIcon message={t('backups.none')} />}
          {status?.last && (
            <Typography.Text>
              {t('backups.last', { when: when(status.last.madeAt), size: sizeText(status.last.size) })}
              {status.overdue && <Tag color="red" style={{ marginLeft: 8 }}>{t('backups.old')}</Tag>}
            </Typography.Text>
          )}
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {t('backups.dailyHelp')} <Typography.Text code>{data?.folder}</Typography.Text>
          </Typography.Paragraph>
        </Space>
      </Card>

      <Card
        title={t('backups.drive')}
        extra={
          <Space wrap>
            {status?.drive?.root && (
              <Button onClick={() => action.run(() => api.post('/backups/copy'), { success: t('backups.copyChecked'), invalidate: [['backups']] })} loading={action.busy}>
                {t('backups.copyNow')}
              </Button>
            )}
            <Button icon={<UsbOutlined />} onClick={() => setChoosing(true)}>
              {status?.drive ? t('backups.chooseAnother') : t('backups.chooseDrive')}
            </Button>
            {status?.drive && (
              <Popconfirm title={t('backups.forgetConfirm')} onConfirm={() => action.run(() => api.delete('/backups/drive'), { invalidate: [['backups'], ['reports']] })}>
                <Button danger>{t('backups.forget')}</Button>
              </Popconfirm>
            )}
          </Space>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          {status && !status.drive && <Alert type="warning" showIcon message={t('backups.noDrive')} description={t('backups.driveHelp')} />}
          {status?.drive && (
            <>
              <Typography.Text>
                <strong>{status.drive.label}</strong>{' '}
                {status.drive.root ? <Tag color="green">{t('backups.pluggedIn')}</Tag> : <Tag>{t('backups.notPluggedIn')}</Tag>}
              </Typography.Text>
              <Typography.Text type={status.copyOverdue ? 'danger' : undefined}>
                {status.lastCopy ? t('backups.lastCopy', { when: when(status.lastCopy.at) }) : t('backups.noCopy')}
              </Typography.Text>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                {t('backups.driveKeep')}
              </Typography.Paragraph>
            </>
          )}
        </Space>
      </Card>

      <Card
        title={t('backups.restoreTitle')}
        extra={
          <Upload
            accept=".smbak"
            showUploadList={false}
            beforeUpload={(file) => {
              void upload(file);
              return false;
            }}
          >
            <Button icon={<UploadOutlined />} loading={uploading}>
              {t('backups.fromFile')}
            </Button>
          </Upload>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Paragraph type="secondary">{t('backups.restoreHelp')}</Typography.Paragraph>
          {status?.drive?.root && (
            <Segmented
              value={where}
              onChange={(value) => setWhere(value as 'here' | 'drive')}
              options={[
                { value: 'here', label: t('backups.onThisPc') },
                { value: 'drive', label: t('backups.onTheDrive') },
              ]}
            />
          )}
          <Table<BackupFile>
            rowKey="name"
            size="small"
            loading={backups.isLoading}
            dataSource={where === 'drive' && !status?.drive?.root ? [] : files}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description={t('backups.noneHere')} /> }}
            columns={[
              { title: t('backups.madeAt'), render: (_value, file) => when(file.madeAt) },
              { title: t('backups.kind'), render: (_value, file) => <Tag color={KIND_COLOURS[file.kind]}>{t(`backups.kinds.${file.kind}`)}</Tag> },
              { title: t('backups.size'), align: 'right', render: (_value, file) => sizeText(file.size) },
              {
                title: '',
                align: 'right',
                render: (_value, file) => (
                  <Button size="small" icon={<CloudUploadOutlined />} loading={checking === file.name} onClick={() => inspect(file)}>
                    {t('backups.restore')}
                  </Button>
                ),
              },
            ]}
          />
        </Space>
      </Card>

      {choosing && <ChooseDriveDialog onClose={() => setChoosing(false)} />}
      {inspection && <RestoreDialog inspection={inspection} onClose={() => setInspection(null)} />}
    </Space>
  );
}

function ChooseDriveDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const action = useAction();
  const drives = useQuery({ queryKey: ['backups', 'drives'], queryFn: () => api.get<DriveChoice[]>('/backups/drives'), staleTime: 0 });
  const [root, setRoot] = useState<string>();
  return (
    <Modal
      open
      title={t('backups.chooseDrive')}
      okText={t('backups.useDrive')}
      okButtonProps={{ disabled: !root, loading: action.busy }}
      onOk={() => action.run(() => api.put('/backups/drive', { root }), { success: t('backups.driveChosen'), invalidate: [['backups'], ['reports']], onDone: onClose })}
      onCancel={onClose}
    >
      <Typography.Paragraph type="secondary">{t('backups.driveHelp')}</Typography.Paragraph>
      {drives.isLoading && <Typography.Text type="secondary">{t('backups.lookingForDrives')}</Typography.Text>}
      {drives.data && drives.data.length === 0 && <Alert type="info" showIcon message={t('backups.noDrives')} />}
      <Radio.Group value={root} onChange={(event) => setRoot(event.target.value as string)}>
        <Space direction="vertical">
          {drives.data?.map((drive) => (
            <Radio key={drive.root} value={drive.root}>
              <strong>{drive.root.replace(/[\\/]+$/, '')}</strong> {drive.label ?? t('backups.noLabel')}{' '}
              {drive.removable && <Tag>{t('backups.removable')}</Tag>}
              <Typography.Text type="secondary">
                {drive.freeBytes !== null && t('backups.free', { free: sizeText(drive.freeBytes), total: sizeText(drive.totalBytes) })}
              </Typography.Text>
            </Radio>
          ))}
        </Space>
      </Radio.Group>
      <div style={{ marginTop: 12 }}>
        <Button size="small" onClick={() => void drives.refetch()} loading={drives.isFetching}>
          {t('backups.lookAgain')}
        </Button>
      </div>
    </Modal>
  );
}

function RestoreDialog({ inspection, onClose }: { inspection: BackupInspection; onClose: () => void }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<{ password: string }>();
  const [busy, setBusy] = useState(false);

  async function restore({ password }: { password: string }) {
    setBusy(true);
    try {
      await api.post('/backups/restore', { token: inspection.token, password });
      // Everyone is signed out: the sign-in page follows, and says why.
      noteRestored();
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={t('backups.restoreThis')}
      okText={t('backups.restore')}
      okButtonProps={{ danger: true, loading: busy }}
      onOk={() => form.submit()}
      onCancel={onClose}
      width={560}
    >
      <Descriptions size="small" column={1} bordered style={{ marginBottom: 16 }}>
        <Descriptions.Item label={t('backups.file')}>{inspection.file}</Descriptions.Item>
        <Descriptions.Item label={t('backups.madeAt')}>{inspection.madeAt ? when(inspection.madeAt) : '—'}</Descriptions.Item>
        <Descriptions.Item label={t('backups.store')}>{inspection.storeName ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('backups.holds')}>
          {t('backups.counts', { sales: inspection.counts.sales, products: inspection.counts.products, customers: inspection.counts.customers, photos: inspection.counts.photos })}
        </Descriptions.Item>
        <Descriptions.Item label={t('backups.lastSale')}>{inspection.lastSaleDate ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('backups.version')}>{inspection.appVersion ?? '—'}</Descriptions.Item>
      </Descriptions>
      <Space direction="vertical" style={{ width: '100%' }}>
        <Alert type="success" showIcon message={t('backups.checksPassed')} />
        {inspection.older && <Alert type="info" showIcon message={t('backups.older')} />}
        <Alert type="warning" showIcon message={t('backups.restoreWarning')} />
      </Space>
      <Form form={form} name="restore-backup" layout="vertical" onFinish={restore} style={{ marginTop: 16 }}>
        <Form.Item name="password" label={t('backups.yourPassword')} rules={[{ required: true, message: t('backups.passwordNeeded') }]}>
          <Input.Password autoFocus autoComplete="current-password" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
