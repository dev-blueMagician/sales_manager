import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Role, StatusResponse, UserSummary } from '@sm/shared';
import { api, queryClient } from '../../api';
import { useNotify } from '../../notify';

type Dialog = { kind: 'add' } | { kind: 'edit'; user: UserSummary } | { kind: 'password'; user: UserSummary } | null;

export function UsersPage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<UserSummary[]>('/users') });
  const [dialog, setDialog] = useState<Dialog>(null);
  const me = status.session!.user.id;

  return (
    <>
      <Space style={{ width: '100%', justifyContent: 'space-between' }} align="start">
        <Typography.Title level={3} className="page-title">
          {t('users.title')}
        </Typography.Title>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setDialog({ kind: 'add' })}>
          {t('users.add')}
        </Button>
      </Space>
      <Table<UserSummary>
        rowKey="id"
        loading={users.isLoading}
        dataSource={users.data}
        pagination={false}
        columns={[
          {
            title: t('users.name'),
            render: (_value, user) => (
              <>
                {user.displayName} {user.id === me && <Typography.Text type="secondary">({t('users.you')})</Typography.Text>}
              </>
            ),
          },
          { title: t('users.username'), dataIndex: 'username' },
          {
            title: t('users.role'),
            dataIndex: 'role',
            render: (role: Role) => <Tag color={role === 'admin' ? 'gold' : 'blue'}>{t(`common.${role}`)}</Tag>,
          },
          {
            title: t('users.status'),
            render: (_value, user) => (
              <Space size={4} wrap>
                <Tag color={user.active ? 'green' : 'default'}>{user.active ? t('common.active') : t('common.inactive')}</Tag>
                {user.mustChangePassword && <Tag color="orange">{t('users.mustChange')}</Tag>}
              </Space>
            ),
          },
          {
            title: t('users.pin'),
            render: (_value, user) => (user.role === 'admin' ? (user.hasPin ? t('common.yes') : t('common.no')) : '—'),
          },
          {
            title: '',
            align: 'right',
            render: (_value, user) => (
              <Space>
                <Button size="small" onClick={() => setDialog({ kind: 'edit', user })}>
                  {t('common.edit')}
                </Button>
                {user.id !== me && (
                  <Button size="small" onClick={() => setDialog({ kind: 'password', user })}>
                    {t('users.setPassword')}
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />
      {dialog?.kind === 'add' && <AddUserDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <EditUserDialog user={dialog.user} self={dialog.user.id === me} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'password' && <SetPasswordDialog user={dialog.user} onClose={() => setDialog(null)} />}
    </>
  );
}

function useSave<T>(form: ReturnType<typeof Form.useForm<T>>[0], action: (values: T) => Promise<unknown>, done: string, onClose: () => void) {
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    save: async (values: T) => {
      setBusy(true);
      try {
        await action(values);
        notify.success(done);
        await queryClient.invalidateQueries({ queryKey: ['users'] });
        onClose();
      } catch (error) {
        notify.error(error, form);
      } finally {
        setBusy(false);
      }
    },
  };
}

interface AddValues {
  displayName: string;
  username: string;
  role: Role;
  password: string;
}

function AddUserDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<AddValues>();
  const { busy, save } = useSave(form, (values) => api.post('/users', values), t('users.created'), onClose);
  return (
    <Modal open title={t('users.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.add')} confirmLoading={busy}>
      <Form name="addUser" form={form} layout="vertical" onFinish={save} requiredMark={false} initialValues={{ role: 'user' }}>
        <Form.Item name="displayName" label={t('users.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={60} autoFocus />
        </Form.Item>
        <Form.Item name="username" label={t('users.username')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={32} autoComplete="off" />
        </Form.Item>
        <Form.Item name="role" label={t('users.role')}>
          <Select
            options={[
              { value: 'user', label: t('common.user') },
              { value: 'admin', label: t('common.admin') },
            ]}
          />
        </Form.Item>
        <Form.Item
          name="password"
          label={t('users.initialPassword')}
          extra={t('users.initialPasswordHelp')}
          rules={[{ required: true, min: 8, message: t('firstRun.passwordHelp') }]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function EditUserDialog({ user, self, onClose }: { user: UserSummary; self: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ displayName: string; role: Role; active: boolean }>();
  const { busy, save } = useSave(form, (values) => api.patch(`/users/${user.id}`, values), t('common.saved'), onClose);
  return (
    <Modal open title={t('users.editTitle', { name: user.displayName })} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form name="editUser" form={form} layout="vertical" onFinish={save} requiredMark={false} initialValues={user}>
        <Form.Item name="displayName" label={t('users.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={60} />
        </Form.Item>
        <Form.Item name="role" label={t('users.role')}>
          <Select
            disabled={self}
            options={[
              { value: 'user', label: t('common.user') },
              { value: 'admin', label: t('common.admin') },
            ]}
          />
        </Form.Item>
        <Form.Item name="active" label={t('users.active')} valuePropName="checked">
          <Switch disabled={self} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function SetPasswordDialog({ user, onClose }: { user: UserSummary; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ password: string }>();
  const { busy, save } = useSave(form, (values) => api.post(`/users/${user.id}/password`, values), t('common.saved'), onClose);
  return (
    <Modal open title={t('users.passwordTitle', { name: user.displayName })} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form name="setPassword" form={form} layout="vertical" onFinish={save} requiredMark={false}>
        <Form.Item
          name="password"
          label={t('changePassword.new')}
          extra={t('users.newPasswordHelp')}
          rules={[{ required: true, min: 8, message: t('firstRun.passwordHelp') }]}
        >
          <Input.Password autoComplete="new-password" autoFocus />
        </Form.Item>
      </Form>
    </Modal>
  );
}
