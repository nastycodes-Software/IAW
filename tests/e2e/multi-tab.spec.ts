import { configure, expect, tabIdOf, test } from './fixtures';

test.describe('multi-tab tasks', () => {
  test('go_back returns to the page the task left, although the user never clicked on it', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);
    await ws.getByLabel('Instruction').fill(`Go there and back: ${server.url}/page2.html`);
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText('Back on: Page One')).toBeVisible({ timeout: 20_000 });
    expect(page.url()).toBe(`${server.url}/page1.html`);
  });

  test('a task opens a grouped tab, routes refs to it and lists its tabs', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${tabId}`);
    await ws.getByLabel('Instruction').fill('Collect this across tabs');
    await ws.getByLabel('Instruction').press('Enter');

    await expect(ws.getByText(/Collected: typed in t2; current page Page One; tabs:/)).toBeVisible({ timeout: 25_000 });
    await expect(ws.getByText(/t1 \(current\) \(where the task started\): Page One/)).toBeVisible();
    await expect(ws.getByText(/t2: Signup – Fixture/)).toBeVisible();

    // The new tab is real, was filled through its t2 ref, and did not steal focus.
    const formPage = context.pages().find((p) => p.url().endsWith('/form.html'))!;
    await expect(formPage.getByLabel('Full name')).toHaveValue('Grace');
    const info = await sw.evaluate(async (home) => {
      const tabs = await chrome.tabs.query({});
      const form = tabs.find((t) => t.url?.endsWith('/form.html'))!;
      const homeTab = tabs.find((t) => t.id === home)!;
      const group = form.groupId > -1 ? await chrome.tabGroups.get(form.groupId) : null;
      return { formActive: form.active, sameGroup: form.groupId === homeTab.groupId, title: group?.title, opener: form.openerTabId === home };
    }, tabId);
    expect(info).toEqual({ formActive: false, sameGroup: true, title: 'IAW · Collect this across tabs', opener: true });

    // The page-two side panel shows the same task.
    const ws2 = await context.newPage();
    const formTabId = await tabIdOf(sw, formPage);
    await ws2.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${formTabId}`);
    await expect(ws2.getByText(/Collected: typed in t2/)).toBeVisible({ timeout: 10_000 });
  });

  test('when the user closes a task tab, the task goes on in t1', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${tabId}`);
    await ws.getByLabel('Instruction').fill('Collect this across tabs');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText(/Collected:/)).toBeVisible({ timeout: 25_000 });
    // The user closes the extra tab: the session survives in t1.
    await context.pages().find((p) => p.url().endsWith('/form.html'))!.close();
    await ws.getByLabel('Instruction').fill('Collect this across tabs again');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText(/Collected:/)).toHaveCount(2, { timeout: 25_000 });
    expect(page.isClosed()).toBe(false);
  });

  test('close_tab closes tabs the task opened, never t1', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${tabId}`);
    await ws.getByLabel('Instruction').fill(`Tidy up tabs after opening ${server.url}`);
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText(/^Tidy: Tab t1 is where the task started; IAW does not close it\. \| Closed tab t2\. The current tab is t1\. \| t1 \(current\)/)).toBeVisible({ timeout: 25_000 });
    expect(context.pages().some((p) => p.url().endsWith('/page2.html'))).toBe(false);
    expect(page.isClosed()).toBe(false);
  });
});
