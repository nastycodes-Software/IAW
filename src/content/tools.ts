import { localizeTarget, msg, t, tn } from '../shared/i18n';
import type { PageToolResponse, ToolPreflight, ToolResult } from '../shared/tools';
import type { FileAttachment, TrustedAction } from '../shared/tools';
import { ActionError, click, currentValue, enterSubmitsForm, formOf, hover, pressKey, resolveEditable, scroll, selectOption, setChecked, trustedInputNote, typeText, uploadFiles, useTrustedInput } from './dom/actions';
import { elementFacts, formButton, openFieldsBeforeSubmit } from './dom/facts';
import { frameToken } from './dom/frames';
import { hasVisibleEffect, describeEffects, pageState, withEffects, type Effects } from './dom/observe';
import { armDialogs, describeDialogs, disarmDialogs, keepDialogsAnswered, lastDialogText, takeDialogs } from './dom/dialogs';
import type { RefRegistry } from './dom/refs';
import { collapse, deepActiveElement, describeElement } from './dom/semantics';
import { pageHeader, snapshot } from './dom/snapshot';
import { findElements, readText, selectionInfo } from './dom/text';
import type { AgentIndicator } from './indicator';

/** Executes page tools inside the content script. Never throws: errors become failed results. */

export interface PageToolEnv {
  refs: RefRegistry;
  indicator: AgentIndicator;
  redactValues: () => boolean;
  /** Set when this outline is spliced into a parent frame's get_page. */
  embedded?: { maxChars: number };
  /** Delivers input as trusted browser input; set when the user turned trusted input on. */
  trustedInput?: (action: TrustedAction) => Promise<void>;
  /** upload_file only: the attached files the call names. */
  files?: FileAttachment[];
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

class ToolInputError extends Error {}

/** Thrown when the call must run in a child frame (the target is an iframe, or focus is inside one). */
class Delegate {
  constructor(
    readonly token: string,
    readonly args: Record<string, unknown>,
  ) {}
}

/** Delegates to the frame behind `el` if it is an iframe. */
function delegateIfFrame(el: Element | null | undefined, args: Record<string, unknown>, drop: string[]) {
  const token = el ? frameToken(el) : null;
  if (!token) return;
  const rest = { ...args };
  for (const k of drop) delete rest[k];
  throw new Delegate(token, rest);
}

function resolveRef(env: PageToolEnv, args: Record<string, unknown>, required = true): { el: Element; note: string } | null {
  const ref = str(args.ref);
  if (!ref) {
    if (required) throw new ToolInputError('Missing "ref". Use a ref from get_page or find.');
    return null;
  }
  const res = env.refs.resolve(ref);
  if ('error' in res) throw new ToolInputError(res.error);
  if (res.recovered) env.refs.ackRecovered(ref);
  return { el: res.el, note: res.recovered ? `(Note: ${ref} was re-rendered by the page and has been re-located.)\n` : '' };
}

function editableOrSelf(el: Element): Element {
  try {
    return resolveEditable(el);
  } catch {
    return el; // not a text field: executing the tool reports it
  }
}

/**
 * The container get_page is restricted to. Small models invent a scope on their
 * first call; reading is harmless, so an unknown ref shows the whole page
 * instead of costing a step. Actions never fall back like this.
 */
function resolveScope(env: PageToolEnv, ref: string): { el?: Element; note: string } {
  if (/^\s*t\d+\s*$/.test(ref)) return { note: '' }; // a tab handle: the background already chose the tab
  const res = env.refs.resolve(ref);
  if ('error' in res) return { note: `(Note: there is no element ${JSON.stringify(ref)}, so scope was ignored and everything is shown.)\n` };
  return resolveRef(env, { ref })!;
}

export async function preflightTool(env: PageToolEnv, name: string, args: Record<string, unknown>): Promise<ToolPreflight> {
  const pf: ToolPreflight = { pageUrl: location.href };
  const ref = str(args.ref);
  let el: Element | null = null;
  if (ref) {
    const res = env.refs.resolve(ref);
    if ('error' in res) throw new ToolInputError(res.error);
    el = res.el;
  } else if (name === 'press_key') {
    el = deepActiveElement();
    delegateIfFrame(el, args, []);
  }
  if (args.accept_dialog === true) pf.dialogText = lastDialogText();
  // Typing into a label or wrapper lands in its field: judge the field, or a password or a submission would go unnoticed.
  if (el && name === 'type_text') el = editableOrSelf(el);
  if (el) {
    pf.target = describeElement(el);
    pf.facts = elementFacts(el);
    if (name === 'press_key' || name === 'type_text') {
      const key = str(args.key)?.toLowerCase();
      if (name === 'type_text' && args.submit === true && openFieldsBeforeSubmit(el)) pf.submitHeld = true;
      pf.submitsForm = !pf.submitHeld && (name === 'type_text' ? args.submit === true : key === 'enter' || key === 'return') && enterSubmitsForm(el);
    }
  }
  return pf;
}

/** Explains why a form did not submit (native constraint validation). */
function formValidityNote(el: Element): string {
  const form = formOf(el);
  if (!form || !form.isConnected || form.noValidate || form.checkValidity()) return '';
  const invalid = [...form.elements]
    .filter((c): c is HTMLInputElement => 'validity' in c && !(c as HTMLInputElement).validity.valid)
    .slice(0, 6)
    .map((c) => `${describeElement(c)}: ${c.validationMessage}`);
  return invalid.length ? `\nThe form has invalid fields and the browser will not submit it:\n- ${invalid.join('\n- ')}` : '';
}

const SCROLL_WORDS = { up: msg('up'), down: msg('down'), top: msg('to the top'), bottom: msg('to the bottom') } as const;

/** How the current action answers native confirm/prompt dialogs (set per tool call). */
let dialogAnswer: { accept: boolean; text?: string } = { accept: false };

async function act(env: PageToolEnv, el: Element, label: string, fn: () => Promise<void> | void, warnIfNoChange = true, checkForm = false) {
  env.indicator.pointAt(el, label);
  await new Promise((r) => setTimeout(r, env.indicator.reducedMotion || !env.indicator.enabled ? 0 : 220));
  const since = armDialogs(dialogAnswer.accept, dialogAnswer.text);
  let effects: Effects;
  let dialogs: ReturnType<typeof disarmDialogs> = [];
  try {
    effects = await withEffects(el, fn, { redactValues: env.redactValues() });
  } finally {
    dialogs = disarmDialogs(since);
  }
  const formNote = checkForm && el.isConnected && effects.urlAfter === effects.urlBefore ? formValidityNote(el) : '';
  const text = [describeDialogs(dialogs), describeEffects(effects, warnIfNoChange && !formNote && !dialogs.length) + formNote].filter(Boolean).join('\n');
  return { effects, text };
}

export async function runPageTool(env: PageToolEnv, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  dialogAnswer = { accept: args.accept_dialog === true, text: str(args.dialog_text) };
  switch (name) {
    case 'get_page': {
      const scope = str(args.scope) ? resolveScope(env, str(args.scope)!) : null;
      delegateIfFrame(scope?.el, args, ['scope']);
      const snap = snapshot(env.refs, { scope: scope?.el, fullPage: args.full_page !== false, redactValues: env.redactValues(), maxChars: env.embedded?.maxChars });
      const summary = snap.truncated
        ? tn(snap.interactiveCount, '{n} interactive element (truncated)', '{n} interactive elements (truncated)')
        : tn(snap.interactiveCount, '{n} interactive element', '{n} interactive elements');
      if (env.embedded) {
        // self.origin is the inherited origin for srcdoc/about:blank frames (location.origin says "null").
        const head = `(frame content from ${self.origin === 'null' ? 'an opaque (sandboxed) origin' : self.origin})`;
        return { ok: true, output: `${head}\n${scope?.note ?? ''}${snap.text || '(no visible content)'}`, summary, frames: snap.frames.map((f) => ({ ...f, line: f.line + (scope?.note ? 2 : 1) })) };
      }
      const sel = selectionInfo();
      const prefix = `${pageHeader()}\n${sel ? `Selected text: “${collapse(sel.text, 300)}”\n` : ''}\n${scope?.note ?? ''}`;
      const offset = prefix.split('\n').length - 1;
      return { ok: true, output: `${prefix}${snap.text || '(no visible content)'}`, summary, frames: snap.frames.map((f) => ({ ...f, line: f.line + offset })) };
    }
    case 'find': {
      const query = str(args.query) ?? '';
      if (!query.trim() && !str(args.role)) throw new ToolInputError('Missing "query".');
      const matches = findElements(env.refs, query, str(args.role));
      if (matches.length === 0) return { ok: true, output: `No elements matching "${query}". Try a different wording, get_page, or scroll.`, summary: t('No matches') };
      return { ok: true, output: matches.map((m) => `[${m.ref}] ${m.line}`).join('\n'), summary: tn(matches.length, '{n} match', '{n} matches') };
    }
    case 'read_text': {
      const target = resolveRef(env, args, false);
      delegateIfFrame(target?.el, args, ['ref']);
      const { text, total, nextOffset } = readText(target?.el ?? null, num(args.offset) ?? 0);
      const tail = nextOffset !== null ? `\n[… ${total - nextOffset} more characters. Call read_text with offset ${nextOffset} to continue.]` : '';
      return { ok: true, output: `${target?.note ?? ''}${text || '(no text)'}${tail}`, summary: t('{n} of {total} characters', { n: text.length, total }) };
    }
    case 'get_selection': {
      const sel = selectionInfo();
      if (!sel) return { ok: true, output: 'No text is selected.', summary: t('Nothing selected') };
      return { ok: true, output: `Selected text:\n${sel.text}\n\nSurrounding context:\n${sel.context}`, summary: tn(sel.text.length, '{n} character selected', '{n} characters selected') };
    }
    case 'click': {
      const { el, note } = resolveRef(env, args)!;
      const desc = describeElement(el);
      const shown = localizeTarget(desc);
      const { text } = await act(env, el, t('Click {target}', { target: shown }), () => click(el), true, elementFacts(el).isSubmit);
      return { ok: true, output: `${note}Clicked ${desc}.\n${text}`, summary: t('Clicked {target}', { target: shown }) };
    }
    case 'hover': {
      const { el, note } = resolveRef(env, args)!;
      const desc = describeElement(el);
      const shown = localizeTarget(desc);
      const { text } = await act(env, el, t('Hover {target}', { target: shown }), () => hover(el), false);
      return { ok: true, output: `${note}Hovering ${desc}.\n${text}`, summary: t('Hovered {target}', { target: shown }) };
    }
    case 'type_text': {
      const { el, note } = resolveRef(env, args)!;
      const value = str(args.text);
      if (value === undefined) throw new ToolInputError('Missing "text".');
      let field: HTMLElement | null = null;
      const held = args.submit === true ? openFieldsBeforeSubmit(editableOrSelf(el)) : null;
      const submit = args.submit === true && !held;
      const { text, effects } = await act(
        env,
        el,
        t('Type into {target}', { target: localizeTarget(describeElement(el)) }),
        async () => {
          field = await typeText(el, value, args.append === true);
          if (submit) await pressKey('Enter', field);
        },
        false,
      );
      const f = field as HTMLElement | null;
      const actual = f && f.isConnected ? currentValue(f) : null;
      const isPassword = f instanceof HTMLInputElement && f.type === 'password';
      const expected = args.append === true ? null : value;
      const matches = actual === null || expected === null || actual.trim() === expected.trim() || submit;
      const shown = isPassword ? `[hidden, ${actual?.length ?? 0} chars]` : JSON.stringify(collapse(actual ?? '', 300));
      const verdict = actual === null ? 'The field is no longer on the page.' : `Field value is now ${shown}.`;
      const warn = matches ? '' : '\nWARNING: the field value differs from the requested text – the page may have reformatted or rejected the input.';
      // Small models take typing for the whole job ("code applied"): name the button that finishes it.
      const enterDidNothing = submit && !hasVisibleEffect(effects) && !effects.announcements.length;
      const button = submit && !enterDidNothing ? null : formButton(f ?? el);
      const finish = button ? `click [${env.refs.refFor(button)}] ${describeElement(button)} once` : '';
      const heldNote = held
        ? `\nThe form was NOT submitted: it has other fields (${held.fields.slice(0, 6).join(', ')}${held.fields.length > 6 ? ', …' : ''}). Fill in those the task needs, then ${finish}.`
        : finish
          ? `\n${enterDidNothing ? 'Enter was pressed, but nothing happened: the text is only entered.' : 'The text is only entered.'} If the task wants it submitted, saved or applied, ${finish} when the fields are filled.`
          : '';
      return {
        ok: matches,
        output: `${note}Typed into ${describeElement(f ?? el)}. ${verdict}${warn}${heldNote}${text ? `\n${text}` : ''}`,
        ...(button ? { unfinished: { field: describeElement(f ?? el), button: describeElement(button), ref: env.refs.refFor(button) } } : {}),
        summary: matches ? tn(value.length, 'Typed {n} character', 'Typed {n} characters') : t('Value differs after typing'),
      };
    }
    case 'press_key': {
      const key = str(args.key);
      if (!key) throw new ToolInputError('Missing "key".');
      const target = resolveRef(env, args, false);
      if (!target) delegateIfFrame(deepActiveElement(), args, []);
      const anchor = target?.el ?? deepActiveElement() ?? document.body;
      let pressedOn: Element = anchor;
      const { text } = await act(
        env,
        anchor,
        t('Press {key}', { key }),
        async () => {
          pressedOn = await pressKey(key, target?.el);
        },
        true,
        /^(enter|return)$/i.test(key) && enterSubmitsForm(anchor),
      );
      return { ok: true, output: `${target?.note ?? ''}Pressed ${key} on ${describeElement(pressedOn)}.\n${text}`, summary: t('Pressed {key}', { key }) };
    }
    case 'select_option': {
      const { el, note } = resolveRef(env, args)!;
      const option = str(args.option);
      if (!option) throw new ToolInputError('Missing "option".');
      let chosen = '';
      const { text } = await act(env, el, t('Select “{option}”', { option }), async () => void (chosen = await selectOption(el, option)), false);
      return { ok: true, output: `${note}Selected “${chosen}” in ${describeElement(el)}.\n${text}`, summary: t('Selected “{option}”', { option: chosen }) };
    }
    case 'upload_file': {
      const { el, note } = resolveRef(env, args)!;
      if (!env.files?.length) throw new ToolInputError('No attached files were provided for this upload.');
      let done = '';
      const shown = localizeTarget(describeElement(el));
      const { text } = await act(env, el, t('Upload to {target}', { target: shown }), async () => {
        done = await uploadFiles(el, env.files!);
      });
      return { ok: true, output: `${note}${done}\n${text}`, summary: tn(env.files.length, 'Uploaded {n} file', 'Uploaded {n} files') };
    }
    case 'set_checked': {
      const { el, note } = resolveRef(env, args)!;
      const want = args.checked === true;
      let after = !want;
      const { text } = await act(env, el, want ? t('Check') : t('Uncheck'), async () => {
        after = await setChecked(el, want);
      });
      const ok = after === want;
      return {
        ok,
        output: `${note}${describeElement(el)} is now ${after ? 'checked' : 'unchecked'}${ok ? '' : ' – the change did not take effect'}.\n${text}`,
        summary: ok ? (want ? t('Checked') : t('Unchecked')) : t('State unchanged'),
      };
    }
    case 'scroll': {
      const target = resolveRef(env, args, false);
      const dir = str(args.direction) as 'up' | 'down' | 'top' | 'bottom' | undefined;
      if (dir && !['up', 'down', 'top', 'bottom'].includes(dir)) throw new ToolInputError('direction must be up, down, top or bottom.');
      // Scrolling *inside* an iframe happens in its own document.
      if (dir) delegateIfFrame(target?.el, args, ['ref']);
      const msg = await scroll(dir, target?.el, num(args.amount));
      const summary = dir ? t('Scrolled {direction}', { direction: t(SCROLL_WORDS[dir]) }) : t('Scrolled to {target}', { target: localizeTarget(target ? describeElement(target.el) : '') });
      return { ok: true, output: `${target?.note ?? ''}${msg}\n${pageHeader().split('\n')[2]}`, summary };
    }
    case 'wait_for': {
      const text = str(args.text);
      const seconds = Math.min(10, Math.max(0.1, num(args.seconds) ?? (text ? 10 : 1)));
      const deadline = performance.now() + seconds * 1000;
      if (!text) {
        await new Promise((r) => setTimeout(r, seconds * 1000));
        return { ok: true, output: `Waited ${seconds}s.`, summary: t('Waited {s}s', { s: seconds }) };
      }
      const needle = text.toLowerCase();
      for (;;) {
        const present = document.body.innerText.toLowerCase().includes(needle);
        if (present !== (args.gone === true)) return { ok: true, output: `“${text}” ${args.gone ? 'is gone' : 'appeared'}.`, summary: args.gone ? t('Text gone') : t('Text appeared') };
        if (performance.now() > deadline) return { ok: false, output: `Timed out after ${seconds}s: “${text}” ${args.gone ? 'is still present' : 'did not appear'}.`, summary: t('Timed out') };
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    // Internal tools of the background (not offered to the model).
    case 'has_text': {
      const needle = (str(args.text) ?? '').toLowerCase();
      return { ok: true, output: needle && document.body.innerText.toLowerCase().includes(needle) ? 'yes' : 'no', summary: '' };
    }
    case 'page_state':
      return { ok: true, output: JSON.stringify(pageState()), summary: '' };
    default:
      throw new ToolInputError(`Tool "${name}" is not available in the page.`);
  }
}

const INTERNAL_TOOLS = new Set(['has_text', 'page_state']);

export async function handleToolRequest(env: PageToolEnv, name: string, args: Record<string, unknown>, preflight: boolean, files?: FileAttachment[]): Promise<PageToolResponse> {
  if (files) env.files = files;
  try {
    if (preflight) return { ok: true, preflight: await preflightTool(env, name, args) };
    useTrustedInput(env.trustedInput ?? null);
    // Dialogs the page showed since IAW's last step in this frame (they were answered, not shown).
    // Internal tools (has_text, page_state) leave them for the next tool the agent sees.
    const earlier = INTERNAL_TOOLS.has(name) ? '' : describeDialogs(takeDialogs());
    keepDialogsAnswered();
    const result = await runPageTool(env, name, args);
    if (earlier) result.output = `Since IAW's last step, ${earlier.charAt(0).toLowerCase()}${earlier.slice(1)}\n${result.output}`;
    const note = trustedInputNote();
    if (note) result.output += `\n(${note})`;
    return { ok: true, result };
  } catch (err) {
    if (err instanceof Delegate) return { ok: true, delegate: { token: err.token, args: err.args } };
    if (err instanceof ToolInputError || err instanceof ActionError) {
      if (preflight) return { ok: false, error: err.message };
      return { ok: true, result: { ok: false, output: err.message, summary: err.message.length > 80 ? `${err.message.slice(0, 79)}…` : err.message } };
    }
    return { ok: false, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  } finally {
    useTrustedInput(null);
  }
}
