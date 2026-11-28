import { Button, Col, Divider, Form, Input, InputNumber, Row, Select, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FirstRunInput } from '@sm/shared';
import { api, refreshStatus } from '../api';
import { CenteredCard } from '../components/CenteredCard';
import { currencyOptions } from '../currencies';
import { useNotify } from '../notify';

type Values = FirstRunInput & { admin: FirstRunInput['admin'] & { confirm: string } };

/** First run on the main PC (FR-A1): store name, home currency and the Admin account. */
export function FirstRunPage() {
  const { t } = useTranslation();
  const notify = useNotify();
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const currencies = useMemo(() => currencyOptions(), []);

  async function submit(values: Values) {
    setBusy(true);
    try {
      const { confirm: _confirm, ...admin } = values.admin;
      await api.post('/setup', { storeName: values.storeName, homeCurrency: values.homeCurrency, admin });
      await api.post('/auth/sign-in', { username: admin.username, password: admin.password });
      await refreshStatus();
    } catch (error) {
      notify.error(error, form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CenteredCard title={t('firstRun.title')} width={560}>
      <Typography.Paragraph>{t('firstRun.intro')}</Typography.Paragraph>
      <Form name="firstRun" form={form} layout="vertical" onFinish={submit} requiredMark={false}>
        <Divider orientation="left" plain>
          {t('firstRun.store')}
        </Divider>
        <Form.Item name="storeName" label={t('firstRun.storeName')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={80} autoFocus />
        </Form.Item>
        <Form.Item label={t('firstRun.homeCurrency')} extra={t('firstRun.homeCurrencyHelp')}>
          <Select
            showSearch
            placeholder={t('firstRun.pickCurrency')}
            optionFilterProp="label"
            options={currencies.map((currency) => ({ value: currency.code, label: `${currency.code} — ${currency.name}` }))}
            onChange={(code: string) => {
              const currency = currencies.find((option) => option.code === code);
              if (currency) form.setFieldsValue({ homeCurrency: currency });
            }}
          />
        </Form.Item>
        <Row gutter={8}>
          <Col span={5}>
            <Form.Item name={['homeCurrency', 'code']} label={t('firstRun.code')} rules={[{ required: true, pattern: /^[A-Za-z]{3}$/, message: 'ABC' }]}>
              <Input maxLength={3} />
            </Form.Item>
          </Col>
          <Col span={9}>
            <Form.Item name={['homeCurrency', 'name']} label={t('firstRun.currencyName')} rules={[{ required: true, message: t('common.required') }]}>
              <Input maxLength={40} />
            </Form.Item>
          </Col>
          <Col span={5}>
            <Form.Item name={['homeCurrency', 'symbol']} label={t('firstRun.symbol')} rules={[{ required: true, message: t('common.required') }]}>
              <Input maxLength={6} />
            </Form.Item>
          </Col>
          <Col span={5}>
            <Form.Item name={['homeCurrency', 'decimals']} label={t('firstRun.decimals')} rules={[{ required: true, message: t('common.required') }]}>
              <InputNumber min={0} max={3} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>
        <Divider orientation="left" plain>
          {t('firstRun.adminAccount')}
        </Divider>
        <Form.Item name={['admin', 'displayName']} label={t('firstRun.displayName')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={60} />
        </Form.Item>
        <Form.Item name={['admin', 'username']} label={t('firstRun.username')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={32} autoComplete="username" />
        </Form.Item>
        <Form.Item
          name={['admin', 'password']}
          label={t('firstRun.password')}
          extra={t('firstRun.passwordHelp')}
          rules={[{ required: true, min: 8, message: t('firstRun.passwordHelp') }]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name={['admin', 'confirm']}
          label={t('firstRun.confirmPassword')}
          dependencies={[['admin', 'password']]}
          rules={[
            { required: true, message: t('common.required') },
            ({ getFieldValue }) => ({
              validator: (_rule, value) =>
                value === getFieldValue(['admin', 'password']) ? Promise.resolve() : Promise.reject(new Error(t('common.passwordsDiffer'))),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy} block>
          {t('firstRun.submit')}
        </Button>
      </Form>
    </CenteredCard>
  );
}
