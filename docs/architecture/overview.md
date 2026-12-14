# Architecture overview

IAW has four runtime contexts that talk over typed extension messages. The agent runs in the background service worker. Web pages host only stateless tools and the UI.

```
┌──────────────────────── Web page (isolated world) ─────────────────────────┐
│ content.js  — always injected, no framework (~45 kB)                       │
│   hotkey · pointer tracking · page tools · element refs · agent cursor     │
│ overlay.js  — injected on first use; React in a closed shadow root         │
│   command bar · target picking · task card · approvals                     │
└───────────────▲──────────────────────────────────▲─────────────────────────┘
   tool requests │ chrome.tabs.sendMessage           │ port "iaw.session"
┌───────────────┴──────────────────────────────────┴─────────────────────────┐
│ background.js — service worker                                              │
│   SessionManager ── AgentRuntime ── ModelClient ──► provider (HTTPS / local)│
│        │                 ├─ permission policy · injection defenses          │
│        │                 └─ TabToolHost (page tools, navigation, screenshot)│
│   persistence: chrome.storage.local (settings) · IndexedDB (secrets, history)│
└───────────────▲─────────────────────────────────────────────────────────────┘
                │ port "iaw.session"
┌───────────────┴───────────────┐   ┌───────────────────────────────┐
│ workspace — side panel (React) │   │ options — settings page (React)│
└───────────────────────────────┘   └───────────────────────────────┘
```

## Components

| Component | Entry | Responsibility |
| --- | --- | --- |
| Content script | `src/content/index.ts` | Hotkey and pointer tracking; runs page tools on request; draws the agent cursor; injects nothing by itself |
| Overlay | `src/overlay/index.tsx` | Command bar and task card at the cursor. Injected by the background with `chrome.scripting` into the same isolated world ([ADR 0003](../adr/0003-lazy-overlay-and-lean-content-script.md)) |
| Background | `src/background/index.ts` | Owns sessions and the agent ([ADR 0001](../adr/0001-agent-in-service-worker.md)), handles commands, the side panel and network rules |
| Workspace | `src/workspace/main.tsx` | Full timeline, controls, history. Also openable as a tab with `?tab=<id>` or `?session=<id>` |
| Options | `src/options/main.tsx` | Settings and the provider editor |

## Module boundaries

Dependencies point one way: from UI and platform code down to pure logic. The arrow means "may depend on".

```
ui, overlay, workspace, options ──► shared, platform/settingsStore
background ──► agent ──► providers
     │           └──► shared
     └──► platform
content ──► shared
```

| Module | Contents | Rule |
| --- | --- | --- |
| `src/providers/` | `ModelClient` interface and adapters (OpenAI, Anthropic, Ollama), prompted tools, the registry | Web-standard `fetch` only, no extension APIs |
| `src/shared/` | Settings schema and validation, session state and reducer, message protocol, tool contracts, logger | Pure and serializable |
| `src/agent/` | `AgentRuntime`, tool catalogue, policy, injection defenses, context management | No browser or React APIs; tools are injected through an interface |
| `src/platform/` | Settings, secrets and history storage | The only module that touches storage |
| `src/content/` | DOM tools ([DOM layer](dom-layer.md)) | No React |
| `src/ui/` | Design tokens, components, timeline, markdown, hooks | Shared by overlay, workspace and options |

Because of these boundaries, the agent runtime and the provider adapters can be unit-tested without a browser.

## Message flow of a task

1. **Invoke.** The content script catches the hotkey and records the cursor target and the selection. It asks the background to show the overlay.
2. **Start.** The overlay (or workspace) opens an `iaw.session` port and sends `start` with the instruction and context.
3. **Run.** `SessionManager` creates or reuses the tab's session and starts `AgentRuntime` ([Agent runtime](agent-runtime.md)).
4. **Tool calls.** Page tools go to the tab's content script through `TabToolHost`. Browser tools (navigation, history, screenshots) run in the background.
5. **Events.** The runtime emits `SessionEvent`s. Every connected UI applies them with the same reducer (`applySessionEvent`), so all views stay consistent.
6. **Approval.** For a consequential action, the session waits until any connected UI answers with a trusted user click.
7. **Persist.** Session state is written to IndexedDB as it changes; history pruning runs afterwards.

## Lifecycle

- **Service worker.** While a task runs, a 20 s `chrome.runtime.getPlatformInfo` heartbeat keeps the worker alive. If it is still terminated, the persisted session shows as *interrupted*, and **Retry** resumes from the stored conversation.
- **Navigation.** A navigation drops the tab's content script and port. `TabToolHost` notices the disconnect, waits for the page to load, re-injects as needed and reopens the overlay. The agent itself is unaffected.
- **Install / update.** Tabs that were open before installation get the content script injected on demand.

## Build outputs

| File | Built by | Format |
| --- | --- | --- |
| `background.js`, `workspace/`, `options/` | Vite (`vite.config.ts`) | ES modules |
| `content.js`, `overlay.js` | `scripts/build.mjs` | IIFE (content scripts can't be ES modules) |
| `manifest.json`, `icons/` | `scripts/build.mjs` | Version stamped from `package.json`; icons rendered in Node |
