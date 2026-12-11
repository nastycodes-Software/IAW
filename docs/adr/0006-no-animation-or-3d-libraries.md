# ADR 0006 – No GSAP / Three.js / Trystero

**Status:** accepted

**Decision.** Every animation (panel entrance, agent cursor movement, shimmer, progress) is a CSS transition or keyframe. All of them honour reduced motion. No product requirement needs 3D or peer-to-peer networking.

**Consequences.** Smaller bundles and fewer dependencies. Revisit if animation choreography outgrows CSS.
