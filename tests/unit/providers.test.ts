import { describe, expect, it } from 'vitest';
import { AnthropicClient, anthropicUsage, markCacheBreakpoint, toAnthropicMessages } from '../../src/providers/anthropic';
import { OllamaClient, toOllamaMessages } from '../../src/providers/ollama';
import { OpenAIClient, toOpenAIMessages } from '../../src/providers/openai';
import { parseToolCalls, withPromptedTools } from '../../src/providers/promptedTools';
import { createModelClient, isToolsUnsupportedError, resolveCapabilities, testConnection } from '../../src/providers/registry';
import { ProviderError, type ProviderConfig, type StreamEvent } from '../../src/providers/types';
import { collect, mockFetch, sse, streamResponse } from './helpers';

const caps = { streaming: true, toolCalling: true, vision: true, modelDiscovery: true };
const tools = [{ name: 'click', description: 'Click', parameters: { type: 'object', properties: { ref: { type: 'string' } } } }];

function cfg(kind: ProviderConfig['kind'], extra: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: 'p1',
    kind,
    name: kind,
    baseUrl: 'http://localhost:9999/v1',
    headers: {},
    defaultModel: 'm',
    params: {},
    overrides: { streaming: 'auto', toolCalling: 'auto', vision: 'auto' },
    hasApiKey: false,
    ...extra,
  };
}

describe('OpenAI adapter', () => {
  it('streams text and assembles tool calls split across chunks', async () => {
    const { fetch, calls } = mockFetch([
      () =>
        streamResponse(
          sse(
            [
              { choices: [{ delta: { content: 'Hel' } }] },
              { choices: [{ delta: { content: 'lo' } }] },
              { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'click', arguments: '{"re' } }] } }] },
              { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'f":"e1"}' } }] } }] },
              { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
            ],
            { done: true },
          ),
        ),
    ]);
    const client = new OpenAIClient({ baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test', capabilities: caps, official: true, fetch });
    const events = await collect(client.stream({ model: 'gpt', system: 'sys', messages: [{ role: 'user', content: 'hi' }], tools, maxTokens: 100 }));
    expect(events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('')).toBe('Hello');
    expect(events).toContainEqual({ type: 'tool_call', call: { id: 'c1', name: 'click', arguments: { ref: 'e1' } } });
    expect(events.at(-1)).toMatchObject({ type: 'done', stopReason: 'tool_calls', usage: { inputTokens: 10, outputTokens: 5 } });
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer sk-test');
    expect(calls[0]!.body.max_completion_tokens).toBe(100);
    expect(calls[0]!.body.tools).toHaveLength(1);
  });

  it('sends a prompt cache key to OpenAI and reports cached tokens', async () => {
    const { fetch, calls } = mockFetch([
      () => streamResponse(sse([{ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 2000, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 1536 } } }], { done: true })),
      () => streamResponse(sse([{ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] }], { done: true })),
    ]);
    const official = new OpenAIClient({ baseUrl: 'https://api.openai.com/v1', capabilities: caps, official: true, fetch });
    const ev = await collect(official.stream({ model: 'm', messages: [{ role: 'user', content: 'x' }], promptCaching: true, cacheKey: 'iaw-abc' }));
    expect(ev.at(-1)).toMatchObject({ usage: { inputTokens: 2000, outputTokens: 3, cacheReadTokens: 1536 } });
    expect(calls[0]!.body.prompt_cache_key).toBe('iaw-abc');
    // Other OpenAI-compatible servers may reject unknown fields.
    const compatible = new OpenAIClient({ baseUrl: 'http://localhost:1234/v1', capabilities: caps, fetch });
    await collect(compatible.stream({ model: 'm', messages: [{ role: 'user', content: 'x' }], promptCaching: true, cacheKey: 'iaw-abc' }));
    expect(calls[1]!.body).not.toHaveProperty('prompt_cache_key');
  });

  it('maps tool results and images', () => {
    const msgs = toOpenAIMessages('S', [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'screenshot', arguments: {} }] },
      { role: 'tool', toolCallId: 'a', name: 'screenshot', content: [{ type: 'text', text: 'shot' }, { type: 'image', mediaType: 'image/png', data: 'AAA' }] },
    ], true);
    expect(msgs[0]).toEqual({ role: 'system', content: 'S' });
    expect(msgs[2]).toMatchObject({ role: 'assistant', content: null, tool_calls: [{ id: 'a' }] });
    expect(msgs[3]).toEqual({ role: 'tool', tool_call_id: 'a', content: 'shot\n[image]' });
    expect(msgs[4]).toMatchObject({ role: 'user' });
    expect(JSON.stringify(msgs[4])).toContain('data:image/png;base64,AAA');
  });

  it('turns HTTP errors into descriptive ProviderErrors', async () => {
    const { fetch } = mockFetch([() => new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 })]);
    const client = new OpenAIClient({ baseUrl: 'http://x/v1', capabilities: caps, fetch });
    await expect(collect(client.stream({ model: 'm', messages: [] }))).rejects.toThrow(/HTTP 401: Invalid key.*API key/);
  });

  it('handles non-streaming responses', async () => {
    const { fetch } = mockFetch([
      () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok', tool_calls: [{ id: 't', function: { name: 'click', arguments: '{"ref":"e2"}' } }] }, finish_reason: 'tool_calls' }] })),
    ]);
    const client = new OpenAIClient({ baseUrl: 'http://x/v1', capabilities: { ...caps, streaming: false }, fetch });
    const ev = await collect(client.stream({ model: 'm', messages: [] }));
    expect(ev.map((e) => e.type)).toEqual(['text', 'tool_call', 'done']);
  });
});

