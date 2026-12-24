import type { FrameSlot } from '../../shared/tools';
import { frameTitle, frameToken, isUsableFrame } from './frames';
import type { RefRegistry } from './refs';
import {
  collapse,
  formatState,
  getAccessibleName,
  getRole,
  getState,
  isInteractive,
  isOwnUi,
  isRendered,
  LANDMARK_ROLES,
  looksClickable,
  tagOf,
} from './semantics';

/**
 * Compact semantic page outline for the model. Interactive elements, headings
 * and landmarks get refs; prose is included as short text lines so the model
 * can understand the page without a screenshot.
 */

export interface SnapshotOptions {
  scope?: Element;
  fullPage?: boolean;
  maxChars?: number;
  redactValues?: boolean;
}

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'meta', 'link', 'head', 'br', 'wbr', 'path', 'defs', 'symbol', 'use']);
const INLINE_TAGS = new Set(['span', 'b', 'i', 'em', 'strong', 'small', 'code', 'abbr', 'cite', 'q', 'mark', 'sub', 'sup', 'time', 'u', 's', 'del', 'ins', 'kbd', 'var', 'font', 'bdi', 'bdo', 'data', 'dfn', 'samp', 'a']);
const CONTAINER_ROLES = new Set([...LANDMARK_ROLES, 'list', 'table', 'menu', 'menubar', 'tablist', 'listbox', 'tree', 'grid', 'radiogroup', 'toolbar']);

function shortHref(href: string): string {
  try {
    const u = new URL(href, location.href);
    if (u.origin === location.origin) {
      if (u.pathname === location.pathname && u.search === location.search && u.hash) return collapse(u.hash, 80);
      return collapse(u.pathname + u.search, 80);
    }
    return collapse(`${u.host}${u.pathname}`, 80);
  } catch {
    return collapse(href, 80);
  }
}

function inViewport(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
}

/** Text of an element's own inline content (stops at block or interactive descendants). */
function ownInlineText(el: Element): string {
  let out = '';
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) out += node.textContent ?? '';
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const child = node as Element;
      const tag = tagOf(child);
      if (INLINE_TAGS.has(tag) && !(tag === 'a' && child.hasAttribute('href')) && !isInteractive(child) && child.getAttribute('aria-hidden') !== 'true') {
        out += ` ${ownInlineText(child)} `;
      }
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function isInlineOnly(el: Element): boolean {
  const tag = tagOf(el);
  return INLINE_TAGS.has(tag) && !(tag === 'a' && el.hasAttribute('href'));
}

/** Controls outside the viewport that a viewport outline still names (links are only counted). */
const MAX_OFFSCREEN = 20;

export interface SnapshotResult {
  text: string;
  interactiveCount: number;
  truncated: boolean;
  /** Child frames to splice in below their iframe line (line indexes into `text`). */
  frames: FrameSlot[];
}

/**
 * Full-page outline when it fits the budget; otherwise a viewport-focused
 * outline (what the user sees is usually what matters for acting).
 */
export function snapshot(refs: RefRegistry, opts: SnapshotOptions = {}): SnapshotResult {
  const first = snapshotOnce(refs, opts);
  if (!first.truncated || opts.fullPage === false || opts.scope) return first;
  const viewport = snapshotOnce(refs, { ...opts, fullPage: false });
  return {
    ...viewport,
    text: `[Large page: showing the visible viewport only. Use find to search the whole page for text or controls, or read_text for the rest.]\n${viewport.text}\n[End of the visible part. The page has much more text than this: before you say something is not on it, search for it with find.]`,
    frames: viewport.frames.map((f) => ({ ...f, line: f.line + 1 })),
  };
}

