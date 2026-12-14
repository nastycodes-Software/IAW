# ADR 0002 – Store API keys in extension-origin IndexedDB

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

Content scripts share `chrome.storage.local` with the rest of the extension, and they run in the same process as potentially hostile pages. API keys must never be readable from a page context.

## Decision

We keep settings, which contain no secrets, in `chrome.storage.local`. Keys go into IndexedDB on the `chrome-extension://` origin (`src/platform/secrets.ts`). Only extension pages and the service worker can open it. A provider config stores only `hasApiKey`. The database refuses to open from any other protocol.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `chrome.storage.local` | Readable by content scripts |
| `chrome.storage.session` | Lost on browser restart; also readable by content scripts if access is widened |
| Encrypting with a user passphrase | Extra friction on every start, and the key material would still be held in the same storage |

## Consequences

- The options page and the service worker read keys directly. Keys never travel over extension messaging.
- Custom provider headers live in settings, so the UI refuses credential-like header names.
