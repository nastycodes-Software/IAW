import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DICTIONARIES, formatNumber, LOCALES, resolveLocale, setLocale, t, tn } from '../../src/shared/i18n';

const SRC = join(import.meta.dirname, '../../src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !p.includes('locales') ? [p] : [];
  });
}

/** String literals passed to t(), tn() and msg() in the source. */
function sourceStrings(): Map<string, string> {
  // A quoted literal; `n` is the number of its quote group, for the backreference.
  const lit = (n: number) => `(['"\`])((?:\\\\.|(?!\\${n})[^\\\\])*)\\${n}`;
  const re = new RegExp(`\\b(?:t|tr|msg)\\(\\s*${lit(1)}|\\btn\\([^,]+,\\s*${lit(3)}\\s*,\\s*${lit(5)}`, 'g');
  const out = new Map<string, string>();
  for (const file of files(SRC)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(re)) {
      for (const [q, s] of [
        [m[1], m[2]],
        [m[3], m[4]],
        [m[5], m[6]],
      ]) {
        if (s === undefined) continue;
        if (q === '`' && s.includes('${')) throw new Error(`${file}: t() needs a constant string, got \`${s}\``);
        out.set(s.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n'), file.slice(SRC.length + 1));
      }
    }
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const strings = sourceStrings();

it('finds the translated strings in the source', () => {
  expect(strings.size).toBeGreaterThan(300);
});

describe.each(LOCALES.filter((l) => l !== 'en'))('UI strings: %s', (locale) => {
  const dict = DICTIONARIES[locale];

  it('every string has a translation with the same placeholders', () => {
    const missing = [...strings].filter(([s]) => !(s in dict)).map(([s, f]) => `${f}: ${s}`);
    expect(missing).toEqual([]);
    const wrong = [...strings.keys()].filter((s) => s in dict && placeholders(s).join() !== placeholders(dict[s]!).join());
    expect(wrong).toEqual([]);
  });

  it('has no translations for strings that are no longer used', () => {
    expect(Object.keys(dict).filter((k) => !strings.has(k))).toEqual([]);
  });

  it('has manifest texts', () => {
    const own = JSON.parse(readFileSync(join(SRC, '_locales', locale, 'messages.json'), 'utf8')) as Record<string, { message: string }>;
    const en = JSON.parse(readFileSync(join(SRC, '_locales', 'en', 'messages.json'), 'utf8')) as Record<string, { message: string }>;
    expect(Object.keys(own).sort()).toEqual(Object.keys(en).sort());
  });
});

describe('i18n runtime', () => {
  afterEach(() => setLocale('en'));

  it('resolves the language from the preference and the browser', () => {
    expect(resolveLocale('auto', 'de-AT')).toBe('de');
    expect(resolveLocale('auto', 'fr-FR')).toBe('fr');
    expect(resolveLocale('auto', 'es-MX')).toBe('es');
    expect(resolveLocale('auto', 'ja-JP')).toBe('en');
    expect(resolveLocale('en', 'de-DE')).toBe('en');
    expect(resolveLocale('de', 'en-US')).toBe('de');
  });

  it('translates, fills placeholders with localised numbers, and falls back to English', () => {
    expect(t('Approve')).toBe('Approve');
    setLocale('de');
    expect(t('Approve')).toBe('Freigeben');
    expect(t('Not translated {x}', { x: 1 })).toBe('Not translated 1');
    expect(formatNumber(12345)).toBe('12.345');
    expect(tn(1, '{n} tab', '{n} tabs')).toBe('1 Tab');
    expect(tn(1200, '{n} tab', '{n} tabs')).toBe('1.200 Tabs');
    expect(tn(0, '{n} tab', '{n} tabs')).toBe('0 Tabs');
    // French uses the singular for 0 and 1.
    setLocale('fr');
    expect(tn(0, '{n} tab', '{n} tabs')).toBe('0 onglet');
    expect(tn(2, '{n} tab', '{n} tabs')).toBe('2 onglets');
    expect(formatNumber(12345)).toBe('12\u202f345');
  });
});
