/** Reverses a posted document, with a reason (FR-P6). Saved documents are never edited or deleted. */
import { RollbackOutlined } from '@ant-design/icons';
import { Button, Form, Input, Modal, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAction } from '../notify';

export function ReverseButton({
  blockedBecause,
  onReverse,
  what,
  label,
}: {
  blockedBecause: string | null;
  onReverse: (reason: string) => Promise<unknown>;
  what: string;
  /** The button's word, such as "Void"; "Reverse" when left out. */
  label?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<{ reason: string }>();
  const { busy, run } = useAction();
  const button = (
    <Button danger icon={<RollbackOutlined />} disabled={blockedBecause !== null} onClick={() => setOpen(true)}>
      {label ?? t('reverse.button')}
    </Button>
  );
  return (
    <>
      {blockedBecause ? <Tooltip title={blockedBecause}>{button}</Tooltip> : button}
      {open && (
        <Modal
          open
          title={label ? `${label}: ${what}` : t('reverse.title', { what })}
          okText={label ?? t('reverse.button')}
          okButtonProps={{ danger: true }}
          confirmLoading={busy}
          onCancel={() => setOpen(false)}
          onOk={() => form.submit()}
        >
          <Typography.Paragraph type="secondary">{t('reverse.help')}</Typography.Paragraph>
          <Form
            name="reverse"
            form={form}
            layout="vertical"
            requiredMark={false}
            onFinish={(values) => run(() => onReverse(values.reason), { form, success: t('reverse.done'), onDone: () => setOpen(false) })}
          >
            <Form.Item name="reason" label={t('reverse.reason')} rules={[{ required: true, min: 3, message: t('reverse.reasonHelp') }]}>
              <Input maxLength={200} autoFocus />
            </Form.Item>
          </Form>
        </Modal>
      )}
    </>
  );
}
