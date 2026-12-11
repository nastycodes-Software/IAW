# Architecture

```
┌──────────────────────── Web page (isolated world) ─────────────────────────┐
│ content.js  (always injected, no framework, ~45 kB)                        │
│   hotkey · pointer tracking · page tools · stable refs · agent cursor      │
│ overlay.js  (injected on first use; React in a closed shadow root)         │
│   command bar · target picking · task card · approvals                     │
└───────────────▲──────────────────────────────────▲─────────────────────────┘
   tool requests │ chrome.tabs.sendMessage           │ session port
┌───────────────┴──────────────────────────────────┴─────────────────────────┐
│ background.js (service worker)                                              │
│   SessionManager ─ AgentRuntime ─ ModelClient (providers)                   │
│        │              │  └─ PermissionPolicy, injection defenses            │
│        │              └─ TabToolHost (navigate, screenshot, page tools)     │
│   persistence: chrome.storage.local (settings) · IndexedDB (secrets, history)│
└───────────────▲─────────────────────────────────────────────────────────────┘
                │ session port
┌───────────────┴──────────────┐   ┌──────────────────────────────┐
│ workspace (side panel, React) │   │ options page (React)          │
└──────────────────────────────┘   └──────────────────────────────┘
```

## Modules

| Path | Responsibility | May depend on |
| --- | --- | --- |
| `src/providers/` | Unified `ModelClient` (streaming, tool calls, model discovery) with OpenAI, Anthropic and Ollama wire adapters. Also prompted tool calling for models without native tools, and capability resolution. Uses web-standard `fetch` only. | nothing |
| `src/shared/` | Typed contracts: settings schema and validation, session state plus its pure reducer, message protocol, tool contract, logger. | `providers/types` |
| `src/agent/` | `AgentRuntime` (observe → reason → act → verify loop, pause/resume/cancel/retry, limits), tool catalogue, permission policy, prompt-injection defenses, context compaction. No browser or React APIs. | `providers`, `shared` |
| `src/platform/` | Extension storage: settings (`chrome.storage.local`), secrets and history (extension-origin IndexedDB). | `shared` |
| `src/content/` | The in-page tool host: semantic snapshots, stable element refs, actions with effect observation, risk facts, the agent cursor and the hotkey. | `shared`, `platform/settingsStore` |
| `src/background/` | Session orchestration, the tab tool bridge (navigation, screenshots, content-script lifecycle), commands, side panel, network rules for local endpoints. | all of the above |
| `src/ui/` | Design system: tokens, components, timeline, markdown, hooks. | `shared`, `platform/settingsStore` |
| `src/overlay/`, `src/workspace/`, `src/options/` | The three user interfaces. | `ui` |

## Agent loop

1. A user turn is added with its invocation context: URL, title, the targeted element's ref, the selection.
2. **Reason.** The model is called with the system prompt, the compacted history and the tool catalogue. Text streams to the UI.
3. For each tool call:
   1. The arguments are validated. Navigation URLs are restricted to http(s) without credentials.
   2. **Preflight.** The content script resolves the ref and returns element facts (role, name, submit/form/password/payment signals) for the classifier.
   3. **Policy.** `classifyToolCall` produces risk categories and `decide` returns allow, confirm or deny. Confirmation suspends the run until the user answers in the overlay or the workspace.
   4. **Act + verify.** The action runs inside a `MutationObserver` window. The result reports navigation, new dialogs, status messages, added content, the target's state afterwards, and form-validation errors. It warns explicitly when nothing changed.
   5. The output goes back to the model inside a nonce-tagged `<untrusted_page_content>` envelope.
4. The loop ends when the model answers without tool calls, or when a step or time limit is reached (the task is then failed and can be retried).

The page DOM is the default way IAW perceives a page. Screenshots exist only when the model supports vision and the user allows them.

## Element references

The `RefRegistry` (content script) maps short refs (`e12`) to elements through weak references plus a fingerprint: tag, role, accessible name, id, test id, name attribute, href and DOM path.

- A re-rendered node that is identical to an old one inherits the old ref.
- If a ref's node has been detached, the registry searches for the best fingerprint match. It re-binds only when the match scores high and is clearly ahead of the runner-up, and the agent is told so.
- Otherwise it returns an explicit "stale ref" error. It never guesses.

## Service worker lifetime

The agent runs in the service worker, so it survives navigations and does not depend on any UI being open. While a task runs, a 20 s `chrome.runtime.getPlatformInfo` heartbeat and the active ports keep the worker alive. Session state is persisted to IndexedDB. If the worker is killed anyway, the task is shown as *interrupted* and **Retry** resumes from the stored conversation.

## Tool-call modes

`createModelClient` returns one of three things:

- the native adapter,
- a `withPromptedTools` wrapper, which describes the tools in the system prompt, parses `<tool_call>` blocks and hides them from the visible stream,
- in `auto` mode, a fallback that switches to prompted tools when the server rejects native tools.

The runtime always sees plain `tool_call` events.
