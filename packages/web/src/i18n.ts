/**
 * All screen text goes through i18next (NFR-9): English, Simplified Chinese and Russian, one file each in locales/.
 * A text missing from a translation is shown in English. The language is switched by PreferencesProvider.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import ru from './locales/ru.json';
import zh from './locales/zh.json';
import { storedPreferences } from './preferencesStore';

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, zh: { translation: zh }, ru: { translation: ru } },
  // The browser's last language, so the first screen is already in it.
  lng: storedPreferences().language,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
  // i18next 25 prints an advert in the browser console unless told not to.
  showSupportNotice: false,
});

export default i18n;
