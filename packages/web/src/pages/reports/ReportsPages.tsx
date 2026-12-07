/**
 * Reports (section 11): the list of reports, and one report with its period, grouping, comparison and filters, each
 * table shown as a table or a chart, and exported to Excel or CSV or printed.
 */
import { BarChartOutlined, FileExcelOutlined, FileTextOutlined, PrinterOutlined, TableOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Card, Col, DatePicker, Empty, Row, Segmented, Select, Space, Statistic, Table, TreeSelect, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  formatMoney,
  presetPeriod,
  REPORT_GROUPS,
  REPORT_KEYS,
  REPORT_PRESETS,
  type ReportCell,
  type ReportColumn,
  type ReportFigure,
  type ReportGroup,
  type ReportKey,
  type ReportPreset,
  type ReportResult,
  type ReportSection,
} from '@sm/shared';
import { api } from '../../api';
import { Chart } from '../../components/Chart';
import { PageHeader } from '../../components/PageHeader';
import { categoryTree, useCategories, useCurrencies, useFormatIn, useHome, useList, useLocations } from '../../data';
import { downloadCsv, downloadXlsx, type ExportTable } from '../../exporting';
import i18n from '../../i18n';

const GROUPS: Array<{ key: string; reports: ReportKey[] }> = [
  { key: 'salesProfit', reports: ['sales', 'profit', 'payments'] },
  { key: 'dimensions', reports: ['products', 'categories', 'brands', 'suppliers', 'customers', 'clerks'] },
  { key: 'partners', reports: ['couriers', 'eshops', 'consignors'] },
  { key: 'stock', reports: ['movements', 'stock', 'sellThrough', 'sizes'] },
  { key: 'money', reports: ['expenses', 'assets'] },
];

/** Which filters each report takes. */
const FILTERS: Partial<Record<ReportKey, Array<'category' | 'brand' | 'detail' | 'location' | 'kind'>>> = {
  products: ['detail', 'category', 'brand'],
  categories: ['category'],
  brands: ['brand'],
  suppliers: ['category', 'brand'],
  sellThrough: ['category', 'brand'],
  sizes: ['category', 'brand'],
  movements: ['kind', 'location', 'category'],
  stock: ['category', 'brand'],
};

/** The grouping that suits each preset period. */
const GROUP_FOR: Record<ReportPreset, ReportGroup> = { today: 'day', week: 'day', month: 'day', lastMonth: 'day', quarter: 'week', year: 'month' };

const MOVEMENT_KINDS = ['opening', 'adjustment', 'purchase', 'purchase_reversal', 'supplier_return', 'sale', 'sale_void', 'delivery_failed', 'customer_return', 'damaged', 'write_off', 'count', 'consignment_in', 'consignor_return'];

export function ReportsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('reports.title')}>{t('reports.intro')}</PageHeader>
      <Row gutter={[16, 16]} style={{ maxWidth: 1200 }}>
        {GROUPS.map((group) => (
          <Col key={group.key} xs={24} md={12} xl={8}>
            <Card size="small" title={t(`reports.groups.${group.key}`)}>
              <Space direction="vertical" style={{ width: '100%' }}>
                {group.reports.map((key) => (
                  <div key={key}>
                    <Link to={`/reports/${key}`}>{t(`reports.names.${key}`)}</Link>
                    <Typography.Paragraph type="secondary" style={{ marginBottom: 4, fontSize: 13 }}>
                      {t(`reports.descriptions.${key}`)}
                    </Typography.Paragraph>
                  </div>
                ))}
              </Space>
            </Card>
          </Col>
        ))}
        <Col xs={24} md={12} xl={8}>
          <Card size="small" title={t('reports.groups.statements')}>
            <Space direction="vertical">
              <Link to="/suppliers">{t('reports.statements.suppliers')}</Link>
              <Link to="/eshop-accounts">{t('reports.statements.eshops')}</Link>
              <Link to="/consignment/consignors">{t('reports.statements.consignors')}</Link>
              <Link to="/money/accounts">{t('reports.statements.accounts')}</Link>
            </Space>
          </Card>
        </Col>
      </Row>
    </>
  );
}

