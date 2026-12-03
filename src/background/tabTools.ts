import type { ToolHost } from '../agent/runtime';
import type { ContentRequest } from '../shared/messages';
import type { PageToolResponse, ToolPreflight, ToolResult } from '../shared/tools';
import { createLogger } from '../shared/logger';

const log = createLogger('tools');
const TOOL_TIMEOUT_MS = 45_000;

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

/** Makes sure the content bootstrap is running in the tab (pages opened before install/update lack it). */
export async function ensureContentScript(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  if (!isScriptableUrl(tab.url)) throw new Error(`IAW cannot operate on this page (${tab.url ? new URL(tab.url).protocol : 'unknown'} pages are protected by the browser). Navigate to a website first.`);
  const ping: ContentRequest = { type: 'iaw.ping' };
  const alive = await chrome.tabs.sendMessage(tabId, ping, { frameId: 0 }).catch(() => null);
  if (alive) return;
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['content.js'] });
}

function isDisconnectError(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /message port closed|Receiving end does not exist|back\/forward cache|frame was removed|No tab with id/i.test(m);
}

async function sendToPage(tabId: number, msg: ContentRequest): Promise<PageToolResponse> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The page did not respond in time. It may be busy or showing a native browser dialog (alert/confirm) that the user must close.')),
      TOOL_TIMEOUT_MS,
    );
  });
  try {
    return (await Promise.race([chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }), timeout])) as PageToolResponse;
  } finally {
    clearTimeout(timer);
  }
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

/** ToolHost that drives a specific browser tab. */
export class TabToolHost implements ToolHost {
  constructor(readonly tabId: number) {}

  async preflight(name: string, args: Record<string, unknown>): Promise<ToolPreflight | undefined> {
    const tab = await chrome.tabs.get(this.tabId);
    if (name === 'navigate' || name === 'go_back' || name === 'screenshot') return { pageUrl: tab.url ?? '' };
    await ensureContentScript(this.tabId);
    const res = await sendToPage(this.tabId, { type: 'iaw.tool', name, args, preflight: true });
    if (!res.ok) throw new Error(res.error);
    return 'preflight' in res ? res.preflight : undefined;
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
    try {
      const res = await sendToPage(this.tabId, { type: 'iaw.tool', name, args });
      if (!res.ok) throw new Error(res.error);
      if (!('result' in res)) throw new Error('Unexpected response from page.');
      return res.result;
    } catch (err) {
      if (!isDisconnectError(err)) throw err;
      // The page unloaded while handling the action – usually a navigation caused by it.
      const tab = await waitForTabLoad(this.tabId);
      if (isScriptableUrl(tab.url)) await ensureContentScript(this.tabId).catch(() => undefined);
      if (tab.url !== urlBefore || tab.status === 'complete') {
        return {
          ok: true,
          output: `The action caused the page to navigate/reload.\n${await pageSummary(this.tabId)}\nObserve the new page before continuing.`,
          summary: 'Page navigated',
          navigated: true,
        };
      }
      throw err;
    }
  }
}
