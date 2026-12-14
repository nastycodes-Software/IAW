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
- **Budget.** A full-page outline is used if it fits in 14,000 characters. Otherwise the outline focuses on the viewport, and a note says how to see more (`find`, `scroll`, `get_page` with `scope`). Text lines that only repeat a nearby label are dropped.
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

## Actions

Actions mimic real user input closely enough for React, Vue, Angular and similar frameworks:

- **Click:** the element is scrolled into view, then checked to be visible and enabled. A **hit test** at its centre makes sure it isn't covered: a modal or cookie banner on top is reported, not clicked through. Then IAW dispatches the full `pointerdown → mousedown → pointerup → mouseup → click` sequence.
- **Typing:** IAW focuses the field and sets the value through the native prototype setter, so framework value tracking notices the change. It then dispatches `input` and `change` events. Contenteditable elements use `execCommand('insertText')`.
- **Keys:** the keyboard events are dispatched, and the browser's default actions are emulated where synthetic events have none. For example, Enter in a form calls `requestSubmit()`, which keeps native validation.
- **Selects and checkboxes:** options match by label or value. Checkboxes hidden behind a custom visual are toggled through their label.

Synthetic events have `isTrusted = false`, and a few sites reject them. See the [roadmap](../roadmap.md).

## Effect verification

Each action runs inside an observation window (`observe.ts`). A `MutationObserver`, plus a URL check, records what happened:

- navigation or a URL change,
- dialogs that opened,
- new `role=status` / `alert` / live-region text,
- content that was added or removed,
- the target's state afterwards (value, checked, expanded) or its removal,
- form validation: required or invalid fields that stopped a submission.

`describeEffects` turns this record into the tool result. If nothing observable changed, the result says so, and the agent must not report success.