/** Writes a report value for the screen: money, counts, percentages, days, dates and periods, or translated labels. */
export function useReportFormat() {
  const { t } = useTranslation();
  const home = useHome();
  const formatIn = useFormatIn();
  const currencies = useCurrencies();
  /** A value as the screen shows it; `row` gives money kept in another currency its own. */
  const format = (value: ReportCell | undefined, column: Pick<ReportColumn, 'kind' | 'currency'>, group: ReportGroup = 'day', row?: Record<string, ReportCell>, short = false): string => {
    if (value === null || value === undefined || value === '') return '—';
    switch (column.kind) {
      case 'money':
        return column.currency && row ? formatIn(Number(value), String(row[column.currency])) : formatMoney(Number(value), home);
      case 'count':
        return Number(value).toLocaleString('en-US'); // grouped as money is, whatever the language
      case 'percent':
        return `${(Number(value) / 100).toFixed(1)}%`;
      case 'days':
        return t('reports.days', { count: Number(value) });
      case 'period':
        return periodLabel(String(value), group, short);
      case 'label':
        return i18n.exists(String(value)) ? t(String(value)) : String(value);
      default:
        return String(value);
    }
  };
  /** The value as a spreadsheet takes it: money in units, percentages as a number of %. */
  const exportValue = (value: ReportCell | undefined, column: ReportColumn, group: ReportGroup, row?: Record<string, ReportCell>): string | number | null => {
    if (value === null || value === undefined) return null;
    if (column.kind === 'money' && column.currency && row) return Number(value) / 10 ** (currencies.data?.find((c) => c.code === row[column.currency!])?.decimals ?? 2);
    if (column.kind === 'money') return Number(value) / 10 ** home.decimals;
    if (column.kind === 'percent') return Number(value) / 100;
    if (column.kind === 'count' || column.kind === 'days') return Number(value);
    return format(value, column, group);
  };
  return { format, exportValue };
}

/** A period's name; `short` for a chart's axis. */
function periodLabel(key: string, group: ReportGroup, short = false): string {
  switch (group) {
    case 'day':
      return dayjs(key).format(short ? 'D MMM' : 'D MMM YYYY');
    case 'week':
      return short ? dayjs(key).format(i18n.t('dates.dayMonth')) : i18n.t('reports.weekOf', { date: dayjs(key).format(i18n.t('dates.dayMonthYear')) });
    case 'month':
      return dayjs(`${key}-01`).format(short ? 'MMM YY' : 'MMM YYYY');
    default:
      return key;
  }
}

