import { msg, t, tn } from '../shared/i18n';
import { AnthropicClient } from './anthropic';
import { OllamaClient } from './ollama';
import { OpenAIClient } from './openai';
import { withPromptedTools } from './promptedTools';
import type {
  ApiFormat,
  Capabilities,
  CapabilityOverride,
  ChatRequest,
  FetchLike,
  ModelClient,
  ProviderConfig,
  ProviderKind,
  StreamEvent,
} from './types';
import { ProviderError } from './types';

export interface ProviderPreset {
  kind: ProviderKind;
  label: string;
  description: string;
  defaultBaseUrl: string;
  apiFormat: ApiFormat;
  requiresApiKey: boolean;
  local: boolean;
  defaults: Capabilities;
  suggestedModel: string;
}

export const PROVIDER_PRESETS: Record<ProviderKind, ProviderPreset> = {
  openai: {
    kind: 'openai',
    label: 'OpenAI',
    description: msg('OpenAI API (Chat Completions).'),
    defaultBaseUrl: 'https://api.openai.com/v1',
    apiFormat: 'openai',
    requiresApiKey: true,
    local: false,
    defaults: { streaming: true, toolCalling: true, vision: true, modelDiscovery: true },
    suggestedModel: '',
  },
  anthropic: {
    kind: 'anthropic',
    label: 'Anthropic',
    description: msg('Claude models via the Anthropic Messages API.'),
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    apiFormat: 'anthropic',
    requiresApiKey: true,
    local: false,
    defaults: { streaming: true, toolCalling: true, vision: true, modelDiscovery: true },
    suggestedModel: 'claude-sonnet-5-5',
  },
  ollama: {
    kind: 'ollama',
    label: 'Ollama',
    description: msg('Local models served by Ollama.'),
    defaultBaseUrl: 'http://localhost:11434',
    apiFormat: 'ollama',
    requiresApiKey: false,
    local: true,
    defaults: { streaming: true, toolCalling: true, vision: false, modelDiscovery: true },
    suggestedModel: '',
  },
  lmstudio: {
    kind: 'lmstudio',
    label: 'LM Studio',
    description: msg('Local models served by the LM Studio server.'),
    defaultBaseUrl: 'http://localhost:1234/v1',
    apiFormat: 'openai',
    requiresApiKey: false,
    local: true,
    defaults: { streaming: true, toolCalling: true, vision: false, modelDiscovery: true },
    suggestedModel: '',
  },
  'openai-compatible': {
    kind: 'openai-compatible',
    label: msg('OpenAI-compatible'),
    description: msg('Any server implementing /chat/completions (vLLM, llama.cpp, OpenRouter, Groq, …).'),
    defaultBaseUrl: 'http://localhost:8000/v1',
    apiFormat: 'openai',
    requiresApiKey: false,
    local: false,
    defaults: { streaming: true, toolCalling: true, vision: false, modelDiscovery: true },
    suggestedModel: '',
  },
  custom: {
    kind: 'custom',
    label: msg('Custom HTTP endpoint'),
    description: msg('Any HTTP endpoint speaking the OpenAI, Anthropic or Ollama wire format at a custom path.'),
    defaultBaseUrl: 'http://localhost:8080',
    apiFormat: 'openai',
    requiresApiKey: false,
    local: false,
    defaults: { streaming: true, toolCalling: false, vision: false, modelDiscovery: false },
    suggestedModel: '',
  },
};

const resolve = (o: CapabilityOverride, auto: boolean): boolean => (o === 'auto' ? auto : o === 'on');

export function resolveCapabilities(config: ProviderConfig): Capabilities {
  const d = PROVIDER_PRESETS[config.kind].defaults;
  return {
    streaming: resolve(config.overrides.streaming, d.streaming),
    toolCalling: resolve(config.overrides.toolCalling, d.toolCalling),
    vision: resolve(config.overrides.vision, d.vision),
    modelDiscovery: d.modelDiscovery,
  };
}

export function apiFormatOf(config: ProviderConfig): ApiFormat {
  return config.kind === 'custom' ? (config.apiFormat ?? 'openai') : PROVIDER_PRESETS[config.kind].apiFormat;
}

