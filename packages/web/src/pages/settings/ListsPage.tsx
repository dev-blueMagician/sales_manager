/** The lists of section 12: categories, brands, size scales, colours, reasons and expense categories. */
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Card, ColorPicker, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CategoryItem, ListItem, SimpleList, SizeScale } from '@sm/shared';
import { api } from '../../api';
import { OrderButtons, PageHeader } from '../../components/PageHeader';
import { useCategories, useList, useSizeScales } from '../../data';
import { useAction } from '../../notify';

const TABS: Array<SimpleList | 'categories' | 'size-scales'> = [
  'categories',
  'brands',
  'size-scales',
  'colours',
  'return-reasons',
  'damage-reasons',
  'expense-categories',
];

export function ListsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('lists.title')}>{t('lists.intro')}</PageHeader>
      <Tabs
        destroyInactiveTabPane
        items={TABS.map((tab) => ({
          key: tab,
          label: t(`lists.${tab}`),
          children: tab === 'categories' ? <CategoriesEditor /> : tab === 'size-scales' ? <SizeScalesEditor /> : <SimpleListEditor list={tab} />,
        }))}
      />
    </>
  );
}

// ---- Brands, colours, reasons, expense categories ----

function Swatch({ hex }: { hex: string | null | undefined }) {
  return <span className="swatch" style={{ background: hex ?? 'linear-gradient(135deg, #f87171, #facc15, #34d399, #60a5fa)' }} />;
}

