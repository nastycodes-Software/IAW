import { configure, expect, test, tool } from './fixtures';

// Opt-in smoke test against live websites (network required): IAW_REAL_SITES=1
test.skip(!process.env.IAW_REAL_SITES, 'set IAW_REAL_SITES=1 to run against live websites');

test('snapshots of real websites stay compact and semantic', async ({ context, sw, server }) => {
  await configure(sw, server);
  const page = await context.newPage();
  for (const url of ['https://en.wikipedia.org/wiki/Web_browser', 'https://github.com/microsoft/playwright']) {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const t0 = Date.now();
    const r = await tool(sw, page, 'get_page');
    const out = r.result?.output ?? r.error ?? '';
    expect(r.result?.ok).toBe(true);
    expect(out.length).toBeLessThan(15_000);
    expect(out).toMatch(/\[e\d+\] (searchbox|combobox|button) "[^"]*[Ss]earch/);
    console.log(`\n===== ${url} (${Date.now() - t0} ms, ${out.length} chars, ${r.result?.summary})\n${out.slice(0, 2500)}`);
    const f = await tool(sw, page, 'find', { query: 'search' });
    console.log('FIND:', f.result?.output.slice(0, 600));
  }
});
