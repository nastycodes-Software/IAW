import type { KeyModifiers, TrustedAction } from '../shared/tools';
import { createLogger } from '../shared/logger';

/**
 * Opt-in trusted input. Some sites ignore synthetic DOM events
 * (`isTrusted === false`). With the optional "debugger" permission, IAW can
 * send clicks, hovers, text and key presses through the Chrome DevTools
 * Protocol instead: the browser then delivers them like real user input.
 *
 * The content script still resolves the target, scrolls it into view, checks
 * that nothing covers it and observes the effects; only the final input goes
 * through here. Requests are honoured only while the background is running a
 * page action for that tab ("armed"), so nothing else can borrow the debugger.
 */

const log = createLogger('trusted');
const PROTOCOL_VERSION = '1.3';
/** Keep the debugger attached between the actions of a task, then let the "debugging" bar go away. */
const DETACH_AFTER_MS = 15_000;
/** After the user cancels the browser's debugging bar, do not re-attach to that tab for a while. */
const CANCEL_BACKOFF_MS = 5 * 60_000;

type CdpParams = Record<string, unknown>;

export function modifierBits(m: KeyModifiers): number {
  return (m.alt ? 1 : 0) | (m.ctrl ? 2 : 0) | (m.meta ? 4 : 0) | (m.shift ? 8 : 0);
}

/** Text a key press produces; empty for keys that only trigger behaviour or carry Ctrl/Alt/Meta. */
export function keyText(key: string, mods: KeyModifiers): string {
  if (mods.ctrl || mods.alt || mods.meta) return '';
  if (key === 'Enter') return '\r';
  if (key.length !== 1) return '';
  return mods.shift ? key.toUpperCase() : key;
}

/** Input.dispatchKeyEvent calls for one key press. */
export function keyEvents(a: Extract<TrustedAction, { kind: 'key' }>): CdpParams[] {
  const text = keyText(a.key, a.mods);
  const base = { modifiers: modifierBits(a.mods), key: a.key, code: a.code, windowsVirtualKeyCode: a.keyCode, nativeVirtualKeyCode: a.keyCode };
  // Editing shortcuts are not bound to keys on every platform; name the command explicitly.
  const commands = (a.mods.ctrl || a.mods.meta) && a.key.toLowerCase() === 'a' ? { commands: ['selectAll'] } : {};
  return [
    text ? { type: 'keyDown', ...base, text, unmodifiedText: text } : { type: 'rawKeyDown', ...base, ...commands },
    { type: 'keyUp', ...base },
  ];
}

/** Input.dispatchKeyEvent calls that type one character, like a key press on a keyboard. */
export function charEvents(ch: string): CdpParams[] {
  if (ch === '\r') return [];
  if (ch === '\n') {
    // Shift+Enter: a line break in text areas and rich editors, where a plain Enter often sends.
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 8 };
    return [
      { type: 'keyDown', ...enter, text: '\r', unmodifiedText: '\r' },
      { type: 'keyUp', ...enter },
    ];
  }
  const letter = /^[a-z]$/i.test(ch);
  const digit = /^\d$/.test(ch);
  const code = letter ? `Key${ch.toUpperCase()}` : digit ? `Digit${ch}` : ch === ' ' ? 'Space' : '';
  const keyCode = letter || digit ? ch.toUpperCase().charCodeAt(0) : ch === ' ' ? 32 : 0;
  const base = { key: ch, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: letter && ch !== ch.toLowerCase() ? 8 : 0 };
  return [
    { type: 'keyDown', ...base, text: ch, unmodifiedText: ch },
    { type: 'keyUp', ...base },
  ];
}

/** Input.dispatchMouseEvent calls for a left click or a hover at a top-frame point. */
export function mouseEvents(kind: 'click' | 'hover', x: number, y: number): CdpParams[] {
  const p = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
  const move = { type: 'mouseMoved', ...p, button: 'none', buttons: 0 };
  if (kind === 'hover') return [move];
  return [move, { type: 'mousePressed', ...p, button: 'left', buttons: 1, clickCount: 1 }, { type: 'mouseReleased', ...p, button: 'left', buttons: 0, clickCount: 1 }];
}

/** The CDP calls for an action; mouse coordinates must already be in the top frame. */
export function cdpCalls(action: TrustedAction): { method: string; params: CdpParams }[] {
  switch (action.kind) {
    case 'click':
    case 'hover':
      return mouseEvents(action.kind, action.x, action.y).map((params) => ({ method: 'Input.dispatchMouseEvent', params }));
    case 'insertText':
      return [{ method: 'Input.insertText', params: { text: action.text } }];
    case 'typeChars':
      return [...action.text].flatMap(charEvents).map((params) => ({ method: 'Input.dispatchKeyEvent', params }));
    case 'key':
      return keyEvents(action).map((params) => ({ method: 'Input.dispatchKeyEvent', params }));
  }
}

export function describeAttachError(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  if (/already attached/i.test(m)) return 'another debugger (for example the DevTools) is attached to this tab';
  if (/Cannot access|Cannot attach/i.test(m)) return 'the browser does not allow debugging this page';
  return m;
}

