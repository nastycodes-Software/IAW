# ADR 0010 – Offer trusted input through `chrome.debugger`, opt-in

> **Status:** Accepted · **Date:** 2026-12-16

## Context

Page tools dispatch synthetic DOM events ([DOM layer](../architecture/dom-layer.md#actions)). They have `isTrusted = false`. Most sites accept them, but some ignore untrusted clicks or roll back values that did not come from real typing: anti-bot checks, some banking and booking flows, and editors that listen only to native input. A content script cannot create trusted events. Only the browser can, through the DevTools Protocol, which extensions reach with the `debugger` permission.

That permission is powerful. It allows full control of a tab, and while it is attached, the browser shows a bar saying that the extension is debugging the browser.

## Decision

We offer **trusted input** as a setting that is off by default (*Agent & safety → Input*). `debugger` is an **optional** permission. The options page requests it when the user turns the setting on and gives it back when they turn it off.

The content script keeps doing everything except the final input. It resolves the ref, scrolls the element into view, runs the hit test and observes the effects. Then it asks the background (`iaw.trustedInput`) to send the click, hover, text (`Input.insertText`) or key (`Input.dispatchKeyEvent`). For a subframe, the background maps the point to the top frame. It asks each enclosing document where its iframe shows that point, and that document checks that the point is visible and not covered.

The background honours a request only while it runs a page action for that tab (`TrustedInput.run`). It attaches once per tab and detaches after 15 s without input. When trusted input is unavailable, the action falls back to synthetic events and the tool result says why. Unavailable means no permission, DevTools already attached, or the user cancelled the debugging bar (no retry for 5 minutes).

## Alternatives considered

| Option | Why not |
| --- | --- |
| Always use `chrome.debugger` | Everyone gets a permission warning at install and a debugging bar during every task, for a problem few sites have |
| Required (not optional) permission, setting off by default | The install warning stays even for users who never turn it on |
| Native messaging to an OS-level input helper | Needs a separate installer per platform; moves the real mouse and keyboard, so the user cannot work in parallel |
| Let the background compute targets through CDP (`DOM`, `Accessibility`) | Duplicates the semantic DOM layer and its ref registry; effect observation would move out of the page |

## Consequences

- Sites that ignore synthetic events work when the user opts in. Native default actions (Enter submits, Tab moves focus) come from the browser itself.
- Approvals and the policy are unchanged: preflight still runs in the content script before any input.
- The page cannot borrow the debugger. Only content scripts can message the background, and only while an action runs in that tab.
- Text arrives through `Input.insertText`. That gives trusted `beforeinput`/`input` events but no per-character key events. *Update 2026-12-17:* texts are now typed key by key (`Input.dispatchKeyEvent` with `text`), line breaks as Shift+Enter; over 2000 characters, all but the last 40 are inserted.
- Native `<select>` choices stay synthetic. Opening the browser's own popup through CDP is unreliable. *Update 2026-12-17:* the closed select is now changed with real arrow keys, except on macOS.
- While a task acts, the browser shows its debugging bar. If DevTools are open on the tab, IAW falls back to synthetic events.
