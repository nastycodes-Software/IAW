# ADR 0008 – Prompted tool calling as a fallback

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

Many local and community models, and some OpenAI-compatible servers, don't support native function calling, or reject the `tools` parameter. IAW should still work with them.

## Decision

`withPromptedTools` describes the tools in the system prompt and parses `<tool_call>{json}</tool_call>` blocks from the streamed text, hiding them from the visible answer. In *Auto* mode, `withToolFallback` uses native tools first and switches to prompted tools when the server rejects them. The runtime always sees the same `tool_call` events.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Require native tool support | Excludes many local models |
| JSON-only response mode | Loses streamed prose; poorly supported across servers |

## Consequences

- Any chat model can drive IAW. Reliability depends on the model's instruction following.
- The policy and verification apply equally to native and prompted calls.
