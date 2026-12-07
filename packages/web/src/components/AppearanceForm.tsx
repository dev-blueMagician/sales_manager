import { GlobalOutlined } from '@ant-design/icons';
import { Button, Form, Radio, Select, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { ACCENTS, CORNERS, DEFAULT_PREFERENCES, DENSITIES, LANGUAGES, TEXT_SIZES, THEMES, type Language, type Preferences } from '@sm/shared';
import { useNotify } from '../notify';
import { ACCENT_COLOURS, LANGUAGE_NAMES, usePreferences } from '../preferences';

const languageOptions = LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_NAMES[code] }));

/** The language picker under the cards shown before signing in. */
export function LanguagePicker() {
  const { t } = useTranslation();
  const { preferences, change } = usePreferences();
  return (
    <Select<Language>
      variant="borderless"
      size="small"
      prefix={<GlobalOutlined />}
      value={preferences.language}
      onChange={(language) => void change({ language })}
      options={languageOptions}
      popupMatchSelectWidth={false}
      aria-label={t('appearance.language')}
    />
  );
}

/** An account's language and appearance, saved as soon as each is changed. */
export function AppearanceForm() {
  const { t } = useTranslation();
  const notify = useNotify();
  const { preferences, change } = usePreferences();

  const set = (next: Partial<Preferences>) => {
    change(next).catch((error: unknown) => notify.error(error));
  };

  return (
    <Form name="appearance" layout="vertical" requiredMark={false} style={{ maxWidth: 560 }}>
      <Typography.Paragraph type="secondary">{t('appearance.help')}</Typography.Paragraph>
      <Form.Item label={t('appearance.language')}>
        <Select<Language> value={preferences.language} onChange={(language) => set({ language })} options={languageOptions} style={{ width: 220 }} aria-label={t('appearance.language')} />
      </Form.Item>
      <Form.Item label={t('appearance.theme')}>
        <Radio.Group
          optionType="button"
          value={preferences.theme}
          onChange={(event) => set({ theme: event.target.value as Preferences['theme'] })}
          options={THEMES.map((value) => ({ value, label: t(`appearance.themes.${value}`) }))}
        />
      </Form.Item>
      <Form.Item label={t('appearance.accent')}>
        <Radio.Group
          value={preferences.accent}
          onChange={(event) => set({ accent: event.target.value as Preferences['accent'] })}
          options={ACCENTS.map((value) => ({
            value,
            label: (
              <Space size={6}>
                <span className="swatch" style={{ background: ACCENT_COLOURS[value] }} />
                {t(`appearance.accents.${value}`)}
              </Space>
            ),
          }))}
        />
      </Form.Item>
      <Form.Item label={t('appearance.density')} extra={t('appearance.densityHelp')}>
        <Radio.Group
          optionType="button"
          value={preferences.density}
          onChange={(event) => set({ density: event.target.value as Preferences['density'] })}
          options={DENSITIES.map((value) => ({ value, label: t(`appearance.densities.${value}`) }))}
        />
      </Form.Item>
      <Form.Item label={t('appearance.textSize')}>
        <Radio.Group
          optionType="button"
          value={preferences.textSize}
          onChange={(event) => set({ textSize: event.target.value as Preferences['textSize'] })}
          options={TEXT_SIZES.map((value) => ({ value, label: t(`appearance.textSizes.${value}`) }))}
        />
      </Form.Item>
      <Form.Item label={t('appearance.corners')}>
        <Radio.Group
          optionType="button"
          value={preferences.corners}
          onChange={(event) => set({ corners: event.target.value as Preferences['corners'] })}
          options={CORNERS.map((value) => ({ value, label: t(`appearance.cornerStyles.${value}`) }))}
        />
      </Form.Item>
      <Typography.Paragraph type="secondary">{t('appearance.printed')}</Typography.Paragraph>
      <Button onClick={() => set({ ...DEFAULT_PREFERENCES, language: preferences.language })}>{t('appearance.reset')}</Button>
    </Form>
  );
}
