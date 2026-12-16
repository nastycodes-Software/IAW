import { readFile } from 'node:fs/promises';
import { configure, expect, tabIdOf, test } from './fixtures';

test.describe('backup: export and import', () => {
  test('settings round-trip without API keys; a task transcript and the task history export and import', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);

    // A finished task to export.
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);
    await ws.getByLabel('Instruction').fill('Please complete the signup form for me');
    await ws.getByLabel('Instruction').press('Enter');
    await ws.getByRole('button', { name: 'Approve' }).click({ timeout: 20_000 });
    await expect(ws.getByText(/Submitted\. The page confirms/).first()).toBeVisible({ timeout: 20_000 });

    // Transcript as Markdown.
    const [transcript] = await Promise.all([ws.waitForEvent('download'), ws.getByRole('button', { name: 'Export transcript' }).click()]);
    expect(transcript.suggestedFilename()).toMatch(/^iaw-task-please-complete-the-signup-form-for-me-\d{4}-\d{2}-\d{2}\.md$/);
    const md = await readFile((await transcript.path())!, 'utf8');
    expect(md).toContain('# Please complete the signup form for me');
    expect(md).toContain('- **Click button "Create account"** (`click`, succeeded · risk: submit)');
    expect(md).toContain('> Submitted. The page confirms: Thanks, Ada Lovelace!');

    const options = await context.newPage();
    options.on('dialog', (d) => void d.accept());
    await options.goto(`chrome-extension://${extensionId}/options/index.html#history`);
    const row = (title: string) => options.locator('div').filter({ has: options.getByText(title, { exact: true }) }).filter({ has: options.getByRole('button', { name: 'Export' }) }).last();

    // Settings: export, change, import restores; keys are not in the file.
    const [settingsFile] = await Promise.all([options.waitForEvent('download'), row('Settings').getByRole('button', { name: 'Export' }).click()]);
    const settingsJson = await readFile((await settingsFile.path())!, 'utf8');
    expect(JSON.parse(settingsJson)).toMatchObject({ format: 'iaw.settings', settings: { providers: [{ name: 'Mock', hasApiKey: false }] } });
    const autonomy = () => sw.evaluate(async () => ((await chrome.storage.local.get('settings')).settings as { agent?: { autonomy?: string } }).agent?.autonomy);
    await sw.evaluate(async () => {
      const { settings } = (await chrome.storage.local.get('settings')) as { settings: { agent?: Record<string, unknown> } };
      settings.agent = { ...settings.agent, autonomy: 'autonomous' };
      await chrome.storage.local.set({ settings });
    });
    const chooser = options.waitForEvent('filechooser');
    await row('Settings').getByRole('button', { name: 'Import…' }).click();
    await (await chooser).setFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(settingsJson) });
    await expect(options.getByRole('status')).toHaveText('Settings imported.');
    expect(await autonomy()).toBe('confirm_consequential');

    // A file of the wrong kind is refused with a clear message.
    const wrong = options.waitForEvent('filechooser');
    await row('Task history').getByRole('button', { name: 'Import…' }).click();
    await (await wrong).setFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(settingsJson) });
    await expect(options.getByRole('status')).toHaveText('This is an IAW settings file. Import it there.');

    // History: export, clear, import brings the task back (read-only). Close the task first: clearing keeps open tasks.
    await ws.close();
    await page.close();
    const [historyFile] = await Promise.all([options.waitForEvent('download'), row('Task history').getByRole('button', { name: 'Export' }).click()]);
    const historyJson = await readFile((await historyFile.path())!, 'utf8');
    expect(JSON.parse(historyJson).sessions).toHaveLength(1);
    await options.getByRole('button', { name: 'Clear all' }).click();
    await expect(options.getByRole('button', { name: 'Cleared' })).toBeVisible();
    const sessions = () => options.evaluate(() => chrome.runtime.sendMessage({ type: 'iaw.listSessions' }) as Promise<{ title: string; status: string }[]>);
    await expect.poll(sessions).toEqual([]);
    const imported = options.waitForEvent('filechooser');
    await row('Task history').getByRole('button', { name: 'Import…' }).click();
    await (await imported).setFiles({ name: 'history.json', mimeType: 'application/json', buffer: Buffer.from(historyJson) });
    await expect(options.getByRole('status')).toHaveText('Imported 1 task. Imported tasks can be read, not continued.');
    expect((await sessions()).map((s) => [s.title, s.status])).toEqual([['Please complete the signup form for me', 'completed']]);
  });
});
