import {
  composedContains,
  deepActiveElement,
  deepElementFromPoint,
  describeElement,
  getRole,
  isDisabled,
  isEditable,
  isOwnUi,
  isRendered,
  tagOf,
} from './semantics';
import type { FileAttachment, KeyModifiers, TrustedAction } from '../../shared/tools';

/** Low-level page interactions using native DOM APIs. Throw ActionError with actionable messages. */

export class ActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionError';
  }
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

// ---------- trusted input ----------

export type TrustedInputPort = (action: TrustedAction) => Promise<void>;

/**
 * Set by the tool host for the duration of one page tool when the user turned
 * trusted input on. Each action first tries the port; if it fails, the action
 * falls back to synthetic events and the reason is kept for the tool result.
 */
let trustedPort: TrustedInputPort | null = null;
let trustedNote = '';

export function useTrustedInput(port: TrustedInputPort | null) {
  trustedPort = port;
  trustedNote = '';
}

/** Why trusted input was not used in the current tool, if it was wanted. */
export const trustedInputNote = () => trustedNote;

const canUseTrusted = () => trustedPort !== null;

async function viaTrusted(action: TrustedAction): Promise<boolean> {
  if (!trustedPort) return false;
  try {
    await trustedPort(action);
    return true;
  } catch (err) {
    trustedNote = `Trusted input was not available (${err instanceof Error ? err.message : String(err)}); synthetic events were used instead.`;
    trustedPort = null;
    return false;
  }
}

/** Real input lands on whatever is at the point: never let it hit IAW's own UI. */
function pointIsFree(x: number, y: number): boolean {
  const hit = deepElementFromPoint(x, y);
  return !hit || !isOwnUi(hit);
}

export async function scrollIntoViewIfNeeded(el: Element) {
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
    await frame();
  }
}

function center(el: Element): { x: number; y: number } {
  const rects = el.getClientRects();
  const r = rects.length ? rects[0]! : el.getBoundingClientRect();
  return { x: Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y: Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)) };
}

/** Ensures the element would receive a real click at its center. Returns the element that actually gets hit. */
function hitTarget(el: Element): Element {
  const { x, y } = center(el);
  const hit = deepElementFromPoint(x, y);
  if (!hit || isOwnUi(hit)) return el;
  if (composedContains(el, hit) || composedContains(hit, el)) return hit;
  // A <label> for this control counts as a hit.
  if (hit.closest('label') && (hit.closest('label') as HTMLLabelElement).control === el) return hit;
  throw new ActionError(`${describeElement(el)} is covered by ${describeElement(hit)} (e.g. a dialog, cookie banner or overlay). Close or handle the covering element first.`);
}

function mouseInit(x: number, y: number, extra: MouseEventInit = {}): MouseEventInit {
  return { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x + screenX, screenY: y + screenY, view: window, button: 0, ...extra };
}

function prepare(el: Element) {
  if (!el.isConnected) throw new ActionError('Element is no longer on the page.');
  if (!isRendered(el)) throw new ActionError(`${describeElement(el)} is not visible. It may be hidden in a collapsed menu – open the menu first.`);
}

const isFileInput = (el: Element | null | undefined): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === 'file';

