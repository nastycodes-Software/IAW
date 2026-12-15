# Architecture overview

IAW has four runtime contexts that talk over typed extension messages. The agent runs in the background service worker. Web pages host only stateless tools and the UI.

<p align="center">
  <img src="../assets/architecture.svg" alt="IAW architecture: content script and overlay in the web page talk to the service worker (SessionManager, AgentRuntime, TabToolHost, ModelClient, permission policy), which talks to the workspace, IndexedDB and the model provider" width="100%">
</p>

The content script and the overlay share the extension's isolated world, so page scripts can't see them. The overlay renders in a closed shadow root. Settings live in `chrome.storage.local`; every context reads them, and only the options page and the workspace provider switcher write them.

## Components

| Component | Entry | Responsibility |
| --- | --- | --- |
| Content script | `src/content/index.ts` | Hotkey and pointer tracking; runs page tools on request; draws the agent cursor; injects nothing by itself |
| Overlay | `src/overlay/index.tsx` | Command bar and task card at the cursor. Injected by the background with `chrome.scripting` into the same isolated world ([ADR 0003](../adr/0003-lazy-overlay-and-lean-content-script.md)) |
| Background | `src/background/index.ts` | Owns sessions and the agent ([ADR 0001](../adr/0001-agent-in-service-worker.md)), handles commands, the side panel and network rules |
| Workspace | `src/workspace/main.tsx` | Full timeline, controls, history. Also openable as a tab with `?tab=<id>` or `?session=<id>` |
| Options | `src/options/main.tsx` | Settings and the provider editor |

## Module boundaries

Dependencies point one way, from entry points down to pure logic. An arrow means *may import*. `shared` imports only the provider *types*; UI and content code use only the settings store from `platform`.

```mermaid
flowchart LR
  subgraph APPS["UI entry points"]
    direction TB
    OV["overlay"]
    WS["workspace"]
    OP["options"]
  end
  UI["ui"]
  BG["background"]
  AG["agent"]
  PR["providers"]
  CT["content"]
  PL["platform"]
  SH["shared"]

  APPS --> UI
  APPS --> SH
  UI --> SH
  UI --> PL
  BG --> AG
  BG --> PL
  BG --> SH
  AG --> PR
  AG --> SH
  CT --> SH
  CT --> PL
  PL --> SH
  SH --> PR

  classDef page fill:#fff7ed,stroke:#ea580c,color:#431407
  classDef core fill:#eef2ff,stroke:#4f46e5,color:#1e1b4b
  classDef ui fill:#ecfdf5,stroke:#059669,color:#052e16
  classDef ext fill:#f1f5f9,stroke:#64748b,color:#0f172a
  classDef store fill:#fefce8,stroke:#ca8a04,color:#422006
  class OV,WS,OP,UI ui
  class BG,AG,PR core
  class CT page
  class PL store
  class SH ext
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

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant CS as Content script
  participant OV as Overlay
  participant BG as Background
  participant M as Model provider

  U->>CS: Alt+I over an element
  CS->>BG: invoke (target, selection)
  BG->>OV: inject overlay.js
  U->>OV: instruction, Enter
  OV->>BG: start (port iaw.session)
  loop until the model answers without tool calls
    BG->>M: messages + tool catalogue
    M-->>BG: streamed text and tool calls
    BG->>CS: preflight (element facts)
    opt consequential action
      BG-->>OV: approval request
      U->>OV: Approve
      OV->>BG: approved (trusted click)
    end
    BG->>CS: execute tool
    CS-->>BG: result + observed effects
    BG-->>OV: session events
  end
  BG->>BG: persist session (IndexedDB)
```


1. **Invoke.** The content script catches the hotkey and records the cursor target and the selection. It asks the background to show the overlay.
2. **Start.** The overlay (or workspace) opens an `iaw.session` port and sends `start` with the instruction and context.
3. **Run.** `SessionManager` creates or reuses the tab's session and starts `AgentRuntime` ([Agent runtime](agent-runtime.md)).
4. **Tool calls.** Page tools go to the tab's content script through `TabToolHost`. Browser tools (navigation, history, screenshots) run in the background.
5. **Events.** The runtime emits `SessionEvent`s. Every connected UI applies them with the same reducer (`applySessionEvent`), so all views stay consistent.
6. **Approval.** For a consequential action, the session waits until any connected UI answers with a trusted user click.
7. **Persist.** Session state is written to IndexedDB as it changes; history pruning runs afterwards.

## Lifecycle

- **Service worker.** While a task runs, a 20 s `chrome.runtime.getPlatformInfo` heartbeat keeps the worker alive. If it is still terminated, the persisted session is marked *failed: Interrupted*, and **Retry** resumes from the stored conversation.
- **Navigation.** A navigation drops the tab's content script and port. `TabToolHost` notices the disconnect, waits for the page to load, re-injects as needed and reopens the overlay. The agent itself is unaffected.
- **Install / update.** Tabs that were open before installation get the content script injected on demand.

## Build outputs

| File | Built by | Format |
| --- | --- | --- |
| `background.js`, `workspace/`, `options/` | Vite (`vite.config.ts`) | ES modules |
| `content.js`, `overlay.js` | `scripts/build.mjs` | IIFE (content scripts can't be ES modules) |
| `manifest.json`, `icons/` | `scripts/build.mjs` | Version stamped from `package.json`; icons rendered in Node |
