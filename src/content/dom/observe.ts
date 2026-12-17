import type { PageState } from '../../shared/tools';
import { collapse, describeElement, formatState, getState, isOwnUi, isRendered } from './semantics';

/**
 * Action verification: records what an action changed so the agent (and the
 * user) can see whether it had the intended effect instead of assuming it.
 */

export interface Effects {
  urlBefore: string;
  urlAfter: string;
  titleAfter: string;
  added: number;
  removed: number;
  attributeChanges: number;
  addedText: string[];
  newDialogs: string[];
  announcements: string[];
  targetState?: string;
  targetGone: boolean;
}

const DIALOG_SEL = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
const LIVE_SEL = '[role="alert"], [role="status"], [aria-live="assertive"], [aria-live="polite"], .toast, [class*="toast" i], [class*="snackbar" i], [class*="notification" i]';

function visibleDialogs(): Set<Element> {
  return new Set([...document.querySelectorAll(DIALOG_SEL)].filter((d) => isRendered(d) && !isOwnUi(d)));
}

function liveText(): Map<Element, string> {
  const m = new Map<Element, string>();
  for (const el of document.querySelectorAll(LIVE_SEL)) {
    if (isOwnUi(el) || !isRendered(el)) continue;
    const t = collapse((el as HTMLElement).innerText, 200);
    if (t) m.set(el, t);
  }
  return m;
}

export async function withEffects(target: Element | null, action: () => Promise<void> | void, opts: { settleMs?: number; maxMs?: number; redactValues?: boolean } = {}): Promise<Effects> {
  const settleMs = opts.settleMs ?? 350;
  const maxMs = opts.maxMs ?? 2500;
  const urlBefore = location.href;
  const dialogsBefore = visibleDialogs();
  const liveBefore = liveText();
  let added = 0;
  let removed = 0;
  let attributeChanges = 0;
  const addedNodes: Element[] = [];
  let lastMutation = performance.now();

  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.target instanceof Element && isOwnUi(r.target)) continue;
      lastMutation = performance.now();
      if (r.type === 'childList') {
        added += r.addedNodes.length;
        removed += r.removedNodes.length;
        for (const n of r.addedNodes) if (n instanceof Element && addedNodes.length < 50) addedNodes.push(n);
      } else attributeChanges++;
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });

  try {
    await action();
    const start = performance.now();
    lastMutation = Math.max(lastMutation, start);
    // Wait for the DOM to settle (or a navigation to start).
    while (performance.now() - start < maxMs) {
      await new Promise((r) => setTimeout(r, 60));
      if (location.href !== urlBefore && performance.now() - lastMutation > 150) break;
      if (performance.now() - lastMutation >= settleMs) break;
    }
  } finally {
    observer.disconnect();
  }

  const newDialogs = [...visibleDialogs()].filter((d) => !dialogsBefore.has(d)).map((d) => `${describeElement(d)}: ${collapse((d as HTMLElement).innerText, 300)}`);
  const announcements: string[] = [];
  for (const [el, text] of liveText()) if (liveBefore.get(el) !== text) announcements.push(text);
  const addedText = addedNodes
    .filter((n) => n.isConnected && !isOwnUi(n) && isRendered(n))
    .map((n) => collapse((n as HTMLElement).innerText, 160))
    .filter((t, i, arr) => t && arr.indexOf(t) === i)
    .slice(0, 5);

  const targetGone = !!target && !target.isConnected;
  return {
    urlBefore,
    urlAfter: location.href,
    titleAfter: document.title,
    added,
    removed,
    attributeChanges,
    addedText,
    newDialogs,
    announcements: announcements.slice(0, 5),
    targetState: target && target.isConnected ? formatState(getState(target, opts.redactValues)) : undefined,
    targetGone,
  };
}

export function pageState(): PageState {
  return {
    url: location.href,
    title: document.title,
    textLength: document.body?.innerText.length ?? 0,
    dialogs: [...visibleDialogs()].map((d) => `${describeElement(d)}: ${collapse((d as HTMLElement).innerText, 300)}`),
    status: [...liveText().values()],
  };
}

export function describeEffects(e: Effects, warnIfNoChange = true): string {
  const lines: string[] = [];
  if (e.urlAfter !== e.urlBefore) lines.push(`Navigated: ${e.urlBefore} → ${e.urlAfter}`, `Title: ${e.titleAfter}`);
  for (const d of e.newDialogs) lines.push(`New dialog appeared – ${d}`);
  for (const a of e.announcements) lines.push(`Status message: “${a}”`);
  if (e.targetState) lines.push(`Target state after action: ${e.targetState}`);
  if (e.targetGone) lines.push('Target element was removed from the page (e.g. menu closed or view changed).');
  if (e.added || e.removed) lines.push(`DOM changed: ${e.added} nodes added, ${e.removed} removed.`);
  if (e.addedText.length) lines.push(`New content: ${e.addedText.map((t) => `“${t}”`).join(' · ')}`);
  if (warnIfNoChange && !e.newDialogs.length && !e.announcements.length && (!e.added && !e.removed && e.urlAfter === e.urlBefore && !e.attributeChanges)) {
    lines.push('No visible change was detected on the page. The action may not have had an effect – verify before continuing.');
  }
  return lines.join('\n');
}

export function hasVisibleEffect(e: Effects): boolean {
  return e.urlAfter !== e.urlBefore || e.added + e.removed + e.attributeChanges > 0 || e.newDialogs.length > 0;
}
