import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { Button, Space, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** A page's title, with its main actions on the right. */
export function PageHeader({ title, extra, children }: { title: ReactNode; extra?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <Typography.Title level={3} className="page-title">
          {title}
        </Typography.Title>
        {children && <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>{children}</Typography.Paragraph>}
      </div>
      {extra && <Space wrap>{extra}</Space>}
    </div>
  );
}

/** Up and down buttons that move an item within a list; `onMove` gets the new order of ids. */
export function OrderButtons<T extends { id: number }>({ items, item, onMove }: { items: T[]; item: T; onMove: (ids: number[]) => void }) {
  const { t } = useTranslation();
  const index = items.findIndex((other) => other.id === item.id);
  const move = (offset: number) => {
    const ids = items.map((other) => other.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + offset, 0, moved!);
    onMove(ids);
  };
  return (
    <Space.Compact size="small">
      <Button icon={<ArrowUpOutlined />} disabled={index <= 0} onClick={() => move(-1)} aria-label={t('common.moveUp')} />
      <Button icon={<ArrowDownOutlined />} disabled={index < 0 || index >= items.length - 1} onClick={() => move(1)} aria-label={t('common.moveDown')} />
    </Space.Compact>
  );
}
