import { contentToText, joinUrl, readLines, request } from './http';
import type { Capabilities, ChatMessage, ChatRequest, FetchLike, ModelClient, ModelInfo, StreamEvent, ToolCall } from './types';
import { ProviderError } from './types';

/**
 * Ollama's own default context is only 2–4k tokens (version dependent) and it
 * silently drops what does not fit – system prompt and tools alone take ~3k, a
 * page observation up to ~4k more, so the user's request was cut away. IAW
 * therefore always sends num_ctx.
 */
export const OLLAMA_DEFAULT_CONTEXT = 16_384;

/**
 * Without num_predict, Ollama generates without end, even past the context
 * window: a model caught in a repetition blocked the task until its time limit.
 */
export const OLLAMA_DEFAULT_MAX_TOKENS = 4096;

/** Ollama answers 403 with an empty body when the request's Origin is not in OLLAMA_ORIGINS. */
function originRejected(baseUrl: string): ProviderError {
  let host = baseUrl;
  try {
    host = new URL(baseUrl).host;
  } catch {
    /* keep as is */
  }
  return new ProviderError(
    `HTTP 403 from Ollama at ${host}: it rejected the browser extension. Reload IAW (it removes the extension origin for local-network servers), or on the Ollama computer set the environment variable OLLAMA_ORIGINS=chrome-extension://* and restart Ollama.`,
    403,
  );
}

export interface OllamaClientOptions {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  chatPath?: string;
  capabilities: Capabilities;
  fetch?: FetchLike;
}

interface OMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking?: string;
  images?: string[];
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[];
  tool_name?: string;
}

interface OChunk {
  message?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: Record<string, unknown> | string } }[] };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

export function toOllamaMessages(system: string | undefined, messages: ChatMessage[], vision: boolean): OMessage[] {
  const out: OMessage[] = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    if (m.role === 'assistant') {
      // Chat templates such as qwen3's render either the text or the tool calls of a
      // message: with text next to a call, the model no longer saw what it had done.
      // The text goes along as thinking, which such templates render in addition.
      const aside = m.toolCalls?.length && m.content ? m.content : undefined;
      out.push({
        role: 'assistant',
        content: aside ? '' : m.content,
        ...(aside ? { thinking: aside } : {}),
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })) } : {}),
      });
      continue;
    }
    const images =
      vision && Array.isArray(m.content) ? m.content.flatMap((p) => (p.type === 'image' ? [p.data] : [])) : [];
    if (m.role === 'user') out.push({ role: 'user', content: contentToText(m.content), ...(images.length ? { images } : {}) });
    else {
      out.push({ role: 'tool', content: contentToText(m.content), tool_name: m.name });
      if (images.length) out.push({ role: 'user', content: 'Image returned by the previous tool call:', images });
    }
  }
  return out;
}

export class OllamaClient implements ModelClient {
  readonly capabilities: Capabilities;
  private readonly fetchImpl: FetchLike;

  constructor(private readonly opts: OllamaClientOptions) {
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
    const options: Record<string, unknown> = {};
    if (req.temperature !== undefined) options.temperature = req.temperature;
    options.num_predict = req.maxTokens ?? OLLAMA_DEFAULT_MAX_TOKENS;
    options.num_ctx = req.contextWindow ?? OLLAMA_DEFAULT_CONTEXT;
    const body: Record<string, unknown> = {
      model: req.model,
      messages: toOllamaMessages(req.system, req.messages, this.capabilities.vision),
      stream: streaming,
      options,
    };
    if (req.tools?.length && this.capabilities.toolCalling) {
      body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    }
    const res = await request(this.fetchImpl, joinUrl(this.opts.baseUrl, this.opts.chatPath ?? 'api/chat'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: req.signal,
    }).catch((err: unknown) => {
      throw err instanceof ProviderError && err.status === 403 ? originRejected(this.opts.baseUrl) : err;
    });

    const calls: ToolCall[] = [];
    const handle = function* (chunk: OChunk): Generator<StreamEvent> {
      if (chunk.error) throw new ProviderError(chunk.error);
      if (chunk.message?.content) yield { type: 'text', delta: chunk.message.content };
      for (const tc of chunk.message?.tool_calls ?? []) {
        const name = tc.function?.name;
        if (!name) continue;
        const rawArgs = tc.function?.arguments;
        let args: Record<string, unknown> = {};
        if (typeof rawArgs === 'string') {
          try {
            args = JSON.parse(rawArgs) as Record<string, unknown>;
          } catch {
            args = { __invalid_json: rawArgs };
          }
        } else if (rawArgs) args = rawArgs;
        calls.push({ id: `call_${calls.length}_${name}`, name, arguments: args });
      }
    };

    let last: OChunk = {};
    if (!streaming || !res.body) {
      last = (await res.json()) as OChunk;
      yield* handle(last);
    } else {
      for await (const line of readLines(res.body, req.signal)) {
        if (!line.trim()) continue;
        let chunk: OChunk;
        try {
          chunk = JSON.parse(line) as OChunk;
        } catch {
          continue;
        }
        yield* handle(chunk);
        last = chunk;
      }
    }
    for (const call of calls) yield { type: 'tool_call', call };
    yield {
      type: 'done',
      stopReason: calls.length ? 'tool_calls' : last.done_reason === 'length' ? 'max_tokens' : 'end',
      usage: { inputTokens: last.prompt_eval_count, outputTokens: last.eval_count },
    };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await request(this.fetchImpl, joinUrl(this.opts.baseUrl, 'api/tags'), { headers: this.headers(), signal });
    const json = (await res.json()) as { models?: { name: string; model?: string }[] };
    return (json.models ?? []).map((m) => ({ id: m.name })).sort((a, b) => a.id.localeCompare(b.id));
  }
}
