# ADR 0003 – Lean content script, overlay injected on demand

**Status:** accepted

**Context.** A content script runs on every page. Shipping React and the full UI everywhere costs memory and parse time on pages where IAW is never used.

**Decision.** `content.js` (no framework, about 45 kB) handles the hotkey, the page tools and the agent cursor. On first invocation the background injects `overlay.js` (React, about 280 kB) into the same isolated world with `chrome.scripting`. It renders into a closed shadow root, and Tailwind CSS is inlined into that root. All sizes are in px because pages control the root font size.

**Consequences.** There is no cost until first use. The two bundles share an in-world bridge object (`globalThis.__iawBridge`) that is invisible to page scripts.
