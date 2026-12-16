# Providers

IAW calls the provider straight from your browser. There is no IAW server in between. Configure providers under **Settings → AI providers**. Use **Load** to discover models and **Save & test connection** to check the setup.

## Supported providers

| Provider | Default endpoint | API key | Wire format |
| --- | --- | --- | --- |
| Anthropic | `https://api.anthropic.com/v1` | required | Anthropic Messages |
| OpenAI | `https://api.openai.com/v1` | required | OpenAI Chat Completions |
| Ollama | `http://localhost:11434` | — | Ollama `/api/chat` (NDJSON) |
| LM Studio | `http://localhost:1234/v1` | — | OpenAI Chat Completions |
| OpenAI-compatible | `http://localhost:8000/v1` | optional | OpenAI Chat Completions (vLLM, llama.cpp, OpenRouter, Groq, …) |
| Custom HTTP endpoint | `http://localhost:8080` | optional | OpenAI, Anthropic or Ollama format at a custom path |

## Capabilities

Each provider has three capabilities. Each can be *Auto*, *On* or *Off*.

| Capability | Auto means | Set to Off when |
| --- | --- | --- |
| Streaming | Use streaming if the provider supports it | A proxy buffers or breaks streamed responses |
| Native tool calling | Use native tools. If the server rejects them, switch to prompted tools | The model has no native tool support |
| Vision | Offer the screenshot tool to models known to accept images | The model is text-only |

```mermaid
flowchart LR
  S{"Native tool calling"} -->|On| N["Native tools"]
  S -->|Off| P["Prompted tools"]
  S -->|Auto| A["Native tools first"]
  A -->|"server rejects tools"| P

  classDef gate fill:#fff7ed,stroke:#ea580c,color:#431407
  classDef core fill:#eef2ff,stroke:#4f46e5,color:#1e1b4b
  class S gate
  class N,P,A core
```

With **prompted tools**, IAW describes the tools in the system prompt. The model replies with `<tool_call>{…}</tool_call>` blocks, which IAW parses and hides from the visible answer. This lets models without function calling operate pages too, though less reliably.

## Setup

### Anthropic / OpenAI

1. Add the provider and paste your API key. It is stored only in extension storage that web pages cannot read.
2. Click **Load** and pick a model. The suggested Anthropic model is `claude-sonnet-5-5`.
3. Click **Save & test connection**.

### Ollama

```powershell
ollama pull qwen3:8b
```

Add an *Ollama* provider. Keep the default endpoint, click **Load** and pick the model. Models known to work: `qwen3:8b`, which is verified end-to-end; see the [roadmap](../roadmap.md). Llama 3.1+ and other tool-capable models should also work.

### LM Studio

Start the local server in LM Studio (*Developer → Start server*). Then add an *LM Studio* provider and load a model.

### Custom endpoints

Choose *Custom HTTP endpoint*. Set the base URL, the wire format and the chat path. Optional request headers are allowed, but headers that look like credentials are refused: use the API key field instead.

## Costs: caching and token budgets

**Prompt caching.** With Anthropic and OpenAI, IAW keeps the start of each request identical from step to step, so the provider can serve it from its prompt cache. That is cheaper and faster on long tasks. The workspace shows the cached share under the task, for example *12,400 in (9,800 cached) / 900 out tokens*. Nothing needs to be configured.

**Token budgets.** Each provider has two optional limits in *Settings → AI providers*:

| Setting | Effect |
| --- | --- |
| Token budget per task | One run (until it finishes, or until you retry) stops once it has used this many tokens |
| Daily token budget | All tasks with this provider stop for the rest of the day once they have used this many tokens. The editor shows how much was used today. |

Both count input plus output tokens, cached input included. IAW checks them before each model call, so the last call can go slightly over. A stopped task can be retried after you raise the limit.

## Local servers and CORS

Requests from an extension carry an `Origin: chrome-extension://…` header, which many local servers reject. For providers on a loopback host (`localhost`, `127.0.0.1`, `[::1]`), IAW strips this header with a session-scoped `declarativeNetRequest` rule. The rule applies only to IAW's own requests. No `OLLAMA_ORIGINS` or CORS configuration is needed.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| `401` / `403` from a cloud provider | Missing or wrong API key, or the key lacks access to the model |
| `403` from a server on another machine | Origin stripping covers only loopback hosts. Allow the extension origin in the server's CORS settings (e.g. `OLLAMA_ORIGINS=chrome-extension://*`) |
| Connection refused | The server isn't running, or listens on a different port |
| The model answers but never acts | It has no native tool support. Set *Native tool calling* to *Off* |
| The model loops or gives up on pages | It's too small for multi-step tool use. Try an 8B+ instruction model |
| Very slow first response (local) | The model is loading into memory. Later calls are faster |
