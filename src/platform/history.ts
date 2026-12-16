import type { ChatMessage } from '../providers/types';
import type { SessionState, SessionSummary } from '../shared/session';
import { summarize } from '../shared/session';
import { openDb, reqToPromise, STORES, tx } from './db';

export interface StoredSession {
  id: string;
  updatedAt: number;
  state: SessionState;
  agent?: { messages: ChatMessage[]; nonce: string; knownHosts: string[] };
}

/** Strips screenshots before persisting – they are large and may contain sensitive data. */
function stripImages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) =>
    m.role !== 'assistant' && Array.isArray(m.content)
      ? { ...m, content: m.content.map((p) => (p.type === 'image' ? { type: 'text' as const, text: '[screenshot not stored]' } : p)) }
      : m,
  );
}

export const history = {
  async put(s: StoredSession): Promise<void> {
    const record: StoredSession = { ...s, agent: s.agent ? { ...s.agent, messages: stripImages(s.agent.messages) } : undefined };
    await tx(STORES.sessions, 'readwrite', (st) => st.put(record));
  },
  async get(id: string): Promise<StoredSession | undefined> {
    return tx<StoredSession | undefined>(STORES.sessions, 'readonly', (st) => st.get(id));
  },
  async list(): Promise<SessionSummary[]> {
    const all = await tx<StoredSession[]>(STORES.sessions, 'readonly', (st) => st.getAll());
    return all.map((r) => summarize(r.state)).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  /** All stored task states, newest first (for export; without agent messages). */
  async states(): Promise<SessionState[]> {
    const all = await tx<StoredSession[]>(STORES.sessions, 'readonly', (st) => st.getAll());
    return all.map((r) => r.state).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  /** Adds imported, read-only tasks; tasks whose id is already stored are skipped. Returns how many were added. */
  async importStates(states: SessionState[]): Promise<number> {
    const db = await openDb();
    const store = db.transaction(STORES.sessions, 'readwrite').objectStore(STORES.sessions);
    const existing = new Set((await reqToPromise(store.getAllKeys())).map(String));
    let added = 0;
    for (const state of states) {
      if (existing.has(state.id)) continue;
      store.put({ id: state.id, updatedAt: state.updatedAt, state } satisfies StoredSession);
      added++;
    }
    return added;
  },
  async remove(id: string): Promise<void> {
    await tx(STORES.sessions, 'readwrite', (st) => st.delete(id));
  },
  async clear(): Promise<void> {
    await tx(STORES.sessions, 'readwrite', (st) => st.clear());
  },
  /** Applies retention: drops sessions older than `days` and beyond `max` entries. */
  async prune(days: number, max: number): Promise<number> {
    const db = await openDb();
    const store = db.transaction(STORES.sessions, 'readwrite').objectStore(STORES.sessions);
    const all = (await reqToPromise(store.getAll())) as StoredSession[];
    const cutoff = Date.now() - days * 86_400_000;
    const sorted = all.sort((a, b) => b.updatedAt - a.updatedAt);
    const doomed = sorted.filter((r, i) => r.updatedAt < cutoff || i >= max);
    const tx2 = db.transaction(STORES.sessions, 'readwrite').objectStore(STORES.sessions);
    await Promise.all(doomed.map((r) => reqToPromise(tx2.delete(r.id))));
    return doomed.length;
  },
};
