/**
 * Content-script side of the dialog guard (see background/dialogGuard.ts):
 * arms it around an action, and collects the dialogs it answered.
 */

export interface NativeDialog {
  kind: 'alert' | 'confirm' | 'prompt';
  message: string;
  /** confirm: true for OK; prompt: the text, or null for Cancel. */
  answer: boolean | string | null;
  at: number;
  /** Set once the agent has been told about it. */
  reported?: boolean;
}

/** How long dialogs stay answered after IAW's latest step in a frame; renewed by every step, ended when the task stops. */
export const TASK_ARM_MS = 120_000;

const log: NativeDialog[] = [];
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  addEventListener('iaw-dialog', (e) => {
    try {
      const d = JSON.parse(String((e as CustomEvent).detail)) as Omit<NativeDialog, 'at'>;
      if (!['alert', 'confirm', 'prompt'].includes(d.kind)) return;
      log.push({ kind: d.kind, message: String(d.message ?? ''), answer: d.answer ?? null, at: Date.now() });
      if (log.length > 20) log.shift();
    } catch {
      /* malformed */
    }
  });
}

const control = (detail: { ms: number; accept?: boolean; text?: string | null }) => dispatchEvent(new CustomEvent('iaw-dialog-control', { detail: JSON.stringify(detail) }));

/**
 * Keeps the guard armed while a task works in this frame: every page tool
 * renews it, so dialogs between the agent's steps do not block the page
 * either. Ended by stopDialogs() when the task stops.
 */
export function keepDialogsAnswered() {
  listen();
  control({ ms: TASK_ARM_MS, accept: false, text: null });
}

/** The task stopped: the page's dialogs open normally again. */
export function stopDialogs() {
  control({ ms: 0, accept: false, text: null });
}

/** Arms the guard for an action. With accept, the next confirm/prompt is answered OK (prompt with text). */
export function armDialogs(accept: boolean, text?: string): number {
  listen();
  control({ ms: TASK_ARM_MS, accept, text: text ?? null });
  return Date.now();
}

/** Ends the action (later dialogs get Cancel again). Returns the dialogs since `since`, marked as reported. */
export function disarmDialogs(since: number): NativeDialog[] {
  control({ ms: TASK_ARM_MS, accept: false, text: null });
  return takeDialogs(since);
}

/** Dialogs not yet reported to the agent (since `since`), marked as reported. */
export function takeDialogs(since = 0): NativeDialog[] {
  const out = log.filter((d) => d.at >= since && !d.reported);
  for (const d of out) d.reported = true;
  return out;
}

/** The text of the latest dialog in this frame within the last minute (for the policy before accepting one). */
export function lastDialogText(): string | undefined {
  const last = log.at(-1);
  return last && Date.now() - last.at < 60_000 ? last.message : undefined;
}

export function describeDialogs(dialogs: NativeDialog[]): string {
  return dialogs
    .map((d) => {
      const msg = `“${d.message}”`;
      if (d.kind === 'alert') return `The page showed an alert: ${msg} (dismissed by IAW).`;
      if (d.kind === 'confirm') {
        return d.answer
          ? `The page asked for confirmation: ${msg} – IAW answered OK.`
          : `The page asked for confirmation: ${msg} – IAW answered Cancel. If the task requires confirming it, repeat the action with accept_dialog: true.`;
      }
      return d.answer === null
        ? `The page asked for input: ${msg} – IAW answered Cancel. To answer, repeat the action with accept_dialog: true and dialog_text.`
        : `The page asked for input: ${msg} – IAW entered ${JSON.stringify(d.answer)}.`;
    })
    .join('\n');
}
