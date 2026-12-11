# Security model

## Assets

The assets are API keys, the user's logged-in sessions on websites, personal data on pages, and the user's intent: the agent must not do things the user did not ask for.

## Threats and mitigations

| Threat | Mitigation |
| --- | --- |
| A page reads API keys | Keys live only in the extension-origin IndexedDB (`src/platform/secrets.ts`). Content scripts run in the page origin and cannot open it. `chrome.storage.local`, which content scripts can read, holds no secrets. The settings UI refuses credential-looking custom headers. Logs redact key-like values. |
| Prompt injection in page content | All page-derived text reaches the model inside `<untrusted_page_content id="NONCE">` envelopes with a per-session random nonce. Forged envelope or role tags are neutralised. Known injection phrasing (English and German) is detected and flagged inline. The system prompt defines page content as data. Page-derived strings in the user turn are neutralised as well. |
| Injection that makes the agent act anyway | A rule-based permission policy outside the model gates actions (`src/agent/policy.ts`). Purchases, payments and credential entry always require confirmation, even in autonomous mode. |
| Data exfiltration by navigation | Navigation is limited to http(s) without embedded credentials. Navigation to a new site whose URL carries data is classified as `external_navigation` and confirmed by default. |
| Pages faking approval | Approval buttons live in a closed shadow root (overlay) or an extension page (workspace), and only accept trusted (user-generated) clicks. In-page clients may only see and control sessions of their own tab, enforced in the background. |
| Agent acting on the wrong element | Refs re-bind only on unambiguous fingerprint matches. Clicks check that the element is visible, enabled and not covered by another element. |
| Hijacked keyboard shortcuts | The overlay stops key events at its shadow host, so page handlers never see what the user types. |
| Local model servers exposed | Origin stripping applies only to requests initiated by IAW, to configured `localhost` provider hosts. It does not apply to other extensions or pages. |

## Permissions

| Permission | Why |
| --- | --- |
| `<all_urls>` host access | Operate on arbitrary sites, inject the overlay on demand, and call user-configured provider endpoints without CORS restrictions. |
| `scripting` | Inject the overlay lazily, and the content script into tabs opened before installation. |
| `tabs`, `activeTab` | Navigate, read tab URL and title, capture the visible tab for vision models. |
| `storage` | Non-secret settings. |
| `sidePanel` | The workspace. |
| `declarativeNetRequestWithHostAccess` | Origin stripping for local model servers (session rules only). |

## Known limitations

- Synthetic DOM events have `isTrusted = false`. A few sites ignore them. IAW does not use `chrome.debugger`, to avoid its intrusive infobar.
- Native `alert`/`confirm` dialogs block the page. The tool call times out with an explanation.
- Cross-origin iframes and closed shadow roots are not inspected.
- Detecting injection phrasing is heuristic. The policy gate is the hard boundary: a sufficiently clever injection can still mislead the model's *answers*, but it cannot bypass confirmations.
