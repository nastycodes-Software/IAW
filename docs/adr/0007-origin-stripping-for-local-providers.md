# ADR 0007 – Strip the Origin header for local providers

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

Requests from the extension carry `Origin: chrome-extension://<id>`. Local model servers often reject unknown origins, so users would have to configure CORS (`OLLAMA_ORIGINS` and similar) before anything works.

## Decision

For each configured provider on a loopback host (`localhost`, `*.localhost`, `127.0.0.1`, `[::1]`), the background installs a session-scoped `declarativeNetRequest` rule. The rule removes the `Origin` header, and only for requests initiated by IAW (`initiatorDomains` = the extension id).

## Alternatives considered

| Option | Why not |
| --- | --- |
| Document the CORS setup | High friction; the most common setup failure |
| Proxy through a native host | Needs a native install, contradicting *no mandatory backend* |
| Strip for all hosts | Unnecessarily broad; cloud APIs accept the extension origin |

## Consequences

- Ollama and LM Studio work out of the box. Covered by `agent.spec.ts` and `live-ollama.spec.ts`.
- Other pages and extensions are unaffected.
- Only hosts of configured providers are covered. LAN servers (e.g. `192.168.x.x`) still need their own CORS configuration.
