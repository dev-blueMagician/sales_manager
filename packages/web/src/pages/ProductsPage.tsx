/** The catalogue (FR-G1): search by code, title, SKU or barcode, and filter by category, brand and owner. */
import { ImportOutlined, PictureOutlined, PlusOutlined } from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Avatar, Button, Input, Segmented, Select, Space, Table, Tag, TreeSelect, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { ProductListItem, ProductListResponse } from '@sm/shared';
import { api } from '../api';
import { PageHeader } from '../components/PageHeader';
import { categoryTree, useCategories, useIsAdmin, useList, useMoney } from '../data';

const PAGE_SIZE = 50;

/** The selling price, with the compare-at price struck through before it (D1). */
export function Price({ price, compareAt }: { price: number; compareAt: number | null }) {
  const money = useMoney();
  return (
    <Space size={6}>
      {compareAt !== null && <Typography.Text delete type="secondary">{money(compareAt)}</Typography.Text>}
      <Typography.Text strong>{money(price)}</Typography.Text>
    </Space>
  );
}

export function ProductsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const money = useMoney();
  const categories = useCategories();
  const brands = useList('brands');
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState<number | undefined>();
  const [brandId, setBrandId] = useState<number | undefined>();
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [owner, setOwner] = useState<'all' | 'own' | 'consigned'>('all');
  const [page, setPage] = useState(1);

  const params = new URLSearchParams({ status, owner, page: String(page), pageSize: String(PAGE_SIZE) });
  if (search) params.set('search', search);
  if (categoryId) params.set('categoryId', String(categoryId));
  if (brandId) params.set('brandId', String(brandId));
  const products = useQuery({
    queryKey: ['products', 'list', params.toString()],
    queryFn: () => api.get<ProductListResponse>(`/products?${params}`),
    placeholderData: keepPreviousData,
  });
  const filter = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title={t('products.title')}
        extra={
          isAdmin && (
            <>
              <Button icon={<ImportOutlined />} onClick={() => navigate('/products/import')}>
                {t('products.import')}
              </Button>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/products/new')}>
                {t('products.add')}
              </Button>
            </>
          )
        }
      />
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          autoFocus
          placeholder={t('products.search')}
          aria-label={t('products.search')}
          style={{ width: 300 }}
          onChange={(event) => filter(setSearch)(event.target.value.trim())}
        />
        <TreeSelect
          allowClear
          style={{ width: 220 }}
          placeholder={t('products.anyCategory')}
          treeData={categoryTree(categories.data)}
          treeDefaultExpandAll
          treeNodeLabelProp="label"
          value={categoryId}
          onChange={filter(setCategoryId)}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          style={{ width: 180 }}
          placeholder={t('products.anyBrand')}
          value={brandId}
          onChange={filter(setBrandId)}
          options={(brands.data ?? []).map((brand) => ({ value: brand.id, label: brand.name }))}
        />
        <Select
          style={{ width: 170 }}
          value={owner}
          onChange={filter(setOwner)}
          options={[
            { value: 'all', label: t('products.anyOwner') },
            { value: 'own', label: t('products.ownStock') },
            { value: 'consigned', label: t('products.consigned') },
          ]}
        />
        <Segmented
          value={status}
          onChange={(value) => filter(setStatus)(value as typeof status)}
          options={[
            { value: 'active', label: t('common.active') },
            { value: 'inactive', label: t('common.inactive') },
            { value: 'all', label: t('common.all') },
          ]}
        />
      </Space>
      <Table<ProductListItem>
        rowKey="id"
        loading={products.isLoading}
        dataSource={products.data?.products}
        onRow={(product) => ({ onClick: () => navigate(`/products/${product.id}`), style: { cursor: 'pointer' } })}
        pagination={{ current: page, pageSize: PAGE_SIZE, total: products.data?.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          { title: '', width: 56, render: (_value, product) => <Avatar shape="square" size={40} src={product.thumbUrl ?? undefined} icon={<PictureOutlined />} /> },
          { title: t('products.code'), dataIndex: 'code', width: 110 },
          {
            title: t('products.productTitle'),
            render: (_value, product) => (
              <Space size={4} wrap>
                {product.title}
                {product.ownerName && <Tag color="purple">{t('products.consignedBy', { name: product.ownerName })}</Tag>}
                {!product.active && <Tag>{t('common.inactive')}</Tag>}
              </Space>
            ),
          },
          { title: t('products.category'), render: (_value, product) => product.categoryName ?? '—' },
          { title: t('products.brand'), render: (_value, product) => product.brandName ?? '—' },
          { title: t('products.variants'), dataIndex: 'variantCount', width: 90, align: 'right' },
          { title: t('products.onHand'), dataIndex: 'onHand', width: 90, align: 'right' },
          ...(isAdmin ? [{ title: t('products.cost'), align: 'right' as const, render: (_value: unknown, product: ProductListItem) => (product.ownerName ? '—' : money(product.costPrice)) }] : []),
          { title: t('products.price'), align: 'right', render: (_value, product) => <Price price={product.sellingPrice} compareAt={product.compareAtPrice} /> },
        ]}
      />
    </>
  );
}