export async function click(el: Element): Promise<void> {
  if (isFileInput(el) || (el instanceof HTMLLabelElement && isFileInput(el.control))) {
    throw new ActionError(`${describeElement(el)} opens a file dialog that only the user can answer. Use upload_file with a file the user attached instead.`);
  }
  prepare(el);
  if (isDisabled(el)) throw new ActionError(`${describeElement(el)} is disabled.`);
  await scrollIntoViewIfNeeded(el);
  const target = hitTarget(el);
  const { x, y } = center(el);
  if (canUseTrusted() && pointIsFree(x, y) && (await viaTrusted({ kind: 'click', x, y }))) return;
  const pointer = (type: string, buttons: number) =>
    target.dispatchEvent(new PointerEvent(type, { ...mouseInit(x, y, { buttons }), pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  pointer('pointerover', 0);
  target.dispatchEvent(new MouseEvent('mouseover', mouseInit(x, y)));
  pointer('pointerdown', 1);
  const downOk = target.dispatchEvent(new MouseEvent('mousedown', mouseInit(x, y, { buttons: 1, detail: 1 })));
  if (downOk && el instanceof HTMLElement) {
    const focusable = el.closest<HTMLElement>('a[href],button,input,select,textarea,[tabindex],[contenteditable]');
    focusable?.focus({ preventScroll: true });
  }
  pointer('pointerup', 0);
  target.dispatchEvent(new MouseEvent('mouseup', mouseInit(x, y, { detail: 1 })));
  // dispatchEvent(click) runs activation behaviour (links, checkboxes, submit buttons).
  target.dispatchEvent(new MouseEvent('click', mouseInit(x, y, { detail: 1 })));
}

export async function hover(el: Element): Promise<void> {
  prepare(el);
  await scrollIntoViewIfNeeded(el);
  const { x, y } = center(el);
  if (canUseTrusted() && pointIsFree(x, y) && (await viaTrusted({ kind: 'hover', x, y }))) return;
  for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) {
    const bubbles = !type.endsWith('enter');
    const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
    el.dispatchEvent(new Ctor(type, { ...mouseInit(x, y), bubbles, pointerType: 'mouse' } as PointerEventInit));
  }
}

/** Finds the actual editable element for a target (label → control, wrapper → single input). */
export function resolveEditable(el: Element): HTMLElement {
  if (isEditable(el)) return el as HTMLElement;
  if (tagOf(el) === 'label' && (el as HTMLLabelElement).control && isEditable((el as HTMLLabelElement).control!)) return (el as HTMLLabelElement).control!;
  const inner = [...el.querySelectorAll('input, textarea, [contenteditable=""], [contenteditable="true"]')].filter((e) => isEditable(e) && isRendered(e));
  if (inner.length === 1) return inner[0] as HTMLElement;
  throw new ActionError(`${describeElement(el)} is not a text field${inner.length > 1 ? ' (it contains several fields – target one of them)' : ''}.`);
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  // Using the prototype setter keeps React/Vue value trackers in sync.
  if (setter) setter.call(el, value);
  else el.value = value;
}

function keyboard(el: Element, type: 'keydown' | 'keyup' | 'keypress', key: string, mods: Modifiers = NO_MODS) {
  return el.dispatchEvent(
    new KeyboardEvent(type, {
      key,
      code: codeFor(key),
      bubbles: true,
      cancelable: true,
      composed: true,
      ctrlKey: mods.ctrl,
      altKey: mods.alt,
      shiftKey: mods.shift,
      metaKey: mods.meta,
      keyCode: keyCodeFor(key),
      which: keyCodeFor(key),
    } as KeyboardEventInit),
  );
}

export async function typeText(target: Element, text: string, append = false): Promise<HTMLElement> {
  prepare(target);
  const el = resolveEditable(target);
  if (isDisabled(el)) throw new ActionError(`${describeElement(el)} is disabled.`);
  await scrollIntoViewIfNeeded(el);
  el.focus({ preventScroll: true });
  if (canUseTrusted() && (await typeTrusted(el, text, append))) return el;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const next = append ? el.value + text : text;
    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text }));
    const last = text.slice(-1);
    if (last) keyboard(el, 'keydown', last);
    setNativeValue(el, next);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    if (last) keyboard(el, 'keyup', last);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    // contenteditable: execCommand produces real input events understood by rich editors.
    const sel = getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(el);
      if (append) range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    const ok = document.execCommand('insertText', false, text);
    if (!ok) {
      el.textContent = append ? (el.textContent ?? '') + text : text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    }
  }
  return el;
}

/** Selects what typing should replace (everything, or nothing with the caret at the end). */
function selectForTyping(el: HTMLElement, append: boolean) {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (!append) return el.select();
    try {
      el.setSelectionRange(el.value.length, el.value.length);
    } catch {
      /* email/number inputs have no selection API; the caret already sits at the end after focus */
    }
    return;
  }
  const sel = getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  if (append) range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Texts up to this length are typed key by key with trusted input. */
const KEY_BY_KEY_MAX = 2000;
/** Of a longer text, the rest is inserted at once and this many last characters are typed. */
const TYPED_TAIL = 40;

