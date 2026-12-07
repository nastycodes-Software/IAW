import { getAccessibleName, getRole, tagOf } from './semantics';

/**
 * Stable element references.
 *
 * Each element the agent sees gets a short ref ("e12"). The registry keeps a
 * weak reference plus a fingerprint. When a framework re-renders and replaces
 * the node, the ref is transparently re-bound to the best matching element
 * (same tag/role/name/ids/position) – or reported stale if the match is
 * ambiguous, so the agent never acts on the wrong element.
 */

export interface Fingerprint {
  tag: string;
  role: string;
  name: string;
  id: string;
  testId: string;
  nameAttr: string;
  type: string;
  href: string;
  placeholder: string;
  path: string;
}

interface Entry {
  ref: WeakRef<Element>;
  fp: Fingerprint;
  /** Set when re-bound after a re-render, until the agent has been told (see ackRecovered). */
  recovered?: boolean;
}

export type Resolution = { el: Element; recovered: boolean } | { error: string };

function cssPath(el: Element): string {
  const parts: string[] = [];
  let n: Element | null = el;
  for (let depth = 0; n && depth < 8 && n !== document.documentElement; depth++) {
    const parent: Element | null = n.parentElement;
    const tag = tagOf(n);
    if (!parent) {
      parts.unshift(tag);
      break;
    }
    const same = [...parent.children].filter((c) => c.tagName === n!.tagName);
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(n) + 1})` : tag);
    n = parent;
  }
  return parts.join('>');
}

export function fingerprint(el: Element): Fingerprint {
  return {
    tag: tagOf(el),
    role: getRole(el),
    name: getAccessibleName(el, 80),
    id: el.id && !/\d{3,}|[:]|^ember|^react|^radix|^headlessui/i.test(el.id) ? el.id : '',
    testId: el.getAttribute('data-testid') ?? el.getAttribute('data-test') ?? el.getAttribute('data-qa') ?? '',
    nameAttr: el.getAttribute('name') ?? '',
    type: el.getAttribute('type') ?? '',
    href: el.getAttribute('href') ?? '',
    placeholder: el.getAttribute('placeholder') ?? '',
    path: cssPath(el),
  };
}

export function scoreMatch(a: Fingerprint, b: Fingerprint): number {
  if (a.tag !== b.tag) return -Infinity;
  let s = 0;
  if (a.id && a.id === b.id) s += 6;
  if (a.testId && a.testId === b.testId) s += 6;
  if (a.nameAttr && a.nameAttr === b.nameAttr) s += 3;
  if (a.href && a.href === b.href) s += 3;
  if (a.placeholder && a.placeholder === b.placeholder) s += 2;
  if (a.name && a.name === b.name) s += 4;
  else if (a.name && b.name && (a.name.startsWith(b.name) || b.name.startsWith(a.name))) s += 1;
  else if (a.name && b.name) s -= 3;
  if (a.role === b.role) s += 1;
  if (a.type === b.type) s += 0.5;
  if (a.path === b.path) s += 2;
  return s;
}

const identityKey = (fp: Fingerprint) => `${fp.tag}|${fp.role}|${fp.name}|${fp.id}|${fp.testId}|${fp.nameAttr}|${fp.href}`;

export function* walkElements(root: ParentNode): Generator<Element> {
  const stack: Element[] = [...Array.from(root.children)].reverse();
  while (stack.length) {
    const el = stack.pop()!;
    yield el;
    if (el.shadowRoot) stack.push(...Array.from(el.shadowRoot.children).reverse());
    stack.push(...Array.from(el.children).reverse());
  }
}

export class RefRegistry {
  private byElement = new WeakMap<Element, string>();
  private entries = new Map<string, Entry>();
  private keyIndex = new Map<string, string[]>();
  private counter = 0;

  constructor(private readonly prefix = 'e') {}

  get size() {
    return this.entries.size;
  }

  refFor(el: Element): string {
    const existing = this.byElement.get(el);
    if (existing) {
      const entry = this.entries.get(existing);
      if (entry) entry.fp = fingerprint(el);
      return existing;
    }
    const fp = fingerprint(el);
    // Re-use the ref of a node that was replaced by an identical re-render.
    const key = identityKey(fp);
    const sameKey = this.keyIndex.get(key) ?? [];
    for (const ref of sameKey) {
      const entry = this.entries.get(ref);
      if (!entry) continue;
      const old = entry.ref.deref();
      if ((!old || !old.isConnected) && identityKey(entry.fp) === key && (fp.name || fp.id || fp.testId || fp.nameAttr)) {
        entry.ref = new WeakRef(el);
        entry.fp = fp;
        this.byElement.set(el, ref);
        return ref;
      }
    }
    const ref = `${this.prefix}${++this.counter}`;
    this.entries.set(ref, { ref: new WeakRef(el), fp });
    this.byElement.set(el, ref);
    sameKey.push(ref);
    this.keyIndex.set(key, sameKey);
    return ref;
  }

  peek(ref: string): Element | undefined {
    return this.entries.get(ref)?.ref.deref();
  }

  resolve(ref: string, root: ParentNode = document): Resolution {
    const entry = this.entries.get(ref.trim());
    if (!entry) return { error: `Unknown ref "${ref}". Use refs from the latest get_page/find result.` };
    const el = entry.ref.deref();
    if (el && el.isConnected) return { el, recovered: entry.recovered === true };

    let best: Element | null = null;
    let bestScore = -Infinity;
    let second = -Infinity;
    let checked = 0;
    for (const cand of walkElements(root)) {
      if (cand.tagName.toLowerCase() !== entry.fp.tag) continue;
      if (++checked > 4000) break;
      const score = scoreMatch(entry.fp, fingerprint(cand));
      if (score > bestScore) {
        second = bestScore;
        bestScore = score;
        best = cand;
      } else if (score > second) second = score;
    }
    if (best && bestScore >= 5 && bestScore - second >= 2) {
      entry.ref = new WeakRef(best);
      entry.recovered = true;
      this.byElement.set(best, ref);
      return { el: best, recovered: true };
    }
    return { error: `Element ${ref} (${entry.fp.role} "${entry.fp.name}") is no longer on the page. Call get_page to observe the current state.` };
  }

  /** Marks a recovery as reported to the agent. */
  ackRecovered(ref: string) {
    const entry = this.entries.get(ref.trim());
    if (entry) entry.recovered = false;
  }

  /** Drops entries whose element is gone and cannot be recovered cheaply (bounded memory). */
  prune(max = 5000) {
    if (this.entries.size <= max) return;
    for (const [ref, entry] of this.entries) {
      if (!entry.ref.deref()?.isConnected) {
        this.entries.delete(ref);
        const key = identityKey(entry.fp);
        const list = this.keyIndex.get(key)?.filter((r) => r !== ref);
        if (list?.length) this.keyIndex.set(key, list);
        else this.keyIndex.delete(key);
      }
      if (this.entries.size <= max * 0.8) break;
    }
  }
}
