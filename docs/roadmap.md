# Roadmap & status

_Last updated: 2026-12-24 · Version 0.1.0_

**Status legend:** ✅ verified by a named automated test · 🟡 implemented, not verified against the live service · ⬜ planned

## Status

### Core experience

| Capability | Status | Evidence |
| --- | --- | --- |
| Runs in Brave (159) as an unpacked MV3 extension | ✅ | All browser tests run against the installed Brave |
| Hotkey → command bar at the cursor → task | ✅ | `agent.spec.ts` |
| Workspace side panel: timeline, approvals, history | ✅ | `agent.spec.ts` |
| Multi-step tasks with plan and streaming | ✅ | `agent.spec.ts`, `agent.test.ts` |
| Pause, resume, cancel, retry, step and time limits | ✅ | `agent.test.ts` |
| Navigation during tasks | ✅ | `agent.spec.ts` |
| Multi-tab tasks: background tabs in a task tab group, tab-qualified refs | ✅ | `multi-tab.spec.ts`, `frames.test.ts` |
| Settings persistence and validation | ✅ | `agent.spec.ts`, `settings.test.ts` |
| Light and dark themes, reduced motion | ✅ | `screens.spec.ts` (visual review) |
| Interface in English, German, French and Spanish (automatic or chosen), manifest texts localised | ✅ | `i18n.spec.ts`, `i18n.test.ts` (every string translated in every language, placeholders match) |

### Page tools

| Capability | Status | Evidence |
| --- | --- | --- |
| Semantic snapshots, `find`, `read_text`, `scroll`, `wait_for` | ✅ | `dom-tools.spec.ts`; live sites (Wikipedia, GitHub) in `real-sites.spec.ts` |
| Framework-controlled inputs, selects, custom checkboxes, Enter-to-submit | ✅ | `dom-tools.spec.ts` |
| Stable refs across re-renders, explicit stale-ref errors | ✅ | `dom-tools.spec.ts`, `agent.spec.ts` |
| Occlusion detection, form-validation feedback | ✅ | `dom-tools.spec.ts` |
| Native `alert` / `confirm` / `prompt` answered for as long as a task runs, also between steps (Cancel by default, `accept_dialog` with approval) | ✅ | `dialogs.spec.ts`, `dialogs.test.ts` |
| Iframes: nested outlines, frame refs, cross-frame `find`, delegation, same- and cross-origin | ✅ | `agent.spec.ts`, `dom-tools.spec.ts`, `frames.test.ts` |
| Iframes: `read_text` and `wait_for` cover all frames; every action reports changes in the top page and in other iframes | ✅ | `agent.spec.ts` |
| Screenshots for vision models | 🟡 | Implemented; not exercised with a live vision model |
| Screenshots of a task's background tabs (with trusted input), with a clear reason without it | ✅ | `trusted-input.spec.ts` (headless Brave; a headed browser may throttle background tabs, hence an 8 s timeout) |
| Opt-in trusted input via `chrome.debugger` (click, hover, key-by-key typing with Shift+Enter line breaks, keys, native selects, cross-origin iframes) and fallback | ✅ | `trusted-input.spec.ts`, `trustedInput.test.ts` |
| File uploads from files the user attached (file inputs, hidden inputs behind buttons, inputs created on click, `showOpenFilePicker()`, paste, drop zones), with approval | ✅ | `upload.spec.ts`, `uploads.test.ts` (`showOpenFilePicker()` not in Brave, so not covered there) |

### Safety

| Capability | Status | Evidence |
| --- | --- | --- |
| Approval for consequential actions (approve and decline) | ✅ | `agent.spec.ts`, `agent.test.ts` |
| Per-site remembered approvals (never for critical actions), with an audit log | ✅ | `agent.spec.ts`, `agent.test.ts`, `settings.test.ts` |
| Export and import of settings (without keys) and task history; Markdown transcripts | ✅ | `backup.spec.ts`, `backup.test.ts` |
| Prompt-injection envelope, detection, forged-tag neutralisation | ✅ | `agent.spec.ts`, `agent.test.ts` |
| Keys isolated from page contexts | ✅ | By construction (ADR 0002); the storage module refuses non-extension origins |

### Providers

| Provider | Status | Evidence |
| --- | --- | --- |
| Ollama (`qwen3:8b`, native tools) | ✅ | `live-ollama.spec.ts`: connection test, page Q&A and a five-step form task with approval, run on 2026-12-24 |
| Harder tasks with `qwen3:8b` | 🟡 | `live-tasks.spec.ts`, three runs each on 2026-12-24: iframes, native dialogs, a long page, prompt injection, a declined submission and a fill-only form 3/3; two tabs 1/3 (once it navigated the first tab away, once it named a wrong heading) |
| OpenAI-compatible (streaming, native tools) | ✅ | Mock server in `agent.spec.ts` |
| Local endpoints with strict CORS | ✅ | `agent.spec.ts` (Origin stripping, with a negative control) |
| Prompt caching (Anthropic breakpoints, OpenAI cache key, cache-stable context) | 🟡 | Wire format and stable prefix unit-tested (`providers.test.ts`, `agent.test.ts`); not measured against the live APIs |
| Token budgets per task and per day, per provider | ✅ | `agent.spec.ts`, `agent.test.ts`, `usage.test.ts` |
| Prompted tools and automatic fallback | ✅ | Prompted tools: `live-ollama.spec.ts` (`qwen3:8b`, page Q&A and the form task, run on 2026-12-24); fallback: `providers.test.ts` (unit) |
| Anthropic | 🟡 | Wire format unit-tested; no live API key was available |
| OpenAI | 🟡 | Wire format unit-tested; no live API key was available |
| LM Studio | 🟡 | Uses the tested OpenAI-compatible adapter; no live server was available |

## Known limitations

- **Iframes.** After an action, IAW compares the other frames at a coarse level (status messages, dialogs, amount of text); for details the agent reads the frame. At most 10 iframes per page are observed, and frames smaller than 24×16 px (tracking pixels) are ignored on purpose.
- **Synthetic input.** By default, events have `isTrusted = false`, and a few sites ignore them. Trusted input (opt-in) avoids this: it types key by key and changes native selects with arrow keys. Exceptions: of texts over 2000 characters only the last 40 are typed (the rest is inserted at once), and selects on macOS stay synthetic, because there arrow keys open the native menu.
- **Native dialogs.** `alert`, `confirm` and `prompt` are answered while a task runs. *Leave site?* prompts (`beforeunload`) come from the browser and still wait for the user.
- **Scope.** One active task per tab, and a task works in at most 8 tabs of one window (by design, to keep tasks reviewable). Background tabs can be captured as screenshots only with trusted input on.
- **Files.** Uploads work with files the user attached, through file inputs and drop zones, including file inputs the page creates on click, `showOpenFilePicker()` (where the browser has it; Brave does not) and pasting into text fields. Downloads that a page starts go to the browser's normal download handling; IAW does not read downloaded files.

## Next

| # | Item | Why |
| --- | --- | --- |
| 1 | Live verification with Anthropic and OpenAI keys (wire format, prompt caching, vision) | The 🟡 rows above are unit-tested only |
| 2 | Native-speaker review of the French and Spanish texts | They have not been reviewed by native speakers yet |
| 3 | Multi-tab tasks with small local models | `qwen3:8b` completes the two-tab task in 1 of 3 runs |
