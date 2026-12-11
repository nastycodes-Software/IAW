# ADR 0002 – Store API keys in extension-origin IndexedDB

**Status:** accepted

**Context.** Content scripts can read `chrome.storage.local`. The keys must never be readable from a page context.

**Decision.** Settings, which hold no secrets, live in `chrome.storage.local`. Keys live in the IndexedDB of the `chrome-extension://` origin, which only extension pages and the service worker can open. Each provider config stores only a `hasApiKey` flag.

**Consequences.** The options page and the service worker read keys directly. Keys never travel over messaging.
