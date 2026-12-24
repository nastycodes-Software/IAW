import { t, tn } from '../shared/i18n';
import type { ToolHost } from '../agent/runtime';
import { ACTION_TOOLS } from '../agent/toolDefs';
import type { ContentRequest } from '../shared/messages';
import type { FileAttachment, FramePointResponse, FrameSlot, PageState, PageToolResponse, ToolPreflight, ToolResult } from '../shared/tools';
import { createLogger } from '../shared/logger';
import { loadSettings } from '../platform/settingsStore';
import { comparePageStates, labelFrameMatches, originOf, parseTabKey, refPrefixFor, spliceFrames, targetFrame, targetTab } from './frames';
import { TrustedInput } from './trustedInput';
import { installDialogGuard } from './dialogGuard';
import { installFilePicker } from './filePicker';

const log = createLogger('tools');
const TOOL_TIMEOUT_MS = 45_000;
/** Child frames get a shorter leash: one slow ad frame must not stall get_page. */
const FRAME_TIMEOUT_MS = 8_000;
const MAX_FRAME_DEPTH = 3;
const MAX_FRAMES = 10;
/** Characters of child-frame outlines added to one get_page. */
const FRAME_BUDGET = 16_000;
const MAX_FIND_MATCHES = 25;
/** Characters of iframe text added to a read_text of the whole page. */
const FRAME_TEXT_BUDGET = 6_000;
/** Page tools that may ask for trusted input while they run. */
const INPUT_TOOLS = new Set(['click', 'hover', 'type_text', 'press_key', 'set_checked', 'select_option']);

export function isScriptableUrl(url: string | undefined): boolean {
  return !!url && /^https?:\/\//i.test(url) && !/^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i.test(url);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitForTabLoad(tabId: number, timeoutMs = 20_000): Promise<chrome.tabs.Tab> {
  const deadline = Date.now() + timeoutMs;
  await sleep(150);
  for (;;) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete' || Date.now() > deadline) return tab;
    await sleep(150);
  }
}

/**
 * One step back in the tab's history. chrome.tabs.goBack acts like the back
 * button, which skips pages the user never interacted with – such as the one a
 * task started on. history.back() does not skip; it needs a scriptable page.
 */
async function historyBack(tabId: number, before: string | undefined): Promise<void> {
  const ran = await chrome.scripting.executeScript({ target: { tabId }, func: () => history.back() }).then(
    () => true,
    () => false,
  );
  if (!ran) return void (await chrome.tabs.goBack(tabId).catch(() => undefined));
  // The navigation starts later than the call returns.
  for (const until = Date.now() + 1500; Date.now() < until; await sleep(100)) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.url !== before || tab.status === 'loading') return;
  }
}

/**
 * Makes sure the content bootstrap is running in a frame of the tab. The top
 * frame may lack it (pages opened before install/update); subframes only get
 * it on demand, when a task looks into them.
 */
export async function ensureContentScript(tabId: number, frameId = 0): Promise<void> {
  if (frameId === 0) {
    const tab = await chrome.tabs.get(tabId);
    if (!isScriptableUrl(tab.url)) throw new Error(`IAW cannot operate on this page (${tab.url ? new URL(tab.url).protocol : 'unknown'} pages are protected by the browser). Navigate to a website first.`);
  }
  const ping: ContentRequest = { type: 'iaw.ping' };
  const alive = await chrome.tabs.sendMessage(tabId, ping, { frameId }).catch(() => null);
  if (alive) return;
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['content.js'] });
}

function isDisconnectError(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /message port closed|Receiving end does not exist|back\/forward cache|frame was removed|No tab with id/i.test(m);
}

const isMissingFrameError = (err: unknown) => /No frame with id|frame was removed|Receiving end does not exist|Cannot access/i.test(err instanceof Error ? err.message : String(err));

/** Error for a ref whose iframe disappeared (the agent must observe again). */
class FrameGoneError extends Error {}

async function sendToPage(tabId: number, msg: ContentRequest, frameId = 0, timeoutMs = TOOL_TIMEOUT_MS): Promise<PageToolResponse> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The page did not respond in time. It may be busy or showing a native browser dialog (alert/confirm) that the user must close.')),
      timeoutMs,
    );
  });
  try {
    return (await Promise.race([chrome.tabs.sendMessage(tabId, msg, { frameId }), timeout])) as PageToolResponse;
  } finally {
    clearTimeout(timer);
  }
}

type Answered = Exclude<PageToolResponse, { ok: false } | { delegate: unknown }>;

// ---------- frame tokens ----------

