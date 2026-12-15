import type { FrameSlot } from '../shared/tools';

/**
 * Frame-aware refs. Every frame has its own content script and ref registry;
 * subframe refs carry the Chrome frame id ("f12.e3"), so the background can
 * route a call to the frame that owns the element. Pure helpers, unit-tested.
 */

const FRAME_REF = /^f(\d+)\.e\d+$/;

/** Frame that owns a ref: 0 for top-frame refs ("e3") and anything unrecognised. */
export function frameOfRef(ref: unknown): number {
  if (typeof ref !== 'string') return 0;
  const m = FRAME_REF.exec(ref.trim());
  return m ? Number(m[1]) : 0;
}

/** Frame a tool call targets, from its `ref` (or get_page's `scope`). */
export function targetFrame(args: Record<string, unknown>): number {
  return frameOfRef(args.ref ?? args.scope);
}

/** Ref prefix of a frame's registry. */
export const refPrefixFor = (frameId: number): string => (frameId === 0 ? 'e' : `f${frameId}.e`);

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
