# ADR 0001 – Run the agent in the background service worker

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

A task spans navigations, and a navigation destroys the page's content script. A task must also keep running when no IAW UI is open. MV3 service workers, however, are suspended after about 30 s without activity.

## Decision

We run `AgentRuntime` instances in the service worker, owned by `SessionManager`. Content scripts are stateless tool hosts. While a task is active, a 20 s extension-API heartbeat and the open ports keep the worker alive. Session state is persisted to IndexedDB on every change.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Agent in the content script | Lost on every navigation; exposed to the page's process |
| Agent in the side panel | The task dies when the panel closes; no task runs without the panel |
| Offscreen document | Adds a context and its lifecycle rules, without solving persistence |

## Consequences

- There is one canonical session state per task, broadcast to any number of UIs through a shared reducer.
- Tool calls cross a message boundary. Navigation is detected from port disconnects (`TabToolHost`).
- If the worker is terminated anyway, the task shows as *interrupted* and **Retry** resumes from the stored conversation.
