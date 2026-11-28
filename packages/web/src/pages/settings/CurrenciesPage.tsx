/** Currencies and their exchange rates by date (FR-C2, FR-C5). Rates are typed in; nothing is fetched. */
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, DatePicker, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatRate, type CurrencySummary, type ExchangeRateEntry } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, RateInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { currencyOptions } from '../../currencies';
import { useCurrencies, useHome } from '../../data';
import { useAction } from '../../notify';

const KEYS = [['currencies'], ['status'], ['money-accounts']];

/** How many days old a rate is, so an old one stands out (FR-C5). */
function rateAge(date: string | null): number | null {
  return date ? dayjs().startOf('day').diff(dayjs(date), 'day') : null;
}

export function CurrenciesPage() {
  const { t } = useTranslation();
  const currencies = useCurrencies();
  const home = useHome();
  const { run } = useAction();
  const [adding, setAdding] = useState(false);
  const [rates, setRates] = useState<CurrencySummary | null>(null);

  return (
    <>
      <PageHeader
        title={t('currencies.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
            {t('currencies.add')}
          </Button>
        }
      >
        {t('currencies.intro', { home: home.code })}
      </PageHeader>
      <Table<CurrencySummary>
        rowKey="code"
        loading={currencies.isLoading}
        dataSource={currencies.data}
        pagination={false}
        columns={[
          {
            title: t('currencies.code'),
            render: (_value, currency) => (
              <Space>
                <Typography.Text strong>{currency.code}</Typography.Text>
                {currency.isHome && <Tag color="gold">{t('currencies.home')}</Tag>}
              </Space>
            ),
          },
          { title: t('currencies.name'), dataIndex: 'name' },
          { title: t('currencies.symbol'), dataIndex: 'symbol' },
          { title: t('currencies.decimals'), dataIndex: 'decimals' },
          {
            title: t('currencies.todayRate'),
            render: (_value, currency) => {
              if (currency.isHome) return '—';
              if (currency.rate === null) return <Tag color="red">{t('currencies.noRate')}</Tag>;
              const age = rateAge(currency.rateDate) ?? 0;
              return (
                <Space>
                  <span>{t('currencies.rateText', { code: currency.code, rate: formatRate(currency.rate), home: home.code })}</span>
                  {age > 0 && <Tag color={age > 1 ? 'orange' : 'default'}>{t('currencies.rateAge', { count: age })}</Tag>}
                </Space>
              );
            },
          },
          {
            title: t('common.active'),
            render: (_value, currency) => (
              <Switch
                size="small"
                checked={currency.active}
                disabled={currency.isHome}
                aria-label={t('common.active')}
                onChange={(active) => void run(() => api.patch(`/currencies/${currency.code}`, { active }), { invalidate: KEYS })}
              />
            ),
          },
          {
            title: '',
            align: 'right',
            render: (_value, currency) =>
              !currency.isHome && (
                <Space>
                  <Button size="small" onClick={() => setRates(currency)}>
                    {t('currencies.rates')}
                  </Button>
                  <Popconfirm
                    title={t('currencies.removeConfirm', { code: currency.code })}
                    onConfirm={() => run(() => api.delete(`/currencies/${currency.code}`), { invalidate: KEYS })}
                  >
                    <Button size="small" danger>
                      {t('common.remove')}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
          },
        ]}
      />
      {adding && <AddCurrencyDialog existing={(currencies.data ?? []).map((c) => c.code)} onClose={() => setAdding(false)} />}
      {rates && <RatesDrawer currency={rates} onClose={() => setRates(null)} />}
    </>
  );
}

interface CurrencyValues {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
}

function AddCurrencyDialog({ existing, onClose }: { existing: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<CurrencyValues>();
  const { busy, run } = useAction();
  const options = currencyOptions()
    .filter((option) => !existing.includes(option.code))
    .map((option) => ({ value: option.code, label: `${option.code} — ${option.name}` }));
  return (
    <Modal open title={t('currencies.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.add')} confirmLoading={busy}>
      <Form
        name="addCurrency"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={(values) => run(() => api.post('/currencies', values), { form, invalidate: KEYS, onDone: onClose, success: t('common.saved') })}
      >
        <Form.Item label={t('currencies.pick')}>
          <Select
            showSearch
            autoFocus
            optionFilterProp="label"
            options={options}
            placeholder={t('currencies.pick')}
            onChange={(code: string) => {
              const option = currencyOptions().find((item) => item.code === code);
              if (option) form.setFieldsValue(option);
            }}
          />
        </Form.Item>
        <Space align="start" wrap>
          <Form.Item name="code" label={t('currencies.code')} rules={[{ required: true, message: t('common.required') }]}>
            <Input maxLength={3} style={{ width: 90 }} />
          </Form.Item>
          <Form.Item name="name" label={t('currencies.name')} rules={[{ required: true, message: t('common.required') }]}>
            <Input maxLength={40} />
          </Form.Item>
          <Form.Item name="symbol" label={t('currencies.symbol')} rules={[{ required: true, message: t('common.required') }]}>
            <Input maxLength={6} style={{ width: 80 }} />
          </Form.Item>
          <Form.Item name="decimals" label={t('currencies.decimals')} rules={[{ required: true, message: t('common.required') }]}>
            <InputNumber min={0} max={3} precision={0} style={{ width: 80 }} />
          </Form.Item>
        </Space>
        <Typography.Paragraph type="secondary">{t('currencies.decimalsHelp')}</Typography.Paragraph>
      </Form>
    </Modal>
  );
}

function RatesDrawer({ currency, onClose }: { currency: CurrencySummary; onClose: () => void }) {
  const { t } = useTranslation();
  const home = useHome();
  const [form] = Form.useForm<{ date: Dayjs; rate: number }>();
  const { busy, run } = useAction();
  const rates = useQuery({
    queryKey: ['currencies', currency.code, 'rates'],
    queryFn: () => api.get<ExchangeRateEntry[]>(`/currencies/${currency.code}/rates`),
  });
  const save = (values: { date: Dayjs; rate: number }) =>
    run(() => api.put(`/currencies/${currency.code}/rates`, { date: values.date.format('YYYY-MM-DD'), rate: values.rate }), {
      form,
      success: t('common.saved'),
      invalidate: [['currencies']],
      onDone: () => form.setFieldValue('rate', null),
    });
  return (
    <Drawer open width={520} title={t('currencies.ratesTitle', { code: currency.code })} onClose={onClose}>
      <Form name="addRate" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={{ date: dayjs() }}>
        <Space align="start" wrap>
          <Form.Item name="date" label={t('currencies.date')} rules={[{ required: true, message: t('common.required') }]}>
            <DatePicker allowClear={false} disabledDate={(day) => day.isAfter(dayjs(), 'day')} />
          </Form.Item>
          <Form.Item
            name="rate"
            label={t('currencies.rateLabel', { code: currency.code, home: home.code })}
            rules={[decimalRule({ required: t('common.required'), invalid: t('currencies.rateInvalid') }, { min: 1 })]}
          >
            <RateInput addonBefore={`1 ${currency.code} =`} addonAfter={home.code} style={{ width: 260 }} />
          </Form.Item>
        </Space>
        <Typography.Paragraph type="secondary">{t('currencies.rateHelp')}</Typography.Paragraph>
        <Button type="primary" htmlType="submit" loading={busy}>
          {t('currencies.saveRate')}
        </Button>
      </Form>
      <Table<ExchangeRateEntry>
        style={{ marginTop: 24 }}
        size="small"
        rowKey="date"
        loading={rates.isLoading}
        dataSource={rates.data}
        pagination={{ pageSize: 15, hideOnSinglePage: true }}
        columns={[
          { title: t('currencies.date'), dataIndex: 'date' },
          { title: t('currencies.rate'), render: (_value, entry) => formatRate(entry.rate) },
          { title: t('currencies.enteredBy'), render: (_value, entry) => `${entry.createdBy ?? '—'}, ${dayjs(entry.createdAt).format('YYYY-MM-DD HH:mm')}` },
        ]}
      />
    </Drawer>
  );
}
