# DOM layer

The content script (`src/content/`) turns a live page into something a model can reason about, and performs actions in a way that real web apps accept. It is deliberately framework-free so it stays small on every page ([ADR 0003](../adr/0003-lazy-overlay-and-lean-content-script.md)).

| File | Responsibility |
| --- | --- |
| `dom/semantics.ts` | Roles, accessible names, visibility, state, open-shadow-DOM traversal |
| `dom/refs.ts` | `RefRegistry`: stable element references |
| `dom/snapshot.ts` | The page outline returned by `get_page` |
| `dom/actions.ts` | Pointer, keyboard, value and selection primitives |
| `dom/observe.ts` | Effect observation and descriptions |
| `dom/facts.ts` | `ElementFacts` for the permission policy |
| `dom/text.ts` | Main-content text, cursor-target resolution |
| `dom/frames.ts` | Iframe tokens and usable-frame checks |
| `tools.ts` | Tool dispatch: `runPageTool`, `preflightTool` |

## Semantic snapshots

`get_page` returns an indented, accessibility-style outline ([ADR 0004](../adr/0004-semantic-dom-first.md)):

```
heading "Create your account" level=1
text "Join thousands of happy users. All fields are required."
form
  [e3] textbox "Full name" required
  [e4] textbox "Email" type=email required
  [e5] combobox "Country" value="Choose…"
  [e6] checkbox "Subscribe to newsletter" unchecked
  [e7] button "Create account"
```

- **Roles and names** follow ARIA and HTML-AAM rules in simplified form. Names come from the content only for roles that permit it, such as buttons and links, so a container never borrows the text of everything inside it.
- Only **interactive elements** get refs (`[eN]`). Headings, landmarks and short prose lines give the structure.
- **Hidden** elements are skipped: `display:none`, `visibility:hidden`, `aria-hidden` and zero-size elements. The IAW UI itself is skipped too.
- **Budget.** A full-page outline is used if it fits in 14,000 characters. Otherwise the outline focuses on the viewport, and a note says how to see more (`find`, `scroll`, `get_page` with `scope`). Up to 20 named controls outside the viewport (not links) are still listed with refs, so the model does not conclude that a button is missing. Text lines that only repeat a nearby label are dropped.
- `redactFormValues` in settings replaces field values with `[redacted]`.

## Element references

`RefRegistry` maps refs to elements through `WeakRef`s and stores a **fingerprint** for each element: tag, role, accessible name, id, `data-testid`, `name`, `href` and DOM path.

| Situation | Behaviour |
| --- | --- |
| The element is still attached | Resolved directly |
| A re-render replaced the node with an equivalent one | The new node inherits the ref (identity-key index) |
| The node is detached, and one candidate scores high and clearly beats the runner-up | The ref is re-bound, and the result tells the agent that it was recovered |
| Ambiguous or no match | An explicit *stale ref* error; the agent must observe again |

IAW never guesses between similar elements. A wrong click is worse than an extra observation.

Refs name where they live. Plain refs (`e12`) belong to the top frame of the task's first tab, `f3.e7` to a subframe, and `t2.e5` / `t2.f3.e7` to the task's second tab. The background routes each call by its ref, so an element is only ever acted on in the tab and frame it was observed in ([ADR 0011](../adr/0011-tab-qualified-refs-and-task-tab-groups.md)).

## Frames

Each frame has its own content script and `RefRegistry`. Refs in subframes carry the Chrome frame id: `f12.e3`. The background (`background/tabTools.ts`, `background/frames.ts`) routes each call to the frame that owns its ref ([ADR 0009](../adr/0009-frame-tokens-and-on-demand-frame-scripts.md)).

```
[e3] iframe "Payment":
  (frame content from https://js.stripe.com)
  [f12.e1] textbox "Card number"
  [f12.e2] button "Pay"
```

- **Injection.** When a task observes a page, frames of at least 24×16 px get the content script. Tracking pixels and hidden frames are skipped.
- **Identity.** The parent posts a random token to each iframe; the child reports it to the background, which learns the frame id from `sender.frameId`.
- **`get_page`** splices each child outline below its iframe line: up to 10 frames, 3 levels and 16,000 extra characters. `get_page` with an iframe's ref as `scope` shows that frame alone. An unknown `scope` is ignored with a note, because small models invent one on their first call; actions with an unknown ref still fail.
- **`find`** searches the top document, then each frame, and labels frame matches `(in iframe "…")`. Spaces and hyphens do not matter ("cardholder" finds "Card holder"). Without a matching control it returns the passage around matching text, however long the paragraph. A role that matches nothing is dropped, with a note; if the text is nowhere either ("h1" with role heading), the elements of the role are listed. A button is listed with the fields of its form that are still empty.
- **Delegation.** `read_text` on an iframe, `scroll` with a direction on an iframe, and `press_key` while focus is inside a frame run in that frame.
- **`read_text`** without a ref returns the top document's main content followed by the text of each iframe (up to 6,000 characters), labelled `[Text of the iframe "…"]`. If the main content is paged, the result only says how many iframes there are.
- **`wait_for`** with a text checks the top document and every iframe, and says where the text appeared.
- **Effects around a frame.** An action is observed in its own frame. The background also compares every other frame before and after (the top document and up to 10 visible iframes: URL, title, dialogs, status messages, amount of text). It reports what changed around the iframe (or that nothing did), changes in other iframes, and iframes that appeared or went away.
- **Limits.** Frames smaller than 24×16 px are skipped on purpose. Changes in *sibling* iframes are not observed.

