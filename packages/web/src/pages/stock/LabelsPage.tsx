/**
 * Price labels with barcodes (FR-G11): for new stock (from a purchase) or for chosen items, on a label printer or on
 * an A4 sheet of 3 × 8 labels.
 */
import { DeleteOutlined, PrinterOutlined } from '@ant-design/icons';
import { Button, Card, InputNumber, Segmented, Space, Switch, Table, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { formatMoney, type ConsignmentReceiptDetail, type PurchaseDetail, type VariantHit } from '@sm/shared';
import { api } from '../../api';
import { PageHeader } from '../../components/PageHeader';
import { Barcode, PrintArea, printNow } from '../../components/Printing';
import { VariantPicker } from '../../components/VariantPicker';
import { useHome, variantLabel } from '../../data';

interface LabelLine {
  key: string;
  title: string;
  variant: string;
  sku: string;
  barcode: string;
  price: number;
  copies: number;
}

export function LabelsPage() {
  const { t } = useTranslation();
  const home = useHome();
  const [params] = useSearchParams();
  const [lines, setLines] = useState<LabelLine[]>([]);
  const [layout, setLayout] = useState<'labels' | 'a4'>('labels');
  const [showPrice, setShowPrice] = useState(true);

  // Labels for the goods of a purchase or a consignment receipt, one for each item received (FR-P2, FR-N1).
  useEffect(() => {
    const purchaseId = params.get('purchase');
    const receiptId = params.get('receipt');
    if (!purchaseId && !receiptId) return;
    void (async () => {
      const received = purchaseId
        ? (await api.get<PurchaseDetail>(`/purchases/${purchaseId}`)).lines
        : (await api.get<ConsignmentReceiptDetail>(`/consignment-receipts/${receiptId}`)).lines;
      const rows: LabelLine[] = [];
      for (const line of received) {
        const [hit] = await api.get<VariantHit[]>(`/variants/search?q=${encodeURIComponent(line.sku)}&limit=1`);
        if (hit) rows.push(toLine(hit, line.quantity));
      }
      setLines(rows);
    })();
  }, [params]);

  const add = (hit: VariantHit) =>
    setLines((all) => {
      const same = all.find((line) => line.sku === hit.sku);
      if (same) return all.map((line) => (line === same ? { ...line, copies: line.copies + 1 } : line));
      return [...all, toLine(hit, 1)];
    });
  const labels = lines.flatMap((line) => Array.from({ length: line.copies }, (_, index) => ({ ...line, key: `${line.key}-${index}` })));
  const missing = lines.filter((line) => !line.barcode);

  const sheet = (
    <div className={`label-sheet label-sheet-${layout}`}>
      {labels.map((label) => (
        <div className="label" key={label.key}>
          <div className="label-title">{label.title}</div>
          <div className="label-variant">{label.variant}</div>
          {showPrice && <div className="label-price">{formatMoney(label.price, home)}</div>}
          {label.barcode ? <Barcode value={label.barcode} height={32} width={1.4} fontSize={11} /> : <div className="label-sku">{label.sku}</div>}
        </div>
      ))}
    </div>
  );

  return (
    <>
      <PageHeader
        title={t('labels.title')}
        extra={
          <Button type="primary" icon={<PrinterOutlined />} disabled={labels.length === 0} onClick={printNow}>
            {t('labels.print', { count: labels.length })}
          </Button>
        }
      >
        {t('labels.intro')}
      </PageHeader>
      <Space direction="vertical" size="middle" style={{ width: '100%', maxWidth: 1100 }}>
        <Card size="small">
          <Space wrap>
            <VariantPicker onPick={add} style={{ width: 420 }} />
            <Segmented
              value={layout}
              onChange={(value) => setLayout(value as typeof layout)}
              options={[
                { value: 'labels', label: t('labels.printer') },
                { value: 'a4', label: t('labels.sheet') },
              ]}
            />
            <Space>
              <Switch checked={showPrice} onChange={setShowPrice} />
              <Typography.Text>{t('labels.withPrice')}</Typography.Text>
            </Space>
          </Space>
        </Card>
        {missing.length > 0 && <Typography.Text type="warning">{t('labels.noBarcode', { count: missing.length })}</Typography.Text>}
        <Table<LabelLine>
          rowKey="key"
          size="small"
          pagination={false}
          dataSource={lines}
          columns={[
            { title: t('stock.item'), render: (_value, line) => `${line.sku} · ${line.title} ${line.variant}` },
            { title: t('products.barcode'), render: (_value, line) => line.barcode || '—' },
            { title: t('products.price'), align: 'right', render: (_value, line) => formatMoney(line.price, home) },
            {
              title: t('labels.copies'),
              width: 110,
              render: (_value, line) => (
                <InputNumber size="small" min={0} max={500} precision={0} value={line.copies} onChange={(value) => setLines((all) => all.map((item) => (item.key === line.key ? { ...item, copies: value ?? 0 } : item)))} aria-label={t('labels.copies')} />
              ),
            },
            { title: '', width: 40, render: (_value, line) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} onClick={() => setLines((all) => all.filter((item) => item.key !== line.key))} /> },
          ]}
        />
        {labels.length > 0 && (
          <Card size="small" title={t('labels.preview')}>
            <div className="label-preview">{sheet}</div>
          </Card>
        )}
      </Space>
      <PrintArea paper={layout === 'a4' ? 'a4' : 'labels'}>{sheet}</PrintArea>
    </>
  );
}

function toLine(hit: VariantHit, copies: number): LabelLine {
  return {
    key: String(hit.variantId),
    title: hit.title,
    variant: [hit.sizeName, hit.colourName].filter(Boolean).join(' / ') || variantLabel(hit).replace(hit.title, '').trim(),
    sku: hit.sku,
    barcode: hit.barcode ?? '',
    price: hit.price,
    copies,
  };
}