describe('Anthropic adapter', () => {
  it('parses the Messages SSE stream with tool use', async () => {
    const { fetch, calls } = mockFetch([
      () =>
        streamResponse(
          sse(
            [
              { type: 'message_start', message: { usage: { input_tokens: 12 } } },
              { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
              { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Looking' } },
              { type: 'content_block_stop', index: 0 },
              { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu1', name: 'click' } },
              { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"ref":' } },
              { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"e3"}' } },
              { type: 'content_block_stop', index: 1 },
              { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } },
              { type: 'message_stop' },
            ],
            { named: true },
          ),
        ),
    ]);
    const client = new AnthropicClient({ baseUrl: 'https://api.anthropic.com/v1', apiKey: 'k', capabilities: caps, fetch });
    const ev = await collect(client.stream({ model: 'claude-sonnet-5-5', system: 'S', messages: [{ role: 'user', content: 'x' }], tools }));
    expect(ev).toEqual([
      { type: 'text', delta: 'Looking' },
      { type: 'tool_call', call: { id: 'tu1', name: 'click', arguments: { ref: 'e3' } } },
      { type: 'done', stopReason: 'tool_calls', usage: { inputTokens: 12, outputTokens: 7 } },
    ]);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('k');
    expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(calls[0]!.body.system).toBe('S');
    expect(calls[0]!.body.max_tokens).toBe(4096);
  });

  it('caches the system prompt and the conversation up to the previous step', async () => {
    const { fetch, calls } = mockFetch([
      () =>
        streamResponse(
          sse(
            [
              { type: 'message_start', message: { usage: { input_tokens: 50, cache_read_input_tokens: 4000, cache_creation_input_tokens: 300 } } },
              { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } },
            ],
            { named: true },
          ),
        ),
    ]);
    const client = new AnthropicClient({ baseUrl: 'https://api.anthropic.com/v1', capabilities: caps, fetch });
    const messages = [
      { role: 'user' as const, content: 'go' },
      { role: 'assistant' as const, content: '', toolCalls: [{ id: 'a', name: 'click', arguments: {} }] },
      { role: 'tool' as const, toolCallId: 'a', name: 'click', content: 'done\n\n[IAW reminder]' },
    ];
    const ev = await collect(client.stream({ model: 'm', system: 'S', messages, tools, promptCaching: true }));
    expect(ev.at(-1)).toEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 4350, outputTokens: 9, cacheReadTokens: 4000, cacheWriteTokens: 300 } });
    const body = calls[0]!.body as { system: unknown; messages: { content: Record<string, unknown>[] }[] };
    expect(body.system).toEqual([{ type: 'text', text: 'S', cache_control: { type: 'ephemeral' } }]);
    // The breakpoint sits on the assistant turn; the newest tool results (with the reminder) stay outside.
    expect(body.messages[1]!.content.at(-1)).toMatchObject({ type: 'tool_use', cache_control: { type: 'ephemeral' } });
    expect(JSON.stringify(body.messages[2])).not.toContain('cache_control');
    expect(JSON.stringify(body.messages[0])).not.toContain('cache_control');
  });

  it('sends no cache markers unless asked, and needs two messages for a breakpoint', async () => {
    const one = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'x' }] }];
    expect(markCacheBreakpoint(one)).toBe(one);
    expect(anthropicUsage({ input_tokens: 5 }, 2)).toEqual({ inputTokens: 5, outputTokens: 2 });
    const { fetch, calls } = mockFetch([() => streamResponse(sse([{ type: 'message_stop' }], { named: true }))]);
    const client = new AnthropicClient({ baseUrl: 'https://api.anthropic.com/v1', capabilities: caps, fetch });
    await collect(client.stream({ model: 'm', system: 'S', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }] }));
    expect(calls[0]!.body.system).toBe('S');
    expect(JSON.stringify(calls[0]!.body.messages)).not.toContain('cache_control');
  });

  it('merges tool results into a single user turn', () => {
    const out = toAnthropicMessages(
      [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'x', arguments: {} }, { id: 'b', name: 'y', arguments: {} }] },
        { role: 'tool', toolCallId: 'a', name: 'x', content: 'A' },
        { role: 'tool', toolCallId: 'b', name: 'y', content: 'B', isError: true },
      ],
      true,
    );
    expect(out).toHaveLength(3);
    expect(out[2]!.role).toBe('user');
    expect(out[2]!.content).toHaveLength(2);
    expect(out[2]!.content[1]).toMatchObject({ type: 'tool_result', tool_use_id: 'b', is_error: true });
  });
});

