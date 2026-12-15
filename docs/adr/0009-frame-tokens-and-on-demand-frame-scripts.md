# ADR 0009 – Identify iframes by token, inject frame scripts on demand

> **Status:** Accepted · **Date:** 2026-12-15

## Context

Checkouts, embedded editors and sign-in widgets often live in iframes, many of them cross-origin. A content script sees only its own document, so each frame needs its own script and ref registry. Two problems follow:

- **Which frame is which.** The background addresses frames by Chrome frame id, but the parent document only sees an `<iframe>` element. `chrome.runtime.getFrameId` would bridge the two, but it is not available to content scripts in Brave 159. Matching by URL is ambiguous (two widgets from the same origin, `about:srcdoc`).
- **Cost.** Ads and trackers create many frames. Running the full content script in all of them on every page contradicts [ADR 0003](0003-lazy-overlay-and-lean-content-script.md).

## Decision

We keep `all_frames: false` in the manifest. When a task observes a page, the background probes all frames with a tiny function (size, load state) and injects `content.js` only into frames of at least 24×16 px.

The parent's content script gives each iframe element a random 128-bit token and posts it to `iframe.contentWindow`. The child's content script accepts a token only from `window.parent` and forwards it with `chrome.runtime.sendMessage`. The background records `token → sender.frameId`, which the browser supplies and pages cannot forge.

Refs in subframes carry the frame id (`f12.e3`). The background routes each call by its ref, splices child outlines into the parent's `get_page` below their iframe line, and merges `find` results across frames. A tool aimed *at* an iframe element (`get_page` scope, `read_text`, `scroll` with a direction, `press_key` while focus is inside a frame) answers with a delegation token, and the background re-runs it in that frame.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `chrome.runtime.getFrameId` in the parent | Not exposed to content scripts in Brave 159 |
| `all_frames: true` in the manifest | Full script in every ad and tracking frame on every page, task or not |
| Match frames by URL via `webNavigation.getAllFrames` | Ambiguous for repeated widgets and `srcdoc`; needs another permission |
| Child replies to the parent over `postMessage` | Any frame can post to its parent, so a child could claim another frame's id |
| Read same-origin frames directly from the parent | Elements from another realm break `instanceof`, styles and event construction; no help for cross-origin frames |

## Consequences

- Embedded forms work, including cross-origin frames with site isolation. Approvals name the frame's origin, for example `textbox "Card holder" (in an iframe from js.stripe.com)`.
- Only the child document sees its token. A page can mislabel only its own frames, never map one frame's content onto another frame's element.
- Effects are observed inside the frame that acted. Changes the action causes in the parent are not seen; the result says so.
- `wait_for` and `read_text` without a ref look at the top document only.
- Outlines grow: child frames add up to 16,000 characters, at most 10 frames and 3 levels deep. Larger cases point the model to `get_page` with an iframe scope.
