# ADR 0004 – Semantic DOM observations first, screenshots optional

**Status:** accepted

**Decision.** The primary observation is a compact accessibility-style outline: roles, accessible names, states, and refs for interactive elements and headings. It shows short text lines for prose and switches to a viewport-focused outline when the page exceeds the budget. `find` and `read_text` give targeted, cheaper access. Screenshots are offered only to vision-capable models, and only when the user allows them.

**Consequences.** It works with text-only local models and keeps the token cost low (typically 5–14k characters per observation on large sites). Visual-only content (canvas, charts) needs a vision model.
