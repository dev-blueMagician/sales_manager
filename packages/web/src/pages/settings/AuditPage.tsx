import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { DatePicker, Input, Select, Space, Table, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AuditEntry, AuditResponse, UserSummary } from '@sm/shared';
import { api } from '../../api';
import en from '../../locales/en.json';

interface Filters {
  range: [Dayjs, Dayjs] | null;
  action: string | undefined;
  userId: number | undefined;
  text: string;
  page: number;
}

function summarise(details: Record<string, unknown>): string {
  return Object.entries(details)
    .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join(', ');
}

/** The audit log (FR-A8), filtered by dates, person, action and words in the details. */
export function AuditPage() {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<Filters>({ range: null, action: undefined, userId: undefined, text: '', page: 1 });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<UserSummary[]>('/users') });

  const query = new URLSearchParams({ page: String(filters.page), pageSize: '50' });
  if (filters.range) {
    query.set('from', filters.range[0].format('YYYY-MM-DD'));
    query.set('to', filters.range[1].format('YYYY-MM-DD'));
  }
  if (filters.action) query.set('action', filters.action);
  if (filters.userId) query.set('userId', String(filters.userId));
  if (filters.text.trim()) query.set('text', filters.text.trim());
  const audit = useQuery({
    queryKey: ['audit', query.toString()],
    queryFn: () => api.get<AuditResponse>(`/audit?${query.toString()}`),
    placeholderData: keepPreviousData,
  });

  const change = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Title level={3} className="page-title">
        {t('audit.title')}
      </Typography.Title>
      <Space wrap>
        <DatePicker.RangePicker value={filters.range} onChange={(range) => change({ range: range && range[0] && range[1] ? [range[0], range[1]] : null })} />
        <Select
          allowClear
          placeholder={t('audit.anyAction')}
          style={{ width: 260 }}
          value={filters.action}
          onChange={(action: string | undefined) => change({ action })}
          options={Object.keys(en.auditActions).map((action) => ({ value: action, label: t(`auditActions.${action}`) }))}
        />
        <Select
          allowClear
          placeholder={t('audit.anyone')}
          style={{ width: 200 }}
          value={filters.userId}
          onChange={(userId: number | undefined) => change({ userId })}
          options={users.data?.map((user) => ({ value: user.id, label: `${user.displayName} (${user.username})` }))}
        />
        <Input.Search allowClear placeholder={t('audit.search')} style={{ width: 240 }} onSearch={(text) => change({ text })} />
      </Space>
      <Table<AuditEntry>
        rowKey="id"
        size="small"
        loading={audit.isFetching}
        dataSource={audit.data?.entries}
        pagination={{
          current: filters.page,
          pageSize: 50,
          total: audit.data?.total ?? 0,
          showSizeChanger: false,
          onChange: (page) => change({ page }),
        }}
        columns={[
          { title: t('audit.when'), width: 150, render: (_value, entry) => dayjs(entry.at).format('YYYY-MM-DD HH:mm:ss') },
          { title: t('audit.who'), width: 120, render: (_value, entry) => entry.username ?? '—' },
          { title: t('audit.device'), width: 130, render: (_value, entry) => entry.deviceName ?? '—' },
          {
            title: t('audit.action'),
            width: 220,
            render: (_value, entry) => (entry.action in en.auditActions ? t(`auditActions.${entry.action}`) : entry.action),
          },
          {
            title: t('audit.details'),
            render: (_value, entry) => (
              <Typography.Text type="secondary" ellipsis={{ tooltip: summarise(entry.details) }} style={{ maxWidth: 480 }}>
                {summarise(entry.details)}
              </Typography.Text>
            ),
          },
        ]}
      />
    </Space>
  );
}