/**
 * Types through trusted input. False if trusted input became unavailable
 * (nothing was changed then). Key by key, so sites that listen to keystrokes
 * see them; line breaks are Shift+Enter in multi-line fields (a plain Enter
 * often sends). Single-line inputs cannot hold line breaks: such text is
 * inserted, and the field drops them as it would for a paste.
 */
async function typeTrusted(el: HTMLElement, text: string, append: boolean): Promise<boolean> {
  selectForTyping(el, append);
  const normalized = text.replace(/\r\n?/g, '\n');
  const singleLine = el instanceof HTMLInputElement;
  if (normalized && !(singleLine && normalized.includes('\n'))) {
    if (normalized.length <= KEY_BY_KEY_MAX) return viaTrusted({ kind: 'typeChars', text: normalized });
    const head = normalized.slice(0, -TYPED_TAIL);
    return (await viaTrusted({ kind: 'insertText', text: head })) && viaTrusted({ kind: 'typeChars', text: normalized.slice(-TYPED_TAIL) });
  }
  if (text) return viaTrusted({ kind: 'insertText', text });
  if (append) return true;
  return viaTrusted({ kind: 'key', ...keyInfo('Delete'), mods: NO_MODS });
}

export function currentValue(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  return el.innerText;
}

type Modifiers = KeyModifiers;
const NO_MODS: Modifiers = { ctrl: false, alt: false, shift: false, meta: false };

const KEY_ALIASES: Record<string, string> = {
  enter: 'Enter',
  return: 'Enter',
  esc: 'Escape',
  escape: 'Escape',
  tab: 'Tab',
  space: ' ',
  spacebar: ' ',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

export function parseKey(spec: string): { key: string; mods: Modifiers } {
  const parts = spec.split('+').map((p) => p.trim()).filter(Boolean);
  const mods = { ...NO_MODS };
  let key = '';
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'control' || l === 'ctrl') mods.ctrl = true;
    else if (l === 'alt' || l === 'option') mods.alt = true;
    else if (l === 'shift') mods.shift = true;
    else if (l === 'meta' || l === 'cmd' || l === 'command') mods.meta = true;
    else key = KEY_ALIASES[l] ?? (p.length === 1 ? p : p[0]!.toUpperCase() + p.slice(1));
  }
  if (!key) throw new ActionError(`Invalid key "${spec}".`);
  return { key, mods };
}

function codeFor(key: string): string {
  if (key.length === 1) return /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /\d/.test(key) ? `Digit${key}` : key === ' ' ? 'Space' : '';
  return key;
}

const keyInfo = (key: string) => ({ key, code: codeFor(key), keyCode: keyCodeFor(key) });

