# ADR 0012 – Keep the prompt prefix stable for caching, and budget tokens per provider

> **Status:** Accepted · **Date:** 2026-12-17

## Context

An agent run re-sends the whole conversation on every step: tools, system prompt, the task and all earlier tool results. Long tasks with page outlines cost a lot of input tokens. Anthropic and OpenAI can serve a repeated prompt prefix from a cache at a fraction of the price and latency. But a cache only hits when the prefix is byte-identical, and IAW changed its history on every step:

- When a new observation arrived, the third-newest one was replaced with a short note. That changed a message in the middle of the history.
- The task reminder is appended to the newest tool result and removed again in the next request.

Users also had no way to cap what a task or a day may cost.

## Decision

**Stable prefix.** For providers that cache (Anthropic, and the official OpenAI API), old observations are omitted in batches of four (`prepareMessages` with `staleBatch`). The history before them then stays identical for several steps. Other providers keep omitting them one at a time, because small local context windows need the room.

**Breakpoints.** Anthropic gets `cache_control` on the system prompt (which covers the tools) and on the last block of the second-to-last message. The newest message, with the task reminder, stays outside the cached prefix. The next request reads that prefix from the cache and writes a longer one. OpenAI caches automatically. IAW sends `prompt_cache_key` derived from the session's random nonce, so one conversation keeps hitting the same cache.

**Accounting.** `Usage` reports all input tokens, including cache reads and writes, plus the cached part separately. The workspace shows cached tokens.

**Budgets.** Each provider can have a *token budget per task* (per run, like the step limit) and a *daily token budget* (all tasks, per local day, kept in `chrome.storage.local`). Both count input plus output tokens, cached input included. The runtime checks them before each model call and stops with a retryable message. A single call can overshoot by its own size.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Move the task reminder into its own message | Changes what local models see; the reminder's placement was tuned for them (ed948ca) |
| Never omit old observations with caching providers | Context grows without bound on long tasks |
| Count cached input at a discount in budgets | Discounts differ by provider and model; a plain token count is predictable |
| Budgets in money | Needs a price table per model that goes stale |

## Consequences

- Long tasks with Anthropic and OpenAI read most of their input from the cache, and the workspace shows how much.
- Requests to caching providers carry up to three more full observations between compactions.
- Budgets work for every provider, including local ones, where they limit time rather than money.