export function ReportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { key } = useParams();
  const report = (REPORT_KEYS as readonly string[]).includes(key ?? '') ? (key as ReportKey) : null;
  const today = dayjs().format('YYYY-MM-DD');
  const [preset, setPreset] = useState<ReportPreset | 'custom'>('month');
  const [range, setRange] = useState(presetPeriod('month', today));
  const [group, setGroup] = useState<ReportGroup>('day');
  const [compare, setCompare] = useState<'none' | 'previous' | 'lastYear'>('none');
  const [filters, setFilters] = useState<{ categoryId?: number; brandId?: number; locationId?: number; kind?: string; detail: 'product' | 'variant' }>({ detail: 'product' });
  const categories = useCategories();
  const brands = useList('brands');
  const locations = useLocations();
  const { format, exportValue } = useReportFormat();

  const params = new URLSearchParams({ from: range.from, to: range.to, group, compare });
  for (const [name, value] of Object.entries(filters)) if (value !== undefined) params.set(name, String(value));
  const result = useQuery({
    queryKey: ['reports', report, params.toString()],
    queryFn: () => api.get<ReportResult>(`/reports/${report}?${params}`),
    enabled: report !== null,
    placeholderData: keepPreviousData,
  });
  if (!report) return <Empty description={t('reports.notFound')} />;
  const data = result.data;
  const offered = FILTERS[report] ?? [];

  const choosePreset = (value: ReportPreset | 'custom') => {
    setPreset(value);
    if (value !== 'custom') {
      setRange(presetPeriod(value, today));
      setGroup(GROUP_FOR[value]);
    }
  };
  const tables = (): ExportTable[] =>
    (data?.sections ?? []).map((section) => ({
      title: t(`reports.sections.${section.key}`),
      headings: section.columns.map((column) => t(`reports.columns.${column.key}`)),
      formats: section.columns.map((column) => (column.kind === 'money' || column.kind === 'percent' || column.kind === 'count' ? column.kind : column.kind === 'days' ? 'count' : 'text')),
      rows: [
        ...section.rows.map((row) => section.columns.map((column) => exportValue(row[column.key], column, data!.group, row))),
        ...(section.totals ? [section.columns.map((column, index) => (index === 0 ? t('reports.total') : exportValue(section.totals![column.key], column, data!.group)))] : []),
      ],
    }));
  const fileName = `${t(`reports.names.${report}`)} ${range.from} ${range.to}`;

  return (
    <>
      <Button type="text" onClick={() => navigate('/reports')} style={{ paddingLeft: 0 }} className="no-print">
        ← {t('reports.title')}
      </Button>
      <PageHeader
        title={t(`reports.names.${report}`)}
        extra={
          <Space className="no-print" wrap>
            <Button icon={<FileExcelOutlined />} disabled={!data} onClick={() => downloadXlsx(fileName, tables())}>
              {t('reports.excel')}
            </Button>
            <Button icon={<FileTextOutlined />} disabled={!data} onClick={() => downloadCsv(fileName, tables())}>
              CSV
            </Button>
            <Button icon={<PrinterOutlined />} disabled={!data} onClick={() => window.print()}>
              {t('reports.print')}
            </Button>
          </Space>
        }
      >
        {t(`reports.descriptions.${report}`)}
      </PageHeader>
      <Card size="small" className="no-print" style={{ marginBottom: 16, maxWidth: 1400 }}>
        <Space wrap size="middle">
          <Segmented
            value={preset}
            onChange={(value) => choosePreset(value as ReportPreset | 'custom')}
            options={[...REPORT_PRESETS.map((value) => ({ value, label: t(`reports.presets.${value}`) })), { value: 'custom', label: t('reports.presets.custom') }]}
          />
          <DatePicker.RangePicker
            allowClear={false}
            value={[dayjs(range.from), dayjs(range.to)]}
            aria-label={t('reports.period')}
            onChange={(value) => {
              const [from, to] = (value ?? []) as [Dayjs, Dayjs];
              if (from && to) {
                setPreset('custom');
                setRange({ from: from.format('YYYY-MM-DD'), to: to.format('YYYY-MM-DD') });
              }
            }}
          />
          <Select
            style={{ width: 130 }}
            value={group}
            onChange={setGroup}
            aria-label={t('reports.groupBy')}
            options={REPORT_GROUPS.map((value) => ({ value, label: t(`reports.groupsBy.${value}`) }))}
          />
          <Select
            style={{ width: 200 }}
            value={compare}
            onChange={setCompare}
            aria-label={t('reports.compare')}
            options={(['none', 'previous', 'lastYear'] as const).map((value) => ({ value, label: t(`reports.compareWith.${value}`) }))}
          />
          {offered.includes('detail') && (
            <Segmented
              value={filters.detail}
              onChange={(value) => setFilters((all) => ({ ...all, detail: value as 'product' | 'variant' }))}
              options={[
                { value: 'product', label: t('reports.byProduct') },
                { value: 'variant', label: t('reports.byVariant') },
              ]}
            />
          )}
          {offered.includes('category') && (
            <TreeSelect
              allowClear
              treeDefaultExpandAll
              style={{ width: 220 }}
              placeholder={t('reports.anyCategory')}
              value={filters.categoryId}
              onChange={(value?: number) => setFilters((all) => ({ ...all, categoryId: value }))}
              treeData={categoryTree(categories.data)}
            />
          )}
          {offered.includes('brand') && (
            <Select
              allowClear
              style={{ width: 160 }}
              placeholder={t('reports.anyBrand')}
              value={filters.brandId}
              onChange={(value?: number) => setFilters((all) => ({ ...all, brandId: value }))}
              options={(brands.data ?? []).map((brand) => ({ value: brand.id, label: brand.name }))}
            />
          )}
          {offered.includes('location') && (
            <Select
              allowClear
              style={{ width: 150 }}
              placeholder={t('reports.anyLocation')}
              value={filters.locationId}
              onChange={(value?: number) => setFilters((all) => ({ ...all, locationId: value }))}
              options={(locations.data ?? []).map((location) => ({ value: location.id, label: location.name }))}
            />
          )}
          {offered.includes('kind') && (
            <Select
              allowClear
              style={{ width: 200 }}
              placeholder={t('reports.anyMovement')}
              value={filters.kind}
              onChange={(value?: string) => setFilters((all) => ({ ...all, kind: value }))}
              options={MOVEMENT_KINDS.map((kind) => ({ value: kind, label: t(`movementKinds.${kind}`) }))}
            />
          )}
        </Space>
      </Card>
      <div className="printable">
        <Typography.Paragraph className="print-only">
          <strong>{t(`reports.names.${report}`)}</strong> · {range.from} – {range.to}
        </Typography.Paragraph>
        {result.isLoading && <Card loading />}
        {data && (
          <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1400 }}>
            {data.figures.length > 0 && <Figures figures={data.figures} compared={data.compareFrom !== null} />}
            {data.sections.map((section) => (
              <SectionCard key={section.key} section={section} group={data.group} format={format} />
            ))}
          </Space>
        )}
      </div>
    </>
  );
}

