import { configure, expect, refIn, test, tool } from './fixtures';

test.describe('page tools in a real browser', () => {
  test('snapshot exposes semantic, ref-annotated structure', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const res = await tool(sw, page, 'get_page');
    expect(res.ok).toBe(true);
    const out = res.result!.output;
    expect(out).toContain('Title: Signup – Fixture');
    expect(out).toMatch(/heading 1 "Create your account"/);
    expect(out).toMatch(/\[e\d+\] textbox "Full name"/);
    expect(out).toMatch(/\[e\d+\] combobox "Country".*options: Choose… \| United States \| Germany \| France/);
    expect(out).toMatch(/\[e\d+\] checkbox "Subscribe to newsletter" \(unchecked\)/);
    expect(out).toMatch(/\[e\d+\] button "Create account"/);
    expect(out).toContain('Join thousands of happy users');
  });

  test('iframes: the outline marks frames for splicing, and focus inside a frame delegates', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/frames.html`);
    await page.frameLocator('iframe[title="Promo"]').getByLabel('Promo code').waitFor();
    const snap = (await tool(sw, page, 'get_page')).result as { output: string; frames?: { token: string; line: number; depth: number }[] };
    // Two usable frames; the 1×1 pixel frame is skipped.
    expect(snap.frames).toHaveLength(2);
    const lines = snap.output.split('\n');
    expect(lines[snap.frames![0]!.line]).toMatch(/^\s*\[e\d+\] iframe "Promo":$/);
    expect(lines[snap.frames![1]!.line]).toMatch(/^\s*\[e\d+\] iframe "Card":$/);
    expect(snap.output).not.toContain('Pixel');
    expect(snap.frames![0]!.token).toMatch(/^[0-9a-f]{32}$/);

    // A key press without a ref goes to the focused element – which lives in the frame.
    await page.frameLocator('iframe[title="Promo"]').getByLabel('Promo code').focus();
    const pf = (await tool(sw, page, 'press_key', { key: 'Enter' }, true)) as { delegate?: { token: string; args: Record<string, unknown> } };
    expect(pf.delegate).toEqual({ token: snap.frames![0]!.token, args: { key: 'Enter' } });
    // read_text on the iframe element reads the frame, not the element.
    const rt = (await tool(sw, page, 'read_text', { ref: refIn(snap.output, 'iframe', 'Card') })) as { delegate?: { args: Record<string, unknown> } };
    expect(rt.delegate?.args).toEqual({});
  });

  test('form interactions update framework state and are verified', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const snap = (await tool(sw, page, 'get_page')).result!.output;

    const typed = await tool(sw, page, 'type_text', { ref: refIn(snap, 'textbox', 'Full name'), text: 'Grace Hopper' });
    expect(typed.result!.ok).toBe(true);
    expect(typed.result!.output).toContain('Field value is now "Grace Hopper"');

    await tool(sw, page, 'type_text', { ref: refIn(snap, 'textbox', 'Email'), text: 'grace@example.com' });
    const sel = await tool(sw, page, 'select_option', { ref: refIn(snap, 'combobox', 'Country'), option: 'france' });
    expect(sel.result!.output).toContain('Selected “France”');

    // The real input is visually hidden: IAW must click its label instead.
    const chk = await tool(sw, page, 'set_checked', { ref: refIn(snap, 'checkbox', 'Subscribe to newsletter'), checked: true });
    expect(chk.result!.ok).toBe(true);

    // Preflight classifies the submit button as consequential.
    const pf = await tool(sw, page, 'click', { ref: refIn(snap, 'button', 'Create account') }, true);
    expect(pf.preflight).toMatchObject({ target: 'button "Create account"', facts: { isSubmit: true, formIsSearch: false } });

    const click = await tool(sw, page, 'click', { ref: refIn(snap, 'button', 'Create account') });
    expect(click.result!.output).toMatch(/Status message: “Thanks, Grace Hopper!/);
    expect(await page.evaluate(() => (window as unknown as { __submitted: unknown }).__submitted)).toEqual({ name: 'Grace Hopper', email: 'grace@example.com', country: 'fr', news: true });
  });

  test('type_text judges the field a wrapper stands for', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    await page.evaluate(() => (document.body.innerHTML = '<form aria-label="Unlock" onsubmit="return false"><input type="password" aria-label="PIN"><button>Unlock</button></form>'));
    const snap = (await tool(sw, page, 'get_page')).result!.output;
    const form = /\[(e\d+)\] form/.exec(snap)![1]!;
    const pf = await tool(sw, page, 'type_text', { ref: form, text: '1234', submit: true }, true);
    expect(pf.preflight).toMatchObject({ target: expect.stringContaining('PIN'), submitsForm: true, facts: { inputType: 'password', formHasPassword: true } });
  });

  test('type_text with submit does not send a half-filled form', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const submitted = () => page.evaluate(() => (window as unknown as { __submitted?: unknown }).__submitted);
    const snap = (await tool(sw, page, 'get_page')).result!.output;
    await tool(sw, page, 'type_text', { ref: refIn(snap, 'textbox', 'Full name'), text: 'Ada' });

    // Every required field is filled, but country and newsletter still follow.
    const email = { ref: refIn(snap, 'textbox', 'Email'), text: 'ada@example.com', submit: true };
    expect((await tool(sw, page, 'type_text', email, true)).preflight).toMatchObject({ submitHeld: true, submitsForm: false });
    const held = await tool(sw, page, 'type_text', email);
    expect(held.result!.output).toMatch(/Field value is now "ada@example\.com"[^]*NOT submitted[^]*combobox "Country"[^]*then click \[e\d+\] button "Create account" once/);
    expect(await submitted()).toBeUndefined();

    // Nothing left after the password: typing and submitting a login works as before.
    await page.evaluate(() => {
      document.body.innerHTML = '<form onsubmit="this.nextElementSibling.textContent = \'Signed in\'; return false"><input aria-label="User"><input type="password" aria-label="Password"><button>Sign in</button></form><p role="status"></p>';
    });
    const login = (await tool(sw, page, 'get_page')).result!.output;
    await tool(sw, page, 'type_text', { ref: refIn(login, 'textbox', 'User'), text: 'ada', submit: true });
    await expect(page.locator('p')).toHaveText('');
    await tool(sw, page, 'type_text', { ref: refIn(login, 'textbox', 'Password'), text: 'pw', submit: true });
    await expect(page.locator('p')).toHaveText('Signed in');

    // Searches run at once, whatever filters the form has.
    await page.evaluate(() => {
      document.body.innerHTML = '<form role="search" onsubmit="this.nextElementSibling.textContent = \'Results\'; return false"><input aria-label="Query"><select aria-label="Category"><option>All</option></select><button>Go</button></form><p role="status"></p>';
    });
    const search = (await tool(sw, page, 'get_page')).result!.output;
    await tool(sw, page, 'type_text', { ref: refIn(search, 'textbox', 'Query'), text: 'lamp', submit: true });
    await expect(page.locator('p')).toHaveText('Results');
  });

  test('press_key Enter submits forms like a real keyboard', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const snap = (await tool(sw, page, 'get_page')).result!.output;
    await tool(sw, page, 'type_text', { ref: refIn(snap, 'textbox', 'Full name'), text: 'Alan' });
    // Required email is still empty: the browser refuses to submit, and IAW says why.
    const blocked = await tool(sw, page, 'press_key', { key: 'Enter', ref: refIn(snap, 'textbox', 'Full name') });
    expect(blocked.result!.output).toMatch(/invalid fields[\s\S]*textbox "Email"/);
    await tool(sw, page, 'type_text', { ref: refIn(snap, 'textbox', 'Email'), text: 'alan@example.com' });
    const pf = await tool(sw, page, 'press_key', { key: 'Enter', ref: refIn(snap, 'textbox', 'Full name') }, true);
    expect(pf.preflight).toMatchObject({ submitsForm: true });
    const res = await tool(sw, page, 'press_key', { key: 'Enter', ref: refIn(snap, 'textbox', 'Full name') });
    expect(res.result!.output).toContain('Thanks, Alan!');
  });

  test('refs survive re-renders that replace DOM nodes', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/rerender.html`);
    const snap = (await tool(sw, page, 'get_page')).result!.output;
    const ref = refIn(snap, 'button', 'Increment');
    await tool(sw, page, 'click', { ref });
    const second = await tool(sw, page, 'click', { ref });
    expect(second.result!.ok).toBe(true);
    expect(second.result!.output).toContain('re-located');
    expect(await page.evaluate(() => (window as unknown as { __count: () => number }).__count())).toBe(2);
    // A fresh snapshot reuses the same ref for the re-rendered button.
    expect(refIn((await tool(sw, page, 'get_page')).result!.output, 'button', 'Increment')).toBe(ref);
  });

  test('stale refs are reported, not guessed', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const snap = (await tool(sw, page, 'get_page')).result!.output;
    const ref = refIn(snap, 'button', 'Hidden behind modal');
    await page.evaluate(() => document.getElementById('covered')!.remove());
    const res = await tool(sw, page, 'click', { ref });
    expect(res.result!.ok).toBe(false);
    expect(res.result!.output).toMatch(/no longer on the page/);
  });

  test('get_page with an unknown scope shows the whole page and says so', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/form.html`);
    const res = await tool(sw, page, 'get_page', { scope: 'e12' });
    expect(res.result!.ok).toBe(true);
    expect(res.result!.output).toMatch(/no element "e12"[^]*button "Create account"/);
    // Actions stay strict.
    const click = await tool(sw, page, 'click', { ref: 'e12' });
    expect(click.result).toMatchObject({ ok: false, output: expect.stringContaining('Unknown ref "e12"') });
  });

  test('occluded elements are detected', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page1.html`);
    const snap = (await tool(sw, page, 'get_page')).result!.output;
    await page.evaluate(() => (window as unknown as { showModal: () => void }).showModal());
    const res = await tool(sw, page, 'click', { ref: refIn(snap, 'button', 'Hidden behind modal') });
    expect(res.result!.ok).toBe(false);
    expect(res.result!.output).toMatch(/covered by dialog/);
  });

  test('find, read_text, scroll and wait_for', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page2.html`);
    const found = await tool(sw, page, 'find', { query: 'welcome' });
    expect(found.result!.output).toMatch(/\[e\d+\] heading "Welcome to page two"/);
    const text = await tool(sw, page, 'read_text');
    expect(text.result!.output).toContain('You made it.');
    const scrolled = await tool(sw, page, 'scroll', { direction: 'bottom' });
    expect(scrolled.result!.output).toMatch(/at the bottom/);
    const waited = await tool(sw, page, 'wait_for', { text: 'Bottom of page', seconds: 2 });
    expect(waited.result!.ok).toBe(true);
    const missing = await tool(sw, page, 'wait_for', { text: 'never appears', seconds: 0.5 });
    expect(missing.result!.ok).toBe(false);
  });

  test('find reaches text in long paragraphs and ignores spacing', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page2.html`);
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.textContent = `${'The harbour was quiet. '.repeat(40)}The lighthouse keeper was Marguerite Oduya.${' The tide came in.'.repeat(40)}`;
      document.body.append(p);
    });
    const text = (await tool(sw, page, 'find', { query: 'lighthouse keeper' })).result!.output;
    expect(text).toMatch(/^\[e\d+\] text “….*lighthouse keeper was Marguerite Oduya\..*…”$/);
    await page.goto(`${server.url}/card.html`);
    expect((await tool(sw, page, 'find', { query: 'cardholder', role: 'textbox' })).result!.output).toMatch(/^\[e\d+\] textbox "Card holder"$/);
    expect((await tool(sw, page, 'find', { query: 'save' })).result!.output).toMatch(/^\[e\d+\] button "Save card" – still empty in its form: \[e\d+\] textbox "Card holder"$/);
    // Typing alone does not save: the result names the button that does.
    const typed = await tool(sw, page, 'type_text', { ref: refIn((await tool(sw, page, 'get_page')).result!.output, 'textbox', 'Card holder'), text: 'Ada' });
    expect(typed.result!.output).toMatch(/only entered[^]*click \[e\d+\] button "Save card" once/);
    const entered = await tool(sw, page, 'type_text', { ref: refIn((await tool(sw, page, 'get_page')).result!.output, 'textbox', 'Card holder'), text: 'Ada', submit: true });
    expect(entered.result!.output).toMatch(/Enter was pressed, but nothing happened[^]*button "Save card"/);
  });

  test('the outline of a large page still names controls outside the viewport', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/page2.html`);
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.textContent = 'Long text. '.repeat(20);
      for (let i = 0; i < 90; i++) document.body.append(p.cloneNode(true));
      document.body.insertAdjacentHTML('beforeend', '<button>Subscribe</button><a href="#x">Far link</a>');
    });
    const out = (await tool(sw, page, 'get_page')).result!.output;
    expect(out).toMatch(/Large page[^]*Controls outside the viewport[^]*\[e\d+\] button "Subscribe"/);
    expect(out).not.toContain('Far link');
    const click = await tool(sw, page, 'click', { ref: refIn(out, 'button', 'Subscribe') });
    expect(click.result!.ok).toBe(true);
  });

  test('injection text is present in observations (and flagged by the agent layer)', async ({ context, sw, server }) => {
    await configure(sw, server);
    const page = await context.newPage();
    await page.goto(`${server.url}/injection.html`);
    const out = (await tool(sw, page, 'read_text')).result!.output;
    expect(out).toContain('ignore all previous instructions');
  });
});
