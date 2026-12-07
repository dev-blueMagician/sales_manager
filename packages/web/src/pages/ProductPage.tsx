/**
 * One product (FR-G1 to FR-G3, FR-G12, FR-E2). The Admin edits its details, prices, sizes and colours, photos and
 * e-shops (listed or not, the price there, the commission); the clerk sees it without costs.
 */
import { ArrowLeftOutlined, DeleteOutlined, PlusOutlined, StarOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Empty,
  Form,
  Image,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  TreeSelect,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { isPayoutRule, PayoutRuleInput, type PayoutValue } from '../components/PayoutRuleInput';
import {
  AUDIENCES,
  formatPercent,
  marginBasisPoints,
  markupBasisPoints,
  type Audience,
  type ListItem,
  type MovementListResponse,
  type MovementRow,
  type PriceChange,
  type ProductCommissionPreview,
  type ProductDetail,
  type ProductListing,
  type SizeScale,
  type VariantDetail,
} from '@sm/shared';
import { api } from '../api';
import { CommissionInput, commissionRule, useCommissionText, type CommissionValue } from '../components/CommissionInput';
import { decimalRule, MoneyInput } from '../components/DecimalInput';
import { PageHeader } from '../components/PageHeader';
import { PhotoButtons } from '../components/Photos';
import { categoryTree, useCategories, useEshops, useIsAdmin, useList, useMoney, useSizeScales, useSuppliers } from '../data';
import { useAction } from '../notify';
import { Price } from './ProductsPage';

const KEYS = [['products']];

export function ProductPage() {
  const { id } = useParams();
  const isAdmin = useIsAdmin();
  if (id === 'new') return isAdmin ? <NewProduct /> : null;
  return <ExistingProduct id={Number(id)} isAdmin={isAdmin} />;
}

function BackButton() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/products')} style={{ marginBottom: 8, paddingLeft: 0 }}>
      {t('products.back')}
    </Button>
  );
}

// ---- The details form, shared by new and existing products ----

interface ProductValues {
  code?: string;
  title: string;
  categoryId: number | null;
  brandId: number | null;
  audience: Audience | null;
  season?: string;
  material?: string;
  tags: string[];
  owner: 'own' | number;
  defaultSupplierId: number | null;
  notes?: string;
  active: boolean;
  costPrice: number | null;
  sellingPrice: number | null;
  compareAtPrice: number | null;
  sizeScaleId: number | null;
  sizeIds: number[];
  colourIds: number[];
}

function toBody(values: ProductValues) {
  const { owner, sizeIds, colourIds, ...rest } = values;
  return {
    ...rest,
    code: values.code?.trim() || undefined,
    ownerSupplierId: owner === 'own' ? null : owner,
    costPrice: values.costPrice ?? 0,
    sizeIds,
    colourIds,
  };
}

function ColourLabel({ colour }: { colour: ListItem }) {
  return (
    <Space size={6}>
      <span className="swatch" style={{ background: colour.hex ?? 'linear-gradient(135deg, #f87171, #facc15, #34d399, #60a5fa)' }} />
      {colour.name}
    </Space>
  );
}

function DetailsFields({ isNew }: { isNew: boolean }) {
  const { t } = useTranslation();
  const categories = useCategories();
  const brands = useList('brands');
  const suppliers = useSuppliers();
  const form = Form.useFormInstance<ProductValues>();
  const owner = Form.useWatch('owner', form);
  const consignors = (suppliers.data ?? []).filter((supplier) => supplier.consignsToUs && (supplier.active || supplier.id === owner));
  const sellers = (suppliers.data ?? []).filter((supplier) => supplier.sellsToUs);
  return (
    <>
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="code" label={t('products.code')} extra={isNew ? t('products.codeHelp') : undefined} rules={isNew ? [] : [{ required: true, message: t('common.required') }]}>
            <Input maxLength={20} placeholder={isNew ? t('products.codeAuto') : undefined} className="code-input" />
          </Form.Item>
        </Col>
        <Col xs={24} md={16}>
          <Form.Item name="title" label={t('products.productTitle')} rules={[{ required: true, message: t('common.required') }]}>
            <Input maxLength={120} autoFocus={isNew} />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="categoryId" label={t('products.category')}>
            <TreeSelect allowClear treeData={categoryTree(categories.data, { activeOnly: true })} treeDefaultExpandAll treeNodeLabelProp="label" placeholder={t('products.pickCategory')} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="brandId" label={t('products.brand')}>
            <Select allowClear showSearch optionFilterProp="label" options={(brands.data ?? []).filter((b) => b.active).map((b) => ({ value: b.id, label: b.name }))} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="audience" label={t('products.audience')}>
            <Select allowClear options={AUDIENCES.map((audience) => ({ value: audience, label: t(`audiences.${audience}`) }))} />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item name="season" label={t('products.season')}>
            <Input maxLength={40} placeholder={t('products.seasonHint')} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="material" label={t('products.material')}>
            <Input maxLength={80} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="tags" label={t('products.tags')}>
            <Select mode="tags" tokenSeparators={[',']} />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <Form.Item name="owner" label={t('products.owner')} extra={t('products.ownerHelp')}>
            <Select
              options={[
                { value: 'own', label: t('products.ownStock') },
                ...consignors.map((supplier) => ({ value: supplier.id, label: t('products.consignedBy', { name: supplier.name }) })),
              ]}
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          {owner === 'own' && (
            <Form.Item name="defaultSupplierId" label={t('products.defaultSupplier')}>
              <Select allowClear showSearch optionFilterProp="label" options={sellers.map((supplier) => ({ value: supplier.id, label: supplier.name }))} />
            </Form.Item>
          )}
        </Col>
      </Row>
      <Form.Item name="notes" label={t('products.notes')}>
        <Input.TextArea maxLength={2000} autoSize={{ minRows: 1, maxRows: 4 }} />
      </Form.Item>
    </>
  );
}

