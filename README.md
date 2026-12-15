<div align="center">

# IAW

**An AI agent for your browser cursor.**

Point, ask, done. IAW reads the page, clicks, types and navigates for you, and checks every step.

`Manifest V3` · `Brave / Chromium` · `TypeScript` · `React` · `No backend`

</div>

---

## ✦ Highlights

- **Cursor-native:** <kbd>Alt</kbd>+<kbd>I</kbd> opens a command bar right where you're pointing.
- **Agent workspace:** a side panel with a live plan, every tool call, and pause / stop / retry.
- **Safe by design:** sends, purchases and deletions wait for your approval. Page content is treated as untrusted.
- **Any model:** Anthropic, OpenAI, Ollama, LM Studio and any OpenAI-compatible endpoint.
- **Private:** requests go straight from your browser to your provider. Keys never reach web pages.

## ⚡ Quick start

```powershell
npm i; npm run build
```

1. Open `brave://extensions`, turn on **Developer mode**, then click **Load unpacked** and pick `dist/`.
2. Add a provider and click **Save & test connection**.
3. Press <kbd>Alt</kbd>+<kbd>I</kbd> on any page.

> **Local AI:** `ollama pull qwen3:8b`, then add the *Ollama* provider.

## ⌨ Shortcuts

| Shortcut | Action |
|---|---|
| <kbd>Alt</kbd>+<kbd>I</kbd> | Invoke at the cursor |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> | Open the workspace |
| <kbd>Esc</kbd> | Close (the task keeps running) |

## 🛠 Develop

```powershell
npm run dev        # watch build
npm run check      # types · unit tests · build
npm run test:e2e   # real-browser tests (IAW_BROWSER=brave)
```

## 📚 Docs

[User guide](docs/guide/user-guide.md) · [Providers](docs/guide/providers.md) · [Architecture](docs/architecture/overview.md) · [Security](docs/architecture/security.md) · [Testing](docs/development/testing.md) · [Roadmap](docs/roadmap.md) · [All docs →](docs/README.md)

## License

[MIT](LICENSE) © nasty.codes Software
