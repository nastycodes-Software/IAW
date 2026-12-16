/**
 * Unified, provider-independent model interface.
 *
 * Nothing in this module (or any provider adapter) may depend on browser
 * extension APIs: adapters only use web-standard fetch/streams so they run in
 * the service worker, extension pages and Node (tests) alike.
 */

export type JsonSchema = {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: (string | number | boolean)[];
  additionalProperties?: boolean;
  minimum?: number;
  maximum?: number;
  default?: unknown;
};

export interface TextPart {
  type: 'text';
  text: string;
}
export interface ImagePart {
  type: 'image';
  /** e.g. image/png, image/jpeg */
  mediaType: string;
  /** base64 without data: prefix */
  data: string;
}
export type ContentPart = TextPart | ImagePart;

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string | ContentPart[]; isError?: boolean };

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface ChatRequest {
  model: string;
  system?: string;
  messages: ChatMessage[];
  /** Only passed when the client supports native tool calling. */
  tools?: ToolSpec[];
  temperature?: number;
  maxTokens?: number;
  /** Tokens the server should reserve for prompt + answer (Ollama: num_ctx). */
  contextWindow?: number;
  /**
   * Ask the provider to cache the stable prefix (tools, system prompt and the
   * conversation up to the previous step). Anthropic: cache_control breakpoints.
   */
  promptCaching?: boolean;
  /** Stable per-conversation key that helps the provider route to its cache (OpenAI: prompt_cache_key). */
  cacheKey?: string;
  signal?: AbortSignal;
}

export type StopReason = 'end' | 'tool_calls' | 'max_tokens' | 'other';

export interface Usage {
  /** All input tokens, including those read from or written to the prompt cache. */
  inputTokens?: number;
  outputTokens?: number;
  /** Input tokens served from the prompt cache. */
  cacheReadTokens?: number;
  /** Input tokens written to the prompt cache. */
  cacheWriteTokens?: number;
}

export type StreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'done'; stopReason: StopReason; usage?: Usage };

export interface Capabilities {
  streaming: boolean;
  /** Native structured tool/function calling. */
  toolCalling: boolean;
  /** Image input. */
  vision: boolean;
  /** Model listing endpoint available. */
  modelDiscovery: boolean;
}

export interface ModelInfo {
  id: string;
  label?: string;
  contextWindow?: number;
}

export type ProviderKind = 'openai' | 'anthropic' | 'ollama' | 'lmstudio' | 'openai-compatible' | 'custom';

/** Wire format used by a provider. `custom` endpoints pick one explicitly. */
export type ApiFormat = 'openai' | 'anthropic' | 'ollama';

export type CapabilityOverride = 'auto' | 'on' | 'off';

export interface ModelParams {
  temperature?: number;
  maxTokens?: number;
  /** Context window in tokens (sent to Ollama as num_ctx). */
  contextWindow?: number;
  /** Tokens (input + output) one task run may use before IAW stops it. */
  taskTokenBudget?: number;
  /** Tokens (input + output) all tasks may use with this provider per day. */
  dailyTokenBudget?: number;
}

/** Persisted provider configuration (never contains the secret itself). */
export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  /** Only used for kind=custom. */
  apiFormat?: ApiFormat;
  /** Path appended to baseUrl for chat requests (custom endpoints only). */
  chatPath?: string;
  /** Extra non-secret headers. */
  headers?: Record<string, string>;
  defaultModel: string;
  params: ModelParams;
  overrides: {
    streaming: CapabilityOverride;
    toolCalling: CapabilityOverride;
    vision: CapabilityOverride;
  };
  /** True when an API key is stored for this provider (in the secret store). */
  hasApiKey: boolean;
}

export interface ModelClient {
  readonly capabilities: Capabilities;
  stream(request: ChatRequest): AsyncIterable<StreamEvent>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
