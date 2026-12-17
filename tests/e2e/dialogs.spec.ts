import { configure, expect, tabIdOf, test } from './fixtures';

test.describe('Native dialogs', () => {
  test('alert, confirm and prompt are answered while IAW acts, reported to the agent, and accepting asks for approval', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/dialogs.html`);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);
    await ws.getByLabel('Instruction').fill('Please handle the dialogs on this page');
    await ws.getByLabel('Instruction').press('Enter');

    // "Remove report" is a delete: it asks. The first click cancels the confirm dialog.
    const card = ws.getByRole('alertdialog', { name: 'Approve action' });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.locator('#status')).toHaveText('Status: kept');

    // Accepting the dialog asks again, with the dialog's own text in the reasons.
    await expect(card).toContainText('Answers OK to the page\'s dialog', { timeout: 20_000 });
    await expect(card).toContainText('(in the dialog)');
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.locator('#status')).toHaveText('Status: deleted', { timeout: 20_000 });

    // The prompt (Rename, with accept_dialog) also asks.
    await expect(card).toContainText('Answers OK', { timeout: 20_000 });
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(ws.getByText('Done. Status: renamed to Q4. Later dialog reported: yes')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#later')).toHaveText('Reminder: shown');

    // What the agent was told about the first, cancelled dialog.
    await ws.getByText('Click button "Remove report"').first().click();
    await expect(ws.getByText(/asked for confirmation: “Delete the report “Q3”\?” – IAW answered Cancel/).first()).toBeVisible();

    // Once IAW is done, the page's own dialogs open as usual.
    await page.waitForTimeout(500);
    const messages: string[] = [];
    page.once('dialog', (d) => {
      messages.push(d.message());
      void d.dismiss();
    });
    await page.getByRole('button', { name: 'Save draft' }).click();
    expect(messages).toEqual(['Saved a draft.']);
  });
});