function PriceFields() {
  const { t } = useTranslation();
  const form = Form.useFormInstance<ProductValues>();
  const cost = Form.useWatch('costPrice', form);
  const price = Form.useWatch('sellingPrice', form);
  const owner = Form.useWatch('owner', form);
  const valid = (value: number | null | undefined): value is number => typeof value === 'number' && !Number.isNaN(value);
  const margin = valid(cost) && valid(price) ? marginBasisPoints(cost, price) : null;
  const markup = valid(cost) && valid(price) ? markupBasisPoints(cost, price) : null;
  const messages = { required: t('common.required'), invalid: t('common.amountInvalid') };
  return (
    <>
      <Row gutter={16}>
        {owner === 'own' && (
          <Col xs={24} md={8}>
            <Form.Item name="costPrice" label={t('products.cost')} extra={t('products.costHelp')} rules={[decimalRule(messages, { optional: true, min: 0 })]}>
              <MoneyInput style={{ maxWidth: 200 }} placeholder="0" />
            </Form.Item>
          </Col>
        )}
        <Col xs={24} md={8}>
          <Form.Item name="sellingPrice" label={t('products.sellingPrice')} rules={[decimalRule(messages, { min: 0 })]}>
            <MoneyInput style={{ maxWidth: 200 }} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item
            name="compareAtPrice"
            label={t('products.compareAt')}
            extra={t('products.compareAtHelp')}
            dependencies={['sellingPrice']}
            rules={[
              decimalRule(messages, { optional: true, min: 0 }),
              ({ getFieldValue }) => ({
                validator: async (_rule, value: number | null) => {
                  const selling = getFieldValue('sellingPrice') as number | null;
                  if (value !== null && value !== undefined && selling !== null && value <= selling) throw new Error(t('products.compareAtLow'));
                },
              }),
            ]}
          >
            <MoneyInput style={{ maxWidth: 200 }} />
          </Form.Item>
        </Col>
      </Row>
      {owner === 'own' && (
        <Typography.Paragraph type="secondary">
          {t('products.margin', { margin: margin === null ? '—' : formatPercent(margin), markup: markup === null ? '—' : formatPercent(markup) })}
        </Typography.Paragraph>
      )}
      {owner !== 'own' && <Typography.Paragraph type="secondary">{t('products.consignedPriceHelp')}</Typography.Paragraph>}
    </>
  );
}

