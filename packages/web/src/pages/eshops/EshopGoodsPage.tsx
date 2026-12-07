/**
 * Goods management on e-shops: the products advertised on one e-shop, with what the store has of each, its value at the
 * e-shop's price, and how it sells there and elsewhere in a month. The goods stay in the store, so they can still be
 * sold there at the store price. From here the Admin lists products, changes their price on the e-shop and takes them
 * off; the product page does the same for one product.
 */
import { EditOutlined, FileExcelOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Avatar, Button, DatePicker, Empty, Form, Modal, Popconfirm, Select, Space, Statistic, Table, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { EshopListingRow, EshopListings, ProductListResponse } from '@sm/shared';
import { api } from '../../api';
import { decimalRule, MoneyInput } from '../../components/DecimalInput';
import { PageHeader } from '../../components/PageHeader';
import { useEshops, useHome, useMoney } from '../../data';
import { downloadXlsx } from '../../exporting';
import { useAction } from '../../notify';

const KEYS = [['eshops'], ['products']];

export function EshopGoodsPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const money = useMoney();
  const home = useHome();
  const eshops = useEshops();
  const { run } = useAction();
  const [month, setMonth] = useState(() => dayjs().format('YYYY-MM'));
  const [adding, setAdding] = useState(false);
  const [pricing, setPricing] = useState<EshopListingRow | null>(null);

  // Without an e-shop in the address, the first active one.
  const active = (eshops.data ?? []).filter((eshop) => eshop.active);
  const eshopId = id ? Number(id) : null;
  const firstId = active[0]?.id;
  useEffect(() => {
    if (eshopId === null && firstId !== undefined) navigate(`/eshop-goods/${firstId}`, { replace: true });
  }, [eshopId, firstId, navigate]);

  const listings = useQuery({
    queryKey: ['eshops', eshopId, 'listings', month],
    queryFn: () => api.get<EshopListings>(`/eshops/${eshopId}/listings?month=${month}`),
    enabled: eshopId !== null,
  });
  const data = listings.data;

  if (eshops.isSuccess && active.length === 0 && eshopId === null) {
    return (
      <>
        <PageHeader title={t('eshops.goods')} />
        <Empty description={t('eshopGoods.noEshops')} />
      </>
    );
  }

  const takeOff = (row: EshopListingRow) =>
    void run(() => api.put(`/products/${row.productId}/listings/${eshopId}`, { listed: false, price: row.price }), { success: t('eshopGoods.unlisted'), invalidate: KEYS });

  const units = (amount: number) => amount / 10 ** home.decimals;
  const exportXlsx = () => {
    if (!data) return;
    downloadXlsx(`${data.eshopName} ${data.month}`, [
      {
        title: data.eshopName,
        headings: [
          t('products.code'),
          t('eshopGoods.product'),
          t('eshopGoods.category'),
          t('eshopGoods.storePrice'),
          t('eshopGoods.price'),
          t('eshopGoods.onHand'),
          t('eshopGoods.value'),
          t('eshopGoods.soldMonth'),
          t('eshopGoods.amountMonth'),
          t('eshopGoods.soldElsewhere'),
          t('eshopGoods.soldTotal'),
          t('eshopGoods.lastSold'),
          t('eshopGoods.listedAt'),
        ],
        formats: ['text', 'text', 'text', 'money', 'money', 'count', 'money', 'count', 'money', 'count', 'count', 'text', 'text'],
        rows: data.rows.map((row) => [
          row.code,
          row.title,
          row.categoryName,
          units(row.storePrice),
          units(row.price ?? row.storePrice),
          row.onHand,
          units(row.value),
          row.soldThisMonth,
          units(row.amountThisMonth),
          row.soldElsewhereThisMonth,
          row.soldTotal,
          row.lastSold,
          row.listedAt ? dayjs(row.listedAt).format('YYYY-MM-DD') : null,
        ]),
      },
    ]);
  };

  return (
    <>
      <PageHeader
        title={data ? t('eshopGoods.title', { name: data.eshopName }) : t('eshops.goods')}
        extra={
          <Space wrap>
            <Select
              aria-label={t('eshopGoods.pickEshop')}
              style={{ width: 180 }}
              value={eshopId ?? undefined}
              onChange={(value: number) => navigate(`/eshop-goods/${value}`)}
              options={(eshops.data ?? []).filter((eshop) => eshop.active || eshop.id === eshopId).map((eshop) => ({ value: eshop.id, label: eshop.name }))}
            />
            <DatePicker
              picker="month"
              allowClear={false}
              aria-label={t('eshopGoods.month')}
              value={dayjs(`${month}-01`)}
              onChange={(value) => value && setMonth(value.format('YYYY-MM'))}
              disabledDate={(date) => date.isAfter(dayjs(), 'month')}
            />
            <Button icon={<FileExcelOutlined />} onClick={exportXlsx} disabled={!data?.rows.length}>
              {t('reports.excel')}
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)} disabled={eshopId === null}>
              {t('eshopGoods.add')}
            </Button>
          </Space>
        }
      >
        {t('eshopGoods.intro')}
      </PageHeader>
      {data && (
        <Space size="large" wrap style={{ marginBottom: 16 }}>
          <Statistic title={t('eshopGoods.totals.products')} value={data.totals.products} />
          <Statistic title={t('eshopGoods.totals.onHand')} value={data.totals.onHand} />
          <Statistic title={t('eshopGoods.totals.value')} value={money(data.totals.value)} />
          <Statistic title={t('eshopGoods.totals.soldMonth')} value={data.totals.soldThisMonth} />
          <Statistic title={t('eshopGoods.totals.amountMonth')} value={money(data.totals.amountThisMonth)} />
        </Space>
      )}
      <Table<EshopListingRow>
        rowKey="productId"
        size="small"
        loading={listings.isLoading}
        dataSource={data?.rows}
        pagination={{ pageSize: 50, hideOnSinglePage: true }}
        scroll={{ x: true }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('eshopGoods.none')} /> }}
        columns={[
          {
            title: t('eshopGoods.product'),
            render: (_value, row) => (
              <Space>
                <Avatar shape="square" size={40} src={row.photo ?? undefined}>
                  {row.title.slice(0, 1)}
                </Avatar>
                <Space direction="vertical" size={0}>
                  <Link to={`/products/${row.productId}`}>{row.title}</Link>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {row.code}
                    {row.categoryName ? ` · ${row.categoryName}` : ''}
                  </Typography.Text>
                </Space>
              </Space>
            ),
            sorter: (a, b) => a.title.localeCompare(b.title),
          },
          { title: t('eshopGoods.storePrice'), align: 'right', render: (_value, row) => money(row.storePrice) },
          {
            title: t('eshopGoods.price'),
            align: 'right',
            render: (_value, row) => (
              <Button type="link" size="small" icon={<EditOutlined />} iconPosition="end" onClick={() => setPricing(row)} aria-label={`${t('eshopGoods.price')} ${row.title}`}>
                {row.price === null ? <Typography.Text type="secondary">{money(row.storePrice)}</Typography.Text> : money(row.price)}
              </Button>
            ),
          },
          { title: t('eshopGoods.onHand'), dataIndex: 'onHand', align: 'right', sorter: (a, b) => a.onHand - b.onHand, render: (value: number) => <Typography.Text type={value === 0 ? 'danger' : undefined}>{value}</Typography.Text> },
          { title: t('eshopGoods.value'), align: 'right', render: (_value, row) => money(row.value), sorter: (a, b) => a.value - b.value },
          { title: t('eshopGoods.soldMonth'), dataIndex: 'soldThisMonth', align: 'right', sorter: (a, b) => a.soldThisMonth - b.soldThisMonth },
          { title: t('eshopGoods.amountMonth'), align: 'right', render: (_value, row) => money(row.amountThisMonth), sorter: (a, b) => a.amountThisMonth - b.amountThisMonth, defaultSortOrder: 'descend' },
          { title: t('eshopGoods.soldElsewhere'), dataIndex: 'soldElsewhereThisMonth', align: 'right', sorter: (a, b) => a.soldElsewhereThisMonth - b.soldElsewhereThisMonth },
          { title: t('eshopGoods.soldTotal'), dataIndex: 'soldTotal', align: 'right', sorter: (a, b) => a.soldTotal - b.soldTotal },
          { title: t('eshopGoods.lastSold'), render: (_value, row) => row.lastSold ?? t('eshopGoods.never') },
          { title: t('eshopGoods.listedAt'), render: (_value, row) => (row.listedAt ? dayjs(row.listedAt).format('YYYY-MM-DD') : '—') },
          {
            key: 'actions',
            render: (_value, row) => (
              <Popconfirm title={t('eshopGoods.unlistConfirm', { title: row.title, name: data?.eshopName ?? '' })} onConfirm={() => takeOff(row)}>
                <Button size="small" danger>
                  {t('eshopGoods.unlist')}
                </Button>
              </Popconfirm>
            ),
          },
        ]}
      />
      {adding && data && <AddGoodsDialog listings={data} onClose={() => setAdding(false)} />}
      {pricing && data && <PriceDialog eshopId={data.eshopId} eshopName={data.eshopName} row={pricing} onClose={() => setPricing(null)} />}
    </>
  );
}