## Actions

Actions mimic real user input closely enough for React, Vue, Angular and similar frameworks:

- **Click:** the element is scrolled into view, then checked to be visible and enabled. A **hit test** at its centre makes sure it isn't covered: a modal or cookie banner on top is reported, not clicked through. Then IAW dispatches the full `pointerdown → mousedown → pointerup → mouseup → click` sequence.
- **Typing:** IAW focuses the field and sets the value through the native prototype setter, so framework value tracking notices the change. It then dispatches `input` and `change` events. Contenteditable elements use `execCommand('insertText')`.
- **Keys:** the keyboard events are dispatched, and the browser's default actions are emulated where synthetic events have none. For example, Enter in a form calls `requestSubmit()`, which keeps native validation.
- **Selects and checkboxes:** options match by label or value. Checkboxes hidden behind a custom visual are toggled through their label.

### Trusted input (opt-in)

Synthetic events have `isTrusted = false`, and a few sites reject them. With **trusted input** turned on, the final input goes through `chrome.debugger` instead ([ADR 0010](../adr/0010-opt-in-trusted-input-via-debugger.md)). Everything before it stays in the page: resolving the ref, scrolling, the hit test, and effect observation.

| Action | Trusted input |
| --- | --- |
| `click`, `set_checked` | Mouse move, press and release at the element's centre |
| `hover` | Mouse move |
| `type_text` | The field's content is selected (or the caret set to its end with `append`). Then each character is a key press (`keyDown` with its text, `keyUp`), so `keydown`, `keypress`, `input` and `keyup` fire as for a person typing. A line break is Shift+Enter, which breaks the line in text areas and rich editors where a plain Enter often sends. Of texts over 2000 characters, the head goes in with `Input.insertText` and the last 40 characters are typed, so listeners still see keystrokes. Line breaks into a single-line input are inserted (the field drops them, as for a paste). An empty text sends Delete. |
| `press_key` | `Input.dispatchKeyEvent`; the browser performs the default action itself |
| `select_option` | The select is focused and changed with real ArrowDown / ArrowUp presses until the option is chosen; the browser skips disabled options and fires a trusted `change` per step. On macOS (where arrows open the popup) and for multi-selects, it stays synthetic. |

In a subframe, the content script sends its own viewport coordinates. The background maps them to the top frame by asking each enclosing document where its iframe shows that point (`iaw.framePoint`). That document also checks that the point is visible there and not covered. A point covered by IAW's own UI is never clicked for real. If trusted input is unavailable, the action uses synthetic events and the result says why.

## Native dialogs

`alert`, `confirm` and `prompt` block the page's script until someone answers, so a page tool would wait for the user. Before an action, the background installs a small guard in the target frame's own world (`background/dialogGuard.ts`, `chrome.scripting` with `world: "MAIN"`). It wraps the three functions. Every page tool arms it in its frame for two minutes, so it stays armed while a task works there, between the agent's steps too (`dom/dialogs.ts`). When the task stops, the background disarms it in every frame of the task's tabs. Armed, a dialog does not open:

| Dialog | IAW's answer | With `accept_dialog: true` |
| --- | --- | --- |
| `alert` | dismissed | dismissed |
| `confirm` | Cancel (`false`) | OK (`true`) |
| `prompt` | Cancel (`null`) | `dialog_text`, else the default value |

The guard reports each dialog to the content script, and the tool result quotes it with the answer; a dialog that opened between two steps is quoted at the start of the next tool result in that frame (*Since IAW's last step, …*). Cancel is the safe default. To confirm, the agent repeats the action with `accept_dialog`, which the policy rates at least medium and classifies by the dialog's text, so *Delete all invoices?* asks like a delete button. Unarmed, the original functions run: the page's own dialogs work as usual for the user. A `beforeunload` prompt (*Leave site?*) is drawn by the browser, not by page script, so it still blocks; the page tool then times out with a hint to close it. Leaving a page with unsaved changes is for the user to decide anyway.

## Effect verification

Each action runs inside an observation window (`observe.ts`). A `MutationObserver`, plus a URL check, records what happened:

- navigation or a URL change,
- dialogs that opened,
- new `role=status` / `alert` / live-region text,
- content that was added or removed,
- the target's state afterwards (value, checked, expanded) or its removal,
- form validation: required or invalid fields that stopped a submission,
- native dialogs the page showed, with IAW's answer (see below).

`type_text` with `submit` does not press Enter while the form still has other empty fields or fields after this one: small models ask for it on every field, which sent half-filled forms. The text is typed, and the result names the open fields and the submit button. Whenever text was only entered (no `submit`, or Enter had no effect), the result names the button that finishes the form. Search forms and forms without a submit button are not held, and `press_key` still presses Enter whenever asked.

`describeEffects` turns this record into the tool result. If nothing observable changed, the result says so, and the agent must not report success.