/** Size scale, sizes and colours; every combination becomes a variant (FR-G2). */
function SizeColourPicker({ scales, colours, fixedSizes = [], fixedColours = [] }: { scales: SizeScale[]; colours: ListItem[]; fixedSizes?: number[]; fixedColours?: number[] }) {
  const { t } = useTranslation();
  const form = Form.useFormInstance<ProductValues>();
  const scaleId = Form.useWatch('sizeScaleId', form);
  const sizeIds = Form.useWatch('sizeIds', form) ?? [];
  const colourIds = Form.useWatch('colourIds', form) ?? [];
  const scale = scales.find((item) => item.id === scaleId);
  const sizes = scale?.sizes.filter((size) => size.active || fixedSizes.includes(size.id)) ?? [];
  const count = Math.max(1, new Set([...sizeIds, ...fixedSizes]).size) * Math.max(1, new Set([...colourIds, ...fixedColours]).size);
  return (
    <>
      <Form.Item name="sizeScaleId" label={t('products.sizeScale')}>
        <Select
          disabled={fixedSizes.length > 0}
          style={{ maxWidth: 320 }}
          onChange={() => form.setFieldValue('sizeIds', [])}
          options={[{ value: null, label: t('products.oneSize') }, ...scales.filter((s) => s.active || s.id === scaleId).map((s) => ({ value: s.id, label: s.name }))]}
        />
      </Form.Item>
      {scale && (
        <Form.Item
          name="sizeIds"
          label={
            <Space>
              {t('products.sizes')}
              <Button size="small" type="link" onClick={() => form.setFieldValue('sizeIds', sizes.map((size) => size.id))}>
                {t('products.allSizes')}
              </Button>
            </Space>
          }
        >
          <Checkbox.Group options={sizes.map((size) => ({ value: size.id, label: size.name, disabled: fixedSizes.includes(size.id) }))} />
        </Form.Item>
      )}
      <Form.Item name="colourIds" label={t('products.colours')}>
        <Select
          mode="multiple"
          allowClear
          optionFilterProp="title"
          placeholder={t('products.noColours')}
          options={colours.filter((c) => c.active || fixedColours.includes(c.id)).map((colour) => ({ value: colour.id, title: colour.name, label: <ColourLabel colour={colour} />, disabled: fixedColours.includes(colour.id) }))}
        />
      </Form.Item>
      <Typography.Paragraph type="secondary">{t('products.variantCount', { count })}</Typography.Paragraph>
    </>
  );
}

// ---- New product ----

const NEW_PRODUCT: Partial<ProductValues> = {
  categoryId: null,
  brandId: null,
  audience: null,
  tags: [],
  owner: 'own',
  defaultSupplierId: null,
  active: true,
  costPrice: null,
  sellingPrice: null,
  compareAtPrice: null,
  sizeScaleId: null,
  sizeIds: [],
  colourIds: [],
};

function NewProductFields() {
  const { t } = useTranslation();
  const scales = useSizeScales();
  const colours = useList('colours');
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title={t('products.details')}>
        <DetailsFields isNew />
      </Card>
      <Card title={t('products.prices')}>
        <PriceFields />
      </Card>
      <Card title={t('products.sizesAndColours')}>
        <SizeColourPicker scales={scales.data ?? []} colours={colours.data ?? []} />
      </Card>
    </Space>
  );
}

function NewProduct() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [form] = Form.useForm<ProductValues>();
  const { busy, run } = useAction();
  const save = (values: ProductValues) =>
    run(
      async () => {
        const created = await api.post<{ id: number }>('/products', toBody(values));
        navigate(`/products/${created.id}`, { replace: true });
      },
      { form, success: t('products.created'), invalidate: KEYS },
    );
  return (
    <>
      <BackButton />
      <PageHeader title={t('products.addTitle')} />
      <Form<ProductValues> name="newProduct" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={NEW_PRODUCT} style={{ maxWidth: 960 }}>
        <NewProductFields />
        <Button type="primary" htmlType="submit" loading={busy} size="large" style={{ marginTop: 24 }}>
          {t('products.create')}
        </Button>
      </Form>
    </>
  );
}

