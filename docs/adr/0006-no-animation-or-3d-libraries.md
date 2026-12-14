# ADR 0006 – CSS-only motion; no GSAP, Three.js or Trystero

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

The product needs polished motion: panel entrance, the agent cursor, progress and shimmer. The project brief mentions GSAP, Three.js and Trystero as optional.

## Decision

We implement every animation with CSS transitions and keyframes, driven by design tokens and switched off by reduced motion. No feature needs 3D rendering or peer-to-peer networking.

## Alternatives considered

| Option | Why not |
| --- | --- |
| GSAP | Adds about 70 kB to the overlay for effects CSS already covers |
| Three.js | No 3D use case |
| Trystero | No peer-to-peer use case; it would add network surface |

## Consequences

- Smaller bundles and fewer dependencies.
- Revisit if motion choreography outgrows CSS, for example for sequenced timelines.