/** Lists products on the e-shop, at the store price; a price of its own is set in the list afterwards. */
function AddGoodsDialog({ listings, onClose }: { listings: EshopListings; onClose: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const { busy, run } = useAction();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const found = useQuery({
    queryKey: ['products', 'list', 'eshop-goods', search],
    queryFn: () => api.get<ProductListResponse>(`/products?pageSize=30${search ? `&search=${encodeURIComponent(search)}` : ''}`),
  });
  const listed = new Set(listings.rows.map((row) => row.productId));
  const options = (found.data?.products ?? [])
    .filter((product) => !listed.has(product.id))
    .map((product) => ({ value: product.id, label: `${product.title} · ${product.code} · ${money(product.sellingPrice)}` }));
  const save = () =>
    void run(
      async () => {
        for (const productId of picked) await api.put(`/products/${productId}/listings/${listings.eshopId}`, { listed: true, price: null });
        onClose();
      },
      { success: t('eshopGoods.listed'), invalidate: KEYS },
    );
  return (
    <Modal open title={t('eshopGoods.addTitle', { name: listings.eshopName })} okText={t('eshopGoods.add')} okButtonProps={{ disabled: picked.length === 0 }} confirmLoading={busy} onOk={save} onCancel={onClose}>
      <Typography.Paragraph type="secondary">{t('eshopGoods.addHelp')}</Typography.Paragraph>
      <Select
        mode="multiple"
        showSearch
        filterOption={false}
        style={{ width: '100%' }}
        aria-label={t('eshopGoods.product')}
        placeholder={t('eshopGoods.product')}
        value={picked}
        onChange={setPicked}
        onSearch={setSearch}
        loading={found.isFetching}
        options={options}
      />
    </Modal>
  );
}

/** The product's price on the e-shop: empty for the store price. */
function PriceDialog({ eshopId, eshopName, row, onClose }: { eshopId: number; eshopName: string; row: EshopListingRow; onClose: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const [form] = Form.useForm<{ price: number | null }>();
  const { busy, run } = useAction();
  const save = (values: { price: number | null }) =>
    void run(
      async () => {
        await api.put(`/products/${row.productId}/listings/${eshopId}`, { listed: true, price: values.price ?? null });
        onClose();
      },
      { form, success: t('eshopGoods.priceSaved'), invalidate: KEYS },
    );
  return (
    <Modal open title={`${row.title} · ${eshopName}`} okText={t('common.save')} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose}>
      <Alert type="info" showIcon style={{ marginBottom: 16 }} message={t('products.listingsHelp')} />
      <Form name="eshopPrice" form={form} layout="vertical" initialValues={{ price: row.price }} onFinish={save}>
        <Form.Item name="price" label={t('eshopGoods.price')} extra={`${t('eshopGoods.storePrice')}: ${money(row.storePrice)}`} rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { optional: true, min: 0 })]}>
          <MoneyInput placeholder={money(row.storePrice)} style={{ width: 200 }} autoFocus />
        </Form.Item>
      </Form>
    </Modal>
  );
}