describe('Ollama adapter', () => {
  it('parses NDJSON with tool calls', async () => {
    const lines = [
      JSON.stringify({ message: { content: 'Hi' }, done: false }),
      JSON.stringify({ message: { content: '', tool_calls: [{ function: { name: 'click', arguments: { ref: 'e9' } } }] }, done: false }),
      JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 3, eval_count: 4 }),
    ].join('\n');
    const { fetch, calls } = mockFetch([() => streamResponse([lines.slice(0, 30), lines.slice(30)])]);
    const client = new OllamaClient({ baseUrl: 'http://localhost:11434', capabilities: caps, fetch });
    const ev = await collect(client.stream({ model: 'llama', messages: [{ role: 'user', content: 'x' }], tools, temperature: 0.2 }));
    expect(ev[0]).toEqual({ type: 'text', delta: 'Hi' });
    expect(ev[1]).toMatchObject({ type: 'tool_call', call: { name: 'click', arguments: { ref: 'e9' } } });
    expect(ev[2]).toMatchObject({ type: 'done', stopReason: 'tool_calls', usage: { inputTokens: 3, outputTokens: 4 } });
    expect(calls[0]!.url).toBe('http://localhost:11434/api/chat');
    // Always sends num_ctx: Ollama's 2–4k default silently cut the user's request away.
    expect(calls[0]!.body.options).toEqual({ temperature: 0.2, num_predict: 4096, num_ctx: 16_384 });
  });

  it('keeps tool calls visible to chat templates that render either text or calls', () => {
    const call = { id: 'c1', name: 'click', arguments: { ref: 'e9' } };
    const out = toOllamaMessages(undefined, [{ role: 'assistant', content: 'Clicking now.', toolCalls: [call] }, { role: 'assistant', content: 'Done.' }], false);
    expect(out[0]).toEqual({ role: 'assistant', content: '', thinking: 'Clicking now.', tool_calls: [{ function: { name: 'click', arguments: { ref: 'e9' } } }] });
    expect(out[1]).toEqual({ role: 'assistant', content: 'Done.' });
  });

  it('sends a configured context window as num_ctx', async () => {
    const { fetch, calls } = mockFetch([() => streamResponse([JSON.stringify({ message: { content: 'ok' }, done: true })])]);
    const client = new OllamaClient({ baseUrl: 'http://localhost:11434', capabilities: caps, fetch });
    await collect(client.stream({ model: 'llama', messages: [{ role: 'user', content: 'x' }], contextWindow: 32_768 }));
    expect(calls[0]!.body.options).toEqual({ num_predict: 4096, num_ctx: 32_768 });
  });

  it('explains a 403 as a rejected extension origin', async () => {
    const { fetch } = mockFetch([() => new Response('', { status: 403 })]);
    const client = new OllamaClient({ baseUrl: 'http://192.168.178.20:11434', capabilities: caps, fetch });
    await expect(collect(client.stream({ model: 'llama', messages: [{ role: 'user', content: 'x' }] }))).rejects.toThrow(
      /403 from Ollama at 192\.168\.178\.20:11434[^]*OLLAMA_ORIGINS=chrome-extension:\/\/\*/,
    );
  });

  it('lists models from /api/tags', async () => {
    const { fetch } = mockFetch([() => new Response(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'llama3.2' }] }))]);
    const client = new OllamaClient({ baseUrl: 'http://localhost:11434', capabilities: caps, fetch });
    expect((await client.listModels()).map((m) => m.id)).toEqual(['llama3.2', 'qwen3:8b']);
  });
});