function Figures({ figures, compared }: { figures: ReportFigure[]; compared: boolean }) {
  const { t } = useTranslation();
  const { format } = useReportFormat();
  return (
    <Card size="small">
      <Space size={40} wrap>
        {figures.map((figure) => {
          const change = compared && figure.compare ? Math.round(((figure.value - figure.compare) * 1_000) / Math.abs(figure.compare)) / 10 : null;
          return (
            <Statistic
              key={figure.key}
              title={t(`reports.figures.${figure.key}`)}
              value={format(figure.value, figure)}
              suffix={
                compared ? (
                  <Typography.Text type={change === null ? 'secondary' : change >= 0 ? 'success' : 'danger'} style={{ fontSize: 13, marginLeft: 6 }}>
                    {change === null ? t('reports.wasNothing', { value: format(figure.compare ?? 0, figure) }) : `${change >= 0 ? '+' : ''}${change}% · ${format(figure.compare ?? 0, figure)}`}
                  </Typography.Text>
                ) : undefined
              }
            />
          );
        })}
      </Space>
    </Card>
  );
}

function SectionCard({ section, group, format }: { section: ReportSection; group: ReportGroup; format: ReturnType<typeof useReportFormat>['format'] }) {
  const { t } = useTranslation();
  const [view, setView] = useState<'table' | 'chart'>('table');
  const chart = section.chart;
  const labelColumn = chart ? section.columns.find((column) => column.key === chart.label) : undefined;
  const valueKind = chart ? (section.columns.find((column) => column.key === chart.values[0])?.kind ?? 'count') : 'count';
  return (
    <Card
      size="small"
      title={t(`reports.sections.${section.key}`)}
      extra={
        chart && (
          <Segmented
            className="no-print"
            size="small"
            value={view}
            onChange={(value) => setView(value as 'table' | 'chart')}
            options={[
              { value: 'table', icon: <TableOutlined />, label: t('reports.table') },
              { value: 'chart', icon: <BarChartOutlined />, label: t('reports.chart') },
            ]}
          />
        )
      }
    >
      {view === 'chart' && chart && labelColumn ? (
        <Chart
          type={chart.type}
          labels={section.rows.slice(0, 60).map((row) => format(row[chart.label], labelColumn, group, row, true))}
          series={chart.values.map((key) => ({ name: t(`reports.columns.${key}`), values: section.rows.slice(0, 60).map((row) => Number(row[key]) || 0) }))}
          format={(value) => (valueKind === 'money' ? format(Math.round(value), { kind: 'money' }).replace(/\.\d+$/, '') : format(value, { kind: valueKind }))}
        />
      ) : (
        <Table
          size="small"
          rowKey={(_row, index) => String(index)}
          dataSource={section.rows}
          pagination={section.rows.length > 100 ? { pageSize: 100, showSizeChanger: false } : false}
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: t('reports.noData') }}
          columns={section.columns.map((column) => ({
            key: column.key,
            title: t(`reports.columns.${column.key}`),
            align: ['money', 'count', 'percent', 'days'].includes(column.kind) ? ('right' as const) : undefined,
            render: (_value: unknown, row: Record<string, ReportCell>) => format(row[column.key], column, group, row),
            sorter: ['money', 'count', 'percent', 'days'].includes(column.kind) ? (a: Record<string, ReportCell>, b: Record<string, ReportCell>) => Number(a[column.key] ?? 0) - Number(b[column.key] ?? 0) : undefined,
          }))}
          summary={() =>
            section.totals ? (
              <Table.Summary.Row>
                {section.columns.map((column, index) => (
                  <Table.Summary.Cell key={column.key} index={index} align={['money', 'count', 'percent', 'days'].includes(column.kind) ? 'right' : undefined}>
                    <strong>{index === 0 ? t('reports.total') : section.totals![column.key] === null ? '' : format(section.totals![column.key], column, group)}</strong>
                  </Table.Summary.Cell>
                ))}
              </Table.Summary.Row>
            ) : null
          }
        />
      )}
    </Card>
  );
}
