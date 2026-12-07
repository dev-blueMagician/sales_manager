/**
 * Importing products and opening stock from a spreadsheet saved as CSV (FR-G13): read in the browser, checked by the
 * server without saving, then imported all at once.
 */
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, DatePicker, Descriptions, List, Space, Steps, Table, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { IMPORT_COLUMNS, importTemplate, parseCsv, readImportRows, translateMessage, type ImportColumn, type ImportResult, type ImportRow, type Language } from '@sm/shared';
import { api } from '../api';
import { PageHeader } from '../components/PageHeader';
import { useHome, useMoney } from '../data';
import { useAction } from '../notify';

export function ImportPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const home = useHome();
  const money = useMoney();
  const input = useRef<HTMLInputElement>(null);
  const { busy, run } = useAction();
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [readErrors, setReadErrors] = useState<Array<{ line: number; message: string }>>([]);
  const [missing, setMissing] = useState<ImportColumn[]>([]);
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [check, setCheck] = useState<ImportResult | null>(null);

  function template() {
    // The byte order mark makes Excel read the file as UTF-8.
    const blob = new Blob([`﻿${importTemplate(IMPORT_COLUMNS.map((column) => t(`import.names.${column}`)))}\r\n`], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'products-template.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  }

  async function read(file: File) {
    const read = readImportRows(parseCsv(await file.text()), home.decimals);
    setFileName(file.name);
    setRows(read.rows);
    // What the shared check says, in the screen's language.
    setReadErrors(read.errors.map((error) => ({ ...error, message: translateMessage(error.message, i18n.language as Language) })));
    setMissing(read.missing);
    setCheck(null);
  }

  const send = (dryRun: boolean) =>
    run(
      async () => {
        const result = await api.post<ImportResult>('/import/products', { rows, dryRun, date: date.format('YYYY-MM-DD') });
        setCheck(result);
        if (result.saved) navigate('/products');
      },
      { success: dryRun ? undefined : t('import.done'), invalidate: dryRun ? [] : [['products'], ['stock'], ['lists'], ['categories'], ['size-scales']] },
    );

  const ready = rows.length > 0 && readErrors.length === 0 && missing.length === 0;
  const step = !fileName ? 0 : check && check.errors.length === 0 ? 2 : 1;
  return (
    <>
      <PageHeader title={t('import.title')}>{t('import.intro')}</PageHeader>
      <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1100 }}>
        <Steps current={step} items={[{ title: t('import.step1') }, { title: t('import.step2') }, { title: t('import.step3') }]} />
        <Card>
          <Space direction="vertical">
            <Typography.Paragraph style={{ marginBottom: 0 }}>{t('import.columns')}</Typography.Paragraph>
            <Typography.Paragraph type="secondary">{t('import.rules')}</Typography.Paragraph>
            <Space wrap>
              <Button icon={<DownloadOutlined />} onClick={template}>
                {t('import.template')}
              </Button>
              <input
                ref={input}
                type="file"
                accept=".csv,.txt,text/csv"
                hidden
                aria-label={t('import.choose')}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void read(file);
                }}
              />
              <Button type="primary" icon={<UploadOutlined />} onClick={() => input.current?.click()}>
                {t('import.choose')}
              </Button>
              {fileName && <Typography.Text>{t('import.file', { name: fileName, count: rows.length })}</Typography.Text>}
            </Space>
          </Space>
        </Card>

        {missing.length > 0 && <Alert type="error" showIcon message={t('import.missing', { columns: missing.map((column) => t(`import.names.${column}`)).join(', ') })} />}
        {readErrors.length > 0 && <ErrorList title={t('import.readErrors')} errors={readErrors} />}

        {ready && (
          <Card
            title={t('import.preview', { count: rows.length })}
            extra={
              <Space wrap>
                <span>{t('import.openingDate')}</span>
                <DatePicker value={date} allowClear={false} onChange={(value) => value && setDate(value)} aria-label={t('import.openingDate')} />
                <Button onClick={() => void send(true)} loading={busy && !check}>
                  {t('import.check')}
                </Button>
                <Button type="primary" disabled={!check || check.errors.length > 0} loading={busy && Boolean(check)} onClick={() => void send(false)}>
                  {t('import.import')}
                </Button>
              </Space>
            }
          >
            {check && check.errors.length === 0 && (
              <Alert
                type="success"
                showIcon
                style={{ marginBottom: 16 }}
                message={t('import.checked', { products: check.products, variants: check.variants, quantity: check.quantity, value: money(check.value) })}
                description={
                  <Descriptions
                    size="small"
                    column={1}
                    items={(['categories', 'brands', 'colours', 'sizes'] as const)
                      .filter((kind) => check.created[kind].length > 0)
                      .map((kind) => ({ key: kind, label: t(`import.new.${kind}`), children: check.created[kind].join(', ') }))}
                  />
                }
              />
            )}
            {check && check.errors.length > 0 && <ErrorList title={t('import.checkErrors')} errors={check.errors} />}
            <Table<ImportRow>
              rowKey="line"
              size="small"
              dataSource={rows.slice(0, 200)}
              pagination={{ pageSize: 20, hideOnSinglePage: true }}
              scroll={{ x: true }}
              columns={[
                { title: t('import.line'), dataIndex: 'line', width: 60 },
                { title: t('import.names.code'), render: (_value, row) => row.code ?? '—' },
                { title: t('import.names.title'), dataIndex: 'title' },
                { title: t('import.names.category'), render: (_value, row) => row.category ?? '—' },
                { title: t('import.names.brand'), render: (_value, row) => row.brand ?? '—' },
                { title: t('import.names.size'), render: (_value, row) => (row.size ? `${row.size}${row.sizeScale ? ` (${row.sizeScale})` : ''}` : '—') },
                { title: t('import.names.colour'), render: (_value, row) => row.colour ?? '—' },
                { title: t('import.names.costPrice'), align: 'right', render: (_value, row) => money(row.costPrice) },
                { title: t('import.names.sellingPrice'), align: 'right', render: (_value, row) => money(row.sellingPrice) },
                { title: t('import.names.quantity'), dataIndex: 'quantity', align: 'right' },
              ]}
            />
          </Card>
        )}
      </Space>
    </>
  );
}

function ErrorList({ title, errors }: { title: string; errors: Array<{ line: number; message: string }> }) {
  const { t } = useTranslation();
  return (
    <Alert
      type="error"
      showIcon
      message={title}
      description={
        <List
          size="small"
          dataSource={errors.slice(0, 50)}
          renderItem={(error) => (
            <List.Item>
              {t('import.lineError', { line: error.line })} {error.message}
            </List.Item>
          )}
          footer={errors.length > 50 ? t('import.more', { count: errors.length - 50 }) : undefined}
        />
      }
    />
  );
}