function keyCodeFor(key: string): number {
  const map: Record<string, number> = { Enter: 13, Escape: 27, Tab: 9, ' ': 32, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, PageUp: 33, PageDown: 34 };
  return map[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

export function formOf(el: Element): HTMLFormElement | null {
  return (el as HTMLInputElement).form ?? el.closest('form');
}

/** Whether pressing Enter in this element would submit a form. */
export function enterSubmitsForm(el: Element): boolean {
  if (tagOf(el) === 'textarea' || (el instanceof HTMLElement && el.isContentEditable)) return false;
  return !!formOf(el) && (tagOf(el) === 'input' || tagOf(el) === 'button');
}

export async function pressKey(spec: string, target?: Element): Promise<Element> {
  const { key, mods } = parseKey(spec);
  const el = target ?? deepActiveElement() ?? document.body;
  if (target) {
    prepare(target);
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  }
  // Real key presses go to the focused element, and the browser performs their default actions itself.
  if (canUseTrusted() && (await viaTrusted({ kind: 'key', ...keyInfo(key), mods }))) return el;
  const notPrevented = keyboard(el, 'keydown', key, mods);
  if (key.length === 1 || key === 'Enter') keyboard(el, 'keypress', key, mods);

  // Emulate default actions that synthetic key events do not trigger.
  if (notPrevented) {
    const anyMod = mods.ctrl || mods.meta || mods.alt;
    if (key === 'Enter' && !anyMod) {
      const tag = tagOf(el);
      const role = getRole(el);
      if ((tag === 'a' || tag === 'button' || role === 'button' || role === 'link' || role === 'menuitem' || role === 'option' || role === 'tab') && el instanceof HTMLElement) el.click();
      else if (enterSubmitsForm(el)) {
        const form = formOf(el)!;
        const submitter = form.querySelector<HTMLElement>('button:not([type]), button[type="submit"], input[type="submit"]');
        form.requestSubmit(submitter && (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) ? submitter : undefined);
      } else if (tag === 'textarea' && el instanceof HTMLTextAreaElement) {
        setNativeValue(el, `${el.value}\n`);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }));
      }
    } else if (key === ' ' && !anyMod && el instanceof HTMLElement && ['button', 'checkbox', 'radio', 'switch'].includes(getRole(el)) && tagOf(el) !== 'input') {
      el.click();
    } else if (key === ' ' && el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      el.click();
    } else if (key === 'Tab') {
      const all = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => isRendered(e) && !isOwnUi(e));
      const idx = all.indexOf(el as HTMLElement);
      const next = all[(idx + (mods.shift ? -1 : 1) + all.length) % all.length];
      next?.focus();
    } else if (key === 'Backspace' && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      setNativeValue(el, el.value.slice(0, -1));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    } else if (key === 'Escape') {
      const dlg = el.closest('dialog[open]') as HTMLDialogElement | null;
      dlg?.close();
    } else if ((key === 'a' || key === 'A') && (mods.ctrl || mods.meta) && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      el.select();
    } else if (el instanceof HTMLSelectElement && (key === 'ArrowDown' || key === 'ArrowUp')) {
      const i = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + (key === 'ArrowDown' ? 1 : -1)));
      el.selectedIndex = i;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  keyboard(el, 'keyup', key, mods);
  return el;
}

/** Chooses an option of a native select with real arrow keys, as a keyboard user would. False when that did not work. */
async function selectTrusted(el: HTMLSelectElement, index: number): Promise<boolean> {
  // On macOS the arrow keys open the native popup instead of changing the value.
  if (/Mac/i.test(navigator.platform) || el.multiple) return false;
  el.focus({ preventScroll: true });
  for (let steps = 0; el.selectedIndex !== index && steps <= el.options.length; steps++) {
    const before = el.selectedIndex;
    const key = before < index ? 'ArrowDown' : 'ArrowUp';
    if (!(await viaTrusted({ kind: 'key', ...keyInfo(key), mods: NO_MODS }))) return false;
    if (el.selectedIndex === before) break;
  }
  return el.selectedIndex === index;
}

export async function selectOption(el: Element, option: string): Promise<string> {
  prepare(el);
  if (!(el instanceof HTMLSelectElement)) {
    throw new ActionError(`${describeElement(el)} is not a native <select>. Click it to open the list, then click the option.`);
  }
  if (el.disabled) throw new ActionError('The select is disabled.');
  const want = option.trim().toLowerCase();
  const opts = [...el.options];
  const match =
    opts.find((o) => o.label.trim().toLowerCase() === want || o.text.trim().toLowerCase() === want) ??
    opts.find((o) => o.value.toLowerCase() === want) ??
    opts.find((o) => o.label.toLowerCase().includes(want) || o.text.toLowerCase().includes(want));
  if (!match) throw new ActionError(`No option matching "${option}". Options: ${opts.slice(0, 25).map((o) => o.label || o.text).join(' | ')}`);
  if (match.disabled) throw new ActionError(`Option "${match.label}" is disabled.`);
  if (canUseTrusted() && (await selectTrusted(el, match.index))) return match.label || match.text;
  el.focus({ preventScroll: true });
  el.value = match.value;
  match.selected = true;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return match.label || match.text;
}

// ---------- file upload ----------

function toFile(a: FileAttachment): File {
  const bin = atob(a.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], a.name, { type: a.type, lastModified: Date.now() });
}

/**
 * The file input an upload targets: the element itself, the control of a
 * label, the only file input inside the element or one of its near ancestors
 * (styled upload buttons usually hide the real input next to them), or the
 * only file input in the document.
 */
