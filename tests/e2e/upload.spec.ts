import { configure, expect, tabIdOf, test, tool } from './fixtures';

test.describe('File uploads', () => {
  test('attached files are uploaded to a hidden file input and a drop zone, each with approval', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/upload.html`);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);

    const chooser = ws.waitForEvent('filechooser');
    await ws.getByRole('button', { name: 'Attach files' }).click();
    await (await chooser).setFiles([
      { name: 'cv.txt', mimeType: 'text/plain', buffer: Buffer.from('Ada Lovelace – analyst') },
      { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes') },
    ]);
    await expect(ws.getByText('cv.txt')).toBeVisible();
    await ws.getByLabel('Remove notes.md').click();
    await expect(ws.getByText('notes.md')).toHaveCount(0);
    // Dropping a file on the composer attaches it as well.
    await ws.getByLabel('Instruction').evaluate((el) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['# Notes'], 'notes.md', { type: 'text/markdown' }));
      el.closest('div')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await expect(ws.getByText('notes.md')).toBeVisible();

    await ws.getByLabel('Instruction').fill('Please upload my CV and the notes');
    await ws.getByLabel('Instruction').press('Enter');

    const card = ws.getByRole('alertdialog', { name: 'Approve action' });
    await expect(card).toContainText('Uploads cv.txt to the page', { timeout: 20_000 });
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(card).toContainText('Uploads notes.md to the page', { timeout: 20_000 });
    await card.getByRole('button', { name: 'Approve', exact: true }).click();

    await expect(ws.getByText(/Upload status: Selected: cv\.txt \(\d+ bytes\) “Ada Lovelace – analyst” \| Received: notes\.md \(text\/markdown\)/)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#cv-status')).toContainText('Selected: cv.txt');
    // The attachment chips stay with the message in the timeline.
    await expect(ws.getByText('cv.txt').first()).toBeVisible();
  });

  test('uploads reach file inputs the page creates on click, showOpenFilePicker and pasting', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { agent: { autonomy: 'autonomous' } });
    const page = await context.newPage();
    await page.goto(`${server.url}/upload.html`);
    const pickerApi = await page.evaluate(() => 'showOpenFilePicker' in window);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);
    const chooser = ws.waitForEvent('filechooser');
    await ws.getByRole('button', { name: 'Attach files' }).click();
    await (await chooser).setFiles([{ name: 'cv.txt', mimeType: 'text/plain', buffer: Buffer.from('Ada Lovelace – analyst') }]);
    await expect(ws.getByText('cv.txt')).toBeVisible();
    // No native file dialog may open in the page.
    page.on('filechooser', () => {
      throw new Error('A file dialog opened');
    });
    await ws.getByLabel('Instruction').fill('Please upload without inputs');
    await ws.getByLabel('Instruction').press('Enter');
    await expect(ws.getByText('Results:')).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('#photo-status')).toHaveText('Photo: cv.txt');
    await expect(page.locator('#paste-status')).toHaveText('Pasted: cv.txt');
    if (pickerApi) await expect(page.locator('#open-status')).toHaveText('Document: cv.txt “Ada Lovelace – analyst”');
    else await expect(page.locator('#open-status')).toHaveText('No file picker API');
    const told = JSON.stringify(server.requests.at(-1)!.messages);
    expect(told).toContain('to the file input the page opened');
    expect(told).toContain('Pasted “cv.txt” into');
    if (pickerApi) expect(told).toContain('to the file picker the page opened');
  });

  test('clicking a file input is refused; the agent must use upload_file', async ({ context, sw, server }) => {
    const page = await context.newPage();
    await page.goto(`${server.url}/upload.html`);
    await page.evaluate(() => (document.getElementById('cv')!.style.display = 'inline'));
    const snap = await tool(sw, page, 'find', { query: 'Résumé file' });
    const ref = /\[(e\d+)\]/.exec(snap.result!.output)?.[1];
    expect(ref, snap.result!.output).toBeTruthy();
    const res = await tool(sw, page, 'click', { ref });
    expect(res.result!.ok).toBe(false);
    expect(res.result!.output).toContain('upload_file');
  });
});
