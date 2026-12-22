import { CORE } from './i18n-core.js';
import { MORE } from './i18n-more.js';

export const LANGUAGES = [
  { code: 'en', native: 'English', label: 'English', dir: 'ltr' },
  { code: 'ar', native: 'العربية', label: 'Arabic', dir: 'rtl' },
  { code: 'hi', native: 'हिन्दी', label: 'Hindi', dir: 'ltr' },
  { code: 'ur', native: 'اردو', label: 'Urdu', dir: 'rtl' },
  { code: 'es', native: 'Español', label: 'Spanish', dir: 'ltr' },
  { code: 'fr', native: 'Français', label: 'French', dir: 'ltr' },
  { code: 'zh', native: '中文', label: 'Chinese', dir: 'ltr' },
  { code: 'ja', native: '日本語', label: 'Japanese', dir: 'ltr' },
];

export const LANG_CODES = LANGUAGES.map((l) => l.code);
const LANG_INDEX = Object.fromEntries(LANG_CODES.map((code, index) => [code, index]));
export const RTL_LANGS = new Set(['ar', 'ur']);
const TABLE = { ...CORE, ...MORE };

export function translate(lang, key, params = {}) {
  const pluralKey = params && Number(params.n) === 1 ? `${key}_one` : null;
  const row = (pluralKey && TABLE[pluralKey]) || TABLE[key];
  let value = row ? row[LANG_INDEX[lang] ?? 0] : undefined;
  if (value == null) value = row ? row[0] : key;
  return String(value).replace(/\{(\w+)\}/g, (_, name) => (params[name] == null ? `{${name}}` : String(params[name])));
}

const ERROR_KEYS = {
  invalid_credentials: 'err_credentials',
  email_taken: 'err_email_taken',
  weak_password: 'err_weak_password',
  invalid_input: 'err_invalid_input',
  invalid_whatsapp: 'err_whatsapp',
  unauthorized: 'err_unauthorized',
  forbidden: 'err_forbidden',
  rate_limited: 'err_rate_limited',
  quota_jobs: 'err_quota_jobs',
  quota_applications: 'err_quota_applications',
  already_applied: 'err_already_applied',
  employer_only: 'err_employer_only',
  seeker_only: 'err_seeker_only',
};

export function errorText(lang, data) {
  if (!data) return translate(lang, 'err_generic');
  const code = data.error || '';
  if (code === 'network_error') return translate(lang, 'err_network');
  if (code === 'server_error') return translate(lang, 'err_generic');
  const key = ERROR_KEYS[code] || (code.startsWith('invalid_') ? 'err_invalid_input' : 'err_generic');
  return translate(lang, key);
}

export function missingKeys() {
  const missing = {};
  for (const key of Object.keys(TABLE)) {
    for (const code of LANG_CODES) {
      if (TABLE[key][LANG_INDEX[code]] == null) (missing[code] ||= []).push(key);
    }
  }
  return missing;
}
