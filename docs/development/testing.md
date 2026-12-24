# Testing

IAW is tested at three levels. Each level exercises real code; nothing is mocked except the model, where a deterministic one is needed.

| Level | Tool | Location | Runs in `check` |
| --- | --- | --- | --- |
| Unit and integration | Vitest + happy-dom | `tests/unit/` | yes |
| Browser (extension loaded) | Playwright | `tests/e2e/*.spec.ts` | no (`npm run test:e2e`) |
| Live (real models and sites) | Playwright, opt-in | `tests/e2e/live-*.spec.ts`, `real-sites.spec.ts` | no |

## Unit and integration tests

```powershell
npm test
```

| Suite | Covers |
| --- | --- |
| `providers.test.ts` | OpenAI, Anthropic and Ollama stream parsing from recorded wire shapes; tool-call assembly; prompted tools; fallback; error messages |
| `agent.test.ts` | The runtime loop, plans, confirmations, policy, injection wrapping and detection, cancel, pause, retry, limits, context compaction |
| `settings.test.ts` | Settings validation and clamping, hotkeys, disabled sites, the session reducer, log redaction |

## Browser tests

```powershell
$env:IAW_BROWSER = "brave"; npm run test:e2e   # PowerShell
```

```bash
IAW_BROWSER=brave npm run test:e2e              # Linux, macOS
```

`node_modules` contains platform-specific binaries: after moving the project to another operating system, run `npm ci` once.

Each test starts a fresh persistent browser profile, loads `dist/` as an extension and drives it like a user would.

| Spec | Covers |
| --- | --- |
| `dom-tools.spec.ts` | Snapshots, typing into framework inputs, selects, hidden checkboxes, Enter-to-submit with validation, occlusion, stale refs, find / read / scroll / wait |
| `agent.spec.ts` | Hotkey → overlay → multi-step task → approval → verified result; declining; injection; navigation mid-task; ref recovery; settings; Origin stripping; side panel |
| `multi-tab.spec.ts` | A task opens a grouped background tab, acts there through `t2` refs while `t1` is current, lists tabs, survives the user closing a tab, and never closes `t1` |
| `trusted-input.spec.ts` | Trusted input against a page that ignores synthetic events: click, typing, Enter, clearing, a click in a cross-origin iframe, and the fallback without permission. The `grantDebugger` fixture option loads a copy of `dist/` whose manifest requires `debugger`, because a permission prompt cannot be answered from a test. |

**The mock model.** `tests/e2e/server.ts` serves the fixture pages from `tests/e2e/fixtures/` and an OpenAI-compatible `/v1/chat/completions` endpoint. A small scripted "brain" picks the next tool call from the instruction and from the previous tool results. This exercises streaming, native tool calls, the policy and the verification path deterministically. The mock reports about one input token per four characters of the request, so token budgets behave realistically. Paths under `/strict/` reject `chrome-extension://` origins, to emulate strict local servers.

## Live tests (opt-in)

| Variable | Effect |
| --- | --- |
| `IAW_OLLAMA_MODEL=qwen3:8b` | Runs `live-ollama.spec.ts` against a real Ollama model: connection, page Q&A and a full form task with approval, the last two with native and with prompted tools |
| `IAW_OLLAMA_MODEL=qwen3:8b` | Also runs `live-tasks.spec.ts`: harder tasks (iframes, tabs, dialogs, a long page, injection, declining), judged by the state of the page. Small models vary: use `--repeat-each=3` and compare pass rates |
| `IAW_LIVE_LOG=<file>` | Appends every tool call and answer of `live-tasks.spec.ts` to a file |
| `IAW_OLLAMA_URL` | Ollama base URL (default `http://localhost:11434`) |
| `IAW_REAL_SITES=1` | Snapshot size and quality on live websites (Wikipedia, GitHub) |
| `SHOTS_DIR=<dir>` | Captures overlay, workspace and settings screenshots in light and dark themes |

```powershell
$env:IAW_BROWSER = "brave"; $env:IAW_OLLAMA_MODEL = "qwen3:8b"; npx playwright test live-ollama
```

Live tests depend on network access and on model behaviour, so they are not part of the default run. Their results are recorded in the [roadmap](../roadmap.md).

## Browser selection

| Variable | Effect |
| --- | --- |
| `IAW_BROWSER=brave` | Use the installed Brave (headless *new*) |
| `IAW_BRAVE_PATH` | Explicit path to the Brave executable (the usual places on Windows, Linux and macOS are found automatically) |
| *(unset)* | Playwright Chromium. Install it once with `npx playwright install chromium` |
| `HEADED=1` | Show the browser window |

Tests run serially (`workers: 1`) because the extension's service worker and its storage are per-profile, and tests time each step.

## Writing tests

- Prefer user-level assertions (visible text, roles) over internal state. Where internal state is needed, read the persisted session from IndexedDB, as `agent.spec.ts` does.
- A new page tool gets a `dom-tools.spec.ts` case on a fixture page that imitates real-world markup.
- A new agent behaviour gets a scripted branch in the mock brain and an `agent.spec.ts` case.
- Never weaken an assertion to make a test pass. Fix the behaviour, or document the limitation.