/** token → frame, as reported by subframe content scripts (see content/dom/frames.ts). */
const frameTokens = new Map<string, { tabId: number; frameId: number }>();

export function recordFrameToken(tabId: number, frameId: number, token: string) {
  frameTokens.delete(token);
  frameTokens.set(token, { tabId, frameId });
  if (frameTokens.size > 2000) frameTokens.delete(frameTokens.keys().next().value!);
}

export function forgetFrameTokens(tabId: number) {
  for (const [token, f] of frameTokens) if (f.tabId === tabId) frameTokens.delete(token);
}

/** The newest token a frame reported (a frame may have been announced more than once). */
function tokenOfFrame(tabId: number, frameId: number): string | null {
  let found: string | null = null;
  for (const [token, f] of frameTokens) if (f.tabId === tabId && f.frameId === frameId) found = token;
  return found;
}

/**
 * Maps a point in a subframe's viewport to the top frame's viewport by asking
 * the frame that holds the iframe, level by level. Each level also checks
 * that the point is visible and not covered in that document.
 */
export async function pointInTopFrame(tabId: number, frameId: number, x: number, y: number): Promise<{ x: number; y: number }> {
  let point = { x, y };
  for (let hop = 0; frameId !== 0; hop++) {
    if (hop > MAX_FRAME_DEPTH) throw new Error('the iframe is nested too deeply');
    const token = tokenOfFrame(tabId, frameId);
    if (!token) throw new Error('the position of this iframe is unknown');
    const others = [...frameTokens.values()].filter((f) => f.tabId === tabId && f.frameId !== frameId && f.frameId !== 0).map((f) => f.frameId);
    let parent: { frameId: number; res: Extract<FramePointResponse, { found: true }> } | null = null;
    for (const candidate of [0, ...new Set(others)]) {
      const msg: ContentRequest = { type: 'iaw.framePoint', token, x: point.x, y: point.y };
      const res = (await chrome.tabs.sendMessage(tabId, msg, { frameId: candidate }).catch(() => null)) as FramePointResponse | null;
      if (res?.found) {
        parent = { frameId: candidate, res };
        break;
      }
    }
    if (!parent) throw new Error('the iframe holding the element was not found');
    if ('error' in parent.res) throw new Error(parent.res.error);
    point = { x: parent.res.x, y: parent.res.y };
    frameId = parent.frameId;
  }
  return point;
}

export const trustedInput = new TrustedInput({
  enabled: async () => (await loadSettings()).agent.trustedInput,
  toTopFrame: pointInTopFrame,
});

interface ChildFrame {
  frameId: number;
  title: string;
}

/**
 * Injects the content script into every usable subframe that lacks it, and
 * returns those frames. A cheap probe first, so tracking pixels and hidden ad
 * frames never get the full script.
 */
async function prepareFrames(tabId: number): Promise<ChildFrame[]> {
  const probes = await chrome.scripting
    .executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        let title = '';
        try {
          title = window.frameElement?.getAttribute('title') ?? '';
        } catch {
          /* cross-origin parent */
        }
        return { loaded: globalThis.__iawContentLoaded === true, w: innerWidth, h: innerHeight, title: title || document.title };
      },
    })
    .catch(() => []);
  const usable = probes.filter((p) => p.frameId !== 0 && p.result && p.result.w >= 24 && p.result.h >= 16).slice(0, MAX_FRAMES * 2);
  const missing = usable.filter((p) => !p.result!.loaded).map((p) => p.frameId);
  if (missing.length) await chrome.scripting.executeScript({ target: { tabId, frameIds: missing }, files: ['content.js'] }).catch((err: unknown) => log.debug('frame injection failed', err));
  return usable.map((p) => ({ frameId: p.frameId, title: String(p.result!.title ?? '').slice(0, 60) }));
}

type FrameStates = Map<number, { frameId: number; title: string; state: PageState | null }>;

/** Changes between two snapshots of one frame; null when either could not be read. */
function compareFrame(before?: { state: PageState | null }, after?: { state: PageState | null }): string[] | null {
  return before?.state && after?.state ? comparePageStates(before.state, after.state) : null;
}

async function pageSummary(tabId: number): Promise<string> {
  const tab = await chrome.tabs.get(tabId);
  return `URL: ${tab.url ?? 'unknown'}\nTitle: ${tab.title ?? ''}`;
}