/** Heuristic for "this model/server does not support native tools". */
export function isToolsUnsupportedError(err: unknown): boolean {
  if (!(err instanceof ProviderError)) return false;
  if (err.status !== undefined && err.status !== 400 && err.status !== 422 && err.status !== 500) return false;
  return /tool|function/i.test(err.message) && /(not support|unsupported|does not|invalid|unknown|unrecognized)/i.test(err.message);
}

/**
 * If native tool calling is on "auto" and the server rejects tools, switch to
 * prompted tool calling transparently for the rest of this client's life.
 */
function withToolFallback(native: ModelClient, prompted: ModelClient): ModelClient {
  let useFallback = false;
  return {
    get capabilities() {
      return useFallback ? prompted.capabilities : native.capabilities;
    },
    listModels: (signal) => native.listModels(signal),
    async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
      if (!useFallback && req.tools?.length) {
        let started = false;
        try {
          for await (const ev of native.stream(req)) {
            started = true;
            yield ev;
          }
          return;
        } catch (err) {
          if (started || !isToolsUnsupportedError(err)) throw err;
          useFallback = true;
        }
      }
      yield* (useFallback ? prompted : native).stream(req);
    },
  };
}

export interface CreateClientOptions {
  apiKey?: string;
  fetch?: FetchLike;
}

export function createModelClient(config: ProviderConfig, opts: CreateClientOptions = {}): ModelClient {
  const capabilities = resolveCapabilities(config);
  const preset = PROVIDER_PRESETS[config.kind];
  if (preset.requiresApiKey && !opts.apiKey) {
    throw new ProviderError(`${config.name}: no API key configured. Add one in IAW settings → Providers.`);
  }
  const base = {
    baseUrl: config.baseUrl || preset.defaultBaseUrl,
    apiKey: opts.apiKey,
    headers: config.headers,
    chatPath: config.kind === 'custom' && config.chatPath ? config.chatPath : undefined,
    fetch: opts.fetch,
  };
  const make = (caps: Capabilities): ModelClient => {
    switch (apiFormatOf(config)) {
      case 'anthropic':
        return new AnthropicClient({ ...base, capabilities: caps });
      case 'ollama':
        return new OllamaClient({ ...base, capabilities: caps });
      case 'openai':
        return new OpenAIClient({ ...base, capabilities: caps, official: config.kind === 'openai' });
    }
  };
  if (!capabilities.toolCalling) return withPromptedTools(make(capabilities));
  const native = make(capabilities);
  if (config.overrides.toolCalling === 'on') return native;
  return withToolFallback(native, withPromptedTools(make({ ...capabilities, toolCalling: false })));
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  models?: string[];
}

/** Enough for a reasoning model to think before its one-word reply; others stop after the word. */
const TEST_MAX_TOKENS = 1024;

/** Lists models (if supported) and sends a tiny completion to verify the full path. */
export async function testConnection(config: ProviderConfig, opts: CreateClientOptions & { model?: string; signal?: AbortSignal } = {}): Promise<ConnectionTestResult> {
  const started = Date.now();
  try {
    const client = createModelClient(config, opts);
    let models: string[] | undefined;
    if (client.capabilities.modelDiscovery) {
      models = (await client.listModels(opts.signal)).map((m) => m.id);
    }
    const model = opts.model || config.defaultModel;
    if (!model) {
      return {
        ok: true,
        message: models ? tn(models.length, 'Connected – {n} model available. Select a model to finish setup.', 'Connected – {n} models available. Select a model to finish setup.') : t('Connected. Select a model to finish setup.'),
        latencyMs: Date.now() - started,
        models,
      };
    }
    let reply = '';
    for await (const ev of client.stream({ model, messages: [{ role: 'user', content: 'Reply with the single word: ready' }], maxTokens: TEST_MAX_TOKENS, signal: opts.signal })) {
      if (ev.type === 'text') reply += ev.delta;
    }
    return { ok: true, message: t('Connected – {model} replied “{reply}”.', { model, reply: reply.trim().slice(0, 40) || t('(empty)') }), latencyMs: Date.now() - started, models };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err), latencyMs: Date.now() - started };
  }
}
