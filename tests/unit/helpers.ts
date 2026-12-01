import type { FetchLike } from '../../src/providers/types';

export function streamResponse(chunks: string[], init: ResponseInit = {}): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(body, { status: 200, ...init });
}

export function sse(events: unknown[], opts: { done?: boolean; named?: boolean } = {}): string[] {
  const out = events.map((e) => {
    const data = JSON.stringify(e);
    const name = opts.named && typeof e === 'object' && e && 'type' in e ? `event: ${(e as { type: string }).type}\n` : '';
    return `${name}data: ${data}\n\n`;
  });
  if (opts.done) out.push('data: [DONE]\n\n');
  // Split a chunk mid-line to exercise buffering.
  const joined = out.join('');
  const mid = Math.floor(joined.length / 2);
  return [joined.slice(0, mid), joined.slice(mid)];
}

export interface Captured {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

export function mockFetch(responses: (() => Response)[]): { fetch: FetchLike; calls: Captured[] } {
  const calls: Captured[] = [];
  let i = 0;
  const fetch: FetchLike = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
    const r = responses[Math.min(i++, responses.length - 1)];
    if (!r) throw new Error('no response configured');
    return r();
  };
  return { fetch, calls };
}

export async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}
