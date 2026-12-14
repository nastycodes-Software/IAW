# IAW – Interactive AI Worker

IAW is a Brave/Chromium extension (Manifest V3) that puts an AI agent into any web page. Press a shortcut where your cursor is, say what you want, and IAW reads the page, plans, clicks, types and navigates. It checks what each action actually did. Consequential actions, such as submitting, sending, buying or deleting, wait for your approval.

It is provider-independent. It works with Anthropic, OpenAI, Ollama, LM Studio, any OpenAI-compatible server, or a custom HTTP endpoint. There is no IAW backend: requests go from your browser straight to the provider you configured.

## Install (development build)

```powershell
npm install
npm run build
```

1. Open `brave://extensions` (or `chrome://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist/` folder.
3. The settings page opens. Add a provider under **AI providers**, then choose **Save & test connection**.

## Use

| Action | Default |
| --- | --- |
| Invoke IAW at the cursor (in-page, configurable) | <kbd>Alt</kbd>+<kbd>I</kbd> |
| Invoke IAW (browser command, works everywhere) | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd> |
| Open the workspace side panel | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> or the toolbar icon |

- **Command bar.** It opens next to the cursor and targets the element under it. Any selected text is attached. Press <kbd>↵</kbd> to run, <kbd>Esc</kbd> to close (the task keeps running), or click ⌖ to pick a different element.
- **Workspace.** This is the side panel. It holds the full timeline (plan, tool calls with inputs and outputs, approvals), pause/resume/stop/retry, follow-ups, history and quick provider switching.
- **Agent cursor.** While IAW works, the page edge glows and an animated cursor shows where it clicks and types.

### Local models

- **Ollama:** `ollama serve`, then add an *Ollama* provider (`http://localhost:11434`) and click **Load** to pick a model. Use a tool-capable model (e.g. Qwen 3, Llama 3.1+). For models without native tools, set *Native tool calling* to *Off*. IAW then describes the tools in the prompt.
- **LM Studio:** start the local server, then add an *LM Studio* provider (`http://localhost:1234/v1`).
- IAW strips the `chrome-extension://` Origin header from its own requests to `localhost` endpoints. Local servers with strict CORS defaults therefore work without extra configuration.

## Develop

```powershell
npm run dev
```

```powershell
npm run check
```

```powershell
$env:IAW_BROWSER = "brave"; npm run test:e2e
```

- `npm run dev` rebuilds `dist/` on change. Reload the extension afterwards.
- `npm run check` runs the typecheck, unit tests and production build.
- `npm run test:e2e` runs the browser tests in your installed Brave. Without `IAW_BROWSER` they use Playwright's Chromium (`npx playwright install chromium`).

The browser tests load the real extension and drive it against local fixture pages. A deterministic, OpenAI-compatible mock model makes the agent's decisions, which covers the full path: hotkey → overlay → provider streaming → agent runtime → permission gate → content-script tools → verification → persisted history. Opt-in extras:

- `IAW_REAL_SITES=1`: snapshot smoke test on live websites.
- `IAW_OLLAMA_MODEL=qwen3:8b`: real tasks against a local Ollama model.
- `SHOTS_DIR=<dir>`: screenshots of the overlay, workspace and settings in light and dark themes.

## Documentation

- [Architecture](docs/architecture.md)
- [Architecture decisions](docs/adr/)
- [Security model](docs/security.md)
- [Roadmap & status](docs/roadmap.md)

## License

[MIT](LICENSE) © nasty.codes Software
