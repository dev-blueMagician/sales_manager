import { UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Form, Input, Space, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LicenceInfo, StatusResponse } from '@sm/shared';
import { api, refreshStatus } from '../api';
import { CenteredCard } from '../components/CenteredCard';
import { useNotify } from '../notify';

/** The machine code with a copy button, and a box for the key (FR-L2). Also used on the Licence settings page. */
export function ActivationForm({ licence, onDone }: { licence: LicenceInfo; onDone?: () => void }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<{ key: string }>();
  const [busy, setBusy] = useState(false);

  async function activate({ key }: { key: string }) {
    setBusy(true);
    try {
      await api.post<LicenceInfo>('/licence/activate', { key });
      notify.success(t('activation.done'));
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
    <Form name="activation" form={form} layout="vertical" onFinish={activate} requiredMark={false}>
      <Form.Item label={t('activation.machineCode')}>
        <Typography.Text className="code-text" copyable={{ text: licence.machineCode }}>
          {licence.machineCode.replace(/(.{5})(?=.)/g, '$1-')}
        </Typography.Text>
      </Form.Item>
      <Form.Item name="key" label={t('activation.key')} rules={[{ required: true, message: t('common.required') }]}>
        <Input.TextArea rows={4} placeholder={t('activation.keyPlaceholder')} spellCheck={false} />
      </Form.Item>
      <Space>
        <Button type="primary" htmlType="submit" loading={busy}>
          {t('activation.activate')}
        </Button>
        <Upload
          accept=".key,.txt"
          showUploadList={false}
          beforeUpload={async (file) => {
            form.setFieldsValue({ key: (await file.text()).trim() });
            return false;
          }}
        >
          <Button icon={<UploadOutlined />}>{t('activation.loadFile')}</Button>
        </Upload>
      </Space>
    </Form>
  );
}

export function ActivationPage({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const reason = status.licence.reason;
  return (
    <CenteredCard title={t('activation.title')} width={520}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {reason && reason !== 'none' && <Alert type="warning" showIcon message={t(`activation.reason.${reason}`)} />}
        <Typography.Paragraph>{t('activation.intro')}</Typography.Paragraph>
        {!status.isMainPc && <Alert type="info" message={t('activation.notMainPc')} />}
        <ActivationForm licence={status.licence} />
      </Space>
    </CenteredCard>
  );
}
