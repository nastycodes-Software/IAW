import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdpCalls, charEvents, describeAttachError, keyEvents, keyText, modifierBits, TrustedInput } from '../../src/background/trustedInput';
import { normalizeSettings } from '../../src/shared/settings';

const NO = { ctrl: false, alt: false, shift: false, meta: false };

describe('trusted input: CDP mapping', () => {
  it('types text key by key: keyDown with the character and keyUp, Shift for capitals', () => {
    expect(charEvents('A')).toEqual([
      { type: 'keyDown', key: 'A', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 8, text: 'A', unmodifiedText: 'A' },
      { type: 'keyUp', key: 'A', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 8 },
    ]);
    expect(charEvents('ß')[0]).toMatchObject({ type: 'keyDown', key: 'ß', code: '', text: 'ß', modifiers: 0 });
    const calls = cdpCalls({ kind: 'typeChars', text: 'a1 😀' });
    expect(calls).toHaveLength(8);
    expect(calls.every((c) => c.method === 'Input.dispatchKeyEvent')).toBe(true);
    expect(calls.filter((c) => c.params.type === 'keyDown').map((c) => c.params.text)).toEqual(['a', '1', ' ', '😀']);
  });

  it('types a line break as Shift+Enter and skips carriage returns', () => {
    expect(charEvents('\n')[0]).toMatchObject({ type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8, text: '\r' });
    expect(charEvents('\r')).toEqual([]);
  });

  it('encodes modifiers as CDP bits', () => {
    expect(modifierBits(NO)).toBe(0);
    expect(modifierBits({ alt: true, ctrl: true, meta: true, shift: true })).toBe(15);
    expect(modifierBits({ ...NO, ctrl: true, shift: true })).toBe(10);
  });

  it('produces text only for printable keys without command modifiers', () => {
    expect(keyText('a', NO)).toBe('a');
    expect(keyText('a', { ...NO, shift: true })).toBe('A');
    expect(keyText('Enter', NO)).toBe('\r');
    expect(keyText('Tab', NO)).toBe('');
    expect(keyText('a', { ...NO, ctrl: true })).toBe('');
  });

  it('sends Enter as a keyDown with text, so the browser submits forms itself', () => {
    const [down, up] = keyEvents({ kind: 'key', key: 'Enter', code: 'Enter', keyCode: 13, mods: NO });
    expect(down).toMatchObject({ type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', modifiers: 0 });
    expect(up).toMatchObject({ type: 'keyUp', key: 'Enter' });
  });

  it('sends shortcuts as raw key downs and names select-all explicitly', () => {
    const [down] = keyEvents({ kind: 'key', key: 'a', code: 'KeyA', keyCode: 65, mods: { ...NO, ctrl: true } });
    expect(down).toMatchObject({ type: 'rawKeyDown', modifiers: 2, commands: ['selectAll'] });
    expect(down).not.toHaveProperty('text');
    const [tab] = keyEvents({ kind: 'key', key: 'Tab', code: 'Tab', keyCode: 9, mods: { ...NO, shift: true } });
    expect(tab).toMatchObject({ type: 'rawKeyDown', modifiers: 8 });
    expect(tab).not.toHaveProperty('commands');
  });

  it('clicks with move, press and release at the same point', () => {
    const calls = cdpCalls({ kind: 'click', x: 10.123, y: 20 });
    expect(calls.map((c) => c.method)).toEqual(Array(3).fill('Input.dispatchMouseEvent'));
    expect(calls.map((c) => c.params.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    expect(calls[1]!.params).toMatchObject({ x: 10.12, y: 20, button: 'left', clickCount: 1 });
    expect(cdpCalls({ kind: 'hover', x: 1, y: 2 })).toHaveLength(1);
    expect(cdpCalls({ kind: 'insertText', text: 'hi' })).toEqual([{ method: 'Input.insertText', params: { text: 'hi' } }]);
  });

  it('explains attach failures', () => {
    expect(describeAttachError(new Error('Another debugger is already attached to the tab with id: 4.'))).toMatch(/DevTools/);
    expect(describeAttachError(new Error('Cannot access a chrome:// URL'))).toMatch(/does not allow/);
  });

  it('is off by default and keeps a stored choice', () => {
    expect(normalizeSettings({}).agent.trustedInput).toBe(false);
    expect(normalizeSettings({ agent: { trustedInput: true } }).agent.trustedInput).toBe(true);
    expect(normalizeSettings({ agent: { trustedInput: 'yes' } }).agent.trustedInput).toBe(false);
  });
});

describe('trusted input: guard and lifecycle', () => {
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  let detachListener: ((source: { tabId?: number }, reason: string) => void) | undefined;
  const debuggerApi = {
    attach: vi.fn(async () => undefined),
    detach: vi.fn(async () => undefined),
    sendCommand: vi.fn(async (_t: unknown, method: string, params: Record<string, unknown>) => void sent.push({ method, params })),
    onDetach: { addListener: (fn: typeof detachListener) => void (detachListener = fn) },
  };
  let granted = true;

  beforeEach(() => {
    sent.length = 0;
    granted = true;
    vi.useFakeTimers();
    vi.stubGlobal('chrome', { debugger: debuggerApi, permissions: { contains: async () => granted } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const make = (enabled = true) => {
    const toTopFrame = vi.fn(async (_tab: number, _frame: number, x: number, y: number) => ({ x: x + 100, y: y + 50 }));
    return { input: new TrustedInput({ enabled: async () => enabled, toTopFrame }), toTopFrame };
  };

  it('refuses input outside a running action', async () => {
    const { input } = make();
    await expect(input.perform(1, 0, { kind: 'click', x: 1, y: 1 })).rejects.toThrow(/only available while IAW performs an action/);
    expect(sent).toHaveLength(0);
  });

  it('refuses when turned off or without the permission', async () => {
    const off = make(false).input;
    await expect(off.run(1, () => off.perform(1, 0, { kind: 'hover', x: 1, y: 1 }))).rejects.toThrow(/turned off/);
    const { input } = make();
    await expect(input.run(1, () => input.perform(1, 0, { kind: 'hover', x: 1, y: 1 }))).resolves.toBeUndefined();
    granted = false;
    await expect(input.run(1, () => input.perform(1, 0, { kind: 'hover', x: 1, y: 1 }))).rejects.toThrow(/permission/);
  });

  it('maps subframe points to the top frame and attaches once per tab', async () => {
    const { input, toTopFrame } = make();
    debuggerApi.attach.mockClear();
    await input.run(7, async () => {
      await input.perform(7, 3, { kind: 'click', x: 5, y: 6 });
      await input.perform(7, 0, { kind: 'click', x: 5, y: 6 });
    });
    expect(toTopFrame).toHaveBeenCalledTimes(1);
    expect(sent[1]!.params).toMatchObject({ type: 'mousePressed', x: 105, y: 56 });
    expect(sent[4]!.params).toMatchObject({ type: 'mousePressed', x: 5, y: 6 });
    expect(debuggerApi.attach).toHaveBeenCalledTimes(1);

    // Detaches after a quiet period, so the browser's debugging bar goes away.
    debuggerApi.detach.mockClear();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(debuggerApi.detach).toHaveBeenCalledWith({ tabId: 7 });
  });

  it('backs off after the user cancels the debugging session', async () => {
    const { input } = make();
    await input.run(9, () => input.perform(9, 0, { kind: 'hover', x: 1, y: 1 }));
    detachListener?.({ tabId: 9 }, 'canceled_by_user');
    await expect(input.run(9, () => input.perform(9, 0, { kind: 'hover', x: 1, y: 1 }))).rejects.toThrow(/cancelled/);
  });
});
