import type { BrowserContext, Page, Worker } from '@playwright/test';
import { configure, expect, tabIdOf, test } from './fixtures';
import type { MockServer } from './server';

/** Runs the mock signup task to the end in a fresh tab and closes it. */
async function finishedTask(context: BrowserContext, sw: Worker, server: MockServer, extensionId: string) {
  const page = await context.newPage();
  await page.goto(`${server.url}/form.html`);
  const ws = await context.newPage();
  await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);
  await ws.getByLabel('Instruction').fill('Please complete the signup form for me');
  await ws.getByLabel('Instruction').press('Enter');
  await ws.getByRole('button', { name: 'Approve' }).click({ timeout: 20_000 });
  await expect(ws.getByText(/Submitted\. The page confirms/).first()).toBeVisible({ timeout: 20_000 });
  await ws.close();
  await page.close();
}

const listed = (page: Page) => page.evaluate(() => chrome.runtime.sendMessage({ type: 'iaw.listSessions' }) as Promise<{ id: string }[]>);

test.describe('task history', () => {
  test('deleting a task and clearing the history work from extension pages opened as tabs, and stay deleted', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    await finishedTask(context, sw, server, extensionId);
    await finishedTask(context, sw, server, extensionId);

    // Workspace in a tab: delete one task from the history list.
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html`);
    await expect.poll(() => listed(ws).then((l) => l.length)).toBe(2);
    await ws.getByRole('button', { name: 'History' }).click();
    await ws.getByRole('button', { name: 'Delete task' }).first().click({ force: true });
    await expect.poll(() => listed(ws).then((l) => l.length)).toBe(1);

    // Settings in a tab: clear all. Nothing comes back from a delayed write.
    const options = await context.newPage();
    options.on('dialog', (d) => void d.accept());
    await options.goto(`chrome-extension://${extensionId}/options/index.html#history`);
    await options.getByRole('button', { name: 'Clear all' }).click();
    await expect(options.getByRole('button', { name: 'Cleared' })).toBeVisible();
    await expect.poll(() => listed(options)).toEqual([]);
    await options.waitForTimeout(1500);
    expect(await listed(options)).toEqual([]);
  });
});
