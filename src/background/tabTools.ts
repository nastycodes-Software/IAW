import type { ToolHost } from '../agent/runtime';
import { ACTION_TOOLS } from '../agent/toolDefs';
import type { ContentRequest } from '../shared/messages';
import type { FramePointResponse, FrameSlot, PageToolResponse, ToolPreflight, ToolResult } from '../shared/tools';
import { createLogger } from '../shared/logger';
import { loadSettings } from '../platform/settingsStore';
import { labelFrameMatches, originOf, refPrefixFor, spliceFrames, targetFrame } from './frames';
import { TrustedInput } from './trustedInput';

const log = createLogger('tools');
const TOOL_TIMEOUT_MS = 45_000;
/** Child frames get a shorter leash: one slow ad frame must not stall get_page. */
const FRAME_TIMEOUT_MS = 8_000;
const MAX_FRAME_DEPTH = 3;
const MAX_FRAMES = 10;
/** Characters of child-frame outlines added to one get_page. */
const FRAME_BUDGET = 16_000;
const MAX_FIND_MATCHES = 25;
/** Page tools that may ask for trusted input while they run. */
const INPUT_TOOLS = new Set(['click', 'hover', 'type_text', 'press_key', 'set_checked']);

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

async function pageSummary(tabId: number): Promise<string> {
  const tab = await chrome.tabs.get(tabId);
  return `URL: ${tab.url ?? 'unknown'}\nTitle: ${tab.title ?? ''}`;
}

async function captureScreenshot(tabId: number): Promise<ToolResult> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) return { ok: false, output: 'Cannot take a screenshot: the tab is not visible. Ask the user to switch to it.', summary: 'Tab not visible' };
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 });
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
  return { ok: true, output: `Screenshot of the visible viewport.\n${await pageSummary(tabId)}`, summary: 'Captured viewport', image: { mediaType: 'image/jpeg', data } };
}

/** ToolHost that drives a specific browser tab, including its iframes. */
export class TabToolHost implements ToolHost {
  constructor(readonly tabId: number) {}

