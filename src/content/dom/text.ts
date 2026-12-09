import type { RefRegistry } from './refs';
import { walkElements } from './refs';
import { collapse, getAccessibleName, getRole, isInteractive, isOwnUi, isRendered, looksClickable } from './semantics';

/** Picks the element most likely holding the main content. */
export function mainContent(): Element {
  const candidates = [document.querySelector('main'), document.querySelector('[role="main"]'), document.querySelector('article')].filter(
    (e): e is Element => !!e && isRendered(e) && ((e as HTMLElement).innerText?.length ?? 0) > 200,
  );
  return candidates[0] ?? document.body;
}

export function readText(el: Element | null, offset = 0, max = 12_000): { text: string; total: number; nextOffset: number | null } {
  const root = el ?? mainContent();
  const raw = ((root as HTMLElement).innerText ?? root.textContent ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const start = Math.max(0, Math.min(offset, raw.length));
  const slice = raw.slice(start, start + max);
  const next = start + max < raw.length ? start + max : null;
  return { text: slice, total: raw.length, nextOffset: next };
}

export interface FindMatch {
  ref: string;
  line: string;
}

export function findElements(refs: RefRegistry, query: string, role?: string, limit = 25): FindMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const wantRole = role?.trim().toLowerCase();
  const scored: { el: Element; score: number; line: string }[] = [];
  for (const el of walkElements(document.body)) {
    if (isOwnUi(el)) continue;
    const r = getRole(el);
    if (wantRole && r !== wantRole && !(wantRole === 'textbox' && r === 'searchbox')) continue;
    const interactive = isInteractive(el, r);
    const heading = r === 'heading';
    if (!interactive && !heading && !looksClickable(el)) continue;
    const name = getAccessibleName(el, 120);
    const extra = [el.getAttribute('placeholder'), el.getAttribute('title'), el.getAttribute('name'), (el as HTMLInputElement).value].filter(Boolean).join(' ');
    const hay = `${name} ${extra}`.toLowerCase();
    if (!hay.includes(q)) continue;
    if (!isRendered(el)) continue;
    const score = (name.toLowerCase() === q ? 10 : name.toLowerCase().startsWith(q) ? 5 : 1) + (interactive ? 2 : 0);
    scored.push({ el, score, line: `${r} "${name}"${extra && !name ? ` (${collapse(extra, 60)})` : ''}` });
  }
  // Text-only matches (non-interactive content) as a fallback.
  if (scored.length === 0 && !wantRole) {
    for (const el of walkElements(document.body)) {
      if (el.children.length > 3 || isOwnUi(el)) continue;
      const t = (el as HTMLElement).innerText?.toLowerCase();
      if (!t || !t.includes(q) || t.length > 400 || !isRendered(el)) continue;
      scored.push({ el, score: 0, line: `text “${collapse((el as HTMLElement).innerText, 160)}”` });
      if (scored.length >= limit) break;
    }
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => ({ ref: refs.refFor(s.el), line: s.line }));
}

export function selectionInfo(): { text: string; context: string } | null {
  const sel = getSelection();
  const text = sel?.toString().trim();
  if (!sel || !text) return null;
  const node = sel.anchorNode;
  const block = (node instanceof Element ? node : node?.parentElement)?.closest('p, li, td, article, section, div');
  return { text: text.slice(0, 8000), context: block ? collapse((block as HTMLElement).innerText, 600) : '' };
}

/** Finds the most meaningful element at a point (for cursor invocation). */
export function meaningfulTargetAt(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  if (!el || isOwnUi(el) || el === document.body || el === document.documentElement) return null;
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    if (isInteractive(n) || getRole(n) === 'heading' || getRole(n) === 'img') return n;
  }
  const block = el.closest('p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre, figure, label');
  const candidate = block && block !== document.body ? block : el;
  // Pointing at empty space inside a large container is not a meaningful target.
  const r = candidate.getBoundingClientRect();
  if (r.width * r.height > innerWidth * innerHeight * 0.2) return null;
  if (!(candidate as HTMLElement).innerText?.trim() && getRole(candidate) !== 'img') return null;
  return candidate;
}

export function textAround(el: Element): string {
  return getAccessibleName(el, 200) || collapse((el as HTMLElement).innerText, 200);
}
