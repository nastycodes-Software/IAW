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
