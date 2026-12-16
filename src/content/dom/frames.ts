import { walkElements } from './refs';
import type { FramePointResponse } from '../../shared/tools';
import { collapse, deepElementFromPoint, describeElement, isOwnUi, isRendered } from './semantics';

/**
 * Frame identity for page tools. Each frame runs its own content script and
 * ref registry. A parent cannot learn a child frame's Chrome frame id, so it
 * hands each iframe a random token over postMessage; the child's content
 * script reports the token to the background, where `sender.frameId` is
 * authoritative. Only the child document ever sees its token, so a page
 * cannot map one frame's content onto another frame's iframe element.
 */

const TOKEN_KEY = '__iawFrameToken';
const TOKEN_RE = /^[0-9a-f]{32}$/;
const tokens = new WeakMap<Element, string>();

export const isTopFrame = (): boolean => window === window.top;

const isFrameElement = (el: Element): el is HTMLIFrameElement | HTMLFrameElement => el.tagName === 'IFRAME' || el.tagName === 'FRAME';

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function post(el: HTMLIFrameElement | HTMLFrameElement, token: string) {
  try {
    el.contentWindow?.postMessage({ [TOKEN_KEY]: token }, '*');
  } catch {
    /* detached */
  }
}

/** The iframe's token, (re)announced to the frame inside it. Null for non-frames. */
export function frameToken(el: Element): string | null {
  if (!isFrameElement(el) || !el.contentWindow) return null;
  let token = tokens.get(el);
  if (!token) tokens.set(el, (token = newToken()));
  post(el, token);
  return token;
}

/** Re-sends every known token (after the background injected scripts into new frames). */
export function repostFrameTokens() {
  for (const el of walkElements(document.documentElement)) {
    const token = isFrameElement(el) ? tokens.get(el) : undefined;
    if (token) post(el as HTMLIFrameElement, token);
  }
}

function frameElementForToken(token: string): HTMLIFrameElement | HTMLFrameElement | null {
  for (const el of walkElements(document.documentElement)) if (isFrameElement(el) && tokens.get(el) === token) return el;
  return null;
}

/**
 * Parent side of trusted input in subframes: where the point (x, y) of the
 * frame behind `token` lies in this document's viewport, provided it is
 * visible there and not covered by something else.
 */
export function framePoint(token: string, x: number, y: number): FramePointResponse {
  const el = frameElementForToken(token);
  if (!el) return { found: false };
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const px = r.left + el.clientLeft + parseFloat(cs.paddingLeft || '0') + x;
  const py = r.top + el.clientTop + parseFloat(cs.paddingTop || '0') + y;
  if (px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) return { found: true, error: 'the element is outside the visible part of its iframe' };
  const hit = deepElementFromPoint(px, py);
  if (hit && hit !== el) return { found: true, error: `the iframe is covered by ${isOwnUi(hit) ? 'IAW itself' : describeElement(hit)} at that point` };
  return { found: true, x: px, y: py };
}

/** Child side: forwards a token from the parent document to the background. */
export function listenForFrameToken(report: (token: string) => void) {
  if (isTopFrame()) return;
  addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const token = (e.data as Record<string, unknown> | null)?.[TOKEN_KEY];
    if (typeof token === 'string' && TOKEN_RE.test(token)) report(token);
  });
}

export function frameTitle(el: Element): string {
  return collapse(el.getAttribute('title') || el.getAttribute('aria-label') || el.getAttribute('name') || '', 60);
}

/** Frames large enough to hold anything usable (skips tracking pixels and hidden ads). */
export function isUsableFrame(el: Element): boolean {
  if (!isRendered(el) || isOwnUi(el)) return false;
  const r = el.getBoundingClientRect();
  return r.width >= 24 && r.height >= 16;
}
