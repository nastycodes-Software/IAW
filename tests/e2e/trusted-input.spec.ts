import type { Page } from '@playwright/test';
import { configure, expect, tabIdOf, test } from './fixtures';

/**
 * Trusted input (chrome.debugger) against a page that ignores synthetic
 * events: a click, typing, Enter, and a click inside a cross-origin iframe
 * whose position in the top frame must be computed.
 */

async function runTask(page: Page, extensionId: string, tabId: number, instruction: string) {
  const ws = await page.context().newPage();
  await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${tabId}`);
  await ws.getByLabel('Instruction').fill(instruction);
  await ws.getByLabel('Instruction').press('Enter');
  return ws;
}

/** The mock provider with vision on, so the screenshot tool is offered. */
function visionMock(url: string) {
  return { id: 'mock', kind: 'openai-compatible', name: 'Mock', baseUrl: `${url}/v1`, defaultModel: 'mock-agent', params: {}, overrides: { streaming: 'auto', toolCalling: 'on', vision: 'on' }, headers: {}, hasApiKey: false };
}

async function openStrictSite(page: Page, url: string) {
  await page.goto(`${url}/trusted.html`);
  await page.frameLocator('#frame').getByText('Frame button').waitFor();
  await page.bringToFront();
}

test.describe('trusted input with the debugger permission', () => {
  test.use({ grantDebugger: true });

  test('clicks, typing, keys and iframe clicks arrive as trusted input', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { trustedInput: true } });
    const page = await context.newPage();
    await openStrictSite(page, server.url);
    const tabId = await tabIdOf(sw, page);
    const ws = await runTask(page, extensionId, tabId, 'Use the strict site');

    await expect(ws.getByText('Status: Trusted click · Trusted Enter with XYZ-42 · Trusted frame click')).toBeVisible({ timeout: 25_000 });
    expect(await page.evaluate(() => (window as unknown as { __log: string[] }).__log)).toEqual(['Trusted click', 'Trusted Enter with XYZ-42', 'Trusted frame click']);
    await expect(page.locator('#code')).toHaveValue('XYZ-42');
    // No fallback was needed.
    expect(JSON.stringify(server.requests.at(-1)!.messages)).not.toContain('synthetic events were used');
  });

  test('typing sends a real key press per character, and native selects change with real arrow keys', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { trustedInput: true } });
    const page = await context.newPage();
    await openStrictSite(page, server.url);
    const ws = await runTask(page, extensionId, await tabIdOf(sw, page), 'Pick a plan on the strict site');
    await expect(ws.getByText('Plan picked.')).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('#plan')).toHaveValue('Team');
    await expect(page.locator('#code')).toHaveValue('Ab 9');
    const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
    // Arrow keys skip the disabled option; each step fires a trusted change.
    expect(log).toEqual(['Trusted select Pro', 'Trusted select Team']);
    expect(await page.evaluate(() => (window as unknown as { __keys: string[] }).__keys)).toEqual(['A', 'b', ' ', '9']);
    expect(JSON.stringify(server.requests.at(-1)!.messages)).not.toContain('synthetic events were used');
  });

  test('line breaks are typed as Shift+Enter, and long texts end with real key presses', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { trustedInput: true } });
    const page = await context.newPage();
    await openStrictSite(page, server.url);
    const ws = await runTask(page, extensionId, await tabIdOf(sw, page), 'Write a message on the strict site');
    await expect(ws.getByText('Message written.')).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('#msg')).toHaveValue('Hello team,\nthe report is ready.');
    await expect(page.locator('#bio')).toHaveValue('x'.repeat(2400) + 'END');
    // The 2403 characters: the head is inserted, the last 40 are typed.
    expect(await page.evaluate(() => (window as unknown as { __bioKeys: number }).__bioKeys)).toBe(40);
    expect(await page.evaluate(() => (window as unknown as { __log: string[] }).__log)).not.toContain('Message sent early');
  });

  test('a background tab of the task can be captured as a screenshot', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { trustedInput: true, allowScreenshots: true }, providers: [visionMock(server.url)] });
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const ws = await runTask(page, extensionId, await tabIdOf(sw, page), `Screenshot the other tab ${server.url}/page2.html`);
    await expect(ws.getByText('Screenshot: image. Background capture.')).toBeVisible({ timeout: 25_000 });
    // The task's second tab stayed in the background.
    expect(await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0]?.active, `${server.url}/page2.html`)).toBe(false);
  });

  test('typing an empty text clears a field with a real key press', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { trustedInput: true } });
    const page = await context.newPage();
    await openStrictSite(page, server.url);
    const tabId = await tabIdOf(sw, page);
    const ws = await runTask(page, extensionId, tabId, 'Clear the access code');
    await expect(ws.getByText('Cleared.')).toBeVisible({ timeout: 25_000 });
    // The page only keeps values from trusted input events.
    await expect(page.locator('#code')).toHaveValue('');
    expect(await page.evaluate(() => document.getElementById('code')!.dispatchEvent(new Event('input')))).toBe(true);
    await expect(page.locator('#code')).toHaveValue('');
  });
});

test.describe('trusted input without the permission', () => {
  test('a background tab cannot be captured, and the agent learns why', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { trustedInput: true, allowScreenshots: true }, providers: [visionMock(server.url)] });
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const ws = await runTask(page, extensionId, await tabIdOf(sw, page), `Screenshot the other tab ${server.url}/page2.html`);
    await expect(ws.getByText(/^Screenshot: none\. Cannot take a screenshot: the tab is not visible, and capturing it in the background failed \(the "debugger" permission has not been granted\)/)).toBeVisible({ timeout: 25_000 });
  });

  test('falls back to synthetic events and says so', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { trustedInput: true } });
    const page = await context.newPage();
    await openStrictSite(page, server.url);
    const tabId = await tabIdOf(sw, page);
    const ws = await runTask(page, extensionId, tabId, 'Use the strict site');

    await expect(ws.getByText(/^Status: Synthetic click ignored/)).toBeVisible({ timeout: 25_000 });
    expect(await page.evaluate(() => (window as unknown as { __log: string[] }).__log)).toEqual(['Synthetic click ignored', 'Synthetic Enter with old', 'Synthetic frame click ignored']);
    const sent = JSON.stringify(server.requests.at(-1)!.messages);
    expect(sent).toContain('Trusted input was not available (the \\"debugger\\" permission has not been granted); synthetic events were used instead.');
  });
});
