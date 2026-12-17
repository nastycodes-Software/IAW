# Architecture decision records

An ADR captures a significant decision that is hard to reverse: its context, the alternatives, and the consequences. ADRs are immutable once accepted. To change a decision, write a new ADR that supersedes the old one.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-agent-in-service-worker.md) | Run the agent in the background service worker | Accepted |
| [0002](0002-secrets-in-extension-indexeddb.md) | Store API keys in extension-origin IndexedDB | Accepted |
| [0003](0003-lazy-overlay-and-lean-content-script.md) | Lean content script, overlay injected on demand | Accepted |
| [0004](0004-semantic-dom-first.md) | Semantic DOM observations first, screenshots optional | Accepted |
| [0005](0005-policy-outside-the-model.md) | Enforce the permission policy outside the model | Accepted |
| [0006](0006-no-animation-or-3d-libraries.md) | CSS-only motion; no GSAP, Three.js or Trystero | Accepted |
| [0007](0007-origin-stripping-for-local-providers.md) | Strip the Origin header for local providers | Accepted |
| [0008](0008-prompted-tool-fallback.md) | Prompted tool calling as a fallback | Accepted |
| [0009](0009-frame-tokens-and-on-demand-frame-scripts.md) | Identify iframes by token, inject frame scripts on demand | Accepted |
| [0010](0010-opt-in-trusted-input-via-debugger.md) | Offer trusted input through `chrome.debugger`, opt-in | Accepted |
| [0011](0011-tab-qualified-refs-and-task-tab-groups.md) | Qualify refs with their tab, group a task's tabs | Accepted |
| [0012](0012-cache-friendly-context-and-token-budgets.md) | Keep the prompt prefix stable for caching, and budget tokens per provider | Accepted |
| [0013](0013-remembered-site-approvals-and-audit-log.md) | Remember approvals per site and category, and log every permission decision | Accepted |
| [0014](0014-gettext-style-ui-localisation.md) | Localise the interface with English source strings as keys | Accepted |
| [0015](0015-uploads-only-from-user-attachments.md) | Upload only files the user attached to the task | Accepted |

New ADRs start from the [template](template.md). Number them sequentially.
