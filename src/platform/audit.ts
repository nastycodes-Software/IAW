import type { RiskCategory } from '../shared/settings';
import { STORES, openDb, reqToPromise, tx } from './db';

/**
 * Audit log of permission decisions, in the extension's IndexedDB. Records
 * what IAW asked, what the user answered, what a remembered approval allowed,
 * what the policy blocked, and consequential actions it allowed on its own.
 */

export type AuditDecision = 'approved' | 'declined' | 'remembered' | 'allowed' | 'blocked';

export interface AuditEntry {
  id?: number;
  at: number;
  sessionId: string;
  sessionTitle: string;
  host: string;
  tool: string;
  /** Human-readable action, e.g. `Click button "Send"` (target text is page-derived). */
  title: string;
  categories: RiskCategory[];
  decision: AuditDecision;
  /** Approved with "always allow on this site". */
  rememberedNow?: boolean;
}

export const audit = {
  async add(entry: AuditEntry): Promise<void> {
    await tx(STORES.audit, 'readwrite', (s) => s.add(entry));
  },

  /** Newest first. */
  async list(limit = 300): Promise<AuditEntry[]> {
    const db = await openDb();
    const index = db.transaction(STORES.audit).objectStore(STORES.audit).index('at');
    return new Promise((resolve, reject) => {
      const out: AuditEntry[] = [];
      const req = index.openCursor(null, 'prev');
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || out.length >= limit) return resolve(out);
        out.push(cursor.value as AuditEntry);
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    });
  },

  async clear(): Promise<void> {
    await tx(STORES.audit, 'readwrite', (s) => s.clear());
  },

  /** Removes entries older than the history retention. */
  async prune(retentionDays: number): Promise<number> {
    const db = await openDb();
    const range = IDBKeyRange.upperBound(Date.now() - retentionDays * 86_400_000);
    const store = db.transaction(STORES.audit, 'readwrite').objectStore(STORES.audit);
    const keys = await reqToPromise(store.index('at').getAllKeys(range));
    for (const k of keys) store.delete(k);
    return keys.length;
  },
};