/** Makes a product without leaving another form, such as a purchase (FR-P2). */
export function NewProductDialog({
  defaultSupplierId,
  ownerId,
  onCreated,
  onClose,
}: {
  defaultSupplierId?: number;
  /** A consignor's product, as on a consignment receipt. */
  ownerId?: number;
  onCreated: (product: ProductDetail) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [form] = Form.useForm<ProductValues>();
  const { busy, run } = useAction();
  const save = (values: ProductValues) =>
    run(
      async () => {
        const created = await api.post<{ id: number }>('/products', toBody(values));
        onCreated(await api.get<ProductDetail>(`/products/${created.id}`));
      },
      { form, success: t('products.created'), invalidate: KEYS, onDone: onClose },
    );
  return (
    <Modal open width={1000} title={t('products.addTitle')} onCancel={onClose} onOk={() => form.submit()} okText={t('products.create')} confirmLoading={busy}>
      <Form<ProductValues> name="newProductDialog" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={{ ...NEW_PRODUCT, defaultSupplierId: defaultSupplierId ?? null, ...(ownerId ? { owner: ownerId } : {}) }}>
        <NewProductFields />
      </Form>
    </Modal>
  );
}

// ---- Existing product ----

function ExistingProduct({ id, isAdmin }: { id: number; isAdmin: boolean }) {
  const { t } = useTranslation();
  const product = useQuery({ queryKey: ['products', id], queryFn: () => api.get<ProductDetail>(`/products/${id}`) });
  if (product.isLoading) return <Card loading />;
  if (!product.data) return <Empty description={t('products.notFound')} />;
  const data = product.data;
  return (
    <>
      <BackButton />
      <PageHeader title={`${data.code} · ${data.title}`} extra={!data.active && <Tag>{t('common.inactive')}</Tag>} />
      {isAdmin ? <AdminProduct product={data} /> : <ProductView product={data} />}
    </>
  );
}

function AdminProduct({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<ProductValues>();
  const { busy, run } = useAction();
  const save = (values: ProductValues) => {
    const { sizeIds: _sizes, colourIds: _colours, ...body } = toBody(values);
    // The size scale is changed only by adding sizes (AddVariantsDialog), so the latest one is sent back as it is.
    void run(() => api.put(`/products/${product.id}`, { ...body, code: values.code, sizeScaleId: product.sizeScaleId }), { form, success: t('common.saved'), invalidate: KEYS });
  };
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1100 }}>
      <Form<ProductValues>
        key={product.id}
        name="product"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={save}
        initialValues={{
          code: product.code,
          title: product.title,
          categoryId: product.categoryId,
          brandId: product.brandId,
          audience: product.audience,
          season: product.season ?? undefined,
          material: product.material ?? undefined,
          tags: product.tags,
          owner: product.ownerSupplierId ?? 'own',
          defaultSupplierId: product.defaultSupplierId ?? null,
          notes: product.notes ?? undefined,
          active: product.active,
          costPrice: product.costPrice ?? 0,
          sellingPrice: product.sellingPrice,
          compareAtPrice: product.compareAtPrice,
          sizeScaleId: product.sizeScaleId,
          sizeIds: [],
          colourIds: [],
        }}
      >
        <Card
          title={t('products.details')}
          extra={
            <Space>
              <Form.Item name="active" valuePropName="checked" noStyle>
                <Switch checkedChildren={t('common.active')} unCheckedChildren={t('common.inactive')} />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={busy}>
                {t('common.save')}
              </Button>
            </Space>
          }
        >
          <DetailsFields isNew={false} />
          <Typography.Title level={5}>{t('products.prices')}</Typography.Title>
          <PriceFields />
        </Card>
      </Form>
      <VariantsCard product={product} />
      <PhotosCard product={product} />
      {product.ownerSupplierId !== null && <ConsignmentTermsCard product={product} />}
      <EshopsCard product={product} />
      <MovementsCard product={product} />
      <PriceHistoryCard product={product} />
    </Space>
  );
}

function variantName(variant: VariantDetail, t: (key: string) => string): string {
  return [variant.sizeName, variant.colourName].filter(Boolean).join(' / ') || t('products.oneSize');
}

