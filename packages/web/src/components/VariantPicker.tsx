/**
 * Finds an item by typing part of its code, title or SKU, or by scanning its barcode (NFR-6). A USB scanner types
 * the barcode and presses Enter, so an exact barcode or SKU followed by Enter is picked at once.
 */
import { AutoComplete, Input, Space, Tag, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VariantHit } from '@sm/shared';
import { api } from '../api';
import { variantLabel } from '../data';
import { useNotify } from '../notify';

interface VariantPickerProps {
  onPick: (hit: VariantHit) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Leave out consigned items, as on a purchase. */
  ownOnly?: boolean;
  /** Only this consignor's goods, as on a consignment receipt. */
  ownerId?: number;
  style?: React.CSSProperties;
}

function isExact(hit: VariantHit, text: string): boolean {
  const value = text.trim().toUpperCase();
  return hit.barcode?.toUpperCase() === value || hit.sku.toUpperCase() === value;
}

export function VariantPicker({ onPick, placeholder, autoFocus, ownOnly, ownerId, style }: VariantPickerProps) {
  const { t } = useTranslation();
  const notify = useNotify();
  const [text, setText] = useState('');
  const [hits, setHits] = useState<VariantHit[]>([]);
  const latest = useRef(0);
  /** Counts picks, so a lookup started before a pick doesn't pick again when it returns. */
  const picks = useRef(0);
  const allowed = (hit: VariantHit) => (ownOnly ? !hit.consigned : ownerId === undefined || hit.consignorId === ownerId);

  useEffect(() => {
    const query = text.trim();
    if (!query) {
      setHits([]);
      return undefined;
    }
    const call = ++latest.current;
    const timer = setTimeout(() => {
      api
        .get<VariantHit[]>(`/variants/search?q=${encodeURIComponent(query)}&limit=30`)
        .then((found) => {
          if (call === latest.current) setHits(found.filter(allowed));
        })
        .catch(() => undefined);
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, ownOnly, ownerId]);

  function pick(hit: VariantHit) {
    picks.current += 1;
    if (ownOnly && hit.consigned) {
      notify.error(t('picker.consigned'));
      return;
    }
    if (!allowed(hit)) {
      notify.error(t('picker.notTheirs'));
      return;
    }
    onPick(hit);
    setText('');
    setHits([]);
  }

  /** Enter after a scan: look the code up now rather than wait for the list. */
  async function enter() {
    const query = text.trim();
    if (!query) return;
    const before = picks.current;
    const found = await api.get<VariantHit[]>(`/variants/search?q=${encodeURIComponent(query)}&limit=5`).catch(() => []);
    // Enter may also have chosen a highlighted suggestion meanwhile: then that was the pick.
    if (picks.current !== before) return;
    const exact = found.filter((hit) => isExact(hit, query));
    if (exact.length === 1) pick(exact[0]!);
    else if (found.length === 0) notify.error(t('picker.notFound', { text: query }));
  }

  return (
    <AutoComplete
      value={text}
      style={style ?? { width: '100%', maxWidth: 520 }}
      options={hits.map((hit) => ({
        value: String(hit.variantId),
        label: (
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <span>
              <Typography.Text strong>{hit.sku}</Typography.Text> {variantLabel(hit)}
              {hit.consigned && (
                <Tag color="purple" style={{ marginLeft: 6 }}>
                  {t('picker.consignedTag')}
                </Tag>
              )}
            </span>
            <Typography.Text type="secondary">{t('picker.onHand', { count: hit.onHand })}</Typography.Text>
          </Space>
        ),
      }))}
      onSelect={(value: string) => {
        const hit = hits.find((item) => String(item.variantId) === value);
        if (hit) pick(hit);
      }}
      onChange={(value: string) => setText(value)}
    >
      <Input.Search
        autoFocus={autoFocus}
        allowClear
        placeholder={placeholder ?? t('picker.placeholder')}
        aria-label={placeholder ?? t('picker.placeholder')}
        // Called on Enter as well as on the button, so a scanner's Enter comes here once.
        onSearch={() => void enter()}
      />
    </AutoComplete>
  );
}
