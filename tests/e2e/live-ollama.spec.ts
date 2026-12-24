import type { Page, Worker } from '@playwright/test';
import { OllamaClient } from '../../src/providers/ollama';
import { expect, tabIdOf, test } from './fixtures';

// Opt-in: drives real tasks with a real local model served by Ollama.
//   IAW_OLLAMA_MODEL=qwen3:8b [IAW_OLLAMA_URL=http://localhost:11434] npx playwright test live-ollama
const MODEL = process.env.IAW_OLLAMA_MODEL;
const BASE = process.env.IAW_OLLAMA_URL ?? 'http://localhost:11434';
test.skip(!MODEL, 'set IAW_OLLAMA_MODEL to run against a local Ollama model');
test.setTimeout(240_000);

async function configureOllama(sw: Worker, toolCalling: 'auto' | 'off' = 'auto') {
  await sw.evaluate(
    async ({ baseUrl, model, toolCalling }) => {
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
              overrides: { streaming: 'auto', toolCalling, vision: 'off' },
              headers: {},
              hasApiKey: false,
            },
          ],
          activeProviderId: 'ollama',
          cursor: { anchor: 'cursor', highlightTarget: true, showAgentCursor: false },
        },
      });
    },
    { baseUrl: BASE, model: MODEL!, toolCalling },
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

test('the settings connection test gets a real reply', async ({ context, sw, extensionId }) => {
  await configureOllama(sw);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options/index.html#providers`);
  await options.getByRole('button', { name: 'Edit' }).first().click();
  await options.getByRole('button', { name: 'Save & test connection' }).click();
  await expect(options.getByRole('status').filter({ hasText: 'Connected' })).toContainText(/replied “.*ready/i, { timeout: 90_000 });
});

test('the model still sees a tool call it commented on', async () => {
  const client = new OllamaClient({ baseUrl: BASE, capabilities: { streaming: true, toolCalling: true, vision: false, modelDiscovery: true } });
  const call = { id: 'c1', name: 'click', arguments: { ref: 'e4711' } };
  let reply = '';
  for await (const ev of client.stream({
    model: MODEL!,
    temperature: 0,
    tools: [{ name: 'click', description: 'Click an element.', parameters: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] } }],
    messages: [
      { role: 'user', content: 'Click the button.' },
      { role: 'assistant', content: 'Clicking the button now.', toolCalls: [call] },
      { role: 'tool', toolCallId: 'c1', name: 'click', content: 'Clicked.' },
      { role: 'user', content: 'Which ref did you pass to the click tool? Answer with the ref only, or UNKNOWN.' },
    ],
  })) if (ev.type === 'text') reply += ev.delta;
  expect(reply).toContain('e4711');
});

// "off" describes the tools in the prompt and parses <tool_call> blocks from the reply.
for (const [mode, toolCalling] of [
  ['native tools', 'auto'],
  ['prompted tools', 'off'],
] as const) {
  test(`reads a page and answers from it (${mode})`, async ({ context, sw, server, extensionId }) => {
    await configureOllama(sw, toolCalling);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const ws = await run(page, extensionId, await tabIdOf(sw, page), 'What is the main heading of this page? Answer with just the heading text.');
    await expect(ws.getByText('Done', { exact: true })).toBeVisible({ timeout: 180_000 });
    await dump(ws, `read task (${mode})`);
    await expect(ws.getByText(/Create your account/).last()).toBeVisible();
  });

  test(`fills and submits a form with approval (${mode})`, async ({ context, sw, server, extensionId }) => {
    await configureOllama(sw, toolCalling);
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
    await page.evaluate(() => {
      const w = window as unknown as { __submits: number };
      w.__submits = 0;
      document.addEventListener('submit', () => w.__submits++, true);
    });
    // Approve every consequential step until the task finishes.
    const deadline = Date.now() + 200_000;
    while (Date.now() < deadline && !(await done.isVisible())) {
      if (await approve.isVisible()) await approve.click();
      await ws.waitForTimeout(500);
    }
    await dump(ws, `form task (${mode})`);
    expect(await page.evaluate(() => (window as unknown as { __submitted?: unknown }).__submitted)).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      country: 'de',
      news: true,
    });
    // Sent once, complete – not after every field.
    expect(await page.evaluate(() => (window as unknown as { __submits: number }).__submits)).toBe(1);
  });
}