export interface TrustedInputDeps {
  /** Whether the user turned trusted input on. */
  enabled(): Promise<boolean>;
  /** Maps a point in a subframe's viewport to the top frame's viewport. */
  toTopFrame(tabId: number, frameId: number, x: number, y: number): Promise<{ x: number; y: number }>;
}

export class TrustedInput {
  private readonly armed = new Map<number, number>();
  private readonly attached = new Set<number>();
  private readonly detachTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly cancelledAt = new Map<number, number>();
  private listening = false;

  constructor(private readonly deps: TrustedInputDeps) {}

  /** Runs a page action during which the tab's content script may request trusted input. */
  async run<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
    this.armed.set(tabId, (this.armed.get(tabId) ?? 0) + 1);
    try {
      return await fn();
    } finally {
      const n = (this.armed.get(tabId) ?? 1) - 1;
      if (n > 0) this.armed.set(tabId, n);
      else this.armed.delete(tabId);
    }
  }

  /** Performs one trusted input for a frame of a tab. Throws a readable reason when it cannot. */
  async perform(tabId: number, frameId: number, action: TrustedAction): Promise<void> {
    if (!this.armed.has(tabId)) throw new Error('trusted input is only available while IAW performs an action');
    if (!(await this.deps.enabled())) throw new Error('trusted input is turned off');
    if (!chrome.debugger || !(await chrome.permissions.contains({ permissions: ['debugger'] }))) throw new Error('the "debugger" permission has not been granted');
    const cancelled = this.cancelledAt.get(tabId);
    if (cancelled !== undefined && Date.now() - cancelled < CANCEL_BACKOFF_MS) throw new Error('the debugging session was cancelled in the browser');

    let resolved = action;
    if ((action.kind === 'click' || action.kind === 'hover') && frameId !== 0) {
      resolved = { ...action, ...(await this.deps.toTopFrame(tabId, frameId, action.x, action.y)) };
    }
    await this.attach(tabId);
    const target = { tabId };
    try {
      for (const call of cdpCalls(resolved)) await chrome.debugger.sendCommand(target, call.method, call.params);
    } finally {
      this.scheduleDetach(tabId);
    }
  }

  /**
   * Captures a tab that is not visible (a background tab of the task) with
   * Page.captureScreenshot. Uses the same opt-in, permission and attachment
   * as trusted input. Returns a JPEG as base64, or throws a readable reason.
   */
  async captureBackground(tabId: number, timeoutMs = 8_000): Promise<string> {
    if (!(await this.deps.enabled())) throw new Error('trusted input is turned off');
    if (!chrome.debugger || !(await chrome.permissions.contains({ permissions: ['debugger'] }))) throw new Error('the "debugger" permission has not been granted');
    const cancelled = this.cancelledAt.get(tabId);
    if (cancelled !== undefined && Date.now() - cancelled < CANCEL_BACKOFF_MS) throw new Error('the debugging session was cancelled in the browser');
    await this.attach(tabId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const shot = chrome.debugger.sendCommand({ tabId }, 'Page.captureScreenshot', { format: 'jpeg', quality: 70 }) as Promise<{ data?: string } | undefined>;
      const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('the browser did not render the background tab in time')), timeoutMs)));
      const res = await Promise.race([shot, timeout]);
      if (!res?.data) throw new Error('the browser returned no image');
      return res.data;
    } finally {
      clearTimeout(timer);
      this.scheduleDetach(tabId);
    }
  }

  /** Detaches from a tab now (tab closed, setting turned off). */
  async release(tabId?: number): Promise<void> {
    const tabs = tabId === undefined ? [...this.attached] : [tabId];
    for (const t of tabs) {
      clearTimeout(this.detachTimers.get(t));
      this.detachTimers.delete(t);
      if (!this.attached.delete(t)) continue;
      await chrome.debugger?.detach({ tabId: t }).catch(() => undefined);
    }
    if (tabId !== undefined) this.cancelledAt.delete(tabId);
  }

  private async attach(tabId: number) {
    if (this.attached.has(tabId)) return;
    this.listen();
    try {
      await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
    } catch (err) {
      throw new Error(describeAttachError(err));
    }
    this.attached.add(tabId);
    log.debug('debugger attached', tabId);
  }

  private scheduleDetach(tabId: number) {
    clearTimeout(this.detachTimers.get(tabId));
    this.detachTimers.set(
      tabId,
      setTimeout(() => void this.release(tabId).then(() => log.debug('debugger detached', tabId)), DETACH_AFTER_MS),
    );
  }

  private listen() {
    if (this.listening || !chrome.debugger) return;
    this.listening = true;
    chrome.debugger.onDetach.addListener((source, reason) => {
      if (source.tabId === undefined) return;
      this.attached.delete(source.tabId);
      clearTimeout(this.detachTimers.get(source.tabId));
      this.detachTimers.delete(source.tabId);
      if (reason === 'canceled_by_user') this.cancelledAt.set(source.tabId, Date.now());
    });
  }
}