function snapshotOnce(refs: RefRegistry, opts: SnapshotOptions = {}): SnapshotResult {
  const maxChars = opts.maxChars ?? 14_000;
  const fullPage = opts.fullPage ?? true;
  const lines: string[] = [];
  let chars = 0;
  let truncated = false;
  let interactiveCount = 0;
  let omittedOffscreen = 0;
  const offscreenControls = new Map<string, Element>();
  const frames: FrameSlot[] = [];
  /** Names of recently emitted controls: label text repeating them is noise. */
  const recentNames: string[] = [];

  const emit = (depth: number, line: string) => {
    if (truncated) return;
    const full = `${'  '.repeat(Math.min(depth, 8))}${line}`;
    if (chars + full.length > maxChars) {
      truncated = true;
      return;
    }
    lines.push(full);
    chars += full.length + 1;
  };

  const visit = (el: Element, depth: number) => {
    if (truncated) return;
    const tag = tagOf(el);
    if (SKIP_TAGS.has(tag) || isOwnUi(el)) return;
    if (!isRendered(el)) {
      if (getComputedStyle(el).display === 'contents') visitChildren(el, depth);
      return;
    }
    const role = getRole(el);
    if (role === 'none') return;
    const interactive = isInteractive(el, role) || looksClickable(el);
    const offscreen = !fullPage && !inViewport(el);

    if (interactive) {
      if (offscreen) {
        omittedOffscreen++;
        // Unnamed here, a button further down reads as "this page has no such button".
        const label = getAccessibleName(el, 80);
        const key = `${role} "${label}"`;
        if (label && role !== 'link' && role !== 'generic' && !offscreenControls.has(key)) offscreenControls.set(key, el);
        return;
      }
      interactiveCount++;
      const ref = refs.refFor(el);
      const name = getAccessibleName(el, 100);
      const state = formatState(getState(el, opts.redactValues));
      const displayRole = role === 'generic' ? `clickable ${tag}` : role;
      let line = `[${ref}] ${displayRole}${name ? ` "${name}"` : ''}`;
      if (role === 'link') {
        const href = el.getAttribute('href');
        if (href && !href.startsWith('javascript:')) line += ` → ${shortHref(href)}`;
      }
      const ph = el.getAttribute('placeholder');
      if (ph && !name.includes(ph)) line += ` placeholder="${collapse(ph, 60)}"`;
      if (state) line += ` (${state})`;
      if (tag === 'select') {
        const opts = [...(el as HTMLSelectElement).options].slice(0, 12).map((o) => collapse(o.label || o.text, 40));
        line += ` options: ${opts.join(' | ')}${(el as HTMLSelectElement).options.length > 12 ? ' | …' : ''}`;
      }
      emit(depth, line);
      if (name) {
        recentNames.push(name.toLowerCase());
        if (recentNames.length > 4) recentNames.shift();
      }
      // Composite widgets contain further interactive children (menus, lists in comboboxes …).
      if (['combobox', 'listbox', 'menu', 'tablist', 'tree', 'grid', 'radiogroup'].includes(role) || el.shadowRoot) visitChildren(el, depth + 1);
      else if (role === 'generic' || role === 'listitem') visitChildren(el, depth + 1);
      return;
    }

    if (role === 'heading') {
      if (offscreen) return;
      const level = /^h(\d)$/.exec(tag)?.[1] ?? el.getAttribute('aria-level') ?? '';
      emit(depth, `[${refs.refFor(el)}] heading${level ? ` ${level}` : ''} "${getAccessibleName(el, 140)}"`);
      // Headings can contain links.
      for (const a of el.querySelectorAll('a[href], button')) if (isRendered(a)) visit(a, depth + 1);
      return;
    }

    if (role === 'img') {
      const alt = getAccessibleName(el, 100);
      if (alt && !offscreen) emit(depth, `img "${alt}"`);
      return;
    }

    if (tag === 'iframe' || tag === 'frame') {
      if (offscreen || !isUsableFrame(el)) return;
      const title = frameTitle(el);
      const token = frameToken(el);
      if (!token) {
        emit(depth, `iframe${title ? ` "${title}"` : ''} (content not accessible)`);
        return;
      }
      const before = lines.length;
      emit(depth, `[${refs.refFor(el)}] iframe${title ? ` "${title}"` : ''}:`);
      if (lines.length > before) frames.push({ token, line: lines.length - 1, depth });
      return;
    }

    let childDepth = depth;
    if (CONTAINER_ROLES.has(role) && role !== 'list') {
      const name = getAccessibleName(el, 60);
      const isNamedOrMajor = LANDMARK_ROLES.has(role) || name;
      if (isNamedOrMajor && !offscreen) {
        const label = role === 'dialog' || role === 'alertdialog' ? `${role} (modal)` : role;
        emit(depth, `[${refs.refFor(el)}] ${label}${LANDMARK_ROLES.has(role) && name && role !== 'main' ? ` "${name}"` : ''}:`);
        childDepth = depth + 1;
      }
    }

    if (!isInlineOnly(el) && !offscreen) {
      const text = ownInlineText(el);
      if (text && !recentNames.includes(text.toLowerCase())) emit(childDepth, role === 'listitem' ? `- ${collapse(text, 300)}` : `“${collapse(text, 300)}”`);
    }
    visitChildren(el, childDepth);
  };

  const visitChildren = (el: Element, depth: number) => {
    if (el.shadowRoot) for (const c of el.shadowRoot.children) visit(c, depth);
    for (const c of el.children) {
      if (isInlineOnly(c) && !c.querySelector('a[href],button,input,select,textarea,[role],[tabindex],[contenteditable],img')) continue;
      visit(c, depth);
    }
  };

  const root = opts.scope ?? document.body;
  if (opts.scope) visit(root, 0);
  else if (root) visitChildren(root, 0);

  if (truncated) lines.push(`[… outline truncated at ${maxChars} characters. Use find, read_text, scroll, or get_page with scope to see more.]`);
  const named = [...offscreenControls].slice(0, MAX_OFFSCREEN);
  if (named.length) lines.push('Controls outside the viewport (usable without scrolling):', ...named.map(([label, el]) => `[${refs.refFor(el)}] ${label}`));
  if (omittedOffscreen > named.length) lines.push(`[${omittedOffscreen - named.length} more interactive elements outside the viewport – use find]`);
  refs.prune();
  return { text: lines.join('\n'), interactiveCount, truncated, frames };
}

export function pageHeader(): string {
  const se = document.scrollingElement ?? document.documentElement;
  const maxScroll = Math.max(0, se.scrollHeight - innerHeight);
  const pct = maxScroll ? Math.round((se.scrollTop / maxScroll) * 100) : 100;
  return [`URL: ${location.href}`, `Title: ${collapse(document.title, 150)}`, `Scroll: ${Math.round(se.scrollTop)}px of ${Math.round(maxScroll)}px (${pct}%), viewport ${innerWidth}x${innerHeight}`].join('\n');
}