export function fileInputFor(el: Element): HTMLInputElement | null {
  if (isFileInput(el)) return el;
  if (el instanceof HTMLLabelElement && isFileInput(el.control)) return el.control;
  const text = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase();
  const enabled = (root: ParentNode) => [...root.querySelectorAll<HTMLInputElement>('input[type="file"]')].filter((i) => !i.disabled);
  const inside = enabled(el);
  if (inside.length === 1) return inside[0]!;
  // An area that asks for dropped files is a drop zone, even with a file input elsewhere on the page.
  if (/\b(drop|drag)\b|ziehen|ablegen/.test(text)) return null;
  let scope = el.parentElement;
  for (let level = 0; scope && scope !== document.body && level < 3; level++, scope = scope.parentElement) {
    const inputs = enabled(scope);
    if (inputs.length === 1) return inputs[0]!;
    if (inputs.length > 1) return null;
  }
  // A button far from its hidden input: only when it says it uploads, and the page has a single file input.
  if (!/upload|file|browse|choose|attach|datei|hochladen|durchsuchen|auswählen|anhängen/.test(text)) return null;
  const all = enabled(document);
  return all.length === 1 ? all[0]! : null;
}

function acceptsFile(input: HTMLInputElement, file: File): boolean {
  const accept = input.accept.split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (!accept.length) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.some((a) => (a.startsWith('.') ? name.endsWith(a) : a.endsWith('/*') ? type.startsWith(a.slice(0, -1)) : type === a));
}

/** How long the page may take after the click before it opens a file picker. */
const PICKER_WAIT_MS = 1500;

/**
 * Clicks the element while the page-world file picker (background/filePicker.ts)
 * holds the files: if the page opens a picker – a file input it created, or
 * showOpenFilePicker() – it gets them. Null when no picker was opened.
 */
async function uploadThroughPicker(el: Element, attachments: FileAttachment[]): Promise<{ how: string; names: string[]; offered: number } | null> {
  const used = new Promise<{ how: string; names: string[]; offered: number } | null>((resolve) => {
    const done = (v: { how: string; names: string[]; offered: number } | null) => {
      removeEventListener('iaw-files-used', on);
      clearTimeout(timer);
      resolve(v);
    };
    const on = (e: Event) => {
      try {
        done(JSON.parse(String((e as CustomEvent).detail)));
      } catch {
        done(null);
      }
    };
    addEventListener('iaw-files-used', on);
    const timer = setTimeout(() => done(null), PICKER_WAIT_MS + 500);
  });
  dispatchEvent(new CustomEvent('iaw-files-offer', { detail: JSON.stringify({ ms: PICKER_WAIT_MS + 500, files: attachments.map((a) => ({ name: a.name, type: a.type, data: a.data })) }) }));
  try {
    await click(el);
    return await used;
  } finally {
    dispatchEvent(new CustomEvent('iaw-files-offer', { detail: JSON.stringify({ files: [] }) }));
  }
}

/** Pastes files into an editable element, as Ctrl+V with files on the clipboard would. True if the page handled it. */
function pasteFiles(el: HTMLElement, files: File[]): boolean {
  el.focus();
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true, clipboardData: dt }));
}

async function dropFiles(el: Element, files: File[]): Promise<boolean> {
  prepare(el);
  await scrollIntoViewIfNeeded(el);
  const { x, y } = center(el);
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  const drag = (type: string) => el.dispatchEvent(new DragEvent(type, { ...mouseInit(x, y), dataTransfer: dt }));
  drag('dragenter');
  drag('dragover');
  return !drag('drop');
}

/**
 * Uploads attached files to what the element stands for, trying in order:
 * a file input (the element, its label's control, or one nearby); pasting,
 * for text fields and editors; the file picker the page opens when the
 * element is clicked; dropping the files on it. Returns what happened.
 */
