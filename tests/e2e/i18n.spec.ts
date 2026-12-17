import { configure, expect, tabIdOf, test } from './fixtures';

test.describe('German UI', () => {
  test.use({ uiLanguage: 'de-DE' });

  test('follows a German browser: settings, manifest texts, workspace, timeline, approval and summaries are German', async ({ context, sw, server, extensionId }) => {
    await configure(sw, server);

    // Manifest texts come from _locales.
    expect(await sw.evaluate(() => chrome.i18n.getMessage('commandInvoke'))).toBe('IAW am Cursor aufrufen');

    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options/index.html#appearance`);
    await expect(options.getByRole('heading', { name: 'Darstellung' })).toBeVisible();
    await expect(options.getByRole('navigation', { name: 'Bereiche der Einstellungen' }).getByRole('button', { name: 'KI-Anbieter' })).toBeVisible();
    await expect(options).toHaveTitle('IAW-Einstellungen');
    expect(await options.evaluate(() => document.documentElement.lang)).toBe('de');

    // A task: the approval card, tool titles (with the role word translated) and summaries are German; the page text is not.
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const ws = await context.newPage();
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);
    await expect(ws).toHaveTitle('IAW-Arbeitsbereich');
    await ws.getByLabel('Anweisung').fill('Please complete the signup form for me');
    await ws.getByLabel('Anweisung').press('Enter');
    const card = ws.getByRole('alertdialog', { name: 'Aktion freigeben' });
    await expect(card).toContainText('IAW möchte: Schaltfläche "Create account" klicken', { timeout: 20_000 });
    await expect(card).toContainText('Formulare absenden');
    await card.getByRole('button', { name: 'Freigeben', exact: true }).click();
    await expect(ws.getByText(/Submitted\. The page confirms/).first()).toBeVisible({ timeout: 20_000 });
    await expect(ws.getByText('„Ada Lovelace“ in Textfeld "Full name" eingeben')).toBeVisible();
    await expect(ws.getByText('12 Zeichen eingegeben')).toBeVisible();
    await expect(ws.getByText('Fertig', { exact: true })).toBeVisible();

    // Switching the language in settings applies at once, here back to English.
    await options.getByRole('combobox', { name: 'Sprache' }).selectOption('en');
    await expect(options.getByRole('heading', { name: 'Appearance' })).toBeVisible();
    await expect(ws.getByText('Done', { exact: true })).toBeVisible();
  });
});

for (const [uiLanguage, heading, approve, command] of [
  ['fr-FR', 'Apparence', 'Approuver', 'Appeler IAW au curseur'],
  ['es-ES', 'Apariencia', 'Aprobar', 'Llamar a IAW en el cursor'],
] as const) {
  test.describe(`${uiLanguage} UI`, () => {
    test.use({ uiLanguage });

    test('follows the browser language in settings, manifest texts and the approval card', async ({ context, sw, server, extensionId }) => {
      await configure(sw, server);
      expect(await sw.evaluate(() => chrome.i18n.getMessage('commandInvoke'))).toBe(command);
      const options = await context.newPage();
      await options.goto(`chrome-extension://${extensionId}/options/index.html#appearance`);
      await expect(options.getByRole('heading', { name: heading })).toBeVisible();

      const page = await context.newPage();
      await page.goto(`${server.url}/form.html`);
      const ws = await context.newPage();
      await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${await tabIdOf(sw, page)}`);
      await ws.getByRole('textbox').first().fill('Please complete the signup form for me');
      await ws.getByRole('textbox').first().press('Enter');
      await expect(ws.getByRole('alertdialog').getByRole('button', { name: approve, exact: true })).toBeVisible({ timeout: 20_000 });
    });
  });
}
