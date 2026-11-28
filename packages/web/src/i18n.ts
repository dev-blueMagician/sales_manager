/** All screen text goes through i18next (NFR-9), so another language can be added as a new file in locales/. */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
  // i18next 25 prints an advert in the browser console unless told not to.
  showSupportNotice: false,
});

export default i18n;
