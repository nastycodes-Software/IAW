import { contentToText, joinUrl, readSse, request, safeJsonParse } from './http';
import type {
  Capabilities,
  ChatMessage,
  ChatRequest,
  FetchLike,
  ModelClient,
  ModelInfo,
  StopReason,
  StreamEvent,
  ToolCall,
  Usage,
} from './types';
import { ProviderError } from './types';

export interface OpenAIClientOptions {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  chatPath?: string;
  capabilities: Capabilities;
  /** Official OpenAI API: uses max_completion_tokens and usage in streams. */
  official?: boolean;
  fetch?: FetchLike;
}

type OAPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type OAContent = string | OAPart[];
type OAMessage =
  | { role: 'system' | 'user'; content: OAContent }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

interface OAChoiceDelta {
  delta?: {
    content?: string | null;
    tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
  };
  message?: {
    content?: string | null;
    tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
  };
  finish_reason?: string | null;
}

interface OAChunk {
  choices?: OAChoiceDelta[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
  error?: { message?: string };
}

function openAIUsage(u: OAChunk['usage']): Usage {
  const cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
  return { inputTokens: u?.prompt_tokens, outputTokens: u?.completion_tokens, ...(cached ? { cacheReadTokens: cached } : {}) };
}

export function toOpenAIMessages(system: string | undefined, messages: ChatMessage[], vision: boolean): OAMessage[] {
  const out: OAMessage[] = [];
  if (system) out.push({ role: 'system', content: system });
  let pendingImages: { type: 'image_url'; image_url: { url: string } }[] = [];
  const flushImages = () => {
    if (pendingImages.length === 0) return;
    out.push({ role: 'user', content: [{ type: 'text', text: 'Images returned by the previous tool call(s):' }, ...pendingImages] });
    pendingImages = [];
  };
  for (const m of messages) {
    if (m.role !== 'tool') flushImages();
    switch (m.role) {
      case 'user':
        if (typeof m.content === 'string') out.push({ role: 'user', content: m.content });
        else
          out.push({
            role: 'user',
            content: m.content.flatMap((p): OAPart[] =>
              p.type === 'text'
                ? [{ type: 'text' as const, text: p.text }]
                : vision
                  ? [{ type: 'image_url' as const, image_url: { url: `data:${p.mediaType};base64,${p.data}` } }]
                  : [{ type: 'text' as const, text: '[image omitted: model has no vision support]' }],
            ),
          });
        break;
      case 'assistant':
        out.push({
          role: 'assistant',
          content: m.content || null,
          ...(m.toolCalls?.length
            ? {
                tool_calls: m.toolCalls.map((c) => ({
                  id: c.id,
                  type: 'function' as const,
                  function: { name: c.name, arguments: JSON.stringify(c.arguments) },
                })),
              }
            : {}),
        });
        break;
      case 'tool': {
        out.push({ role: 'tool', tool_call_id: m.toolCallId, content: contentToText(m.content) });
        if (vision && Array.isArray(m.content)) {
          for (const p of m.content) {
            if (p.type === 'image') pendingImages.push({ type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.data}` } });
          }
        }
        break;
      }
    }
  }
  flushImages();
  return out;
}

function mapFinish(reason: string | null | undefined, sawTools: boolean): StopReason {
  if (reason === 'tool_calls' || reason === 'function_call' || (sawTools && (reason === 'stop' || !reason))) return 'tool_calls';
  if (reason === 'length') return 'max_tokens';
  if (reason === 'stop' || !reason) return 'end';
  return 'other';
}

export class OpenAIClient implements ModelClient {
  readonly capabilities: Capabilities;
  private readonly fetchImpl: FetchLike;

  constructor(private readonly opts: OpenAIClientOptions) {
    this.capabilities = opts.capabilities;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
      ...this.opts.headers,
    };
  }

  async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
    const streaming = this.capabilities.streaming;
    const body: Record<string, unknown> = {
      model: req.model,
      messages: toOpenAIMessages(req.system, req.messages, this.capabilities.vision),
      stream: streaming,
    };
    if (req.tools?.length && this.capabilities.toolCalling) {
      body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    }
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.maxTokens !== undefined) body[this.opts.official ? 'max_completion_tokens' : 'max_tokens'] = req.maxTokens;
    if (streaming && this.opts.official) body.stream_options = { include_usage: true };
    // OpenAI caches long prompt prefixes automatically; the key keeps one conversation on the same cache.
    if (this.opts.official && req.promptCaching && req.cacheKey) body.prompt_cache_key = req.cacheKey;

    const res = await request(this.fetchImpl, joinUrl(this.opts.baseUrl, this.opts.chatPath ?? 'chat/completions'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!streaming || !res.body) {
      const json = (await res.json()) as OAChunk;
      if (json.error) throw new ProviderError(json.error.message ?? 'Provider error');
      const choice = json.choices?.[0];
      const text = choice?.message?.content ?? '';
      if (text) yield { type: 'text', delta: text };
      const calls = (choice?.message?.tool_calls ?? []).map((c, i) => ({
        id: c.id || `call_${i}`,
        name: c.function?.name ?? '',
        arguments: safeJsonParse(c.function?.arguments ?? ''),
      }));
      for (const call of calls) yield { type: 'tool_call', call };
      yield {
        type: 'done',
        stopReason: mapFinish(choice?.finish_reason, calls.length > 0),
        usage: openAIUsage(json.usage),
      };
      return;
    }

    const partial = new Map<number, { id: string; name: string; args: string }>();
    let finish: string | null | undefined;
    let usage: OAChunk['usage'];
    for await (const ev of readSse(res.body, req.signal)) {
      if (ev.data === '[DONE]') break;
      let chunk: OAChunk;
      try {
        chunk = JSON.parse(ev.data) as OAChunk;
      } catch {
        continue;
      }
      if (chunk.error) throw new ProviderError(chunk.error.message ?? 'Provider stream error');
      if (chunk.usage) usage = chunk.usage;
      for (const choice of chunk.choices ?? []) {
        const delta = choice.delta;
        if (delta?.content) yield { type: 'text', delta: delta.content };
        for (const tc of delta?.tool_calls ?? []) {
          const idx = tc.index ?? partial.size;
          const cur = partial.get(idx) ?? { id: '', name: '', args: '' };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name += tc.function.name;
          if (tc.function?.arguments) cur.args += tc.function.arguments;
          partial.set(idx, cur);
        }
        if (choice.finish_reason) finish = choice.finish_reason;
      }
    }
    const calls: ToolCall[] = [...partial.entries()]
      .sort(([a], [b]) => a - b)
      .filter(([, c]) => c.name)
      .map(([i, c]) => ({ id: c.id || `call_${i}`, name: c.name, arguments: safeJsonParse(c.args) }));
    for (const call of calls) yield { type: 'tool_call', call };
    yield {
      type: 'done',
      stopReason: mapFinish(finish, calls.length > 0),
      usage: usage ? openAIUsage(usage) : undefined,
    };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await request(this.fetchImpl, joinUrl(this.opts.baseUrl, 'models'), { headers: this.headers(), signal });
    const json = (await res.json()) as { data?: { id: string }[] };
    return (json.data ?? []).map((m) => ({ id: m.id })).sort((a, b) => a.id.localeCompare(b.id));
  }
}
