import type { Page, Worker } from '@playwright/test';
import { expect, tabIdOf, test } from './fixtures';

// Opt-in: drives real tasks with a real local model served by Ollama.
//   IAW_OLLAMA_MODEL=qwen3:8b [IAW_OLLAMA_URL=http://localhost:11434] npx playwright test live-ollama
const MODEL = process.env.IAW_OLLAMA_MODEL;
const BASE = process.env.IAW_OLLAMA_URL ?? 'http://localhost:11434';
test.skip(!MODEL, 'set IAW_OLLAMA_MODEL to run against a local Ollama model');
test.setTimeout(240_000);

async function configureOllama(sw: Worker) {
  await sw.evaluate(
    async ({ baseUrl, model }) => {
      await chrome.storage.local.set({
        settings: {
          providers: [
            {
              id: 'ollama',
              kind: 'ollama',
              name: 'Ollama',
              baseUrl,
              defaultModel: model,
              params: {},
              overrides: { streaming: 'auto', toolCalling: 'auto', vision: 'off' },
              headers: {},
              hasApiKey: false,
            },
          ],
          activeProviderId: 'ollama',
          cursor: { anchor: 'cursor', highlightTarget: true, showAgentCursor: false },
        },
      });
    },
    { baseUrl: BASE, model: MODEL! },
  );
}

async function run(page: Page, extensionId: string, tabId: number, instruction: string) {
  const ws = await page.context().newPage();
  await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${tabId}`);
  await ws.getByLabel('Instruction').fill(instruction);
  await ws.getByLabel('Instruction').press('Enter');
  return ws;
}

async function dump(ws: Page, label: string) {
  console.log(`\n===== ${label}\n${(await ws.locator('body').innerText()).slice(0, 4000)}`);
}

test('connection test and model discovery', async ({ sw }) => {
  const res = await sw.evaluate(async (base) => {
    const r = await fetch(`${base}/api/tags`, { method: 'GET' });
    return { status: r.status, body: await r.json() };
  }, BASE);
  expect(res.status).toBe(200);
  expect(JSON.stringify(res.body)).toContain(MODEL!.split(':')[0]);
});

test('reads a page and answers from it', async ({ context, sw, server, extensionId }) => {
  await configureOllama(sw);
  const page = await context.newPage();
  await page.goto(`${server.url}/form.html`);
  const ws = await run(page, extensionId, await tabIdOf(sw, page), 'What is the main heading of this page? Answer with just the heading text.');
  await expect(ws.getByText('Done', { exact: true })).toBeVisible({ timeout: 180_000 });
  await dump(ws, 'read task');
  await expect(ws.getByText(/Create your account/).last()).toBeVisible();
});

test('fills and submits a form with approval', async ({ context, sw, server, extensionId }) => {
  await configureOllama(sw);
  const page = await context.newPage();
  await page.goto(`${server.url}/form.html`);
  const ws = await run(
    page,
    extensionId,
    await tabIdOf(sw, page),
    'Sign up with name "Ada Lovelace", email ada@example.com, country Germany, and subscribe to the newsletter. Then submit the form.',
  );
  const approve = ws.getByRole('button', { name: 'Approve' });
  const done = ws.getByText('Done', { exact: true });
  // Approve every consequential step until the task finishes.
  const deadline = Date.now() + 200_000;
  while (Date.now() < deadline && !(await done.isVisible())) {
    if (await approve.isVisible()) await approve.click();
    await ws.waitForTimeout(500);
  }
  await dump(ws, 'form task');
  expect(await page.evaluate(() => (window as unknown as { __submitted?: unknown }).__submitted)).toEqual({
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    country: 'de',
    news: true,
  });
});
