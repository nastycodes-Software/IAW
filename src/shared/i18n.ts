import { DE } from './locales/de';
import { ES } from './locales/es';
import { FR } from './locales/fr';

/**
 * UI localisation. Strings are written in English in the code and wrapped in
 * t(); the English text is the key into the other languages' dictionaries
 * (gettext style), so a missing translation falls back to readable English.
 * Placeholders use {name}. Text sent to the model is never localised.
 */

export type Locale = 'en' | 'de' | 'fr' | 'es';
export type LanguagePreference = 'auto' | Locale;
export const LOCALES: Locale[] = ['en', 'de', 'fr', 'es'];
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español' };
/** BCP 47 tags for number, date and plural formatting. */
const LOCALE_TAGS: Record<Locale, string> = { en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' };

/** The dictionary of each language, keyed by the English text. */
export const DICTIONARIES: Record<Locale, Record<string, string>> = { en: {}, de: DE, fr: FR, es: ES };

let current: Locale = 'en';

export function resolveLocale(pref: LanguagePreference, uiLanguage = browserLanguage()): Locale {
  if (pref !== 'auto') return pref;
  const base = uiLanguage.toLowerCase().split(/[-_]/)[0] as Locale;
  return LOCALES.includes(base) ? base : 'en';
}

function browserLanguage(): string {
  try {
    return globalThis.chrome?.i18n?.getUILanguage?.() ?? globalThis.navigator?.language ?? 'en';
  } catch {
    return 'en';
  }
}

export function setLocale(locale: Locale) {
  current = locale;
}

export const getLocale = () => current;

/** Marks a string for translation without translating it (for constants evaluated before the locale is known). Translate it with t() where it is shown. */
export const msg = <T extends string>(text: T): T => text;

export type Params = Record<string, string | number>;

const format = (text: string, params?: Params) =>
  params ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? typeof params[k] === 'number' ? formatNumber(params[k]) : String(params[k]) : m)) : text;

/** Translates an English UI string. */
export function t(text: string, params?: Params): string {
  return format(DICTIONARIES[current][text] ?? text, params);
}

const pluralRules = new Map<Locale, Intl.PluralRules>();

/** Translates a count-dependent string: `one` where the language uses its singular form (1; in French also 0), else `other`. {n} is the count. */
export function tn(n: number, one: string, other: string, params?: Params): string {
  let rules = pluralRules.get(current);
  if (!rules) pluralRules.set(current, (rules = new Intl.PluralRules(LOCALE_TAGS[current])));
  return t(rules.select(n) === 'one' ? one : other, { n, ...params });
}

/** Role words in element descriptions such as `button "Send"`, translated for display. */
const ROLE_WORDS: Record<string, string> = {
  button: msg('button'),
  link: msg('link'),
  textbox: msg('textbox'),
  searchbox: msg('searchbox'),
  checkbox: msg('checkbox'),
  radio: msg('radio button'),
  switch: msg('switch'),
  combobox: msg('combobox'),
  listbox: msg('listbox'),
  option: msg('option'),
  menuitem: msg('menu item'),
  tab: msg('tab'),
  slider: msg('slider'),
  spinbutton: msg('number field'),
  img: msg('image'),
  heading: msg('heading'),
  iframe: msg('iframe'),
  dialog: msg('dialog'),
  form: msg('form'),
};

/** Translates the role word of an element description (`button "Send"` → `Schaltfläche "Send"`); the name stays as on the page. */
export function localizeTarget(description: string): string {
  const m = /^([a-z]+)(\b.*)$/s.exec(description);
  const word = m && ROLE_WORDS[m[1]!];
  return word ? `${t(word)}${m[2]}` : description;
}

export function formatNumber(n: number): string {
  return n.toLocaleString(LOCALE_TAGS[current]);
}

export function formatDateTime(at: number | Date): string {
  return new Date(at).toLocaleString(LOCALE_TAGS[current]);
}
