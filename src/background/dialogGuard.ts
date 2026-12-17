/**
 * Native dialogs (alert, confirm, prompt) block a page's script until a human
 * answers them, which froze page tools. This function runs in the page's own
 * world (chrome.scripting, world: "MAIN") of a frame before IAW acts there.
 * It wraps the three functions; while IAW's content script has armed it, a
 * dialog does not open: alert is dismissed, confirm and prompt get the
 * answer the action asked for (Cancel unless accept_dialog was set), and the
 * dialog is reported to the content script. Unarmed, the originals run.
 *
 * Self-contained: it is serialized by chrome.scripting.
 */
export function installDialogGuard(): void {
  const KEY = '__iawDialogGuard';
  const w = window as unknown as Record<string, unknown>;
  if (w[KEY]) return;
  Object.defineProperty(window, KEY, { value: true, enumerable: false });
  // Above the content script's two-minute renewal (dom/dialogs.ts), so a slow model step does not let a dialog through.
  const MAX_ARM_MS = 180_000;
  const state = { armedUntil: 0, accept: false, text: null as string | null };
  window.addEventListener('iaw-dialog-control', (e) => {
    try {
      const d = JSON.parse(String((e as CustomEvent).detail)) as { ms: number; accept?: boolean; text?: string | null };
      state.armedUntil = Date.now() + Math.min(MAX_ARM_MS, Math.max(0, d.ms));
      if (d.accept !== undefined) state.accept = d.accept;
      if (d.text !== undefined) state.text = d.text;
    } catch {
      /* malformed */
    }
  });
  const armed = () => Date.now() < state.armedUntil;
  const report = (kind: string, message: unknown, answer: unknown) =>
    window.dispatchEvent(new CustomEvent('iaw-dialog', { detail: JSON.stringify({ kind, message: String(message ?? '').slice(0, 500), answer }) }));
  const original = { alert: window.alert, confirm: window.confirm, prompt: window.prompt };
  window.alert = function (message?: unknown) {
    if (!armed()) return original.alert.call(window, message as string);
    report('alert', message, null);
  };
  window.confirm = function (message?: string) {
    if (!armed()) return original.confirm.call(window, message);
    const answer = state.accept;
    state.accept = false;
    report('confirm', message, answer);
    return answer;
  };
  window.prompt = function (message?: string, defaultValue?: string) {
    if (!armed()) return original.prompt.call(window, message, defaultValue);
    const answer = state.accept ? (state.text ?? defaultValue ?? '') : null;
    state.accept = false;
    state.text = null;
    report('prompt', message, answer);
    return answer;
  };
}
