import { useEffect, type ReactNode } from 'react';
import { loadFonts } from './fonts';
import { useSettings, useThemeAttrs } from './hooks';
import type { Settings } from '../shared/settings';
import { resolveLocale, setLocale } from '../shared/i18n';

/** Root wrapper for full extension pages: applies theme tokens to <html> so scrollbars/background match. */
export function PageRoot({ children }: { children: (settings: Settings) => ReactNode }) {
  useEffect(loadFonts, []);
  const settings = useSettings();
  const locale = resolveLocale(settings.appearance.language);
  setLocale(locale);
  useEffect(() => void (document.documentElement.lang = locale), [locale]);
  const theme = useThemeAttrs(settings);
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('iaw-root');
    for (const [k, v] of Object.entries(theme)) html.setAttribute(k, v);
    html.style.background = 'rgb(var(--iaw-bg))';
  }, [theme]);
  return <>{children(settings)}</>;
}
