# Roadmap & status

_Last updated: 2026-12-15_

## Implemented and verified by automated tests

| Capability | Evidence |
| --- | --- |
| Extension installs and runs in **Brave 159** | All browser tests run against the installed Brave (`IAW_BROWSER=brave`) |
| Cursor invocation (hotkey → overlay → task) | `agent.spec.ts` |
| Semantic snapshots, find, read_text, scroll, wait | `dom-tools.spec.ts`, live-site smoke test (Wikipedia, GitHub) |
| Typing into framework-controlled inputs, selects, hidden-input checkboxes, Enter-to-submit | `dom-tools.spec.ts` |
| Stable refs across re-renders; stale refs reported | `dom-tools.spec.ts`, `agent.spec.ts` |
| Occlusion detection, form-validation feedback | `dom-tools.spec.ts` |
| Multi-step tasks with plan, streaming, native tool calls | `agent.spec.ts` (mock OpenAI-compatible model) |
| Confirmation for consequential actions (approve / decline) | `agent.spec.ts`, `agent.test.ts` |
| Prompt-injection envelope and flagging, forged-tag neutralisation | `agent.spec.ts`, `agent.test.ts` |
| Navigation during tasks, content-script re-injection | `agent.spec.ts` |
| Settings persistence, options UI | `agent.spec.ts`, `settings.test.ts` |
| Local endpoints with strict CORS (Origin stripping) | `agent.spec.ts` |
| Provider wire formats (OpenAI, Anthropic, Ollama), prompted tools and fallback | `providers.test.ts` (recorded stream shapes) |
| Pause / resume / cancel / retry, limits, error recovery | `agent.test.ts` |
| **Live local model:** Ollama 0.x + `qwen3:8b` (RTX 5060 Ti) – page Q&A and a five-step form task with approval, verified submission (2026-12-15) | `live-ollama.spec.ts` (opt-in) |

## Not yet verified against live services

- **Live cloud provider.** No API key was available in the build environment. The Anthropic and OpenAI adapters are tested against their documented streaming formats, but not against the live APIs. Verify with *Save & test connection* in settings.
- **LM Studio** against a live server (shares the tested OpenAI-compatible adapter).

## Known limitations

- Iframes are not traversed: same-origin frames are shown as `iframe (content not accessible)`, and cross-origin frames are not inspected.
- Synthetic events (`isTrusted = false`), so a few sites ignore them.
- Native `alert`/`confirm` dialogs block page tools until the user closes them.
- One active task per tab. Tasks act in a single tab.
- No file uploads or downloads.

## Next

1. Frame-aware refs (`all_frames` + frame ids) for same-origin and cross-origin iframes.
2. Optional "trusted input" mode via `chrome.debugger` for sites that reject synthetic events, with an explicit user opt-in.
3. Multi-tab tasks (open, switch and compare tabs) with per-task tab groups.
4. Prompt caching (Anthropic `cache_control`) and token budgeting per provider.
5. Per-site memory: remembered approvals ("always allow submitting search on X") with an audit view.
6. Export and import of settings and providers (without keys) and of task transcripts.
7. Localisation (UI currently English; risk keywords cover English and German).