  /**
   * Runs a page tool in the frame that owns its target and follows
   * delegations (the target was an iframe, or focus is inside one).
   */
  private async callPage(name: string, args: Record<string, unknown>, frameId: number, opts: { preflight?: boolean; maxChars?: number; timeoutMs?: number } = {}) {
    for (let hop = 0; hop <= MAX_FRAME_DEPTH; hop++) {
      const parent = frameId;
      try {
        await ensureContentScript(this.tabId, frameId);
      } catch (err) {
        if (frameId !== 0 && isMissingFrameError(err)) throw new FrameGoneError('The iframe that held this element is gone (the page changed). Call get_page to observe the current state.');
        throw err;
      }
      const embedded = name === 'get_page' && frameId !== 0 ? { maxChars: opts.maxChars ?? 14_000 } : undefined;
      const res = await sendToPage(this.tabId, { type: 'iaw.tool', name, args, preflight: opts.preflight, refPrefix: refPrefixFor(frameId), embedded }, frameId, opts.timeoutMs);
      if (!res) throw new Error('The page did not answer.');
      if (!res.ok) throw new Error(res.error);
      if ('delegate' in res) {
        const child = await this.frameForToken(res.delegate.token, parent);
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
  private async frameForToken(token: string, parentFrameId: number): Promise<number | null> {
    for (const wait of [400, 1500]) {
      const deadline = Date.now() + wait;
      for (;;) {
        const hit = frameTokens.get(token);
        if (hit && hit.tabId === this.tabId) return hit.frameId;
        if (Date.now() > deadline) break;
        await sleep(25);
      }
      if (wait === 400) {
        await prepareFrames(this.tabId);
        await sendToPage(this.tabId, { type: 'iaw.repostFrameTokens' }, parentFrameId, FRAME_TIMEOUT_MS).catch(() => undefined);
      }
    }
    return null;
  }

  /** Splices child-frame outlines into a get_page result, recursively and within a budget. */
  private async expandFrames(output: string, slots: FrameSlot[] | undefined, parentFrameId: number, args: Record<string, unknown>, level: number, budget: { left: number; frames: number; interactive: number }): Promise<string> {
    if (!slots?.length) return output;
    const children = new Map<string, string>();
    for (const slot of slots) {
      if (level > MAX_FRAME_DEPTH || budget.frames >= MAX_FRAMES || budget.left < 600) {
        children.set(slot.token, '(frame not expanded here: call get_page with scope set to this iframe\'s ref)');
        continue;
      }
      budget.frames++;
      try {
        const frameId = await this.frameForToken(slot.token, parentFrameId);
        if (frameId === null) throw new Error('IAW cannot access this frame');
        const { res } = await this.callPage('get_page', { full_page: args.full_page }, frameId, { maxChars: Math.min(8_000, budget.left), timeoutMs: FRAME_TIMEOUT_MS });
        if (!('result' in res)) throw new Error('Unexpected response.');
        budget.left -= res.result.output.length;
        budget.interactive += Number(/^(\d+) interactive/.exec(res.result.summary)?.[1] ?? 0);
        children.set(slot.token, await this.expandFrames(res.result.output, res.result.frames, frameId, args, level + 1, budget));
      } catch (err) {
        children.set(slot.token, `(frame content not available: ${err instanceof Error ? err.message : String(err)})`);
      }
    }
    return spliceFrames(output, slots, children);
  }

  private async getPage(args: Record<string, unknown>): Promise<ToolResult> {
    await prepareFrames(this.tabId);
    const { res, frameId } = await this.callPage('get_page', args, targetFrame(args));
    if (!('result' in res)) throw new Error('Unexpected response from page.');
    const { frames, ...result } = res.result;
    const budget = { left: FRAME_BUDGET, frames: 0, interactive: 0 };
    let output = await this.expandFrames(result.output, frames, frameId, args, 1, budget);
    if (frameId !== 0) output = `${await pageSummary(this.tabId)}\nShowing the content of an iframe.\n\n${output}`;
    const own = Number(/^(\d+) interactive/.exec(result.summary)?.[1] ?? 0);
    const summary = budget.frames ? `${own + budget.interactive} interactive elements in ${budget.frames + 1} frames` : result.summary;
    return { ...result, output, summary };
  }

  private async find(args: Record<string, unknown>): Promise<ToolResult> {
    const { res } = await this.callPage('find', args, 0);
    if (!('result' in res)) throw new Error('Unexpected response from page.');
    const lines = res.result.output.split('\n').filter((l) => /^\[[^\]]+\] /.test(l));
    for (const frame of (await prepareFrames(this.tabId)).slice(0, MAX_FRAMES)) {
      if (lines.length >= MAX_FIND_MATCHES) break;
      try {
        const sub = await this.callPage('find', args, frame.frameId, { timeoutMs: FRAME_TIMEOUT_MS });
        if ('result' in sub.res) lines.push(...labelFrameMatches(sub.res.result.output, frame.title));
      } catch (err) {
        log.debug('find in frame failed', { frameId: frame.frameId, err });
      }
    }
    if (lines.length === 0) return res.result;
    const shown = lines.slice(0, MAX_FIND_MATCHES);
    return { ok: true, output: shown.join('\n'), summary: `${shown.length} match${shown.length === 1 ? '' : 'es'}` };
  }

  async preflight(name: string, args: Record<string, unknown>): Promise<ToolPreflight | undefined> {
    const tab = await chrome.tabs.get(this.tabId);
    if (name === 'navigate' || name === 'go_back' || name === 'screenshot') return { pageUrl: tab.url ?? '' };
    if (name === 'find') return { pageUrl: tab.url ?? '' };
    try {
      const { res, frameId } = await this.callPage(name, args, targetFrame(args), { preflight: true });
      if (!('preflight' in res)) return undefined;
      const pf = res.preflight;
      if (frameId !== 0 && pf.target) pf.target = `${pf.target} (in an iframe from ${originOf(pf.pageUrl)})`;
      return pf;
    } catch (err) {
      if (err instanceof FrameGoneError) throw new Error(err.message);
      throw err;
    }
  }

  async execute(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
    if (signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
    switch (name) {
      case 'navigate': {
        const url = String(args.url);
        await chrome.tabs.update(this.tabId, { url });
        const tab = await waitForTabLoad(this.tabId);
        if (isScriptableUrl(tab.url)) await ensureContentScript(this.tabId).catch(() => undefined);
        return { ok: true, output: `Navigation finished.\n${await pageSummary(this.tabId)}`, summary: `Opened ${new URL(tab.url ?? url).host}`, navigated: true };
      }
      case 'go_back': {
        const before = (await chrome.tabs.get(this.tabId)).url;
        await chrome.tabs.goBack(this.tabId).catch(() => undefined);
        const tab = await waitForTabLoad(this.tabId);
        if (tab.url === before) return { ok: false, output: 'Could not go back – there is no previous page in this tab.', summary: 'No history' };
        await ensureContentScript(this.tabId).catch(() => undefined);
        return { ok: true, output: `Went back.\n${await pageSummary(this.tabId)}`, summary: 'Went back', navigated: true };
      }
      case 'screenshot':
        return captureScreenshot(this.tabId);
    }

    await ensureContentScript(this.tabId);
    const urlBefore = (await chrome.tabs.get(this.tabId)).url;
    const startFrame = targetFrame(args);
    try {
      if (name === 'get_page') return await this.getPage(args);
      if (name === 'find') return await this.find(args);
      const call = () => this.callPage(name, args, startFrame);
      const { res, frameId } = INPUT_TOOLS.has(name) ? await trustedInput.run(this.tabId, call) : await call();
      if (!('result' in res)) throw new Error('Unexpected response from page.');
      const result = res.result;
      if (frameId !== 0 && ACTION_TOOLS.has(name)) {
        result.output += '\n(This ran inside an iframe: only changes within that frame were observed. Call get_page if the surrounding page should have changed.)';
      }
      return result;
    } catch (err) {
      if (err instanceof FrameGoneError) return { ok: false, output: err.message, summary: 'Iframe gone' };
      if (!isDisconnectError(err)) throw err;
      // The page unloaded while handling the action – usually a navigation caused by it.
      const tab = await waitForTabLoad(this.tabId);
      if (isScriptableUrl(tab.url)) await ensureContentScript(this.tabId).catch(() => undefined);
      if (tab.url !== urlBefore || (tab.status === 'complete' && startFrame === 0)) {
        return {
          ok: true,
          output: `The action caused the page to navigate/reload.\n${await pageSummary(this.tabId)}\nObserve the new page before continuing.`,
          summary: 'Page navigated',
          navigated: true,
        };
      }
      if (startFrame !== 0) {
        return {
          ok: true,
          output: 'The iframe reloaded or was removed during the action (for example by a form submission inside it). Call get_page to observe the result.',
          summary: 'Iframe reloaded',
        };
      }
      throw err;
    }
  }
}
