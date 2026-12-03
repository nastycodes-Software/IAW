import { STORES, tx } from './db';

/** API keys, keyed by provider id. Never sent to content scripts or logged. */
export const secrets = {
  async get(providerId: string): Promise<string | undefined> {
    const v = await tx<unknown>(STORES.secrets, 'readonly', (s) => s.get(providerId));
    return typeof v === 'string' && v ? v : undefined;
  },
  async set(providerId: string, apiKey: string): Promise<void> {
    await tx(STORES.secrets, 'readwrite', (s) => s.put(apiKey, providerId));
  },
  async remove(providerId: string): Promise<void> {
    await tx(STORES.secrets, 'readwrite', (s) => s.delete(providerId));
  },
};
