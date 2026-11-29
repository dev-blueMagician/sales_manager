/** Settings for selling (section 12): the User's limits, and what the receipt says. */
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Form, Input, InputNumber, Segmented, Space, Switch, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { SalesSettings, UserPermissionSettings } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, MoneyInput, PercentInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { useAction } from '../../notify';

export function SalesSettingsPage() {
  const { t } = useTranslation();
  const settings = useQuery({ queryKey: ['settings', 'sales'], queryFn: () => api.get<SalesSettings>('/settings/sales') });
  const permissions = useQuery({ queryKey: ['settings', 'permissions'], queryFn: () => api.get<UserPermissionSettings>('/settings/permissions') });
  const [form] = Form.useForm<SalesSettings>();
  const { busy, run } = useAction();
  const allow = useAction();
  if (!settings.data) return <Card loading />;
  const save = (values: SalesSettings) => run(() => api.put('/settings/sales', values), { form, success: t('common.saved'), invalidate: [['settings']] });
  return (
    <>
      <PageHeader title={t('salesSettings.title')}>{t('salesSettings.intro')}</PageHeader>
      <Form<SalesSettings> name="salesSettings" form={form} layout="vertical" requiredMark={false} initialValues={settings.data} onFinish={save} style={{ maxWidth: 760 }}>
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <Card title={t('salesSettings.limits')}>
            <Space align="start" wrap size="large">
              <Form.Item name="discountLimitBasisPoints" label={t('salesSettings.discountLimit')} extra={t('salesSettings.discountLimitHelp')} rules={[decimalRule({ required: t('common.required'), invalid: t('common.percentInvalid') }, { min: 0, max: 10_000 })]}>
                <PercentInput style={{ width: 120 }} />
              </Form.Item>
              <Form.Item name="returnPeriodDays" label={t('salesSettings.returnPeriod')} extra={t('salesSettings.returnPeriodHelp')} rules={[{ required: true, message: t('common.required') }]}>
                <InputNumber min={0} max={365} precision={0} addonAfter={t('suppliers.days')} style={{ width: 150 }} />
              </Form.Item>
              <Form.Item name="cashDifferenceLimit" label={t('salesSettings.cashDifference')} extra={t('salesSettings.cashDifferenceHelp')} rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { min: 0 })]}>
                <MoneyInput style={{ width: 160 }} />
              </Form.Item>
            </Space>
          </Card>
          <Card title={t('salesSettings.usersMay')}>
            <Space align="start">
              <Switch
                checked={permissions.data?.['expenses.create'] === true}
                loading={allow.busy || permissions.isLoading}
                aria-label={t('salesSettings.expenses')}
                onChange={(on) => void allow.run(() => api.put('/settings/permissions', { 'expenses.create': on }), { success: t('common.saved'), invalidate: [['settings', 'permissions']] })}
              />
              <div>
                <Typography.Text>{t('salesSettings.expenses')}</Typography.Text>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                  {t('salesSettings.expensesHelp')}
                </Typography.Paragraph>
              </div>
            </Space>
          </Card>
          <Card title={t('salesSettings.consignment')}>
            <Form.Item name="consignmentAgeDays" label={t('salesSettings.ageDays')} extra={t('salesSettings.ageDaysHelp')} rules={[{ required: true, message: t('common.required') }]}>
              <InputNumber min={1} max={3650} precision={0} addonAfter={t('suppliers.days')} style={{ width: 150 }} />
            </Form.Item>
          </Card>
          <Card title={t('salesSettings.receipt')}>
            <Form.Item name="storeAddress" label={t('salesSettings.address')}>
              <Input.TextArea maxLength={300} autoSize={{ minRows: 1, maxRows: 3 }} />
            </Form.Item>
            <Form.Item name="storePhone" label={t('salesSettings.phone')}>
              <Input maxLength={60} style={{ maxWidth: 260 }} />
            </Form.Item>
            <Form.Item name="returnPolicy" label={t('salesSettings.returnPolicy')}>
              <Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} />
            </Form.Item>
            <Form.Item name="receiptFooter" label={t('salesSettings.footer')}>
              <Input maxLength={300} />
            </Form.Item>
            <Form.Item name="receiptPaper" label={t('salesSettings.paper')}>
              <Segmented options={[{ value: '80mm', label: t('salesSettings.paper80') }, { value: 'a4', label: t('salesSettings.paperA4') }]} />
            </Form.Item>
            <Typography.Text type="secondary">{t('salesSettings.printHelp')}</Typography.Text>
          </Card>
          <Button type="primary" htmlType="submit" loading={busy}>
            {t('common.save')}
          </Button>
        </Space>
      </Form>
    </>
  );
}
