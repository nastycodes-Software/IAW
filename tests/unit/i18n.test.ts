import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatNumber, resolveLocale, setLocale, t, tn } from '../../src/shared/i18n';
import { DE } from '../../src/shared/locales/de';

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

describe('German UI strings', () => {
  const strings = sourceStrings();

  it('finds the translated strings in the source', () => {
    expect(strings.size).toBeGreaterThan(300);
  });

  it('every string has a German translation with the same placeholders', () => {
    const missing = [...strings].filter(([s]) => !(s in DE)).map(([s, f]) => `${f}: ${s}`);
    expect(missing).toEqual([]);
    const wrong = [...strings.keys()].filter((s) => s in DE && placeholders(s).join() !== placeholders(DE[s]!).join());
    expect(wrong).toEqual([]);
  });

  it('has no translations for strings that are no longer used', () => {
    expect(Object.keys(DE).filter((k) => !strings.has(k))).toEqual([]);
  });
});

describe('i18n runtime', () => {
  afterEach(() => setLocale('en'));

  it('resolves the language from the preference and the browser', () => {
    expect(resolveLocale('auto', 'de-AT')).toBe('de');
    expect(resolveLocale('auto', 'fr-FR')).toBe('en');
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
  });
});