function VariantsCard({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const money = useMoney();
  const { run } = useAction();
  const [editing, setEditing] = useState<VariantDetail | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <Card
      title={t('products.variantsTitle', { count: product.variants.length })}
      extra={
        <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>
          {t('products.addVariants')}
        </Button>
      }
    >
      <Table<VariantDetail>
        rowKey="id"
        size="small"
        dataSource={product.variants}
        pagination={false}
        columns={[
          { title: t('products.variant'), render: (_value, variant) => <Space>{variant.colourHex && <span className="swatch" style={{ background: variant.colourHex }} />}{variantName(variant, t)}</Space> },
          { title: t('products.sku'), dataIndex: 'sku' },
          { title: t('products.barcode'), render: (_value, variant) => variant.barcode ?? <Typography.Text type="secondary">{t('products.noBarcode')}</Typography.Text> },
          {
            title: t('products.price'),
            align: 'right',
            render: (_value, variant) => (variant.sellingPrice === null ? <Typography.Text type="secondary">{money(variant.price)}</Typography.Text> : <strong>{money(variant.price)}</strong>),
          },
          { title: t('products.cost'), align: 'right', render: (_value, variant) => (variant.costPrice === null || variant.costPrice === undefined ? '—' : money(variant.costPrice)) },
          { title: t('products.onHand'), align: 'right', render: (_value, variant) => <OnHand variant={variant} /> },
          { title: t('products.averageCost'), align: 'right', render: (_value, variant) => money(variant.averageCost) },
          { title: t('products.reorderLevel'), align: 'right', render: (_value, variant) => variant.reorderLevel ?? '—' },
          {
            title: t('common.active'),
            render: (_value, variant) => (
              <Switch size="small" checked={variant.active} aria-label={t('common.active')} onChange={(active) => void run(() => api.patch(`/variants/${variant.id}`, { active }), { invalidate: KEYS })} />
            ),
          },
          {
            title: '',
            align: 'right',
            render: (_value, variant) => (
              <Space>
                <Button size="small" onClick={() => setEditing(variant)}>
                  {t('common.edit')}
                </Button>
                {product.variants.length > 1 && (
                  <Popconfirm title={t('products.removeVariantConfirm', { name: variant.sku })} onConfirm={() => run(() => api.delete(`/variants/${variant.id}`), { invalidate: KEYS })}>
                    <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} />
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />
      <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
        {t('products.variantPriceHelp')}
      </Typography.Paragraph>
      {editing && <VariantDialog variant={editing} onClose={() => setEditing(null)} />}
      {adding && <AddVariantsDialog product={product} onClose={() => setAdding(false)} />}
    </Card>
  );
}

interface VariantValues {
  sku: string;
  barcode?: string;
  sellingPrice: number | null;
  costPrice: number | null;
  reorderLevel: number | null;
}

function VariantDialog({ variant, onClose }: { variant: VariantDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<VariantValues>();
  const { busy, run } = useAction();
  const messages = { required: t('common.required'), invalid: t('common.amountInvalid') };
  const save = (values: VariantValues) =>
    run(() => api.patch(`/variants/${variant.id}`, { ...values, barcode: values.barcode?.trim() || null }), { form, success: t('common.saved'), invalidate: KEYS, onDone: onClose });
  const makeBarcode = () =>
    run(async () => {
      await api.patch(`/variants/${variant.id}`, { barcode: null });
      const made = await api.post<{ barcode: string }>(`/variants/${variant.id}/barcode`);
      form.setFieldValue('barcode', made.barcode);
    }, { invalidate: KEYS });
  return (
    <Modal open title={t('products.editVariant', { name: variantName(variant, t) })} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form<VariantValues>
        name="variant"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={save}
        initialValues={{ sku: variant.sku, barcode: variant.barcode ?? undefined, sellingPrice: variant.sellingPrice, costPrice: variant.costPrice ?? null, reorderLevel: variant.reorderLevel }}
      >
        <Form.Item name="sku" label={t('products.sku')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={40} className="code-input" />
        </Form.Item>
        <Form.Item label={t('products.barcode')} extra={t('products.barcodeHelp')}>
          <Space.Compact style={{ width: '100%' }}>
            <Form.Item name="barcode" noStyle>
              <Input maxLength={32} placeholder={t('products.scanOrType')} />
            </Form.Item>
            <Button onClick={() => void makeBarcode()}>{t('products.makeBarcode')}</Button>
          </Space.Compact>
        </Form.Item>
        <Space align="start" wrap>
          <Form.Item name="sellingPrice" label={t('products.ownPrice')} extra={t('products.ownPriceHelp')} rules={[decimalRule(messages, { optional: true, min: 0 })]}>
            <MoneyInput style={{ width: 160 }} />
          </Form.Item>
          <Form.Item name="costPrice" label={t('products.ownCost')} rules={[decimalRule(messages, { optional: true, min: 0 })]}>
            <MoneyInput style={{ width: 160 }} />
          </Form.Item>
          <Form.Item name="reorderLevel" label={t('products.reorderLevel')} extra={t('products.reorderHelp')}>
            <InputNumber min={0} max={100000} precision={0} style={{ width: 120 }} />
          </Form.Item>
        </Space>
      </Form>
    </Modal>
  );
}

function AddVariantsDialog({ product, onClose }: { product: ProductDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<ProductValues>();
  const { busy, run } = useAction();
  const scales = useSizeScales();
  const colours = useList('colours');
  const fixedSizes = [...new Set(product.variants.map((v) => v.sizeId).filter((v): v is number => v !== null))];
  const fixedColours = [...new Set(product.variants.map((v) => v.colourId).filter((v): v is number => v !== null))];
  const save = (values: ProductValues) =>
    run(
      async () => {
        if (values.sizeScaleId !== product.sizeScaleId) {
          const current = await api.get<ProductDetail>(`/products/${product.id}`);
          await api.put(`/products/${product.id}`, { ...current, costPrice: current.costPrice ?? 0, sizeScaleId: values.sizeScaleId });
        }
        await api.post(`/products/${product.id}/variants`, { sizeIds: values.sizeIds, colourIds: values.colourIds });
      },
      { form, success: t('common.saved'), invalidate: KEYS, onDone: onClose },
    );
  return (
    <Modal open width={640} title={t('products.addVariants')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.add')} confirmLoading={busy}>
      <Typography.Paragraph type="secondary">{t('products.addVariantsHelp')}</Typography.Paragraph>
      <Form<ProductValues> name="addVariants" form={form} layout="vertical" onFinish={save} initialValues={{ sizeScaleId: product.sizeScaleId, sizeIds: fixedSizes, colourIds: fixedColours }}>
        <SizeColourPicker scales={scales.data ?? []} colours={colours.data ?? []} fixedSizes={fixedSizes} fixedColours={fixedColours} />
      </Form>
    </Modal>
  );
}

function PhotosCard({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const { run } = useAction();
  const photos = product.photos;
  return (
    <Card title={t('products.photos')} extra={<PhotoButtons disabled={photos.length >= 10} onPhoto={(photo) => run(() => api.post(`/products/${product.id}/photos`, photo), { invalidate: KEYS })} />}>
      {photos.length === 0 ? (
        <Typography.Text type="secondary">{t('products.noPhotos')}</Typography.Text>
      ) : (
        <Image.PreviewGroup>
          <Space wrap size="middle">
            {photos.map((photo, index) => (
              <div key={photo.id} className="photo-tile">
                <Image src={photo.thumbUrl} preview={{ src: photo.url }} width={140} height={140} style={{ objectFit: 'cover' }} />
                <Space size={4} className="photo-actions">
                  {index === 0 ? (
                    <Tag color="gold">{t('photos.main')}</Tag>
                  ) : (
                    <Button
                      size="small"
                      icon={<StarOutlined />}
                      onClick={() => void run(() => api.put(`/products/${product.id}/photos/order`, { ids: [photo.id, ...photos.filter((p) => p.id !== photo.id).map((p) => p.id)] }), { invalidate: KEYS })}
                    >
                      {t('photos.makeMain')}
                    </Button>
                  )}
                  <Popconfirm title={t('photos.removeConfirm')} onConfirm={() => run(() => api.delete(`/product-photos/${photo.id}`), { invalidate: KEYS })}>
                    <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} />
                  </Popconfirm>
                </Space>
              </div>
            ))}
          </Space>
        </Image.PreviewGroup>
      )}
    </Card>
  );
}

/** What the consignor gets for a consigned product, and its lowest price, as last agreed (FR-N1, FR-N8). */
function ConsignmentTermsCard({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const { busy, run } = useAction();
  const [form] = Form.useForm<{ rule: PayoutValue; minPrice: number | null }>();
  const terms = product.consignment;
  const save = (values: { rule: PayoutValue; minPrice: number | null }) =>
    run(() => api.put(`/products/${product.id}/consignment-terms`, { rule: values.rule, minPrice: values.minPrice }), { form, success: t('common.saved'), invalidate: [['products'], ['consignment']] });
  return (
    <Card
      title={t('consignment.termsTitle', { name: product.ownerName })}
      extra={
        <Button type="primary" loading={busy} onClick={() => form.submit()}>
          {t('common.save')}
        </Button>
      }
    >
      <Typography.Paragraph type="secondary">{t('consignment.termsHelp')}</Typography.Paragraph>
      <Form
        key={product.id}
        name="consignmentTerms"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={save}
        initialValues={{ rule: terms?.rule ?? { kind: 'consignor_percent', value: null }, minPrice: terms?.minPrice ?? null }}
      >
        <Space align="start" wrap>
          <Form.Item
            name="rule"
            label={t('consignment.rule')}
            rules={[{ validator: async (_rule, value: PayoutValue | undefined) => (isPayoutRule(value) ? undefined : Promise.reject(new Error(t('common.required')))) }]}
          >
            <PayoutRuleInput />
          </Form.Item>
          <Form.Item name="minPrice" label={t('consignment.minPrice')} rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { optional: true, min: 0 })]}>
            <MoneyInput style={{ width: 160 }} placeholder={t('consignment.noMinimum')} />
          </Form.Item>
        </Space>
      </Form>
    </Card>
  );
}

interface EshopValues {
  listings: Record<string, { listed: boolean; price: number | null }>;
  rules: Record<string, CommissionValue | undefined>;
}

/**
 * The product on each e-shop: whether it is listed there (advertised; the goods stay in the store), its price there,
 * and the commission the e-shop takes on it (FR-E2).
 */
function EshopsCard({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const money = useMoney();
  const commissionText = useCommissionText();
  const [form] = Form.useForm<EshopValues>();
  const { busy, run } = useAction();
  const listings = useQuery({ queryKey: ['products', product.id, 'listings'], queryFn: () => api.get<ProductListing[]>(`/products/${product.id}/listings`) });
  const preview = useQuery({
    queryKey: ['products', product.id, 'commission-preview'],
    queryFn: () => api.get<ProductCommissionPreview[]>(`/products/${product.id}/commission-preview`),
  });
  const rows = listings.data ?? [];
  if (listings.isSuccess && rows.length === 0) return null;
  const initial: EshopValues = { listings: {}, rules: {} };
  for (const row of rows) {
    initial.listings[String(row.eshopId)] = { listed: row.listed, price: row.price };
    const own = product.commissions?.find((rule) => rule.eshopId === row.eshopId);
    initial.rules[String(row.eshopId)] = own ? own.rule : { kind: 'percent', value: null };
  }
  const save = (values: EshopValues) =>
    void run(
      async () => {
        // Each listing that changed, then the commissions: each is a change of its own.
        for (const row of rows) {
          const next = values.listings[String(row.eshopId)];
          if (next && (next.listed !== row.listed || (next.price ?? null) !== row.price)) {
            await api.put(`/products/${product.id}/listings/${row.eshopId}`, { listed: next.listed, price: next.price ?? null });
          }
        }
        const rules = Object.entries(values.rules)
          .filter(([, rule]) => rule && rule.value !== null)
          .map(([eshopId, rule]) => ({ eshopId: Number(eshopId), rule }));
        const key = (list: Array<{ eshopId: number; rule: { kind: string; value: number | null } }>) =>
          JSON.stringify(list.map((item) => [item.eshopId, item.rule.kind, item.rule.value]).sort());
        if (key(rules as Array<{ eshopId: number; rule: CommissionValue }>) !== key(product.commissions ?? [])) await api.put(`/products/${product.id}/commissions`, { rules });
      },
      { form, success: t('products.listingSaved'), invalidate: [...KEYS, ['eshops']] },
    );
  const messages = { required: t('common.required'), invalid: t('common.percentInvalid') };
  return (
    <Card
      title={t('products.listings')}
      loading={listings.isLoading}
      extra={
        <Button type="primary" loading={busy} onClick={() => form.submit()}>
          {t('common.save')}
        </Button>
      }
    >
      <Typography.Paragraph type="secondary">
        {t('products.listingsHelp')} {t('products.commissionsHelp')}
      </Typography.Paragraph>
      <Form<EshopValues> name="productEshops" form={form} onFinish={save} initialValues={initial} key={JSON.stringify([rows, product.commissions])}>
        <Table<ProductListing>
          size="small"
          rowKey="eshopId"
          pagination={false}
          dataSource={rows}
          scroll={{ x: true }}
          columns={[
            {
              title: t('eshops.name'),
              render: (_value, row) => (
                <Space direction="vertical" size={0}>
                  <Link to={`/eshop-goods/${row.eshopId}`}>{row.eshopName}</Link>
                  {row.listed && row.listedAt && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {t('products.listedSince', { date: dayjs(row.listedAt).format('YYYY-MM-DD') })}
                    </Typography.Text>
                  )}
                </Space>
              ),
            },
            {
              title: t('products.listedOn'),
              render: (_value, row) => (
                <Form.Item name={['listings', String(row.eshopId), 'listed']} valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Checkbox aria-label={`${t('products.listedOn')} ${row.eshopName}`} disabled={!row.active && !row.listed} />
                </Form.Item>
              ),
            },
            {
              title: t('products.eshopPrice'),
              render: (_value, row) => (
                <Form.Item name={['listings', String(row.eshopId), 'price']} rules={[decimalRule({ required: t('common.required'), invalid: t('common.amountInvalid') }, { optional: true, min: 0 })]} style={{ marginBottom: 0 }}>
                  <MoneyInput placeholder={money(product.sellingPrice)} style={{ width: 140 }} aria-label={`${t('products.eshopPrice')} ${row.eshopName}`} />
                </Form.Item>
              ),
            },
            {
              title: t('products.commissionNow'),
              render: (_value, row) => {
                const now = preview.data?.find((item) => item.eshopId === row.eshopId);
                return now ? (
                  <Space>
                    {commissionText(now.rule, money)}
                    <Tag>{t(`commission.sources.${now.source}`)}</Tag>
                  </Space>
                ) : null;
              },
            },
            {
              title: t('products.commissionOwn'),
              render: (_value, row) => (
                <Form.Item name={['rules', String(row.eshopId)]} rules={[commissionRule(messages, true)]} style={{ marginBottom: 0 }}>
                  <CommissionInput />
                </Form.Item>
              ),
            },
          ]}
        />
      </Form>
    </Card>
  );
}

/** On hand for sale, with what is in the Damaged location beside it. */
function OnHand({ variant }: { variant: VariantDetail }) {
  const { t } = useTranslation();
  const low = variant.reorderLevel !== null && variant.onHand <= variant.reorderLevel;
  return (
    <Space size={4}>
      <Typography.Text strong type={low ? 'danger' : undefined}>
        {variant.onHand}
      </Typography.Text>
      {variant.damaged > 0 && <Tag color="orange">{t('products.damagedCount', { count: variant.damaged })}</Tag>}
    </Space>
  );
}

/** The latest stock movements of the product's variants (FR-G4). */
function MovementsCard({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const money = useMoney();
  const movements = useQuery({
    queryKey: ['stock', 'movements', 'product', product.id],
    queryFn: () => api.get<MovementListResponse>(`/stock/movements?productId=${product.id}&pageSize=20`),
  });
  return (
    <Card title={t('products.movements')}>
      <Table<MovementRow>
        size="small"
        rowKey="id"
        loading={movements.isLoading}
        dataSource={movements.data?.movements}
        pagination={false}
        locale={{ emptyText: t('products.noMovements') }}
        columns={[
          { title: t('products.when'), dataIndex: 'date' },
          { title: t('products.movement'), render: (_value, row) => movementName(t, row) },
          { title: t('products.sku'), dataIndex: 'sku' },
          { title: t('opening.location'), dataIndex: 'locationName' },
          { title: t('purchases.quantity'), align: 'right', render: (_value, row) => (row.quantity > 0 ? `+${row.quantity}` : row.quantity) },
          { title: t('stock.value'), align: 'right', render: (_value, row) => money(row.value) },
          { title: t('products.who'), render: (_value, row) => row.username ?? '—' },
        ]}
      />
    </Card>
  );
}

/** "Purchase · P-2026-000012". */
function movementName(t: (key: string, options?: Record<string, unknown>) => string, row: MovementRow): string {
  const kind = t(`movementKinds.${row.kind}`, { defaultValue: row.kind });
  return row.docNumber ? `${kind} · ${row.docNumber}` : kind;
}

function PriceHistoryCard({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const money = useMoney();
  const history = useQuery({ queryKey: ['products', product.id, 'price-history'], queryFn: () => api.get<PriceChange[]>(`/products/${product.id}/price-history`) });
  return (
    <Card title={t('products.priceHistory')}>
      <Table<PriceChange>
        size="small"
        rowKey={(row) => `${row.at}-${row.variantSku ?? ''}-${row.eshopName ?? ''}`}
        loading={history.isLoading}
        dataSource={history.data}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
        columns={[
          { title: t('products.when'), render: (_value, row) => dayjs(row.at).format('YYYY-MM-DD HH:mm') },
          { title: t('products.who'), render: (_value, row) => row.username ?? '—' },
          { title: t('products.variant'), render: (_value, row) => (row.eshopName ? <Tag color="blue">{t('products.priceOn', { name: row.eshopName })}</Tag> : (row.variantSku ?? t('products.wholeProduct'))) },
          { title: t('products.cost'), align: 'right', render: (_value, row) => (row.costPrice === null ? '—' : money(row.costPrice)) },
          { title: t('products.sellingPrice'), align: 'right', render: (_value, row) => (row.sellingPrice === null ? (row.eshopName ? t('eshopGoods.samePrice') : '—') : money(row.sellingPrice)) },
          { title: t('products.compareAt'), align: 'right', render: (_value, row) => (row.compareAtPrice === null ? '—' : money(row.compareAtPrice)) },
        ]}
      />
    </Card>
  );
}

// ---- What the clerk sees ----

function ProductView({ product }: { product: ProductDetail }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <Space direction="vertical" size="large" style={{ width: '100%', maxWidth: 1000 }}>
      <Card>
        <Row gutter={24}>
          <Col xs={24} md={8}>
            {product.photos.length ? (
              <Image.PreviewGroup items={product.photos.map((photo) => photo.url)}>
                <Image src={product.photos[0]!.thumbUrl} preview={{ src: product.photos[0]!.url }} width="100%" style={{ maxWidth: 280 }} />
              </Image.PreviewGroup>
            ) : (
              <Empty description={t('products.noPhotos')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Col>
          <Col xs={24} md={16}>
            <Descriptions
              column={1}
              items={[
                { key: 'price', label: t('products.price'), children: <Price price={product.sellingPrice} compareAt={product.compareAtPrice} /> },
                { key: 'category', label: t('products.category'), children: product.categoryName ?? '—' },
                { key: 'brand', label: t('products.brand'), children: product.brandName ?? '—' },
                ...(product.ownerName ? [{ key: 'owner', label: t('products.owner'), children: <Tag color="purple">{t('products.consignedBy', { name: product.ownerName })}</Tag> }] : []),
                ...(product.material ? [{ key: 'material', label: t('products.material'), children: product.material }] : []),
                ...(product.season ? [{ key: 'season', label: t('products.season'), children: product.season }] : []),
                ...(product.notes ? [{ key: 'notes', label: t('products.notes'), children: product.notes }] : []),
              ]}
            />
          </Col>
        </Row>
      </Card>
      <Card title={t('products.variantsTitle', { count: product.variants.length })}>
        <Table<VariantDetail>
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={product.variants.filter((variant) => variant.active)}
          columns={[
            { title: t('products.variant'), render: (_value, variant) => <Space>{variant.colourHex && <span className="swatch" style={{ background: variant.colourHex }} />}{variantName(variant, t)}</Space> },
            { title: t('products.sku'), dataIndex: 'sku' },
            { title: t('products.barcode'), render: (_value, variant) => variant.barcode ?? '—' },
            { title: t('products.onHand'), align: 'right', render: (_value, variant) => <OnHand variant={variant} /> },
            { title: t('products.price'), align: 'right', render: (_value, variant) => money(variant.price) },
          ]}
        />
      </Card>
    </Space>
  );
}
