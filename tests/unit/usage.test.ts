import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTokens, dailyAllowance, localDay, tokensToday } from '../../src/platform/usage';

describe('daily token ledger', () => {
  let store: Record<string, unknown>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async (key: string) => (key in store ? { [key]: structuredClone(store[key]) } : {}),
          set: async (items: Record<string, unknown>) => void Object.assign(store, structuredClone(items)),
        },
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('adds up concurrent usage per provider and day', async () => {
    const day = new Date(2026, 11, 17, 10);
    await Promise.all([addTokens('a', 100, day), addTokens('a', 50, day), addTokens('b', 7, day)]);
    expect(await tokensToday('a', day)).toBe(150);
    expect(await tokensToday('b', day)).toBe(7);
    // A new day starts from zero.
    const next = new Date(2026, 11, 18, 0, 5);
    expect(await tokensToday('a', next)).toBe(0);
    await addTokens('a', 1, next);
    expect(await tokensToday('a', next)).toBe(1);
    expect(localDay(next)).toBe('2026-12-18');
  });

  it('turns a daily budget into an allowance', async () => {
    const allowance = dailyAllowance('a', 'Claude', 1000);
    expect(await allowance.exhausted()).toBeNull();
    await allowance.record(1200);
    expect(await allowance.exhausted()).toMatch(/Claude has used 1,200 of its 1,000 tokens for today/);
    expect(await dailyAllowance('a', 'Claude', undefined).exhausted()).toBeNull();
  });
});
