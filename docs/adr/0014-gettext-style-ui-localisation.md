# ADR 0014 – Localise the interface with English source strings as keys

> **Status:** Accepted · **Date:** 2026-12-17

## Context

The interface was English only. German is the first additional language. The extension has about 500 user-facing strings across five contexts: service worker, content script, overlay, workspace and options. Some are built in the service worker and shown elsewhere, such as tool titles, summaries, error messages and policy reasons. Text sent to the model, such as tool descriptions, the system prompt and page observations, must stay stable for prompt caching ([ADR 0012](0012-cache-friendly-context-and-token-budgets.md)), and must not change with the user's language.

## Decision

- **Keys are the English text** (gettext style): `t('Approve')`, `t('Opened {host}', { host })`, `tn(n, '{n} tab', '{n} tabs')`. A missing translation falls back to readable English, and the code stays readable without a key file. Dictionaries are plain TypeScript objects per language (`src/shared/locales/de.ts`), bundled into every context. That costs about 35 KB unminified and needs no loading or messaging.
- **Constants** defined at module load, such as risk category labels, quick actions and provider descriptions, are marked with `msg()` and translated with `t()` where they are shown. A string is therefore translated in the locale that is current when it is rendered.
- **Locale.** `appearance.language` is `auto`, `en` or `de`. `auto` follows `chrome.i18n.getUILanguage()`. Every context calls `setLocale` when settings load or change, so a switch applies at once. Strings that the service worker builds into a task's timeline, such as tool titles and summaries, keep the language they were created in.
- **The model never sees localised text.** Tool definitions, the system prompt, observations and tool results the model reads are not wrapped in `t()`. Only the display copies (titles, summaries, notices) are.
- **Numbers** in placeholders are formatted per locale. Element descriptions such as `button "Save"` get their role word translated (`localizeTarget`); the quoted page text is not.
- **Manifest texts** (name, description, command names) use Chrome's `_locales` with `default_locale: en`, because the manifest cannot run code.
- **Completeness is a test.** `tests/unit/i18n.test.ts` scans the sources for `t` / `tr` / `msg` / `tn` literals and fails if one has no German entry or different placeholders, or if the dictionary has keys no code uses.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `chrome.i18n.getMessage` for everything | Follows only the browser language, with no in-app choice. It needs symbolic keys, `$1`-style placeholders and a JSON file per string, and it is not available in unit tests |
| Symbolic keys (`approval.approve`) | Code becomes harder to read, and a missing key shows the key instead of English |
| An i18n library (i18next, FormatJS) | Adds dependencies and bundle size to the content script for features we do not need yet |
| Localise prompts and tool descriptions too | Breaks prompt caching when the language changes, and models work best with the English tool contract |

## Consequences

- Adding a language means one dictionary file, entries in `LOCALES`, `LOCALE_NAMES` and `LOCALE_TAGS`, and a `_locales` folder; the completeness test covers every language in `LOCALES`. *Update 2026-12-17:* French and Spanish were added this way.
- Every new user-facing string needs a German entry in the same commit, or `npm run check` fails.
- `tn` picks the form with `Intl.PluralRules`, so French uses the singular for 0 too. Languages with more than two forms (one/other) would need more arguments.
