# ADR 0003 – Lean content script, overlay injected on demand

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

A content script runs on every page the user visits. Shipping React and the full UI everywhere costs memory and parse time on pages where IAW is never used. At the same time, the overlay must look identical on every site, whatever CSS the site uses.

## Decision

`content.js` (no framework, about 45 kB) handles the hotkey, the page tools and the agent cursor. On first invocation, the background injects `overlay.js` (React, about 280 kB) into the same isolated world with `chrome.scripting.executeScript`. The overlay renders in a closed shadow root, with the Tailwind CSS inlined and all sizes in px.

## Alternatives considered

| Option | Why not |
| --- | --- |
| React in the content script | About 280 kB parsed on every page load |
| Overlay in an iframe | Cross-frame messaging for every interaction; focus and positioning issues near the cursor |
| Open shadow root | Page scripts could read and manipulate the UI, including approvals |

## Consequences

- No cost until the first use; the first invocation takes a one-off injection (tens of ms).
- The two bundles share an object in the isolated world (`__iawBridge`), which page scripts cannot see.
- UI code must not rely on `rem` or on inherited page styles.