function SimpleListEditor({ list }: { list: SimpleList }) {
  const { t } = useTranslation();
  const items = useList(list);
  const { busy, run } = useAction();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<ListItem | null>(null);
  const keys = [['lists', list]];
  const data = items.data ?? [];
  const isColours = list === 'colours';

  const add = async () => {
    if (!name.trim()) return;
    if (await run(() => api.post(`/lists/${list}`, { name }), { invalidate: keys })) setName('');
  };

  return (
    <Card>
      <Space.Compact style={{ maxWidth: 420, width: '100%', marginBottom: 16 }}>
        <Input
          value={name}
          maxLength={40}
          placeholder={t('lists.newItem')}
          aria-label={t('lists.newItem')}
          onChange={(event) => setName(event.target.value)}
          onPressEnter={() => void add()}
        />
        <Button type="primary" icon={<PlusOutlined />} loading={busy} onClick={() => void add()}>
          {t('common.add')}
        </Button>
      </Space.Compact>
      <Table<ListItem>
        rowKey="id"
        size="small"
        loading={items.isLoading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: '', width: 80, render: (_value, item) => <OrderButtons items={data} item={item} onMove={(ids) => void run(() => api.put(`/lists/${list}/order`, { ids }), { invalidate: keys })} /> },
          {
            title: t('lists.name'),
            render: (_value, item) => (
              <Space>
                {isColours && <Swatch hex={item.hex} />}
                {item.name}
              </Space>
            ),
          },
          ...(isColours ? [{ title: t('lists.code'), dataIndex: 'code', render: (code: string) => <Tag>{code}</Tag> }] : []),
          {
            title: t('common.active'),
            width: 90,
            render: (_value, item) => (
              <Switch size="small" checked={item.active} aria-label={t('common.active')} onChange={(active) => void run(() => api.patch(`/lists/${list}/${item.id}`, { active }), { invalidate: keys })} />
            ),
          },
          {
            title: '',
            align: 'right',
            render: (_value, item) => (
              <Space>
                <Button size="small" onClick={() => setEditing(item)}>
                  {t('common.edit')}
                </Button>
                <Popconfirm title={t('lists.removeConfirm', { name: item.name })} onConfirm={() => run(() => api.delete(`/lists/${list}/${item.id}`), { invalidate: keys })}>
                  <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
      {editing && <ListItemDialog list={list} item={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function ListItemDialog({ list, item, onClose }: { list: SimpleList; item: ListItem; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ name: string; code?: string; hex?: string | null }>();
  const { busy, run } = useAction();
  const isColours = list === 'colours';
  return (
    <Modal open title={t('lists.editTitle', { name: item.name })} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form
        name="listItem"
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={item}
        onFinish={(values) => run(() => api.patch(`/lists/${list}/${item.id}`, values), { form, invalidate: [['lists', list]], onDone: onClose })}
      >
        <Form.Item name="name" label={t('lists.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={40} autoFocus />
        </Form.Item>
        {isColours && (
          <Space align="start">
            <Form.Item name="code" label={t('lists.code')} extra={t('lists.codeHelp')} rules={[{ required: true, message: t('common.required') }]}>
              <Input maxLength={6} className="code-input" style={{ width: 100 }} />
            </Form.Item>
            <Form.Item name="hex" label={t('lists.swatch')} getValueFromEvent={(colour: { toHexString(): string }) => colour.toHexString()}>
              <ColorPicker disabledAlpha />
            </Form.Item>
          </Space>
        )}
      </Form>
    </Modal>
  );
}

// ---- Categories ----

interface CategoryRow extends CategoryItem {
  children?: CategoryRow[];
}

function CategoriesEditor() {
  const { t } = useTranslation();
  const categories = useCategories();
  const { busy, run } = useAction();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ category: CategoryItem | null; parentId: number | null } | null>(null);
  const all = categories.data ?? [];
  const top = all.filter((category) => category.parentId === null);
  const rows: CategoryRow[] = top.map((parent) => {
    const children = all.filter((child) => child.parentId === parent.id);
    return children.length ? { ...parent, children } : { ...parent };
  });
  const keys = [['categories']];
  const siblings = (category: CategoryItem) => all.filter((other) => other.parentId === category.parentId);

  const add = async () => {
    if (!name.trim()) return;
    if (await run(() => api.post('/categories', { name, parentId: null }), { invalidate: keys })) setName('');
  };

  return (
    <Card>
      <Typography.Paragraph type="secondary">{t('lists.categoriesHelp')}</Typography.Paragraph>
      <Space.Compact style={{ maxWidth: 420, width: '100%', marginBottom: 16 }}>
        <Input value={name} maxLength={40} placeholder={t('lists.newCategory')} aria-label={t('lists.newCategory')} onChange={(event) => setName(event.target.value)} onPressEnter={() => void add()} />
        <Button type="primary" icon={<PlusOutlined />} loading={busy} onClick={() => void add()}>
          {t('common.add')}
        </Button>
      </Space.Compact>
      <Table<CategoryRow>
        rowKey="id"
        size="small"
        loading={categories.isLoading}
        dataSource={rows}
        pagination={false}
        // Two levels are short enough to show open, always.
        expandable={{ expandedRowKeys: rows.filter((row) => row.children).map((row) => row.id), showExpandColumn: false }}
        columns={[
          {
            title: t('lists.name'),
            render: (_value, category) =>
              category.parentId === null ? <Typography.Text strong>{category.name}</Typography.Text> : <span className="sub-item">{category.name}</span>,
          },
          {
            title: '',
            width: 80,
            render: (_value, category) => (
              <OrderButtons items={siblings(category)} item={category} onMove={(ids) => void run(() => api.put('/categories/order', { ids }), { invalidate: keys })} />
            ),
          },
          {
            title: t('common.active'),
            width: 90,
            render: (_value, category) => (
              <Switch size="small" checked={category.active} aria-label={t('common.active')} onChange={(active) => void run(() => api.patch(`/categories/${category.id}`, { active }), { invalidate: keys })} />
            ),
          },
          {
            title: '',
            align: 'right',
            render: (_value, category) => (
              <Space>
                {category.parentId === null && (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => setEditing({ category: null, parentId: category.id })}>
                    {t('lists.addSub')}
                  </Button>
                )}
                <Button size="small" onClick={() => setEditing({ category, parentId: category.parentId })}>
                  {t('common.edit')}
                </Button>
                <Popconfirm title={t('lists.removeConfirm', { name: category.name })} onConfirm={() => run(() => api.delete(`/categories/${category.id}`), { invalidate: keys })}>
                  <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
      {editing && <CategoryDialog {...editing} parents={top} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function CategoryDialog({ category, parentId, parents, onClose }: { category: CategoryItem | null; parentId: number | null; parents: CategoryItem[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ name: string; parentId: number | null }>();
  const { busy, run } = useAction();
  const save = (values: { name: string; parentId: number | null }) =>
    run(() => (category ? api.patch(`/categories/${category.id}`, values) : api.post('/categories', values)), {
      form,
      invalidate: [['categories']],
      onDone: onClose,
    });
  return (
    <Modal open title={category ? t('lists.editTitle', { name: category.name }) : t('lists.addSub')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy}>
      <Form name="category" form={form} layout="vertical" requiredMark={false} initialValues={{ name: category?.name, parentId }} onFinish={save}>
        <Form.Item name="name" label={t('lists.name')} rules={[{ required: true, message: t('common.required') }]}>
          <Input maxLength={40} autoFocus />
        </Form.Item>
        <Form.Item name="parentId" label={t('lists.parent')}>
          <Select
            options={[
              { value: null, label: t('lists.topLevel') },
              ...parents.filter((parent) => parent.id !== category?.id).map((parent) => ({ value: parent.id, label: parent.name })),
            ]}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

// ---- Size scales ----

function SizeScalesEditor() {
  const { t } = useTranslation();
  const scales = useSizeScales();
  const { run } = useAction();
  const [editing, setEditing] = useState<SizeScale | 'new' | null>(null);
  const data = scales.data ?? [];
  return (
    <Card>
      <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 16 }} wrap>
        <Typography.Text type="secondary">{t('lists.sizeScalesHelp')}</Typography.Text>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>
          {t('lists.addScale')}
        </Button>
      </Space>
      <Table<SizeScale>
        rowKey="id"
        size="small"
        loading={scales.isLoading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: '', width: 80, render: (_value, scale) => <OrderButtons items={data} item={scale} onMove={(ids) => void run(() => api.put('/size-scales/order', { ids }), { invalidate: [['size-scales']] })} /> },
          { title: t('lists.name'), render: (_value, scale) => <Space>{scale.name}{!scale.active && <Tag>{t('common.inactive')}</Tag>}</Space> },
          {
            title: t('lists.sizes'),
            render: (_value, scale) => (
              <Space size={[4, 4]} wrap>
                {scale.sizes.map((size) => (
                  <Tag key={size.id} color={size.active ? undefined : 'default'} style={size.active ? undefined : { textDecoration: 'line-through' }}>
                    {size.name}
                  </Tag>
                ))}
              </Space>
            ),
          },
          {
            title: '',
            align: 'right',
            render: (_value, scale) => (
              <Space>
                <Button size="small" onClick={() => setEditing(scale)}>
                  {t('common.edit')}
                </Button>
                <Popconfirm title={t('lists.removeConfirm', { name: scale.name })} onConfirm={() => run(() => api.delete(`/size-scales/${scale.id}`), { invalidate: [['size-scales']] })}>
                  <Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.remove')} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
      {editing && <SizeScaleDialog scale={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

interface ScaleValues {
  name: string;
  active: boolean;
  sizes: Array<{ id?: number; name: string; active: boolean }>;
}

function SizeScaleDialog({ scale, onClose }: { scale: SizeScale | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<ScaleValues>();
  const { busy, run } = useAction();
  const save = (values: ScaleValues) =>
    run(() => (scale ? api.put(`/size-scales/${scale.id}`, values) : api.post('/size-scales', values)), {
      form,
      success: t('common.saved'),
      invalidate: [['size-scales']],
      onDone: onClose,
    });
  return (
    <Modal open title={scale ? t('lists.editTitle', { name: scale.name }) : t('lists.addScale')} onCancel={onClose} onOk={() => form.submit()} okText={t('common.save')} confirmLoading={busy} width={560}>
      <Form<ScaleValues>
        name="sizeScale"
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={save}
        initialValues={scale ? { name: scale.name, active: scale.active, sizes: scale.sizes } : { name: '', active: true, sizes: [{ name: '', active: true }] }}
      >
        <Space align="start">
          <Form.Item name="name" label={t('lists.name')} rules={[{ required: true, message: t('common.required') }]}>
            <Input maxLength={40} autoFocus style={{ width: 260 }} />
          </Form.Item>
          <Form.Item name="active" label={t('common.active')} valuePropName="checked">
            <Switch />
          </Form.Item>
        </Space>
        <Typography.Text strong>{t('lists.sizes')}</Typography.Text>
        <Typography.Paragraph type="secondary">{t('lists.sizesHelp')}</Typography.Paragraph>
        <Form.List name="sizes">
          {(fields, { add, remove, move }) => (
            <>
              {fields.map((field, index) => (
                <Space key={field.key} align="baseline">
                  <Form.Item name={[field.name, 'name']} rules={[{ required: true, message: t('common.required') }]} style={{ marginBottom: 8 }}>
                    <Input maxLength={12} style={{ width: 120 }} aria-label={t('lists.sizeName', { n: index + 1 })} />
                  </Form.Item>
                  <Form.Item name={[field.name, 'active']} valuePropName="checked" style={{ marginBottom: 8 }}>
                    <Switch size="small" checkedChildren={t('common.active')} unCheckedChildren={t('common.inactive')} />
                  </Form.Item>
                  <Button size="small" disabled={index === 0} onClick={() => move(index, index - 1)}>
                    ↑
                  </Button>
                  <Button size="small" disabled={index === fields.length - 1} onClick={() => move(index, index + 1)}>
                    ↓
                  </Button>
                  <Button size="small" danger icon={<DeleteOutlined />} disabled={fields.length === 1} onClick={() => remove(field.name)} aria-label={t('common.remove')} />
                </Space>
              ))}
              <Button icon={<PlusOutlined />} onClick={() => add({ name: '', active: true })}>
                {t('lists.addSize')}
              </Button>
            </>
          )}
        </Form.List>
      </Form>
    </Modal>
  );
}
