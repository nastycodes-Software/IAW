# Development

## Requirements

- Node.js 22 or newer (developed on Node 26)
- Brave or Chromium, for loading the extension and running browser tests

## Setup

```powershell
npm install
npm run build
```

Load `dist/` as an unpacked extension ([User guide](../guide/user-guide.md#install)).

## Scripts

| Script | What it does |
| --- | --- |
| `npm run build` | Production build into `dist/` |
| `npm run dev` | Rebuild on change. Reload the extension in `brave://extensions` afterwards |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm test` / `npm run test:watch` | Unit tests (Vitest) |
| `npm run test:e2e` | Build, then run the browser tests (Playwright) |
| `npm run check` | Typecheck, unit tests and build. Run it before every commit |

## Project layout

```
src/
  manifest.json      MV3 manifest (version stamped at build)
  background/        service worker: sessions, tab tools, commands
  agent/             agent runtime, tools, policy, injection defenses
  providers/         model clients and provider registry
  content/           content script and DOM layer
  overlay/           in-page command bar (React, shadow DOM)
  workspace/         side panel (React)
  options/           settings page (React)
  ui/                shared design system
  platform/          storage: settings, secrets, history
  shared/            contracts: settings, session, messages, tools
scripts/             build orchestration, icon rendering
tests/unit/          Vitest
tests/e2e/           Playwright, mock model server, fixture pages
docs/                this documentation
```

Module boundaries and the build outputs are described in the [Architecture overview](../architecture/overview.md).

## Conventions

**TypeScript**
- `strict` mode, no `any` outside test helpers. Types shared between contexts live in `src/shared/`.
- Data that crosses a message or storage boundary is validated, for example by `normalizeSettings`. Stored data is never trusted.
- No placeholders, no simulated success: a feature that isn't implemented isn't shown.

**UI**
- Tailwind with a **px-based** scale, because web pages control the root `font-size` and `rem` breaks in the overlay.
- Design tokens are CSS variables on `.iaw-root`, switched with `data-theme`, `data-accent` and `data-reduced-motion`.
- Every animation is CSS and honours reduced motion ([ADR 0006](../adr/0006-no-animation-or-3d-libraries.md)).
- Accessibility: real buttons, labels, `aria-*` on custom controls, visible focus, full keyboard operation.
- User-facing text is written in English and wrapped in `t('…')` (or `tn(n, one, other)` for plurals, `tr()` for React nodes in placeholders, `msg()` for constants that are translated where they are shown). The English text is the key into the dictionaries in `src/shared/locales/` (German, French, Spanish). `tests/unit/i18n.test.ts` fails if a wrapped string is missing in any of them, if placeholders differ, if a dictionary has unused keys, or if a language lacks manifest texts. To add a language: a dictionary file, an entry in `LOCALES`, `LOCALE_NAMES` and `LOCALE_TAGS` in `src/shared/i18n.ts`, and `src/_locales/<code>/messages.json`. Text sent to the model is never wrapped. Manifest texts live in `src/_locales/`. See [ADR 0014](../adr/0014-gettext-style-ui-localisation.md).

**Security**
- Never read secrets from a content-script context.
- Every new action tool needs a preflight path and policy classification ([Security](../architecture/security.md#permission-policy)).
- Page-derived strings that reach the model go through `wrapUntrusted` or `neutralize`.

**Git**
- Small, atomic commits with imperative subjects ("Add …", "Fix …").
- Behaviour changes update the docs in the same commit. Significant decisions get an [ADR](../adr/README.md).
- `npm run check` passes on every commit. Line endings are normalised to LF (`.gitattributes`).

## Debugging

| Context | How to inspect |
| --- | --- |
| Service worker | `brave://extensions` → IAW → *Inspect views: service worker* |
| Content script | Page DevTools → Console → choose the *IAW* context |
| Workspace / options | Right-click → *Inspect* |

Set the log level under *Settings → History & data*, or with `settings.logging.level`. Logs redact API keys.
