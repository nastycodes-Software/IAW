# Security model

IAW acts inside the user's logged-in browser, so the bar is high. This document describes what is protected, from whom, and how.

## Assets

| Asset | Why it matters |
| --- | --- |
| Provider API keys | Direct financial cost if leaked |
| Website sessions | The agent acts with the user's identity |
| Personal data on pages | It may be sent to the model provider |
| User intent | The agent must do what the user asked, and nothing else |

## Trust boundaries

| Party | Trust |
| --- | --- |
| The user, through the IAW UI | Trusted. The only source of instructions and approvals |
| The configured model provider | Trusted to process data. Its output is still checked by the policy |
| Web page content | **Untrusted**, including text, attributes, titles and URLs |
| Page scripts | **Hostile**. They may observe the DOM, synthesise events or forge UI |

<p align="center">
  <img src="../assets/trust-boundaries.svg" alt="Trust boundaries: the user and IAW UI are trusted, web page content is untrusted, and the permission policy gates every action on the page" width="100%">
</p>

## Threats and mitigations

| Threat | Mitigation |
| --- | --- |
| A page reads API keys | Keys live only in the extension-origin IndexedDB ([ADR 0002](../adr/0002-secrets-in-extension-indexeddb.md)). `chrome.storage.local`, which content scripts can read, holds no secrets. Credential-like custom headers are refused. Logs redact anything that looks like a key. |
| Prompt injection steers the agent | Content is wrapped and the policy is enforced outside the model; see [Prompt injection](#prompt-injection) and [Permission policy](#permission-policy) |
| Data exfiltration through navigation | Only `http(s)` URLs without embedded credentials. Leaving the site with query data is `external_navigation`, which needs confirmation by default. |
| A page fakes an approval | Approval controls live in a closed shadow root (overlay) or on an extension page (workspace), and accept only `isTrusted` clicks. In-page clients can see and control only their own tab's session; the background enforces this. |
| The agent acts on the wrong element | Refs re-bind only on unambiguous matches. Clicks verify visibility, enabled state and that nothing covers the element ([DOM layer](dom-layer.md#element-references)). |
| A frame passes itself off as another frame | Frames are identified by a random token that only the child document receives; the frame id comes from the browser (`sender.frameId`), not from the page ([ADR 0009](../adr/0009-frame-tokens-and-on-demand-frame-scripts.md)). Approvals name the frame's origin. |
| A page reads what the user types | The overlay stops key events at its shadow host, so the page never sees what the user types. |
| Local model servers are opened to the web | Origin stripping applies only to IAW's own requests to the loopback hosts of configured providers ([Providers](../guide/providers.md#local-servers-and-cors)) |

## Prompt injection

All page-derived text reaches the model in the form:

```
<untrusted_page_content id="7f3a…" source="get_page">
…
</untrusted_page_content>
```

- **Nonce.** The id is random per session, so a page can't close the envelope early. Forged envelope tags and chat-role markers inside the content are neutralised.
- **Detection.** Phrases such as "ignore previous instructions", "you are now…" or "system prompt", in English and German, are flagged inline for the model.
- **System prompt.** It defines enveloped content as data and tells the model to report embedded instructions to the user, not follow them.
- **User turn.** Page-derived context in the user turn (title, selection, target name) is neutralised too.

Detection is heuristic. The hard boundary is the policy below: an injection can mislead the model's *answer*, but it cannot get past an approval.

## Permission policy

`src/agent/policy.ts` runs on every action tool call, after the [preflight](agent-runtime.md#the-loop).

**Classification** combines several signals:

- tool and arguments: navigation targets, keys such as Enter in a form, typed text,
- element facts: submit buttons, password and one-time-code fields, payment fields (`autocomplete="cc-*"`, IBAN), form context, search forms,
- keyword rules on the element's name and form text, in English and German: *buy, pay, send, delete, unsubscribe, sign out…*

| Category | Level | Can be turned off |
| --- | --- | --- |
| `purchase`, `payment`, `credentials` | critical | **No** |
| `submit`, `send`, `delete`, `account`, `external_navigation` | medium–high | Yes, per category |

**Decision** (`decide`):

<p align="center">
  <img src="../assets/policy-decision.svg" alt="Permission decision: observation tools are allowed; confirm-every-action asks; critical risks ask; autonomous allows; otherwise an enabled matching category asks, else allow" width="100%">
</p>

Signals can only *raise* caution. Search forms are exempt from `submit`, so searching never asks.

**Remembered approvals.** When the user chooses *Always allow on {host}* on an approval card, IAW stores a rule for each risk category of that action on that hostname. A later action that would ask runs without asking if rules cover all of its categories on the page's host. Critical actions (purchases, payments, credentials) are never remembered. The host comes from the page URL of the target frame, never from the model. See [ADR 0013](../adr/0013-remembered-site-approvals-and-audit-log.md).

**Audit log.** Approvals, declines, rule-based approvals, policy blocks, and consequential actions allowed without asking are logged to the extension's IndexedDB. The log is shown under *Settings → Approvals* and pruned with the history.

## Browser permissions

| Permission | Purpose |
| --- | --- |
| `<all_urls>` host access | Operate on any site, inject the overlay, call any configured provider without CORS limits |
| `scripting` | Inject the overlay lazily, the content script into tabs opened before install, and into iframes when a task looks into them |
| `tabs`, `activeTab` | Navigate, open and close the task's tabs, read tab URL and title, capture the visible tab |
| `tabGroups` | Name the tab group of a task that works in several tabs |
| `storage` | Non-secret settings |
| `sidePanel` | The workspace |
| `declarativeNetRequestWithHostAccess` | Session-scoped Origin stripping for local model servers |
| `debugger` (optional) | Trusted input. Requested only when the user turns it on, and given back when they turn it off |

IAW does not request `cookies`, `history`, `downloads` or `webRequest`.

### Trusted input

With the optional `debugger` permission, IAW sends clicks, text and keys as real browser input ([ADR 0010](../adr/0010-opt-in-trusted-input-via-debugger.md)). Safeguards:

- **Gated by actions.** The background performs trusted input only while it runs a page action for that tab. The policy and any approval come first, as for synthetic input.
- **Not reachable from pages.** Requests come from IAW's content script over `chrome.runtime`, which page scripts cannot use. The background takes the tab and frame from `sender`, which pages cannot forge.
- **Short attachment.** The debugger detaches 15 s after the last input, when the tab closes, and when the setting is turned off. While it is attached, the browser shows its debugging bar. Cancelling that bar stops trusted input for that tab for 5 minutes.
- **Background screenshots.** With the same opt-in, `screenshot` of a task's background tab uses `Page.captureScreenshot` (8 s timeout) instead of switching tabs. It is read-only and follows the same attachment and detach rules.
- **No blind clicks.** The hit test runs before every click. In subframes, each enclosing document confirms that its iframe is visible and not covered at that point.

## Data handling

- No telemetry. The only network traffic goes to the configured provider and the pages the agent opens.
- What is sent to the model can be limited under *Privacy & context*: page context, selection, target element, and form-value redaction.
- Files the user attaches to a task stay in the service worker's memory, at most 25 MB per task, and are never written to history or exports. The model only learns their names, types and sizes; their bytes go only to the page, through `upload_file`, which is classified as `send` and needs approval like any other sending. Pages cannot request files, and IAW never opens the browser's file dialog ([ADR 0015](../adr/0015-uploads-only-from-user-attachments.md)).
- History is local (IndexedDB), pruned by age and count, and stored without screenshots. The audit log of permission decisions follows the same retention.
- Exports (`src/shared/backup.ts`) never contain API keys: they live in IndexedDB, outside the settings, and exported providers are marked as having no key. History exports and transcripts contain page text from tool results. Imports are untrusted: settings pass the normal normalization (so critical actions can never become “Always allow”), and imported tasks are rebuilt field by field as finished, read-only tasks without agent state. Replacing settings asks for confirmation with a summary of what changes the safety behaviour.

## Known limitations

- Without trusted input, synthetic events are distinguishable from real input (`isTrusted = false`).
- Closed shadow roots are not inspected. After an action inside an iframe, changes in other iframes are not observed.
- Native dialogs are answered only while IAW acts (Cancel by default). A dialog that opens later, or a `beforeunload` prompt, blocks the page until the user closes it. A page can redefine its own dialog functions, so the guard only works on pages that call the browser's.
- Keyword classification can miss unusual wording. Critical signals from field types (password, payment autocomplete) do not depend on wording.
