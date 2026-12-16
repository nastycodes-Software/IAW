import { t } from '../shared/i18n';
import { ProviderError, type FetchLike } from './types';

/** Reads a byte stream as lines (handles \n and \r\n, partial chunks). */
export async function* readLines(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const onAbort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      if (signal?.aborted) throw abortError();
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        yield line;
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) yield buffer.replace(/\r$/, '');
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
  if (signal?.aborted) throw abortError();
}

export interface SseEvent {
  event: string;
  data: string;
}

/** Minimal Server-Sent-Events parser. */
export async function* readSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<SseEvent> {
  let event = 'message';
  let data: string[] = [];
  for await (const line of readLines(body, signal)) {
    if (line === '') {
      if (data.length > 0) yield { event, data: data.join('\n') };
      event = 'message';
      data = [];
      continue;
    }
    if (line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  if (data.length > 0) yield { event, data: data.join('\n') };
}

export function abortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** Performs a request and converts non-2xx responses into ProviderErrors with a useful message. */
export async function request(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit & { signal?: AbortSignal },
): Promise<Response> {
  let res: Response;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    if (isAbortError(err)) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new ProviderError(t('Cannot reach {origin} ({reason}). Check the endpoint URL and that the server is running.', { origin: new URL(url).origin, reason }), undefined, true);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ProviderError(describeHttpError(res.status, text), res.status, res.status === 429 || res.status >= 500);
  }
  return res;
}

function describeHttpError(status: number, body: string): string {
  let detail = body.slice(0, 400);
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    const e = parsed.error;
    detail = (typeof e === 'string' ? e : e?.message) ?? parsed.message ?? detail;
  } catch {
    /* not JSON */
  }
  const hint =
    status === 401 || status === 403
      ? ` – ${t('check the API key and that this endpoint accepts requests from browser extensions.')}`
      : status === 404
        ? ` – ${t('check the endpoint URL and model name.')}`
        : status === 429
          ? ` – ${t('rate limited, try again shortly.')}`
          : '';
  return `HTTP ${status}${detail ? `: ${detail}` : ''}${hint}`;
}

export function safeJsonParse(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
  } catch {
    return { __invalid_json: text };
  }
}

export function contentToText(content: string | { type: string; text?: string }[]): string {
  if (typeof content === 'string') return content;
  return content
    .map((p) => (p.type === 'text' ? (p.text ?? '') : '[image]'))
    .join('\n');
}
