import { t } from '../shared/i18n';
import type { TokenAllowance } from '../agent/runtime';

/**
 * Tokens used per provider and local day, for daily token budgets. Kept in
 * chrome.storage.local (non-secret); only today's entry per provider is kept.
 */
const KEY = 'iaw.usage';

type Ledger = Record<string, { day: string; tokens: number }>;

export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function read(): Promise<Ledger> {
  const raw: Record<string, unknown> = await chrome.storage.local.get(KEY);
  return (raw[KEY] as Ledger | undefined) ?? {};
}

/** Tokens used with a provider today. */
export async function tokensToday(providerId: string, now = new Date()): Promise<number> {
  const entry = (await read())[providerId];
  return entry?.day === localDay(now) ? entry.tokens : 0;
}

// Serialises read-modify-write, so concurrent tasks do not lose updates.
let queue: Promise<unknown> = Promise.resolve();

export function addTokens(providerId: string, tokens: number, now = new Date()): Promise<void> {
  const run = queue.then(async () => {
    const ledger = await read();
    const day = localDay(now);
    const prev = ledger[providerId]?.day === day ? ledger[providerId].tokens : 0;
    ledger[providerId] = { day, tokens: prev + tokens };
    await chrome.storage.local.set({ [KEY]: ledger });
  });
  queue = run.catch(() => undefined);
  return run;
}

/** A provider's daily budget as an allowance for the agent runtime. */
export function dailyAllowance(providerId: string, providerName: string, dailyBudget: number | undefined): TokenAllowance {
  return {
    async exhausted() {
      if (!dailyBudget) return null;
      const used = await tokensToday(providerId);
      if (used < dailyBudget) return null;
      return t('Stopped: {provider} has used {used} of its {budget} tokens for today (daily token budget). Raise the budget in IAW settings → AI providers, or switch providers.', {
        provider: providerName,
        used,
        budget: dailyBudget,
      });
    },
    record: (tokens) => addTokens(providerId, tokens),
  };
}
