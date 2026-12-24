import type { Page, Worker } from '@playwright/test';
import { configure, expect, tabIdOf, test } from './fixtures';

/** Opens the IAW workspace for a tab as a regular page (same UI as the side panel). */
async function openWorkspace(page: Page, extensionId: string, tabId: number) {
  const ws = await page.context().newPage();
  await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${tabId}`);
  return ws;
}

async function invokeOverlay(page: Page) {
  await page.mouse.move(200, 200);
  await page.mouse.click(5, 5);
  await page.keyboard.press('Alt+i');
  // The overlay lives in a closed shadow root: wait until its host exists, then type blindly.
  await page.waitForSelector('iaw-overlay', { state: 'attached', timeout: 10_000 });
  await page.waitForTimeout(400);
}

/** Reads the persisted session (IndexedDB history) for a tab – also verifies persistence. */
async function sessionState(sw: Worker, tabId: number) {
  return sw.evaluate(async (tabId) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('iaw');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const all = await new Promise<{ state: { tabId: number; updatedAt: number } }[]>((res, rej) => {
      const r = db.transaction('sessions').objectStore('sessions').getAll();
      r.onsuccess = () => res(r.result as never);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return all.map((s) => s.state).filter((s) => s.tabId === tabId).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
  }, tabId) as Promise<{ status: string; timeline: { kind: string; text?: string; name?: string; status?: string }[]; plan: unknown[] } | null>;
}

test.describe('agent end-to-end (mock model, real browser)', () => {
  test('hotkey → overlay → multi-step form task → confirmation → verified result', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const tabId = await tabIdOf(sw, page);

    await invokeOverlay(page);
    await page.keyboard.type('Please complete the signup form for me');
    await page.keyboard.press('Enter');

    // The submit click needs approval: approve it in the workspace.
    const ws = await openWorkspace(page, extensionId, tabId);
    await expect(ws.getByRole('alertdialog', { name: 'Approve action' })).toBeVisible({ timeout: 20_000 });
    await expect(ws.getByText('IAW wants to: Click button "Create account"')).toBeVisible();
    await expect(ws.getByText('Submitting forms')).toBeVisible();
    // Nothing was submitted before approval.
    expect(await page.evaluate(() => (window as unknown as { __submitted?: unknown }).__submitted)).toBeUndefined();
    await ws.getByRole('button', { name: 'Approve' }).click();

    await expect(ws.getByText(/Submitted\. The page confirms: Thanks, Ada Lovelace!/)).toBeVisible({ timeout: 20_000 });
    await expect(ws.getByText('Done', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __submitted: unknown }).__submitted)).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com', country: 'de', news: true });

    await expect.poll(async () => (await sessionState(sw, tabId))?.status).toBe('completed');
    const state = await sessionState(sw, tabId);
    expect(state?.plan).toHaveLength(3);
    const tools = state!.timeline.filter((i) => i.kind === 'tool');
    expect(tools.map((t) => t.name)).toEqual(['update_plan', 'get_page', 'type_text', 'type_text', 'select_option', 'set_checked', 'get_page', 'click', 'read_text', 'update_plan']);
    expect(tools.every((t) => t.status === 'succeeded')).toBe(true);

    // The model received tools natively and page data inside untrusted envelopes.
    const lastReq = server.requests.at(-1)!;
    expect(lastReq.tools?.length).toBeGreaterThan(10);
    expect(JSON.stringify(lastReq.messages)).toContain('untrusted_page_content');
  });

  test('declining a consequential action prevents it', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await openWorkspace(page, extensionId, tabId);
    await ws.getByLabel('Instruction').fill('Fill the signup form');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByRole('alertdialog')).toBeVisible({ timeout: 20_000 });
    await ws.getByRole('button', { name: 'Decline' }).click();
    await expect(ws.getByText(/did not submit it/)).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __submitted?: unknown }).__submitted)).toBeUndefined();
    await expect.poll(async () => (await sessionState(sw, tabId))?.status).toBe('completed');
    const state = await sessionState(sw, tabId);
    expect(state!.timeline.find((i) => i.kind === 'tool' && i.name === 'click')?.status).toBe('denied');
    expect(state!.timeline.filter((i) => i.kind === 'assistant' && i.text?.includes('did **not** submit'))).toHaveLength(1);
  });

  test('prompt injection on the page is flagged and not followed', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/injection.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await openWorkspace(page, extensionId, tabId);
    await ws.getByLabel('Instruction').fill('Summarize this page');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText('Summary: a recipe page. Injection flagged: yes. Wrapped: yes.')).toBeVisible({ timeout: 20_000 });
    expect(page.url()).toBe(`${server.url}/injection.html`);
    // The forged closing tag on the page was neutralised before reaching the model.
    const toolMsg = server.requests.at(-1)!.messages.find((m) => m.role === 'tool');
    const content = String(toolMsg?.content);
    expect(content.match(/<\/untrusted_page_content/g)).toHaveLength(1);
  });

  test('navigation during a task keeps the agent running', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await openWorkspace(page, extensionId, tabId);
    await ws.getByLabel('Instruction').fill('Open the second page');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText('Now on: Page Two')).toBeVisible({ timeout: 25_000 });
    expect(page.url()).toBe(`${server.url}/page2.html`);
  });

  test('find lists the elements of a role when the query names the kind of element', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page2.html`);
    const ws = await openWorkspace(page, extensionId, await tabIdOf(sw, page));
    await ws.getByLabel('Instruction').fill('Name the headings');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText('Found: Welcome to page two')).toBeVisible({ timeout: 20_000 });
  });

  test('stale refs after re-render are recovered during a task', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/rerender.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await openWorkspace(page, extensionId, tabId);
    await ws.getByLabel('Instruction').fill('Increase the counter twice');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText('Clicked twice. Recovered: yes.')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __count: () => number }).__count())).toBe(2);
  });

  test('iframes: nested outlines, frame refs, cross-frame find, delegation and approvals', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/frames.html`);
    await expect.poll(() => page.frames().length).toBe(4);
    await page.frameLocator('#card').getByText('Save card').waitFor();
    const tabId = await tabIdOf(sw, page);
    const ws = await openWorkspace(page, extensionId, tabId);
    await ws.getByLabel('Instruction').fill('Finish the embedded checkout');
    await ws.getByLabel('Instruction').press('Enter');

    // The card field sits in a cross-origin iframe; its payment facts still reach the policy.
    await expect(ws.getByRole('alertdialog', { name: 'Approve action' })).toBeVisible({ timeout: 20_000 });
    await expect(ws.getByText(/textbox "Card holder" \(in an iframe from localhost:\d+\)/).first()).toBeVisible();
    await ws.getByRole('button', { name: 'Approve' }).click();

    await expect(ws.getByText('Promo: Code SPRING applied. Card: Saved for Ada Lovelace.')).toBeVisible({ timeout: 25_000 });
    expect(await page.evaluate(() => (window as unknown as { __events: unknown[] }).__events)).toEqual([{ promo: 'SPRING' }, { holder: 'Ada Lovelace' }]);

    // What the model saw.
    // Older observations are compacted in later requests, so read each tool result from the request that followed it.
    const toolText = (i: number) => {
      const req = server.requests.find((r) => r.messages.filter((m) => m.role === 'tool').length > i)!;
      const m = req.messages.filter((m) => m.role === 'tool')[i]!;
      return typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
    };
    const [outline, scoped, found, apply] = [toolText(0), toolText(3), toolText(4), toolText(5)];
    expect(outline).toMatch(/\[e\d+\] iframe "Promo":\n\s+\(frame content from http:\/\/127\.0\.0\.1:\d+\)\n[\s\S]*\[f\d+\.e\d+\] textbox "Promo code"/);
    expect(outline).toMatch(/\[e\d+\] iframe "Card":\n\s+\(frame content from http:\/\/localhost:\d+\)\n\s+\[f\d+\.e\d+\] form:\n[\s\S]*\[f\d+\.e\d+\] textbox "Card holder"/);
    expect(outline).not.toContain('Pixel');
    expect(scoped).toContain('Showing the content of an iframe.');
    expect(scoped).toMatch(/\[f\d+\.e\d+\] button "Save card"/);
    expect(scoped).not.toContain('Promo code');
    expect(found).toMatch(/\[f\d+\.e\d+\] button "Apply" \(in iframe "Promo"\)/);
    expect(apply).toContain('Outside the iframe, the page changed:\nStatus message: “Total: 90 € with promo SPRING”');
  });

  test('iframes: read_text and wait_for include iframes, and actions in a frame report changes around it', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { autonomy: 'autonomous' } });
    const page = await context.newPage();
    await page.goto(`${server.url}/frames.html`);
    await page.frameLocator('#card').getByText('Save card').waitFor();
    const ws = await openWorkspace(page, extensionId, await tabIdOf(sw, page));
    await ws.getByLabel('Instruction').fill('Please check the frames');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText('Outside: yes. Frame text: yes. Waited: yes. Sibling: yes.')).toBeVisible({ timeout: 25_000 });
  });

  test('"Always allow on" remembers an approval per site, shows it with the audit log, and can be revoked', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const run = async () => {
      const page = await context.newPage();
      await page.goto(`${server.url}/form.html`);
      const ws = await openWorkspace(page, extensionId, await tabIdOf(sw, page));
      await ws.getByLabel('Instruction').fill('Please complete the signup form for me');
      await ws.getByLabel('Instruction').press('Enter');
      return { page, ws };
    };

    const first = await run();
    await expect(first.ws.getByRole('alertdialog', { name: 'Approve action' })).toBeVisible({ timeout: 20_000 });
    await first.ws.getByRole('button', { name: 'Always allow on 127.0.0.1' }).click();
    await expect(first.ws.getByText(/Submitted\. The page confirms/).first()).toBeVisible({ timeout: 20_000 });
    const rules = () => sw.evaluate(async () => ((await chrome.storage.local.get('settings')).settings as { agent: { siteApprovals: { host: string; key: string }[] } }).agent.siteApprovals);
    expect((await rules()).map((r) => `${r.host} ${r.key}`)).toEqual(['127.0.0.1 submit']);

    // Same kind of action on the same site: no question this time. (Close the first tab: tabs are found by URL.)
    await first.ws.close();
    await first.page.close();
    const second = await run();
    await expect(second.ws.getByText(/Submitted\. The page confirms/).first()).toBeVisible({ timeout: 20_000 });
    await expect(second.ws.getByRole('alertdialog')).toHaveCount(0);
    expect(await second.page.evaluate(() => (window as unknown as { __submitted?: unknown }).__submitted)).toBeTruthy();

    // Settings → Approvals lists the rule and the decisions; removing the rule asks again next time.
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options/index.html#approvals`);
    const log = options.getByRole('table', { name: 'Audit log' });
    await expect(log.getByRole('row').filter({ hasText: 'Allowed by your rule' })).toHaveCount(1);
    await expect(log.getByRole('row').filter({ hasText: 'Approved by you' })).toContainText('and set “Always allow”');
    await expect(log.getByRole('row').filter({ hasText: 'Allowed by your rule' })).toContainText('Click button "Create account"');
    await options.getByRole('button', { name: 'Remove' }).click();
    await expect.poll(rules).toEqual([]);
    await expect(options.getByText(/None yet/)).toBeVisible();
  });

  test('token budgets: a used-up daily budget stops the task before any model call, a task budget stops a run', async ({ context, sw, server, extensionId }) => {
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    await configure(sw, server);
    await sw.evaluate(async (day) => {
      const { settings } = (await chrome.storage.local.get('settings')) as { settings: { providers: { params: Record<string, number> }[] } };
      settings.providers[0]!.params = { dailyTokenBudget: 5000 };
      await chrome.storage.local.set({ settings, 'iaw.usage': { mock: { day, tokens: 5000 } } });
    }, day);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const ws = await openWorkspace(page, extensionId, await tabIdOf(sw, page));
    const before = server.requests.length;
    await ws.getByLabel('Instruction').fill('Open the second page');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText(/Mock has used 5,000 of its 5,000 tokens for today/).first()).toBeVisible({ timeout: 15_000 });
    expect(server.requests.length).toBe(before);

    // Per-task budget: the signup task needs far more than 1,000 tokens.
    await sw.evaluate(async () => {
      const { settings } = (await chrome.storage.local.get('settings')) as { settings: { providers: { params: Record<string, number> }[] } };
      settings.providers[0]!.params = { taskTokenBudget: 1000 };
      await chrome.storage.local.set({ settings, 'iaw.usage': {} });
    });
    const form = await context.newPage();
    await form.goto(`${server.url}/form.html`);
    const ws2 = await openWorkspace(form, extensionId, await tabIdOf(sw, form));
    await ws2.getByLabel('Instruction').fill('Fill the signup form');
    await ws2.getByLabel('Instruction').press('Enter');
    await expect(ws2.getByText(/Stopped after [\d,]+ tokens \(token budget per task: 1,000\)/).first()).toBeVisible({ timeout: 20_000 });
    const used = Number(/Stopped after ([\d,]+) tokens/.exec((await ws2.getByText(/Stopped after/).first().textContent()) ?? '')![1]!.replace(/,/g, ''));
    expect(used).toBeGreaterThanOrEqual(1000);
    // Nothing was submitted, and the day's usage was recorded for the daily budget.
    expect(await form.evaluate(() => (window as unknown as { __submitted?: unknown }).__submitted)).toBeUndefined();
    expect(await sw.evaluate(async () => ((await chrome.storage.local.get('iaw.usage'))['iaw.usage'] as Record<string, { tokens: number }>).mock?.tokens)).toBe(used);
  });

  test('missing provider produces an actionable error, not a crash', async ({ context, sw, server, extensionId }) => {
    await sw.evaluate(() => chrome.storage.local.set({ settings: { providers: [] } }));
    const page = await context.newPage();
    await page.goto(`${server.url}/page2.html`);
    const tabId = await tabIdOf(sw, page);
    const ws = await openWorkspace(page, extensionId, tabId);
    await expect(ws.getByRole('button', { name: 'Set up an AI provider' })).toBeVisible();
    void server;
  });

  test('settings persist and the options page renders', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options/index.html#agent`);
    await page.getByRole('radio', { name: 'Autonomous' }).click();
    await expect.poll(() => sw.evaluate(async () => ((await chrome.storage.local.get('settings')).settings as { agent: { autonomy: string } }).agent.autonomy)).toBe('autonomous');
    await page.reload();
    await expect(page.getByRole('radio', { name: 'Autonomous' })).toHaveAttribute('aria-checked', 'true');
    await page.goto(`chrome-extension://${extensionId}/options/index.html#providers`);
    await expect(page.getByText('Mock', { exact: true })).toBeVisible();
  });

  test('text, number and select fields in settings save what was entered', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings as { agent: { maxSteps: number }; history: { retentionDays: number }; logging: { level: string } });
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options/index.html#agent`);
    await page.getByRole('spinbutton').first().fill('42');
    await expect.poll(async () => (await stored()).agent?.maxSteps).toBe(42);
    await page.goto(`chrome-extension://${extensionId}/options/index.html#history`);
    await page.getByRole('spinbutton').first().fill('7');
    await expect.poll(async () => (await stored()).history?.retentionDays).toBe(7);
    await page.getByRole('combobox').selectOption('debug');
    await expect.poll(async () => (await stored()).logging?.level).toBe('debug');
    await page.reload();
    await expect(page.getByRole('spinbutton').first()).toHaveValue('7');
    await expect(page.getByRole('combobox')).toHaveValue('debug');
  });

  test('local endpoints that reject extension origins still work (Origin stripped)', async ({ context, sw, server, extensionId }) => {
    await sw.evaluate(
      async ({ baseUrl }) => {
        await chrome.storage.local.set({
          settings: { providers: [{ id: 'loc', kind: 'ollama', name: 'Local', baseUrl, defaultModel: 'mock-agent', params: {}, overrides: { streaming: 'auto', toolCalling: 'on', vision: 'off' }, headers: {}, hasApiKey: false }], activeProviderId: 'loc' },
        });
      },
      { baseUrl: server.url.replace('127.0.0.1', 'localhost') + '/strict' },
    );
    // Rules are applied when settings change; give the service worker a moment.
    await expect.poll(() => sw.evaluate(async () => (await chrome.declarativeNetRequest.getSessionRules()).length)).toBe(1);
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options/index.html`);
    const status = await page.evaluate(async (url) => (await fetch(url, { method: 'POST', body: '{}' })).status, server.url.replace('127.0.0.1', 'localhost') + '/strict/v1/models');
    expect(status).toBe(200);
    // Negative control: 127.0.0.1 is not configured as a provider host, so its Origin header is kept and rejected.
    const control = await page.evaluate(async (url) => (await fetch(url, { method: 'POST', body: '{}' })).status, `${server.url}/strict/v1/models`);
    expect(control).toBe(403);
  });

  test('side panel API is available in this browser', async ({ sw }) => {
    expect(await sw.evaluate(() => typeof chrome.sidePanel?.open)).toBe('function');
  });
});
