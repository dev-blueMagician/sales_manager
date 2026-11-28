/** Customers, with height and weight for the sale screen, a photo with consent, and erasing on request (section 8). */
import { DeleteOutlined, PlusOutlined, UserOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Avatar, Button, Checkbox, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { GENDERS, HEIGHT_CM, WEIGHT_KG, type CustomerDetail, type CustomerListResponse, type CustomerSummary, type Gender } from '@sm/shared';
import { api } from '../api';
import { PageHeader } from '../components/PageHeader';
import { PhotoButtons } from '../components/Photos';
import { useIsAdmin } from '../data';
import { useAction } from '../notify';

const PAGE_SIZE = 50;

export function CustomersPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [params] = useSearchParams();
  const [open, setOpen] = useState<number | 'new' | null>(params.get('open') ? Number(params.get('open')) : null);
  const customers = useQuery({
    queryKey: ['customers', 'list', search, page],
    queryFn: () => api.get<CustomerListResponse>(`/customers?${new URLSearchParams({ search, page: String(page), pageSize: String(PAGE_SIZE) })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title={t('customers.title')}
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen('new')}>
            {t('customers.add')}
          </Button>
        }
      />
      <Input.Search
        allowClear
        autoFocus
        placeholder={t('customers.search')}
        aria-label={t('customers.search')}
        style={{ maxWidth: 360, marginBottom: 16 }}
        onChange={(event) => {
          setSearch(event.target.value.trim());
          setPage(1);
        }}
      />
      <Table<CustomerSummary>
        rowKey="id"
        loading={customers.isLoading}
        dataSource={customers.data?.customers}
        onRow={(customer) => ({ onClick: () => setOpen(customer.id), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: PAGE_SIZE, total: customers.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          {
            title: '',
            width: 56,
            render: (_value, customer) => <Avatar src={customer.thumbUrl ?? undefined} icon={<UserOutlined />} />,
          },
          { title: t('customers.name'), render: (_value, customer) => customer.name ?? <Typography.Text type="secondary">{t('customers.noName')}</Typography.Text> },
          { title: t('customers.phone'), render: (_value, customer) => customer.phone ?? '—' },
          { title: t('customers.height'), render: (_value, customer) => (customer.heightCm ? `${customer.heightCm} cm` : '—') },
          { title: t('customers.weight'), render: (_value, customer) => (customer.weightKg ? `${customer.weightKg} kg` : '—') },
          { title: t('customers.tags'), render: (_value, customer) => customer.tags.map((tag) => <Tag key={tag}>{tag}</Tag>) },
        ]}
      />
      {open !== null && <CustomerDrawer id={open === 'new' ? null : open} onClose={() => setOpen(null)} onCreated={(id) => setOpen(id)} />}
    </>
  );
}

interface CustomerValues {
  name?: string;
  phone?: string;
  email?: string;
  address?: string;
  job?: string;
  social?: string;
  gender: Gender | null;
  birthday: Dayjs | null;
  heightCm: number | null;
  weightKg: number | null;
  preferredSizes?: string;
  notes?: string;
  tags: string[];
  photoConsent: boolean;
}

function toValues(customer: CustomerDetail): CustomerValues {
  const text = (value: string | null) => value ?? undefined;
  return {
    name: text(customer.name),
    phone: text(customer.phone),
    email: text(customer.email),
    address: text(customer.address),
    job: text(customer.job),
    social: text(customer.social),
    gender: customer.gender,
    birthday: customer.birthday ? dayjs(customer.birthday) : null,
    heightCm: customer.heightCm,
    weightKg: customer.weightKg,
    preferredSizes: text(customer.preferredSizes),
    notes: text(customer.notes),
    tags: customer.tags,
    photoConsent: customer.photoConsent,
  };
}

function CustomerDrawer({ id, onClose, onCreated }: { id: number | null; onClose: () => void; onCreated: (id: number) => void }) {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const [form] = Form.useForm<CustomerValues>();
  const { busy, run } = useAction();
  const customer = useQuery({ queryKey: ['customers', id], queryFn: () => api.get<CustomerDetail>(`/customers/${id}`), enabled: id !== null });
  const keys = [['customers']];
  const data = customer.data;
  const consent = Form.useWatch('photoConsent', form);

  function save(values: CustomerValues) {
    const body = { ...values, birthday: values.birthday ? values.birthday.format('YYYY-MM-DD') : null };
    void run(
      async () => {
        if (id === null) onCreated((await api.post<{ id: number }>('/customers', body)).id);
        else await api.put(`/customers/${id}`, body);
      },
      { form, success: t('common.saved'), invalidate: keys },
    );
  }

  const loading = id !== null && !data;
  return (
    <Drawer
      open
      width={640}
      title={id === null ? t('customers.addTitle') : (data?.name ?? data?.phone ?? t('customers.title'))}
      onClose={onClose}
      extra={
        !data?.erased && (
          <Button type="primary" loading={busy} onClick={() => form.submit()}>
            {t('common.save')}
          </Button>
        )
      }
    >
      {loading ? null : data?.erased ? (
        <Alert type="info" showIcon message={t('customers.erased')} />
      ) : (
        <Form<CustomerValues>
          key={id ?? 'new'}
          name="customer"
          form={form}
          layout="vertical"
          requiredMark={false}
          onFinish={save}
          initialValues={data ? toValues(data) : { gender: null, birthday: null, heightCm: null, weightKg: null, tags: [], photoConsent: false }}
        >
          <Typography.Paragraph type="secondary">{t('customers.nameOrPhone')}</Typography.Paragraph>
          <Space align="start" wrap>
            <Form.Item name="name" label={t('customers.name')}>
              <Input maxLength={80} autoFocus style={{ width: 260 }} />
            </Form.Item>
            <Form.Item name="phone" label={t('customers.phone')}>
              <Input maxLength={40} style={{ width: 200 }} />
            </Form.Item>
          </Space>
          <Space align="start" wrap>
            <Form.Item name="heightCm" label={t('customers.height')} extra={t('customers.measureHelp')}>
              <InputNumber min={HEIGHT_CM.min} max={HEIGHT_CM.max} precision={0} addonAfter="cm" style={{ width: 140 }} />
            </Form.Item>
            <Form.Item name="weightKg" label={t('customers.weight')}>
              <InputNumber min={WEIGHT_KG.min} max={WEIGHT_KG.max} precision={0} addonAfter="kg" style={{ width: 140 }} />
            </Form.Item>
            <Form.Item name="preferredSizes" label={t('customers.preferredSizes')}>
              <Input maxLength={80} style={{ width: 200 }} placeholder={t('customers.preferredSizesHint')} />
            </Form.Item>
          </Space>
          <Space align="start" wrap>
            <Form.Item name="gender" label={t('customers.gender')}>
              <Select allowClear style={{ width: 140 }} options={GENDERS.map((gender) => ({ value: gender, label: t(`genders.${gender}`) }))} />
            </Form.Item>
            <Form.Item name="birthday" label={t('customers.birthday')}>
              <DatePicker disabledDate={(day) => day.isAfter(dayjs())} />
            </Form.Item>
            <Form.Item name="tags" label={t('customers.tags')}>
              <Select mode="tags" style={{ width: 220 }} tokenSeparators={[',']} options={[{ value: 'VIP' }, { value: 'Wholesale' }]} />
            </Form.Item>
          </Space>
          <Space align="start" wrap>
            <Form.Item name="email" label={t('customers.email')}>
              <Input maxLength={80} />
            </Form.Item>
            <Form.Item name="social" label={t('customers.social')}>
              <Input maxLength={80} />
            </Form.Item>
            <Form.Item name="job" label={t('customers.job')}>
              <Input maxLength={60} />
            </Form.Item>
          </Space>
          <Form.Item name="address" label={t('customers.address')}>
            <Input.TextArea maxLength={300} autoSize={{ minRows: 1, maxRows: 3 }} />
          </Form.Item>
          <Form.Item name="notes" label={t('customers.notes')}>
            <Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} />
          </Form.Item>

          <Typography.Title level={5}>{t('customers.photo')}</Typography.Title>
          <Form.Item name="photoConsent" valuePropName="checked" extra={t('customers.consentHelp')}>
            <Checkbox>{t('customers.consent')}</Checkbox>
          </Form.Item>
          {data && (
            <Space align="start" style={{ marginBottom: 16 }}>
              <Avatar shape="square" size={96} src={data.photoUrl ?? undefined} icon={<UserOutlined />} />
              <Space direction="vertical">
                {consent && data.photoConsent ? (
                  <PhotoButtons onPhoto={(photo) => run(() => api.post(`/customers/${data.id}/photo`, photo), { invalidate: keys })} />
                ) : (
                  <Typography.Text type="secondary">{t('customers.consentFirst')}</Typography.Text>
                )}
                {data.photoUrl && (
                  <Button size="small" danger icon={<DeleteOutlined />} onClick={() => void run(() => api.delete(`/customers/${data.id}/photo`), { invalidate: keys })}>
                    {t('customers.removePhoto')}
                  </Button>
                )}
              </Space>
            </Space>
          )}
          {!data && <Typography.Paragraph type="secondary">{t('customers.photoAfterSave')}</Typography.Paragraph>}
        </Form>
      )}

      {data && !data.erased && data.measurements.length > 0 && (
        <>
          <Typography.Title level={5}>{t('customers.measurements')}</Typography.Title>
          <Table
            size="small"
            rowKey={(row) => `${row.measuredAt}-${row.heightCm}-${row.weightKg}`}
            dataSource={data.measurements}
            pagination={{ pageSize: 5, hideOnSinglePage: true }}
            columns={[
              { title: t('customers.when'), render: (_value, row) => dayjs(row.measuredAt).format('YYYY-MM-DD') },
              { title: t('customers.height'), render: (_value, row) => (row.heightCm ? `${row.heightCm} cm` : '—') },
              { title: t('customers.weight'), render: (_value, row) => (row.weightKg ? `${row.weightKg} kg` : '—') },
              { title: t('customers.source'), render: (_value, row) => t(`customers.sources.${row.source}`) },
            ]}
          />
        </>
      )}

      {data && (
        <Descriptions size="small" column={1} style={{ marginTop: 16 }} items={[{ key: 'since', label: t('customers.since'), children: dayjs(data.createdAt).format('YYYY-MM-DD') }]} />
      )}

      {data && !data.erased && isAdmin && (
        <div className="danger-zone">
          <Typography.Text strong>{t('customers.eraseTitle')}</Typography.Text>
          <Typography.Paragraph type="secondary">{t('customers.eraseHelp')}</Typography.Paragraph>
          <Popconfirm title={t('customers.eraseConfirm')} okText={t('customers.erase')} okButtonProps={{ danger: true }} onConfirm={() => run(() => api.post(`/customers/${data.id}/erase`), { invalidate: keys, success: t('customers.erasedDone') })}>
            <Button danger>{t('customers.erase')}</Button>
          </Popconfirm>
        </div>
      )}
    </Drawer>
  );
}
