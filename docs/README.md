# IAW Documentation

IAW (Interactive AI Worker) is a Manifest V3 extension for Brave and Chromium. It runs an AI agent that operates the current web page for you.

## Contents

### Guides: using IAW

| Document | What's in it |
| --- | --- |
| [User guide](guide/user-guide.md) | Invoking IAW, the command bar, the workspace, approvals, settings |
| [Providers](guide/providers.md) | Setting up Anthropic, OpenAI, Ollama, LM Studio and custom endpoints, plus troubleshooting |

### Architecture: how it works

| Document | What's in it |
| --- | --- |
| [Overview](architecture/overview.md) | Components, module boundaries, message flow, extension lifecycle |
| [Agent runtime](architecture/agent-runtime.md) | The observe → reason → act → verify loop, tools, context management, limits |
| [DOM layer](architecture/dom-layer.md) | Semantic snapshots, element references, actions, effect verification |
| [Security model](architecture/security.md) | Threat model, permission policy, prompt-injection defenses, browser permissions |

### Development: working on IAW

| Document | What's in it |
| --- | --- |
| [Development](development/development.md) | Setup, build outputs, project layout, conventions |
| [Testing](development/testing.md) | Test layers, the mock model, browser tests, live tests |

### Project

| Document | What's in it |
| --- | --- |
| [Architecture decision records](adr/README.md) | Why IAW is built the way it is |
| [Roadmap & status](roadmap.md) | What's verified, what isn't, what's next |

## Conventions

- Documentation is in English and lives next to the code. A change in behaviour updates its document in the same commit.
- Statements about status are evidence-based. A capability counts as *verified* only when a named test exercises it.
- Each significant, hard-to-reverse decision gets an ADR. See the [ADR template](adr/template.md).
- Diagrams: Mermaid for sequence, state and dependency diagrams, which GitHub renders natively. Hand-drawn SVG in [`assets/`](assets/) for layouts that Mermaid cannot place cleanly. SVGs use the shared palette: indigo for core, orange for decisions and the page, green for trusted parts and outcomes, red for untrusted parts and approvals.
