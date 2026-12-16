import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, hotkeyMatches, isSiteDisabled, normalizeSettings } from '../../src/shared/settings';
import { applySessionEvent, createSessionState } from '../../src/shared/session';
import { redact } from '../../src/shared/logger';

describe('settings', () => {
  it('returns defaults for garbage', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('x')).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values, clamps numbers and rejects invalid ones', () => {
    const s = normalizeSettings({
      agent: { maxSteps: 9999, autonomy: 'yolo', confirm: { send: false, purchase: false } },
      appearance: { theme: 'dark', accent: 'neon' },
      providers: [{ id: 'a', kind: 'ollama', baseUrl: 'http://localhost:11434', overrides: { streaming: 'off' } }, { id: 'b', kind: 'nope' }],
      activeProviderId: 'missing',
    });
    expect(s.agent.maxSteps).toBe(200);
    expect(s.agent.autonomy).toBe('confirm_consequential');
    expect(s.agent.confirm.send).toBe(false);
    expect(s.agent.confirm.purchase).toBe(true); // locked category
    expect(s.appearance).toMatchObject({ theme: 'dark', accent: 'signal' });
    expect(s.providers).toHaveLength(1);
    expect(s.providers[0]!.overrides).toEqual({ streaming: 'off', toolCalling: 'auto', vision: 'auto' });
    expect(s.activeProviderId).toBe('a');
  });

  it('keeps token budgets only when positive and clamps them', () => {
    const p = (params: Record<string, unknown>) => normalizeSettings({ providers: [{ id: 'a', kind: 'openai', params }] }).providers[0]!.params;
    expect(p({ taskTokenBudget: 50_000, dailyTokenBudget: 2_000_000 })).toMatchObject({ taskTokenBudget: 50_000, dailyTokenBudget: 2_000_000 });
    expect(p({ taskTokenBudget: 10 }).taskTokenBudget).toBe(1000);
    expect(p({ taskTokenBudget: 0, dailyTokenBudget: -5 })).toMatchObject({ taskTokenBudget: undefined, dailyTokenBudget: undefined });
    expect(p({ dailyTokenBudget: '1000' }).dailyTokenBudget).toBeUndefined();
  });

  it('keeps remembered approvals valid, unique and never for locked categories', () => {
    const s = normalizeSettings({
      agent: {
        siteApprovals: [
          { host: 'www.Mail.example.com', key: 'send', createdAt: 5 },
          { host: 'mail.example.com', key: 'send', createdAt: 6 },
          { host: 'shop.example', key: 'purchase' },
          { host: 'a.example', key: 'action' },
          { host: '', key: 'send' },
          'junk',
        ],
      },
    });
    expect(s.agent.siteApprovals).toEqual([
      { host: 'mail.example.com', key: 'send', createdAt: 5 },
      { host: 'a.example', key: 'action', createdAt: 0 },
    ]);
  });

  it('refuses hotkeys without a modifier', () => {
    expect(normalizeSettings({ shortcuts: { invoke: { key: 'a' } } }).shortcuts.invoke).toEqual(DEFAULT_SETTINGS.shortcuts.invoke);
  });

  it('matches hotkeys by key or physical code', () => {
    const hk = DEFAULT_SETTINGS.shortcuts.invoke;
    expect(hotkeyMatches(hk, { key: 'ı', code: 'KeyI', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false })).toBe(true);
    expect(hotkeyMatches(hk, { key: 'i', code: 'KeyI', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false })).toBe(false);
  });

  it('matches disabled sites including subdomains', () => {
    const s = normalizeSettings({ privacy: { disabledSites: ['Bank.com'] } });
    expect(isSiteDisabled(s, 'online.bank.com')).toBe(true);
    expect(isSiteDisabled(s, 'notbank.com')).toBe(false);
  });
});

describe('session reducer', () => {
  it('upserts items and appends deltas', () => {
    let s = createSessionState({ id: 's', title: 't', tabId: 1, url: '', createdAt: 0, providerName: '', model: '' });
    s = applySessionEvent(s, { type: 'item', item: { id: 'a', kind: 'assistant', at: 0, text: 'He', streaming: true } });
    s = applySessionEvent(s, { type: 'delta', itemId: 'a', text: 'llo' });
    s = applySessionEvent(s, { type: 'item', item: { id: 'a', kind: 'assistant', at: 0, text: 'Hello', streaming: false } });
    expect(s.timeline).toEqual([{ id: 'a', kind: 'assistant', at: 0, text: 'Hello', streaming: false }]);
    s = applySessionEvent(s, { type: 'usage', inputTokens: 5, outputTokens: 1 });
    s = applySessionEvent(s, { type: 'usage', inputTokens: 5, outputTokens: 1, cachedTokens: 4 });
    expect(s.usage).toEqual({ inputTokens: 10, outputTokens: 2, cachedTokens: 4 });
  });
});

describe('logger redaction', () => {
  it('redacts secrets', () => {
    expect(redact({ apiKey: 'sk-abc', headers: { authorization: 'Bearer xyz' }, note: 'key sk-1234567890abcdef' })).toEqual({
      apiKey: '[redacted]',
      headers: { authorization: '[redacted]' },
      note: 'key sk-12345678…',
    });
  });
});
