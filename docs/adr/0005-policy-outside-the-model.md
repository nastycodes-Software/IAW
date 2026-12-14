# ADR 0005 – Enforce the permission policy outside the model

| | |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-12-15 |

## Context

Page content can contain prompt injections, and models can misjudge consequences. Approvals that depend on the model's own judgement can be talked away.

## Decision

We classify each action deterministically, from a preflight of page facts: submit buttons, form contents, password and payment fields, multilingual keyword rules, and navigation targets. The result is a set of risk categories. A pure `decide()` function applies the user's autonomy setting. Purchases, payments and credentials always require confirmation. Signals can only raise caution.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Ask the model to request confirmation | Defeated by injection and by model error |
| A second LLM as judge | Slower, costlier, and itself injectable |
| Confirm everything | Unusable for multi-step tasks |

## Consequences

- An injection cannot disable confirmations.
- False positives cost one click. The rules are tuned for common cases, such as newsletter checkboxes and search forms.
- New action tools must provide a preflight path.
