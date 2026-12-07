/**
 * Each user's language and appearance: antd's theme and texts, the stylesheet's colours (as CSS variables), the
 * screen texts and the dates. Signed in, the account's choice applies (once it has made one); otherwise this
 * browser's last choice. Paper is always printed in the light theme.
 */
import { App as AntApp, ConfigProvider, theme as antdTheme, type ThemeConfig } from 'antd';
import type { Locale } from 'antd/es/locale';
import enGB from 'antd/locale/en_GB';
import ruRU from 'antd/locale/ru_RU';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/ru';
import 'dayjs/locale/zh-cn';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Accent, Language, Preferences } from '@sm/shared';
import { api, refreshStatus, useStatus } from './api';
import i18n from './i18n';
import { rememberPreferences, storedPreferences } from './preferencesStore';

/** Each language's name in itself, as language pickers show them. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', zh: '中文（简体）', ru: 'Русский' };
const ANTD_LOCALES: Record<Language, Locale> = { en: enGB, zh: zhCN, ru: ruRU };
const DAYJS_LOCALES: Record<Language, string> = { en: 'en', zh: 'zh-cn', ru: 'ru' };
const HTML_LANGS: Record<Language, string> = { en: 'en-GB', zh: 'zh-CN', ru: 'ru' };

export const ACCENT_COLOURS: Record<Accent, string> = {
  blue: '#3b5bdb',
  green: '#2b8a3e',
  teal: '#0b7285',
  purple: '#6741d9',
  pink: '#a61e4d',
  red: '#c92a2a',
  orange: '#d9480f',
  graphite: '#495057',
};
const RADII: Record<Preferences['corners'], number> = { standard: 6, rounded: 12, square: 2 };

interface PreferencesApi {
  preferences: Preferences;
  /** Saves a change: for the account when signed in, else for this browser. */
  change(next: Partial<Preferences>): Promise<void>;
}

const PreferencesContext = createContext<PreferencesApi | null>(null);

export function usePreferences(): PreferencesApi {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error('usePreferences outside PreferencesProvider');
  return value;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const status = useStatus().data;
  const session = status?.session ?? null;
  const [local, setLocal] = useState(storedPreferences);
  const [saving, setSaving] = useState<Preferences | null>(null);
  const preferences = saving ?? session?.user.preferences ?? local;

  // The browser remembers what was last shown, for the sign-in page.
  const remembered = JSON.stringify(preferences);
  useEffect(() => {
    setLocal(preferences);
    rememberPreferences(preferences);
  }, [remembered]);

  const systemDark = useSystemDark();
  const printing = usePrinting();
  const dark = !printing && (preferences.theme === 'dark' || (preferences.theme === 'system' && systemDark));

  const { language, accent, density, textSize, corners } = preferences;
  // Dates are formatted during rendering, so their language is set before it.
  if (dayjs.locale() !== DAYJS_LOCALES[language]) dayjs.locale(DAYJS_LOCALES[language]);
  useLayoutEffect(() => {
    if (i18n.language !== language) void i18n.changeLanguage(language);
    document.documentElement.lang = HTML_LANGS[language];
  }, [language]);
  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }, [dark]);

  const theme = useMemo<ThemeConfig>(
    () => ({
      algorithm: [dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm, ...(density === 'compact' ? [antdTheme.compactAlgorithm] : [])],
      token: { colorPrimary: ACCENT_COLOURS[accent], borderRadius: RADII[corners], fontSize: textSize === 'large' ? 16 : 14 },
    }),
    [dark, accent, density, textSize, corners],
  );

  const value: PreferencesApi = useMemo(
    () => ({
      preferences,
      async change(next) {
        const wanted = { ...preferences, ...next };
        if (!session) {
          setLocal(wanted);
          return;
        }
        setSaving(wanted);
        try {
          await api.put('/me/preferences', wanted);
          await refreshStatus();
        } finally {
          setSaving(null);
        }
      },
    }),
    [remembered, session?.user.id],
  );

  return (
    <PreferencesContext.Provider value={value}>
      <ConfigProvider locale={ANTD_LOCALES[language]} theme={theme}>
        <ThemeVariables />
        <AntApp>{children}</AntApp>
      </ConfigProvider>
    </PreferencesContext.Provider>
  );
}

/** Copies the theme's colours into CSS variables for styles.css. */
function ThemeVariables() {
  const { token } = antdTheme.useToken();
  useLayoutEffect(() => {
    const variables: Record<string, string> = {
      '--sm-bg-layout': token.colorBgLayout,
      '--sm-bg-container': token.colorBgContainer,
      '--sm-border': token.colorBorder,
      '--sm-border-secondary': token.colorBorderSecondary,
      '--sm-text': token.colorText,
      '--sm-text-secondary': token.colorTextSecondary,
      '--sm-text-tertiary': token.colorTextTertiary,
      '--sm-text-quaternary': token.colorTextQuaternary,
      '--sm-fill': token.colorFillTertiary,
      '--sm-primary': token.colorPrimary,
      '--sm-error': token.colorError,
      '--sm-error-bg': token.colorErrorBg,
      '--sm-error-border': token.colorErrorBorder,
      '--sm-success': token.colorSuccess,
      '--sm-warning': token.colorWarning,
      '--sm-radius': `${token.borderRadius}px`,
    };
    const style = document.documentElement.style;
    for (const [name, value] of Object.entries(variables)) style.setProperty(name, value);
  }, [token]);
  return null;
}

const darkQuery = () => (typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/** Whether Windows is set to dark, following it when it changes. */
function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => darkQuery()?.matches ?? false);
  useEffect(() => {
    const query = darkQuery();
    if (!query) return undefined;
    const update = () => setDark(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return dark;
}

/** True while the browser prints, so the page is drawn light (dark backgrounds aren't printed, light text would be). */
function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // The print is laid out as soon as beforeprint returns, so the light theme must be drawn by then.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}
