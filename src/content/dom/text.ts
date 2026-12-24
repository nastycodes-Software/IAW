import { emptyFieldsOf } from './facts';
import type { RefRegistry } from './refs';
import { walkElements } from './refs';
import { collapse, describeElement, getAccessibleName, getRole, isInteractive, isOwnUi, isRendered, looksClickable } from './semantics';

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

/** Search form of a text: lower case, single spaces. */
const fold = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** Also without spaces and hyphens, so "cardholder" finds "Card holder" and "e-mail" finds "Email". */
const squash = (s: string) => s.replace(/[\s\-‐‑–_]+/g, '');

function matcher(query: string): (text: string) => boolean {
  const q = fold(query);
  const tight = squash(q);
  return (text) => {
    const t = fold(text);
    return t.includes(q) || (tight.length >= 4 && squash(t).includes(tight));
  };
}

/** The part of a text around the match, so facts in long paragraphs are visible in the result. */
function excerpt(text: string, query: string, max = 240): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const at = Math.max(0, t.toLowerCase().indexOf(fold(query)));
  const start = Math.max(0, Math.min(at - 60, t.length - max));
  return `${start > 0 ? '…' : ''}${t.slice(start, start + max)}${start + max < t.length ? '…' : ''}`;
}

const NOT_TEXT = new Set(['script', 'style', 'noscript', 'template']);

export function findElements(refs: RefRegistry, query: string, role?: string, limit = 25): FindMatch[] {
  const q = fold(query);
  const wantRole = role?.trim().toLowerCase();
  if (!q && !wantRole) return [];
  const matches = matcher(query);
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
    if (!matches(`${name} ${extra}`)) continue;
    if (!isRendered(el)) continue;
    const score = (name.toLowerCase() === q ? 10 : name.toLowerCase().startsWith(q) ? 5 : 1) + (interactive ? 2 : 0);
    scored.push({ el, score, line: `${r} "${name}"${extra && !name ? ` (${collapse(extra, 60)})` : ''}` });
  }
  // Text-only matches (non-interactive content) as a fallback: the innermost elements holding the text.
  if (scored.length === 0 && !wantRole) {
    for (const el of walkElements(document.body)) {
      if (NOT_TEXT.has(el.tagName.toLowerCase()) || isOwnUi(el)) continue;
      if (!matches(el.textContent ?? '') || [...el.children].some((c) => !NOT_TEXT.has(c.tagName.toLowerCase()) && matches(c.textContent ?? ''))) continue;
      const text = (el as HTMLElement).innerText ?? '';
      if (!matches(text) || !isRendered(el)) continue;
      scored.push({ el, score: 0, line: `text “${excerpt(text, query)}”` });
      if (scored.length >= limit) break;
    }
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => {
      // Found on its own, "Save card" hides that the card holder is still missing.
      const empty = emptyFieldsOf(s.el).slice(0, 5);
      const note = empty.length ? ` – still empty in its form: ${empty.map((f) => `[${refs.refFor(f)}] ${describeElement(f)}`).join(', ')}` : '';
      return { ref: refs.refFor(s.el), line: s.line + note };
    });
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
