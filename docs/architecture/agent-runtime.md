# Agent runtime

`AgentRuntime` (`src/agent/runtime.ts`) is the agent loop. It uses no browser or UI APIs. Everything it needs comes in through `AgentDeps`: a `ModelClient`, a `ToolHost` (`preflight` and `execute`), a `confirm` callback and an event sink. This keeps the runtime fully unit-testable.

## The loop

<p align="center">
  <img src="../assets/agent-loop.svg" alt="Agent loop: user turn, reason, tool calls, validate and preflight, policy decision, act and observe, wrap as untrusted, then the next step" width="100%">
</p>

1. **Observe.** The user turn carries the invocation context: URL, title, target ref and selection. The model then observes the page through tools; nothing is sent upfront.
2. **Reason.** The model gets the system prompt (`prompt.ts`), the compacted history and the tool catalogue. Text deltas stream to the UI as they arrive.
3. **Act.** For each tool call:
   - The arguments are validated against the tool's JSON schema. Navigation URLs are checked with `validateNavigationUrl`.
   - **Preflight.** The content script resolves the ref and returns `ElementFacts`: role, name, form context, password and payment signals, and whether the form is a search form.
   - **Policy.** `classifyToolCall` turns the facts into risk categories, and `decide` returns *allow*, *confirm* or *deny* ([Security](security.md#permission-policy)).
   - **Execute.** The action runs, and its observed effect is returned ([DOM layer](dom-layer.md#effect-verification)).
4. **Verify.** Results state what actually changed. The system prompt forbids claiming success without evidence, and results that report *no visible change* say so explicitly.

The loop ends when the model answers without tool calls. It also ends on cancellation, or on a limit. A reply with neither text nor tool calls is not an answer: the model is asked again, and after three empty replies in a row the run fails and can be retried. Before accepting a final answer after actions, IAW holds the task against the work once: when text was entered whose form button was never clicked, or when the task has several instructions and the model made no plan. It does not ask after the user declined an action. If nothing is left to do, the first answer stands; a corrected answer takes its place, and a shorter remark is only added. An action the user declined is refused without another prompt until their next message.

## Tools

| Tool | Kind | Purpose |
| --- | --- | --- |
| `get_page` | observe | Semantic outline of the page or a scoped container |
| `find` | observe | Find elements by text, label, placeholder or role |
| `read_text` | observe | Main-content or element text, paged by offset |
| `get_selection` | observe | The user's selection with its surrounding context |
| `screenshot` | observe | The visible viewport, offered only to vision models and only when allowed |
| `click`, `hover` | act | Pointer interactions |
| `type_text` | act | Type into inputs, textareas and contenteditable elements; optionally submit |
| `press_key` | act | Keys and chords, with default actions emulated |
| `select_option`, `set_checked` | act | Native selects, checkboxes, radios, switches |
| `scroll`, `wait_for` | act / observe | Scrolling and waiting for text (at most 10 s) |
| `navigate`, `go_back` | browser | Navigation in the current tab |
| `open_tab`, `switch_tab`, `list_tabs`, `close_tab` | browser | The task's tabs (`t1`, `t2`, …), grouped in a tab group ([ADR 0011](../adr/0011-tab-qualified-refs-and-task-tab-groups.md)) |
| `update_plan` | agent | Records the visible plan; has no side effects |

Tool definitions live in `src/agent/toolDefs.ts`. Each one has a human-readable title (`toolTitle`) for the timeline.

## Context management

`prepareMessages` (`src/agent/context.ts`) runs before every model call:

- Only the latest two page observations are kept in full, plus the latest outline of each of the last four pages, so a task can compare pages across tabs. Older ones are replaced with a short note. With providers that cache prompts, this happens in batches of four, so the history stays identical for several steps ([ADR 0012](../adr/0012-cache-friendly-context-and-token-budgets.md)).
- Above a budget of about 150k characters, the oldest tool outputs are shrunk.
- `repairToolResults` ensures every tool call has a matching result, as providers require, even after a cancel or a crash.
- Images are kept only for the most recent screenshot.

**Prompt caching.** With Anthropic, IAW marks the system prompt and the second-to-last message as cache breakpoints. The newest message, which carries the task reminder, stays outside the cache. With the official OpenAI API, IAW sends a `prompt_cache_key` derived from the session's random nonce. Cache reads are reported as part of the usage.

**Token budgets.** Before each model call, the runtime checks the provider's *token budget per task* (tokens of the current run) and its *daily token budget* (`src/platform/usage.ts`). When one is used up, the run stops with a message and can be retried.

## Untrusted content

Every tool output is wrapped by `wrapUntrusted` in `<untrusted_page_content id="NONCE" source="…">`. The nonce is generated per session. `neutralize` defuses forged envelope tags and role markers, and `detectInjection` adds an inline warning when it finds instruction-like phrasing. See the [Security model](security.md#prompt-injection).

## Control

```mermaid
stateDiagram-v2
  direction LR
  [*] --> running: start
  running --> awaiting_confirmation: consequential action
  awaiting_confirmation --> running: approve / decline
  running --> paused: pause
  paused --> running: resume
  running --> completed: final answer
  running --> failed: error · limit · interruption
  running --> cancelled: cancel
  failed --> running: retry
  completed --> running: follow-up
```

*Cancel* works from every active state (running, paused, awaiting confirmation). *Retry* also restarts cancelled runs.


| Operation | Behaviour |
| --- | --- |
| Pause | Takes effect at the next step boundary; a running action finishes first |
| Resume | Releases the pause gate |
| Cancel | Aborts the model stream and the pending tool call through `AbortSignal`, and also stops providers that ignore abort |
| Retry | Restarts from the last consistent snapshot (`AgentSnapshot`) |
| Follow-up | Appends a user turn to the same conversation |

| Limit | Default | Range |
| --- | --- | --- |
| Steps per run | 30 | 1–200 |
| Duration per run | 600 s | 30–3600 s |

When a limit is reached, the run fails with a clear message, and **Retry** can continue it.

## Providers

`ModelClient.stream()` yields `text`, `tool_call` and `done` events, whatever the wire format. `createModelClient` (`src/providers/registry.ts`) picks the adapter and wraps it with `withPromptedTools` or `withToolFallback`, depending on the provider's capability settings ([Providers](../guide/providers.md#capabilities)).
