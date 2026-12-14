# ADR 0004 – Semantic DOM observations first, screenshots optional

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

The agent needs to perceive pages. Screenshots work for any page but need vision models, cost many tokens, and give no handle for acting precisely. Raw HTML is huge and noisy.

## Decision

The primary observation is a compact, accessibility-style outline: roles, names, states, and refs for interactive elements. The budget is 14,000 characters, with a viewport-focused fallback ([DOM layer](../architecture/dom-layer.md)). `find` and `read_text` give cheaper, targeted access. Screenshots are offered only to vision-capable models, and only when the user allows them.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Screenshot-first (pixel coordinates) | Needs vision models; brittle coordinates; expensive |
| Raw or cleaned HTML | Too large; dominated by markup noise |
| CDP accessibility tree | Requires the `debugger` permission and its infobar |

## Consequences

- Works with small, text-only local models. Observations typically cost 2–14k characters.
- Visual-only content (canvas, charts, images) needs a vision model.
- Actions target refs, not coordinates, which makes them verifiable.