describe('prompted tool calling', () => {
  it('parses tool call blocks and hides them from visible text', () => {
    const r = parseToolCalls('I will click.\n<tool_call>{"name":"click","arguments":{"ref":"e1"}}</tool_call>');
    expect(r.visibleText).toBe('I will click.');
    expect(r.calls[0]).toMatchObject({ name: 'click', arguments: { ref: 'e1' } });
  });

  it('accepts bare JSON replies', () => {
    expect(parseToolCalls('```json\n{"name":"get_page","arguments":{}}\n```').calls[0]?.name).toBe('get_page');
  });

  it('streams text without leaking partial tags and emits tool calls', async () => {
    const inner = {
      capabilities: { ...caps, toolCalling: false },
      listModels: async () => [],
      async *stream(): AsyncGenerator<StreamEvent> {
        for (const d of ['Sure', ' <tool', '_call>{"name":"click",', '"arguments":{"ref":"e4"}}</tool_call>']) yield { type: 'text', delta: d };
        yield { type: 'done', stopReason: 'end' };
      },
    };
    const ev = await collect(withPromptedTools(inner).stream({ model: 'm', messages: [], tools }));
    const text = ev.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('');
    expect(text.trim()).toBe('Sure');
    expect(ev.find((e) => e.type === 'tool_call')).toMatchObject({ call: { name: 'click', arguments: { ref: 'e4' } } });
    expect(ev.at(-1)).toMatchObject({ type: 'done', stopReason: 'tool_calls' });
  });
});

describe('registry', () => {
  it('applies capability overrides', () => {
    expect(resolveCapabilities(cfg('ollama', { overrides: { streaming: 'off', toolCalling: 'auto', vision: 'on' } }))).toMatchObject({ streaming: false, toolCalling: true, vision: true });
  });

  it('requires API keys for cloud providers', () => {
    expect(() => createModelClient(cfg('anthropic'))).toThrow(/no API key/);
  });

  it('falls back to prompted tools when the server rejects native tools', async () => {
    const { fetch, calls } = mockFetch([
      () => new Response(JSON.stringify({ error: { message: 'registry.ollama.ai/library/gemma does not support tools' } }), { status: 400 }),
      () => streamResponse(sse([{ choices: [{ delta: { content: '<tool_call>{"name":"click","arguments":{"ref":"e1"}}</tool_call>' } }] }], { done: true })),
    ]);
    const client = createModelClient(cfg('lmstudio'), { fetch });
    const ev = await collect(client.stream({ model: 'm', messages: [{ role: 'user', content: 'x' }], tools }));
    expect(ev.find((e) => e.type === 'tool_call')).toBeTruthy();
    expect(calls[1]!.body.tools).toBeUndefined();
    expect(JSON.stringify(calls[1]!.body.messages)).toContain('<tool_call>');
  });

  it('detects tool-unsupported errors', () => {
    expect(isToolsUnsupportedError(new ProviderError('model does not support tools', 400))).toBe(true);
    expect(isToolsUnsupportedError(new ProviderError('rate limited', 429))).toBe(false);
  });

  it('tests connections end-to-end', async () => {
    const { fetch, calls } = mockFetch([
      () => new Response(JSON.stringify({ data: [{ id: 'm' }] })),
      () => streamResponse(sse([{ choices: [{ delta: { content: 'ready' } }] }], { done: true })),
    ]);
    const r = await testConnection(cfg('openai-compatible'), { fetch });
    // Reasoning models think first: a tiny limit left no tokens for the reply.
    expect(Object.values(calls[1]!.body)).toContain(1024);
    expect(r.ok).toBe(true);
    expect(r.models).toEqual(['m']);
    expect(r.message).toContain('ready');
  });

  it('reports unreachable servers clearly', async () => {
    const r = await testConnection(cfg('ollama', { baseUrl: 'http://localhost:1' }), {
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Cannot reach http:\/\/localhost:1/);
  });
});