async function captureScreenshot(tabId: number): Promise<ToolResult> {
  const tab = await chrome.tabs.get(tabId);
  let dataUrl: string;
  let note = '';
  if (tab.active) {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 });
  } else {
    // A background tab (another tab of the task): only through the debugger, when the user allowed it.
    try {
      dataUrl = `data:image/jpeg;base64,${await trustedInput.captureBackground(tabId)}`;
      note = ' (captured in the background)';
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        output: `Cannot take a screenshot: the tab is not visible, and capturing it in the background failed (${why}). Background tabs can be captured when the user turns on trusted input in IAW's settings. Otherwise use get_page or read_text.`,
        summary: t('Tab not visible'),
      };
    }
  }
  let data = dataUrl.slice(dataUrl.indexOf(',') + 1);
  // Downscale large captures to keep requests small.
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 1280 / bmp.width);
    if (scale < 1) {
      const canvas = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
      const bytes = new Uint8Array(await out.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      data = btoa(bin);
    }
  } catch (err) {
    log.debug('screenshot downscale failed', err);
  }
  return { ok: true, output: `Screenshot of the visible viewport${note}.\n${await pageSummary(tabId)}`, summary: note ? t('Captured background tab') : t('Captured viewport'), image: { mediaType: 'image/jpeg', data } };
}

/** A tab the task works in. `key` is the model-facing handle ("t1", "t2", …). */
export interface TaskTab {
  key: number;
  id: number;
}

/** Persisted state of a task's tabs, so a retry after a service-worker restart keeps them. */
export interface TaskTabsState {
  tabs: TaskTab[];
  current: number;
  groupId?: number;
}

export interface TabToolHostOptions {
  /** Title for the task's tab group. */
  title?: string;
  restore?: TaskTabsState;
  /** Called whenever the task's tabs change. */
  onTabsChanged?: (state: TaskTabsState) => void;
  /** A file the user attached to the task, by name. */
  attachment?: (name: string) => FileAttachment | undefined;
}

const BROWSER_ONLY = new Set(['navigate', 'go_back', 'screenshot', 'find', 'open_tab', 'list_tabs', 'switch_tab', 'close_tab']);
const MAX_TASK_TABS = 8;
const MAX_ROLE_LIST = 12;

const tabLabel = (key: number) => `t${key}`;

/**
 * ToolHost that drives the tabs of one task, including their iframes. The
 * task starts in its home tab ("t1"); open_tab adds tabs, which are grouped
 * in a tab group for the task. Refs carry their tab, so actions go to the tab
 * an element was observed in; tools without a ref use the current tab.
 */
export class TabToolHost implements ToolHost {
  private tabs: TaskTab[];
  private current: number;
  private groupId: number | undefined;

  constructor(
    homeTabId: number,
    private readonly opts: TabToolHostOptions = {},
  ) {
    const restored = opts.restore?.tabs[0]?.id === homeTabId ? opts.restore : undefined;
    this.tabs = restored?.tabs.map((t) => ({ ...t })) ?? [{ key: 1, id: homeTabId }];
    this.current = restored?.current ?? 1;
    this.groupId = restored?.groupId;
  }

  /** Chrome ids of the task's tabs, home tab first. */
  get tabIds(): number[] {
    return this.tabs.map((t) => t.id);
  }

  get homeTabId(): number {
    return this.tabs[0]!.id;
  }

