import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Form, Input, Modal, Popconfirm, Progress, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeviceSummary, DevicesResponse } from '@sm/shared';
import { api, queryClient } from '../../api';
import { useNotify } from '../../notify';

const when = (iso: string | null) => (iso ? dayjs(iso).format('YYYY-MM-DD HH:mm') : null);

export function DevicesPage() {
  const { t } = useTranslation();
  const notify = useNotify();
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => api.get<DevicesResponse>('/devices') });
  const [renaming, setRenaming] = useState<DeviceSummary | null>(null);

  async function remove(device: DeviceSummary) {
    try {
      await api.delete(`/devices/${device.id}`);
      await queryClient.invalidateQueries({ queryKey: ['devices'] });
    } catch (error) {
      notify.error(error);
    }
  }

  const data = devices.data;
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Title level={3} className="page-title">
        {t('devices.title')}
      </Typography.Title>
      {data && (
        <Card>
          <Typography.Text strong>{t('devices.seats', { used: data.used, seats: data.seats })}</Typography.Text>
          <Progress percent={Math.round((data.used / Math.max(data.seats, 1)) * 100)} showInfo={false} style={{ maxWidth: 360 }} />
          <Typography.Paragraph type="secondary">{t('devices.seatsHelp')}</Typography.Paragraph>
          <Alert
            type="info"
            message={t('devices.howTo')}
            description={
              <Space direction="vertical" size={0}>
                {data.addresses.map((address) => (
                  <Typography.Text key={address} copyable className="code-text" style={{ fontSize: 14 }}>
                    {address}
                  </Typography.Text>
                ))}
              </Space>
            }
          />
        </Card>
      )}
      <Table<DeviceSummary>
        rowKey="id"
        loading={devices.isLoading}
        dataSource={data?.devices}
        pagination={false}
        columns={[
          {
            title: t('devices.name'),
            render: (_value, device) => (
              <Space>
                {device.name}
                {device.isMain && <Tag color="purple">{t('devices.mainPc')}</Tag>}
                {device.isCurrent && <Tag color="green">{t('devices.thisDevice')}</Tag>}
              </Space>
            ),
          },
          { title: t('devices.registered'), render: (_value, device) => when(device.registeredAt) },
          { title: t('devices.lastSeen'), render: (_value, device) => when(device.lastSeenAt) ?? t('common.never') },
          {
            title: '',
            align: 'right',
            render: (_value, device) => (
              <Space>
                <Button size="small" onClick={() => setRenaming(device)}>
                  {t('common.edit')}
                </Button>
                <Popconfirm title={t('devices.removeConfirm', { name: device.name })} onConfirm={() => remove(device)} disabled={device.isCurrent}>
                  <Button size="small" danger disabled={device.isCurrent}>
                    {t('common.remove')}
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
      {renaming && <RenameDialog device={renaming} onClose={() => setRenaming(null)} />}
    </Space>
  );
}

function RenameDialog({ device, onClose }: { device: DeviceSummary; onClose: () => void }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<{ name: string }>();
  const [busy, setBusy] = useState(false);

  async function save(values: { name: string }) {
    setBusy(true);
    try {
      await api.patch(`/devices/${device.id}`, values);
      await queryClient.invalidateQueries({ queryKey: ['devices'] });
      onClose();
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={t('devices.renameTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form name="renameDevice" form={form} layout="vertical" onFinish={save} initialValues={{ name: device.name }} requiredMark={false}>
        <Form.Item name="name" label={t('devices.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={40} autoFocus />
        </Form.Item>
      </Form>
    </Modal>
  );
}
