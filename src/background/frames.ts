import type { PageState } from '../shared/tools';
import type { FrameSlot } from '../shared/tools';

/**
 * Tab- and frame-aware refs. Every frame has its own content script and ref
 * registry; subframe refs carry the Chrome frame id ("f12.e3"), so the
 * background can route a call to the frame that owns the element. Refs in a
 * task's additional tabs also carry the tab ("t2.e5", "t2.f12.e3"), so an
 * action can never land in another tab than the one it was observed in.
 * The task's first tab ("t1") keeps unprefixed refs. Pure helpers, unit-tested.
 */

const REF = /^(?:t(\d+)\.)?(?:f(\d+)\.)?e\d+$/;

const parse = (ref: unknown) => (typeof ref === 'string' ? REF.exec(ref.trim()) : null);

/** Frame that owns a ref: 0 for top-frame refs ("e3") and anything unrecognised. */
export function frameOfRef(ref: unknown): number {
  const m = parse(ref);
  return m?.[2] ? Number(m[2]) : 0;
}

/** Task tab that owns a ref: 1 for unprefixed refs, undefined for anything unrecognised. */
export function tabOfRef(ref: unknown): number | undefined {
  const m = parse(ref);
  if (!m) return undefined;
  return m[1] ? Number(m[1]) : 1;
}

/** Frame a tool call targets, from its `ref` (or get_page's `scope`). */
export function targetFrame(args: Record<string, unknown>): number {
  return frameOfRef(args.ref ?? args.scope);
}

/** Task tab a tool call targets through its `ref` or `scope`, if it names one. */
export function targetTab(args: Record<string, unknown>): number | undefined {
  // get_page is also asked for a whole tab by its handle: scope "t1".
  const handle = args.ref === undefined && typeof args.scope === 'string' ? /^\s*t(\d+)\s*$/.exec(args.scope) : null;
  return handle ? Number(handle[1]) : tabOfRef(args.ref ?? args.scope);
}

/** Ref prefix of a frame's registry, in the task tab with the given key. */
export const refPrefixFor = (frameId: number, tabKey = 1): string => `${tabKey > 1 ? `t${tabKey}.` : ''}${frameId === 0 ? 'e' : `f${frameId}.e`}`;

/** Parses a tab handle like "t2" (or "2"). */
export function parseTabKey(v: unknown): number | undefined {
  const m = typeof v === 'string' ? /^\s*t?(\d+)\s*$/i.exec(v) : typeof v === 'number' ? [String(v), String(v)] : null;
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

/**
 * Inserts each child frame's outline below its iframe line, indented one
 * level deeper. Slots index lines of `output`; children are keyed by token.
 */
export function spliceFrames(output: string, slots: FrameSlot[], children: Map<string, string>): string {
  const lines = output.split('\n');
  for (const slot of [...slots].sort((a, b) => b.line - a.line)) {
    const child = children.get(slot.token);
    if (child === undefined || slot.line < 0 || slot.line >= lines.length) continue;
    const pad = '  '.repeat(Math.min(slot.depth + 1, 10));
    lines.splice(slot.line + 1, 0, ...child.split('\n').map((l) => `${pad}${l}`));
  }
  return lines.join('\n');
}

/** Labels find results from a child frame so the model knows where they are. */
export function labelFrameMatches(output: string, title: string): string[] {
  const where = title ? ` (in iframe "${title}")` : ' (in an iframe)';
  return output
    .split('\n')
    .filter((l) => /^\[[^\]]+\] /.test(l))
    .map((l) => `${l}${where}`);
}

export function originOf(url: string | undefined): string {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'about:' ? u.href : u.origin === 'null' ? u.protocol : u.host;
  } catch {
    return 'unknown origin';
  }
}

/** What changed in the surrounding page, or an empty list. */
export function comparePageStates(before: PageState, after: PageState): string[] {
  const lines: string[] = [];
  if (after.url !== before.url) lines.push(`Navigated: ${before.url} → ${after.url}`);
  if (after.title !== before.title) lines.push(`Title is now: ${after.title}`);
  for (const d of after.dialogs) if (!before.dialogs.includes(d)) lines.push(`New dialog appeared – ${d}`);
  for (const s of after.status) if (!before.status.includes(s)) lines.push(`Status message: “${s}”`);
  const delta = after.textLength - before.textLength;
  if (Math.abs(delta) >= 20) lines.push(`Text ${delta > 0 ? 'added' : 'removed'}: about ${Math.abs(delta)} characters.`);
  return lines;
}
