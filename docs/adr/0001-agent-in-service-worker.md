# ADR 0001 – Run the agent in the background service worker

**Status:** accepted

**Context.** Tasks span navigations, which destroy content scripts, and must not depend on the side panel being open. MV3 service workers can be suspended after about 30 s of inactivity.

**Decision.** `AgentRuntime` instances live in the service worker (`SessionManager`). Content scripts are stateless tool hosts. While a task is active, a 20 s extension-API heartbeat plus the open ports keep the worker alive. State is persisted to IndexedDB, so an unexpected termination degrades to "interrupted – retry".

**Consequences.** One canonical session state per task, broadcast to any number of UIs. Tool calls cross a message boundary, so navigation is detected from port disconnects (`TabToolHost`).
