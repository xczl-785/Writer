import { MESSAGES, type AppLocale } from './messages';

const DEFAULT_LOCALE: AppLocale = 'zh-CN';

export type LocalePreference = 'system' | 'zh-CN' | 'en-US';

export interface LocalePreferenceAdapter {
  get: () => LocalePreference;
  set: (preference: LocalePreference) => void;
}

let preferenceAdapter: LocalePreferenceAdapter | null = null;
let currentLocale: AppLocale = DEFAULT_LOCALE;
let localePreference: LocalePreference = 'system';

export const configureLocalePreferenceAdapter = (
  adapter: LocalePreferenceAdapter | null,
): void => {
  preferenceAdapter = adapter;
};

const normalizeLocale = (value: string | null | undefined): AppLocale => {
  if (!value) return DEFAULT_LOCALE;
  const lower = value.toLowerCase();
  if (lower.startsWith('zh')) return 'zh-CN';
  return 'en-US';
};

const detectSystemLocale = (): AppLocale => {
  if (typeof navigator === 'undefined') {
    return DEFAULT_LOCALE;
  }
  return normalizeLocale(navigator.language);
};

const applyLocalePreference = (preference: LocalePreference): AppLocale => {
  return preference === 'system' ? detectSystemLocale() : preference;
};

export const initLocale = (): AppLocale => {
  localePreference = preferenceAdapter?.get() ?? localePreference;
  currentLocale = applyLocalePreference(localePreference);
  return currentLocale;
};

export const setLocale = (locale: AppLocale): void => {
  localePreference = locale;
  currentLocale = locale;
  preferenceAdapter?.set(localePreference);
};

export const getLocale = (): AppLocale => currentLocale;

export const setLocalePreference = (preference: LocalePreference): void => {
  preferenceAdapter?.set(preference);
  localePreference = preferenceAdapter?.get() ?? preference;
  currentLocale = applyLocalePreference(localePreference);
};

export const getLocalePreference = (): LocalePreference => localePreference;

export const t = (key: string): string =>
  MESSAGES[currentLocale][key] ?? MESSAGES['en-US'][key] ?? key;
