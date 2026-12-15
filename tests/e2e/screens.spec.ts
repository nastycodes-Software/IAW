import { configure, tabIdOf, test } from './fixtures';
// Opt-in visual review: SHOTS_DIR=<dir> npm run test:e2e -- screens
const out = process.env.SHOTS_DIR ?? '';
test.skip(!out, 'set SHOTS_DIR to capture UI screenshots');
for (const theme of ['light', 'dark'] as const) {
  test(`screens ${theme}`, async ({ context, sw, server, extensionId }) => {
    await configure(sw, server, { appearance: { theme, accent: 'signal', reducedMotion: 'system' } });
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${server.url}/form.html`);
    await page.mouse.click(5, 5);
    await page.mouse.move(420, 300);
    await page.keyboard.press('Alt+i');
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/overlay-compose-${theme}.png` });
    await page.keyboard.type('Please complete the signup form for me');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `${out}/overlay-task-${theme}.png` });
    const tabId = await tabIdOf(sw, page);
    const ws = await context.newPage();
    await ws.setViewportSize({ width: 420, height: 800 });
    await ws.goto(`chrome-extension://${extensionId}/workspace/index.html?tab=${tabId}`);
    await ws.waitForTimeout(800);
    await ws.screenshot({ path: `${out}/workspace-${theme}.png` });
    const opt = await context.newPage();
    await opt.setViewportSize({ width: 1200, height: 860 });
    await opt.goto(`chrome-extension://${extensionId}/options/index.html#providers`);
    await opt.waitForTimeout(500);
    await opt.getByRole('button', { name: 'Edit' }).click();
    await opt.waitForTimeout(400);
    await opt.screenshot({ path: `${out}/options-${theme}.png` });
  });
}