  /** The user closed a tab: forget it. */
  forgetTab(tabId: number) {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab || tab.key === 1) return;
    this.tabs = this.tabs.filter((t) => t !== tab);
    if (this.current === tab.key) this.current = 1;
    this.changed();
  }

  private changed() {
    this.opts.onTabsChanged?.({ tabs: this.tabs.map((t) => ({ ...t })), current: this.current, groupId: this.groupId });
  }

  private tab(key: number): TaskTab {
    const tab = this.tabs.find((t) => t.key === key);
    if (!tab) throw new ToolInputError(`There is no tab ${tabLabel(key)} in this task. Call list_tabs to see the open tabs.`);
    return tab;
  }

  /** The tab a call targets: the one its ref names, else the current tab. */
  private tabFor(args: Record<string, unknown>): TaskTab {
    return this.tab(targetTab(args) ?? this.current);
  }

  private async summary(tab: TaskTab): Promise<string> {
    const head = this.tabs.length > 1 ? `Tab: ${tabLabel(tab.key)}\n` : '';
    return `${head}${await pageSummary(tab.id)}`;
  }

  /**
   * Runs a page tool in the frame that owns its target and follows
   * delegations (the target was an iframe, or focus is inside one).
   */
  private async callPage(tab: TaskTab, name: string, args: Record<string, unknown>, frameId: number, opts: { preflight?: boolean; maxChars?: number; timeoutMs?: number; files?: FileAttachment[] } = {}) {
    for (let hop = 0; hop <= MAX_FRAME_DEPTH; hop++) {
      const parent = frameId;
      try {
        await ensureContentScript(tab.id, frameId);
      } catch (err) {
        if (frameId !== 0 && isMissingFrameError(err)) throw new FrameGoneError('The iframe that held this element is gone (the page changed). Call get_page to observe the current state.');
        throw err;
      }
      if (!opts.preflight) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, world: 'MAIN', func: installDialogGuard }).catch((err: unknown) => log.debug('dialog guard failed', err));
        if (name === 'upload_file') await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, world: 'MAIN', func: installFilePicker }).catch((err: unknown) => log.debug('file picker failed', err));
      }
      const embedded = name === 'get_page' && frameId !== 0 ? { maxChars: opts.maxChars ?? 14_000 } : undefined;
      const res = await sendToPage(tab.id, { type: 'iaw.tool', name, args, preflight: opts.preflight, refPrefix: refPrefixFor(frameId, tab.key), embedded, files: opts.files }, frameId, opts.timeoutMs);
      if (!res) throw new Error('The page did not answer.');
      if (!res.ok) throw new Error(res.error);
      if ('delegate' in res) {
        const child = await this.frameForToken(tab.id, res.delegate.token, parent);
        if (child === null) throw new Error('The content of this iframe is not accessible to IAW.');
        frameId = child;
        args = res.delegate.args;
        continue;
      }
      return { res: res as Answered, frameId };
    }
    throw new Error('The target is nested too deeply in iframes.');
  }

  /**
   * Maps an iframe token to its frame id. Tokens arrive asynchronously; if
   * one is late, the frame may lack the content script: inject, ask the
   * parent to re-send its tokens, and wait once more.
   */
  private async frameForToken(tabId: number, token: string, parentFrameId: number): Promise<number | null> {
    for (const wait of [400, 1500]) {
      const deadline = Date.now() + wait;
      for (;;) {
        const hit = frameTokens.get(token);
        if (hit && hit.tabId === tabId) return hit.frameId;
        if (Date.now() > deadline) break;
        await sleep(25);
      }
      if (wait === 400) {
        await prepareFrames(tabId);
        await sendToPage(tabId, { type: 'iaw.repostFrameTokens' }, parentFrameId, FRAME_TIMEOUT_MS).catch(() => undefined);
      }
    }
    return null;
  }

  /** Splices child-frame outlines into a get_page result, recursively and within a budget. */
  private async expandFrames(tab: TaskTab, output: string, slots: FrameSlot[] | undefined, parentFrameId: number, args: Record<string, unknown>, level: number, budget: { left: number; frames: number; interactive: number }): Promise<string> {
    if (!slots?.length) return output;
    const children = new Map<string, string>();
    for (const slot of slots) {
      if (level > MAX_FRAME_DEPTH || budget.frames >= MAX_FRAMES || budget.left < 600) {
        children.set(slot.token, '(frame not expanded here: call get_page with scope set to this iframe\'s ref)');
        continue;
      }
      budget.frames++;
      try {
        const frameId = await this.frameForToken(tab.id, slot.token, parentFrameId);
        if (frameId === null) throw new Error('IAW cannot access this frame');
        const { res } = await this.callPage(tab, 'get_page', { full_page: args.full_page }, frameId, { maxChars: Math.min(8_000, budget.left), timeoutMs: FRAME_TIMEOUT_MS });
        if (!('result' in res)) throw new Error('Unexpected response.');
        budget.left -= res.result.output.length;
        budget.interactive += Number(/^(\d+) interactive/.exec(res.result.summary)?.[1] ?? 0);
        children.set(slot.token, await this.expandFrames(tab, res.result.output, res.result.frames, frameId, args, level + 1, budget));
      } catch (err) {
        children.set(slot.token, `(frame content not available: ${err instanceof Error ? err.message : String(err)})`);
      }
    }
    return spliceFrames(output, slots, children);
  }

  private async getPage(tab: TaskTab, args: Record<string, unknown>): Promise<ToolResult> {
    await prepareFrames(tab.id);
    const { res, frameId } = await this.callPage(tab, 'get_page', args, targetFrame(args));
    if (!('result' in res)) throw new Error('Unexpected response from page.');
    const { frames, ...result } = res.result;
    const budget = { left: FRAME_BUDGET, frames: 0, interactive: 0 };
    let output = await this.expandFrames(tab, result.output, frames, frameId, args, 1, budget);
    if (frameId !== 0) output = `${await this.summary(tab)}\nShowing the content of an iframe.\n\n${output}`;
    else if (this.tabs.length > 1) output = `Tab: ${tabLabel(tab.key)}\n${output}`;
    const own = Number(/^(\d+) interactive/.exec(result.summary)?.[1] ?? 0);
    const summary = budget.frames ? `${own + budget.interactive} interactive elements in ${budget.frames + 1} frames` : result.summary;
    return { ...result, output, summary };
  }

  private async find(tab: TaskTab, args: Record<string, unknown>): Promise<ToolResult> {
    const { res } = await this.callPage(tab, 'find', args, 0);
    if (!('result' in res)) throw new Error('Unexpected response from page.');
    const lines = res.result.output.split('\n').filter((l) => /^\[[^\]]+\] /.test(l));
    for (const frame of (await prepareFrames(tab.id)).slice(0, MAX_FRAMES)) {
      if (lines.length >= MAX_FIND_MATCHES) break;
      try {
        const sub = await this.callPage(tab, 'find', args, frame.frameId, { timeoutMs: FRAME_TIMEOUT_MS });
        if ('result' in sub.res) lines.push(...labelFrameMatches(sub.res.result.output, frame.title));
      } catch (err) {
        log.debug('find in frame failed', { frameId: frame.frameId, err });
      }
    }
    if (lines.length === 0) {
      if (!args.role || !args.query) return res.result;
      // Models guess roles ("text", "label"): a wrong one must not read as "not on the page".
      const any = await this.find(tab, { query: args.query });
      return /^\[/.test(any.output)
        ? { ...any, output: `(No ${JSON.stringify(args.role)} matches; other elements that do:)\n${any.output}` }
        : await this.findByRole(tab, args, any);
    }
    const shown = lines.slice(0, MAX_FIND_MATCHES);
    return { ok: true, output: shown.join('\n'), summary: tn(shown.length, '{n} match', '{n} matches') };
  }

  /** A query like "h1" or "main heading" names a kind of element, not its text: lists the elements of the role. */
  private async findByRole(tab: TaskTab, args: Record<string, unknown>, nothing: ToolResult): Promise<ToolResult> {
    const all = await this.find(tab, { role: args.role });
    if (!/^\[/.test(all.output)) return nothing;
    const lines = all.output.split('\n');
    const more = lines.length > MAX_ROLE_LIST ? `\n(${lines.length - MAX_ROLE_LIST} more)` : '';
    return { ...all, output: `(No element contains the text ${JSON.stringify(args.query)}. Elements with role ${JSON.stringify(args.role)}:)\n${lines.slice(0, MAX_ROLE_LIST).join('\n')}${more}` };
  }

  /** The attached files an upload_file call names. */
  private attachedFiles(names: unknown): FileAttachment[] {
    const wanted = Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : [];
    if (!wanted.length) throw new ToolInputError('Missing "files": name at least one file the user attached.');
    const found = wanted.map((n) => this.opts.attachment?.(n));
    const missing = wanted.filter((_, i) => !found[i]);
    if (missing.length) {
      throw new ToolInputError(
        `Not attached to this task: ${missing.map((n) => `“${n}”`).join(', ')}. Only files the user attached can be uploaded (attachments are kept until the browser stops IAW's background; then the user must attach them again).`,
      );
    }
    return found as FileAttachment[];
  }

  /** Whether a text is on the page, in the top frame or any iframe; returns where, or null. */
  private async textLocation(tab: TaskTab, text: string, frames: ChildFrame[]): Promise<string | null> {
    const has = async (frameId: number) => {
      const { res } = await this.callPage(tab, 'has_text', { text }, frameId, { timeoutMs: FRAME_TIMEOUT_MS });
      return 'result' in res && res.result.output === 'yes';
    };
    if (await has(0)) return '';
    for (const frame of frames) {
      if (await has(frame.frameId).catch(() => false)) return ` (in the iframe “${frame.title}”)`;
    }
    return null;
  }

  /** wait_for with a text: polls the top frame and every iframe. */
  private async waitForText(tab: TaskTab, args: Record<string, unknown>): Promise<ToolResult> {
    const text = String(args.text);
    const gone = args.gone === true;
    const seconds = Math.min(10, Math.max(0.1, typeof args.seconds === 'number' && Number.isFinite(args.seconds) ? args.seconds : 10));
    const deadline = Date.now() + seconds * 1000;
    let frames = (await prepareFrames(tab.id)).slice(0, MAX_FRAMES);
    let framesAt = Date.now();
    for (;;) {
      const where = await this.textLocation(tab, text, frames);
      if ((where === null) === gone) {
        return { ok: true, output: gone ? `“${text}” is gone.` : `“${text}” appeared${where}.`, summary: gone ? t('Text gone') : t('Text appeared') };
      }
      if (Date.now() > deadline) {
        return { ok: false, output: `Timed out after ${seconds}s: “${text}” ${gone ? `is still present${where}` : 'did not appear'}.`, summary: t('Timed out') };
      }
      await sleep(250);
      if (Date.now() - framesAt > 2000) {
        frames = (await prepareFrames(tab.id)).slice(0, MAX_FRAMES);
        framesAt = Date.now();
      }
    }
  }

  /** read_text of the whole page: the main content, followed by the text of its iframes. */
  private async readPageText(tab: TaskTab, args: Record<string, unknown>): Promise<ToolResult> {
    const { res } = await this.callPage(tab, 'read_text', args, 0);
    if (!('result' in res)) throw new Error('Unexpected response from page.');
    const result = res.result;
    if (typeof args.offset === 'number' && args.offset > 0) return result;
    const frames = (await prepareFrames(tab.id)).slice(0, MAX_FRAMES);
    if (!frames.length) return result;
    if (/\[… \d+ more characters/.test(result.output)) {
      result.output += `\n[This page also has ${frames.length} iframe${frames.length === 1 ? '' : 's'}. To read one, call read_text with its ref from get_page.]`;
      return result;
    }
    let left = FRAME_TEXT_BUDGET;
    const parts: string[] = [];
    for (const frame of frames) {
      if (left < 300) {
        parts.push(`[More iframes not shown here. To read one, call read_text with its ref from get_page.]`);
        break;
      }
      try {
        const sub = await this.callPage(tab, 'read_text', {}, frame.frameId, { timeoutMs: FRAME_TIMEOUT_MS });
        const body = 'result' in sub.res ? sub.res.result.output.trim() : '';
        if (!body || body === '(no text)') continue;
        const shown = body.length > left ? `${body.slice(0, left)}…` : body;
        left -= shown.length;
        parts.push(`[Text of the iframe “${frame.title}”]\n${shown}`);
      } catch (err) {
        log.debug('read_text in frame failed', { frameId: frame.frameId, err });
      }
    }
    if (parts.length) result.output += `\n\n${parts.join('\n\n')}`;
    return result;
  }

  /** A frame's coarse state, or null when it cannot be read. */
  private async frameState(tab: TaskTab, frameId: number): Promise<PageState | null> {
    try {
      const { res } = await this.callPage(tab, 'page_state', {}, frameId, { timeoutMs: FRAME_TIMEOUT_MS });
      return 'result' in res ? (JSON.parse(res.result.output) as PageState) : null;
    } catch {
      return null;
    }
  }

  /**
   * Coarse state of every frame but the one an action runs in: the top
   * document and the visible iframes. Null when the page has no other frame.
   */
  private async otherFrames(tab: TaskTab, acting: number): Promise<FrameStates | null> {
    const frames = [{ frameId: 0, title: '' }, ...(await prepareFrames(tab.id)).slice(0, MAX_FRAMES)].filter((f) => f.frameId !== acting);
    if (!frames.length) return null;
    const states = await Promise.all(frames.map(async (f) => ({ ...f, state: await this.frameState(tab, f.frameId) })));
    return new Map(states.map((f) => [f.frameId, f]));
  }

  /** What changed in the frames around an action, as lines for the tool result. */
  private async aroundAction(tab: TaskTab, acting: number, before: FrameStates | null): Promise<string> {
    if (!before) return '';
    const after = await this.otherFrames(tab, acting);
    const parts: string[] = [];
    if (acting !== 0) {
      const top = compareFrame(before.get(0), after?.get(0));
      if (top === null) parts.push('(This ran inside an iframe: only changes within that frame were observed. Call get_page if the surrounding page should have changed.)');
      else parts.push(top.length ? `Outside the iframe, the page changed:\n${top.join('\n')}` : 'The page around the iframe did not change visibly.');
    }
    for (const [id, f] of before) {
      if (id === 0) continue;
      const now = after?.get(id);
      if (!now) parts.push(`The iframe “${f.title}” is gone.`);
      else {
        const changes = compareFrame(f, now);
        if (changes?.length) parts.push(`In the iframe “${f.title}”, the page changed:\n${changes.join('\n')}`);
      }
    }
    for (const [id, f] of after ?? []) if (id !== 0 && !before.has(id)) parts.push(`A new iframe appeared: “${f.title}”.`);
    return parts.length ? `\n${parts.join('\n')}` : '';
  }

  // ---------- tabs ----------

  private async openTab(url: string): Promise<ToolResult> {
    if (this.tabs.length >= MAX_TASK_TABS) return { ok: false, output: `This task already has ${MAX_TASK_TABS} tabs. Close one with close_tab first.`, summary: t('Too many tabs') };
    const home = await chrome.tabs.get(this.homeTabId);
    const last = await chrome.tabs.get(this.tabs.at(-1)!.id).catch(() => home);
    const created = await chrome.tabs.create({ url, active: false, windowId: home.windowId, index: last.index + 1, openerTabId: home.id });
    const key = Math.max(...this.tabs.map((t) => t.key)) + 1;
    const tab = { key, id: created.id! };
    this.tabs.push(tab);
    this.current = key;
    await this.addToGroup(tab.id, home);
    this.changed();
    const loaded = await waitForTabLoad(tab.id);
    if (isScriptableUrl(loaded.url)) await ensureContentScript(tab.id).catch(() => undefined);
    return {
      ok: true,
      output: `Opened tab ${tabLabel(key)} in the background; it is now the current tab.\n${await this.summary(tab)}`,
      summary: t('Opened {tab}: {host}', { tab: tabLabel(key), host: hostOf(loaded.url ?? url) }),
      navigated: true,
    };
  }

  /** Puts a new tab in the task's tab group, creating it (with the home tab, unless that is in a group already). */
  private async addToGroup(tabId: number, home: chrome.tabs.Tab) {
    if (!chrome.tabs.group) return;
    try {
      if (this.groupId !== undefined) {
        try {
          await chrome.tabs.group({ groupId: this.groupId, tabIds: [tabId] });
          return;
        } catch {
          this.groupId = undefined; // the user removed the group
        }
      }
      const homeUngrouped = home.groupId === undefined || home.groupId === -1;
      this.groupId = await chrome.tabs.group({ tabIds: homeUngrouped ? [home.id!, tabId] : [tabId], createProperties: { windowId: home.windowId } });
      const title = this.opts.title ? `IAW · ${this.opts.title}` : 'IAW';
      await chrome.tabGroups?.update(this.groupId, { title: title.length > 40 ? `${title.slice(0, 39)}…` : title, color: 'blue' });
    } catch (err) {
      log.debug('tab grouping failed', err);
    }
  }

  private async listTabs(): Promise<ToolResult> {
    const lines: string[] = [];
    for (const t of [...this.tabs]) {
      const info = await chrome.tabs.get(t.id).catch(() => null);
      if (!info) {
        this.forgetTab(t.id);
        continue;
      }
      lines.push(`${tabLabel(t.key)}${t.key === this.current ? ' (current)' : ''}${t.key === 1 ? ' (where the task started)' : ''}: ${info.title ?? ''} – ${info.url ?? ''}`);
    }
    return { ok: true, output: lines.join('\n'), summary: tn(lines.length, '{n} tab', '{n} tabs') };
  }

  private async switchTab(args: Record<string, unknown>): Promise<ToolResult> {
    const key = parseTabKey(args.tab);
    if (key === undefined) throw new ToolInputError('Missing or invalid "tab", e.g. "t2". Call list_tabs to see the open tabs.');
    const tab = this.tab(key);
    await chrome.tabs.get(tab.id).catch(() => {
      this.forgetTab(tab.id);
      throw new ToolInputError(`Tab ${tabLabel(key)} was closed.`);
    });
    this.current = key;
    this.changed();
    return { ok: true, output: `Tab ${tabLabel(key)} is now the current tab. Observe it before acting.\n${await this.summary(tab)}`, summary: t('Switched to {tab}', { tab: tabLabel(key) }) };
  }

  private async closeTab(args: Record<string, unknown>): Promise<ToolResult> {
    const key = parseTabKey(args.tab);
    if (key === undefined) throw new ToolInputError('Missing or invalid "tab", e.g. "t2".');
    if (key === 1) return { ok: false, output: 'Tab t1 is where the task started; IAW does not close it.', summary: t('Cannot close t1') };
    const tab = this.tab(key);
    await chrome.tabs.remove(tab.id).catch(() => undefined);
    this.forgetTab(tab.id);
    return { ok: true, output: `Closed tab ${tabLabel(key)}. The current tab is ${tabLabel(this.current)}.`, summary: t('Closed {tab}', { tab: tabLabel(key) }) };
  }

  // ---------- ToolHost ----------

  async preflight(name: string, args: Record<string, unknown>): Promise<ToolPreflight | undefined> {
    const tab = name === 'switch_tab' || name === 'close_tab' ? this.tab(parseTabKey(args.tab) ?? this.current) : this.tabFor(args);
    if (BROWSER_ONLY.has(name)) return { pageUrl: (await chrome.tabs.get(tab.id)).url ?? '' };
    try {
      const { res, frameId } = await this.callPage(tab, name, args, targetFrame(args), { preflight: true });
      if (!('preflight' in res)) return undefined;
      const pf = res.preflight;
      if (frameId !== 0 && pf.target) pf.target = `${pf.target} (in an iframe from ${originOf(pf.pageUrl)})`;
      if (tab.key !== 1 && pf.target) pf.target = `${pf.target} (in tab ${tabLabel(tab.key)})`;
      return pf;
    } catch (err) {
      if (err instanceof FrameGoneError) throw new Error(err.message);
      throw err;
    }
  }

  async execute(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
    if (signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    try {
      return await this.executeIn(name, args);
    } catch (err) {
      if (err instanceof ToolInputError) return { ok: false, output: err.message, summary: err.message.length > 80 ? `${err.message.slice(0, 79)}…` : err.message };
      throw err;
    }
  }

  private async executeIn(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    switch (name) {
      case 'open_tab':
        return this.openTab(String(args.url));
      case 'list_tabs':
        return this.listTabs();
      case 'switch_tab':
        return this.switchTab(args);
      case 'close_tab':
        return this.closeTab(args);
    }
    const tab = this.tabFor(args);
    switch (name) {
      case 'navigate': {
        const url = String(args.url);
        await chrome.tabs.update(tab.id, { url });
        const loaded = await waitForTabLoad(tab.id);
        if (isScriptableUrl(loaded.url)) await ensureContentScript(tab.id).catch(() => undefined);
        return { ok: true, output: `Navigation finished.\n${await this.summary(tab)}`, summary: t('Opened {host}', { host: hostOf(loaded.url ?? url) }), navigated: true };
      }
      case 'go_back': {
        const before = (await chrome.tabs.get(tab.id)).url;
        await historyBack(tab.id, before);
        const loaded = await waitForTabLoad(tab.id);
        if (loaded.url === before) return { ok: false, output: 'Could not go back – there is no previous page in this tab.', summary: t('No history') };
        await ensureContentScript(tab.id).catch(() => undefined);
        return { ok: true, output: `Went back.\n${await this.summary(tab)}`, summary: t('Went back'), navigated: true };
      }
      case 'screenshot':
        return captureScreenshot(tab.id);
    }

    await ensureContentScript(tab.id);
    const urlBefore = (await chrome.tabs.get(tab.id)).url;
    const startFrame = targetFrame(args);
    try {
      if (name === 'get_page') return await this.getPage(tab, args);
      if (name === 'find') return await this.find(tab, args);
      if (name === 'wait_for' && typeof args.text === 'string' && args.text) return await this.waitForText(tab, args);
      if (name === 'read_text' && !args.ref) return await this.readPageText(tab, args);
      // An action: compare the other frames (top document, sibling iframes) before and after.
      const around = ACTION_TOOLS.has(name) ? await this.otherFrames(tab, startFrame) : null;
      const files = name === 'upload_file' ? this.attachedFiles(args.files) : undefined;
      const call = () => this.callPage(tab, name, args, startFrame, { files });
      const { res, frameId } = INPUT_TOOLS.has(name) ? await trustedInput.run(tab.id, call) : await call();
      if (!('result' in res)) throw new Error('Unexpected response from page.');
      const result = res.result;
      if (around && frameId === startFrame) {
        await sleep(150);
        result.output += await this.aroundAction(tab, frameId, around);
      }
      return result;
    } catch (err) {
      if (err instanceof FrameGoneError) return { ok: false, output: err.message, summary: t('Iframe gone') };
      if (!isDisconnectError(err)) throw err;
      // The page unloaded while handling the action – usually a navigation caused by it.
      const loaded = await waitForTabLoad(tab.id);
      if (isScriptableUrl(loaded.url)) await ensureContentScript(tab.id).catch(() => undefined);
      if (loaded.url !== urlBefore || (loaded.status === 'complete' && startFrame === 0)) {
        return {
          ok: true,
          output: `The action caused the page to navigate/reload.\n${await this.summary(tab)}\nObserve the new page before continuing.`,
          summary: t('Page navigated'),
          navigated: true,
        };
      }
      if (startFrame !== 0) {
        return {
          ok: true,
          output: 'The iframe reloaded or was removed during the action (for example by a form submission inside it). Call get_page to observe the result.',
          summary: t('Iframe reloaded'),
        };
      }
      throw err;
    }
  }
}

/** Mistakes in the model's arguments: reported to the model as a failed result. */
class ToolInputError extends Error {}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