export async function uploadFiles(el: Element, attachments: FileAttachment[]): Promise<string> {
  if (!el.isConnected) throw new ActionError('Element is no longer on the page.');
  const files = attachments.map(toFile);
  const input = fileInputFor(el);
  const names = files.map((f) => `“${f.name}”`).join(', ');
  if (input) {
    if (files.length > 1 && !input.multiple) throw new ActionError(`${describeElement(input)} accepts only one file. Upload the files one at a time if the page offers several inputs.`);
    const rejected = files.filter((f) => !acceptsFile(input, f));
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const note = rejected.length ? ` Note: the input only accepts ${input.accept}, so the page may reject ${rejected.map((f) => `“${f.name}”`).join(', ')}.` : '';
    return `Put ${names} into the file input ${describeElement(input)}.${note}`;
  }
  if (isEditable(el)) {
    return pasteFiles(el as HTMLElement, files)
      ? `Pasted ${names} into ${describeElement(el)}.`
      : `Pasted ${names} into ${describeElement(el)}, but the page did not handle pasted files. Look for an upload button or a drop area instead.`;
  }
  const text = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase();
  const dropFirst = /\b(drop|drag)\b|ziehen|ablegen/.test(text);
  if (dropFirst && (await dropFiles(el, files))) return `Dropped ${names} on ${describeElement(el)}.`;
  const picked = await uploadThroughPicker(el, attachments);
  if (picked) {
    const via = picked.how === 'picker' ? 'the file picker the page opened' : 'the file input the page opened';
    const left = picked.offered > picked.names.length ? ` It takes one file at a time, so only “${picked.names[0]}” was uploaded; upload the others separately.` : '';
    return `Clicked ${describeElement(el)} and gave ${picked.names.map((n) => `“${n}”`).join(', ')} to ${via}.${left}`;
  }
  if (!dropFirst && (await dropFiles(el, files))) return `Clicked ${describeElement(el)} (no file picker opened) and dropped ${names} on it.`;
  return `${describeElement(el)} took no files: clicking it opened no file picker, and the page did not handle a drop. Find the file input, the upload button or the drop area.`;
}

export function checkedState(el: Element): boolean | null {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return el.checked;
  const aria = el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed');
  if (aria !== null) return aria === 'true';
  const inner = el.querySelector('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="switch"], [role="radio"]');
  return inner ? checkedState(inner) : null;
}

export async function setChecked(el: Element, checked: boolean): Promise<boolean> {
  let state = checkedState(el);
  if (state === null && tagOf(el) === 'label' && (el as HTMLLabelElement).control) state = checkedState((el as HTMLLabelElement).control!);
  if (state === null) throw new ActionError(`${describeElement(el)} is not a checkbox, radio or switch.`);
  if (state === checked) return state;
  const input = el instanceof HTMLInputElement ? el : null;
  // Visually-hidden native inputs are common: click their label instead.
  if (input && !isRendered(input) && input.labels?.[0]) await click(input.labels[0]);
  else await click(el);
  await frame();
  const after = checkedState(el) ?? (tagOf(el) === 'label' ? checkedState((el as HTMLLabelElement).control!) : null);
  return after ?? !checked;
}

function scrollableAncestor(el: Element | null): Element {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (/(auto|scroll|overlay)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 4) return n;
  }
  return document.scrollingElement ?? document.documentElement;
}

export async function scroll(direction: 'up' | 'down' | 'top' | 'bottom' | undefined, el: Element | undefined, amount = 0.8): Promise<string> {
  if (!direction) {
    if (!el) throw new ActionError('Provide a direction or a ref.');
    el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    await frame();
    return `Scrolled ${describeElement(el)} into view.`;
  }
  const container = el ? scrollableAncestor(el) : (document.scrollingElement ?? document.documentElement);
  const isRoot = container === document.scrollingElement || container === document.documentElement;
  const viewport = isRoot ? innerHeight : container.clientHeight;
  const before = container.scrollTop;
  const top =
    direction === 'top' ? 0 : direction === 'bottom' ? container.scrollHeight : before + (direction === 'down' ? 1 : -1) * viewport * Math.min(3, Math.max(0.1, amount));
  container.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
  await frame();
  await new Promise((r) => setTimeout(r, 120));
  const after = container.scrollTop;
  const max = container.scrollHeight - viewport;
  const where = after <= 0 ? 'at the top' : after >= max - 2 ? 'at the bottom' : `${Math.round((after / Math.max(1, max)) * 100)}% down`;
  if (Math.abs(after - before) < 1) return `Did not scroll – already ${where}${isRoot ? '' : ' of the container'}.`;
  return `Scrolled ${direction} by ${Math.round(Math.abs(after - before))}px; now ${where}${isRoot ? '' : ' of the container'}.`;
}
