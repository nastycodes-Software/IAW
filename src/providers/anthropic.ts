import { joinUrl, readSse, request, safeJsonParse } from './http';
import type {
  Capabilities,
  ChatMessage,
  ChatRequest,
  ContentPart,
  FetchLike,
  ModelClient,
  ModelInfo,
  StopReason,
  StreamEvent,
  ToolCall,
  Usage,
} from './types';
import { ProviderError } from './types';

export interface AnthropicClientOptions {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  chatPath?: string;
  capabilities: Capabilities;
  fetch?: FetchLike;
}

type CacheControl = { cache_control?: { type: 'ephemeral' } };

type ABlock = (
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: ABlock[]; is_error?: boolean }
) &
  CacheControl;

interface AMessage {
  role: 'user' | 'assistant';
  content: ABlock[];
}

function partsToBlocks(content: string | ContentPart[], vision: boolean): ABlock[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  return content.map((p): ABlock =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : vision
        ? { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } }
        : { type: 'text', text: '[image omitted: model has no vision support]' },
  );
}

export function toAnthropicMessages(messages: ChatMessage[], vision: boolean): AMessage[] {
  const out: AMessage[] = [];
  const push = (role: AMessage['role'], blocks: ABlock[]) => {
    if (blocks.length === 0) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', partsToBlocks(m.content, vision));
    else if (m.role === 'assistant') {
      const blocks: ABlock[] = m.content ? [{ type: 'text', text: m.content }] : [];
      for (const c of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments });
      push('assistant', blocks.length ? blocks : [{ type: 'text', text: '…' }]);
    } else {
      const inner = partsToBlocks(m.content, vision);
      push('user', [
        {
          type: 'tool_result',
          tool_use_id: m.toolCallId,
          content: inner.length ? inner : [{ type: 'text', text: '(empty)' }],
          ...(m.isError ? { is_error: true } : {}),
        },
      ]);
    }
  }
  return out;
}

const EPHEMERAL = { type: 'ephemeral' } as const;

/**
 * Marks the end of the second-to-last message as a cache breakpoint. The
 * last message (the newest tool results, with IAW's task reminder appended)
 * changes in the next request; everything before it stays byte-identical, so
 * the next request reads this prefix from the cache and writes a longer one.
 */
export function markCacheBreakpoint(messages: AMessage[]): AMessage[] {
  if (messages.length < 2) return messages;
  const out = messages.slice();
  const i = out.length - 2;
  const blocks = out[i]!.content.slice();
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1]!, cache_control: EPHEMERAL };
  out[i] = { ...out[i]!, content: blocks };
  return out;
}

interface AUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

/** Anthropic reports uncached, cache-read and cache-written input separately; IAW counts all input. */
export function anthropicUsage(u: AUsage | undefined, outputTokens?: number): Usage {
  const read = u?.cache_read_input_tokens ?? 0;
  const write = u?.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: u?.input_tokens === undefined ? undefined : u.input_tokens + read + write,
    outputTokens: outputTokens ?? u?.output_tokens,
    ...(read ? { cacheReadTokens: read } : {}),
    ...(write ? { cacheWriteTokens: write } : {}),
  };
}

function mapStop(reason: string | undefined): StopReason {
  switch (reason) {
    case 'tool_use':
      return 'tool_calls';
    case 'max_tokens':
      return 'max_tokens';
    case 'end_turn':
    case 'stop_sequence':
    case undefined:
      return 'end';
    default:
      return 'other';
  }
}

interface AStreamEvent {
  type: string;
  index?: number;
  content_block?: { type: string; id?: string; name?: string; text?: string };
  delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string };
  message?: { usage?: AUsage };
  usage?: { output_tokens?: number };
  error?: { message?: string };
}

export class AnthropicClient implements ModelClient {
  readonly capabilities: Capabilities;
  private readonly fetchImpl: FetchLike;

  constructor(private readonly opts: AnthropicClientOptions) {
    this.capabilities = opts.capabilities;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      // Required for requests that carry a browser/extension Origin header.
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(this.opts.apiKey ? { 'x-api-key': this.opts.apiKey } : {}),
      ...this.opts.headers,
    };
  }

  async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
    const streaming = this.capabilities.streaming;
    const messages = toAnthropicMessages(req.messages, this.capabilities.vision);
    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxTokens ?? 4096,
      messages: req.promptCaching ? markCacheBreakpoint(messages) : messages,
      stream: streaming,
    };
    // A breakpoint on the system prompt caches the tools too (they come first).
    if (req.system) body.system = req.promptCaching ? [{ type: 'text', text: req.system, cache_control: EPHEMERAL }] : req.system;
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.tools?.length && this.capabilities.toolCalling) {
      body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    }
    const res = await request(this.fetchImpl, joinUrl(this.opts.baseUrl, this.opts.chatPath ?? 'messages'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!streaming || !res.body) {
      const json = (await res.json()) as {
        content?: { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }[];
        stop_reason?: string;
        usage?: AUsage;
      };
      for (const b of json.content ?? []) {
        if (b.type === 'text' && b.text) yield { type: 'text', delta: b.text };
        if (b.type === 'tool_use' && b.name) yield { type: 'tool_call', call: { id: b.id ?? b.name, name: b.name, arguments: b.input ?? {} } };
      }
      yield { type: 'done', stopReason: mapStop(json.stop_reason), usage: anthropicUsage(json.usage) };
      return;
    }

    const tools = new Map<number, { id: string; name: string; json: string }>();
    let stop: string | undefined;
    let startUsage: AUsage | undefined;
    let outputTokens: number | undefined;
    for await (const sse of readSse(res.body, req.signal)) {
      let ev: AStreamEvent;
      try {
        ev = JSON.parse(sse.data) as AStreamEvent;
      } catch {
        continue;
      }
      switch (ev.type) {
        case 'message_start':
          startUsage = ev.message?.usage;
          break;
        case 'content_block_start':
          if (ev.content_block?.type === 'tool_use' && ev.index !== undefined) {
            tools.set(ev.index, { id: ev.content_block.id ?? '', name: ev.content_block.name ?? '', json: '' });
          } else if (ev.content_block?.type === 'text' && ev.content_block.text) {
            yield { type: 'text', delta: ev.content_block.text };
          }
          break;
        case 'content_block_delta':
          if (ev.delta?.type === 'text_delta' && ev.delta.text) yield { type: 'text', delta: ev.delta.text };
          else if (ev.delta?.type === 'input_json_delta' && ev.index !== undefined) {
            const t = tools.get(ev.index);
            if (t) t.json += ev.delta.partial_json ?? '';
          }
          break;
        case 'content_block_stop': {
          const t = ev.index !== undefined ? tools.get(ev.index) : undefined;
          if (t) {
            const call: ToolCall = { id: t.id, name: t.name, arguments: safeJsonParse(t.json) };
            tools.delete(ev.index!);
            yield { type: 'tool_call', call };
          }
          break;
        }
        case 'message_delta':
          stop = ev.delta?.stop_reason ?? stop;
          outputTokens = ev.usage?.output_tokens ?? outputTokens;
          break;
        case 'error':
          throw new ProviderError(ev.error?.message ?? 'Anthropic stream error', undefined, true);
      }
    }
    yield { type: 'done', stopReason: mapStop(stop), usage: anthropicUsage(startUsage, outputTokens) };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await request(this.fetchImpl, joinUrl(this.opts.baseUrl, 'models?limit=100'), { headers: this.headers(), signal });
    const json = (await res.json()) as { data?: { id: string; display_name?: string }[] };
    return (json.data ?? []).map((m) => ({ id: m.id, label: m.display_name }));
  }
}
