# ADR 0013 – Remember approvals per site and category, and log every permission decision

> **Status:** Accepted · **Date:** 2026-12-17

## Context

Routine tasks on a trusted site ask for the same approval every time, for example submitting the same form on an internal tool. Users then either click *Approve* without reading, or switch to *Autonomous*, which drops approvals everywhere. Users also had no record of what IAW was allowed to do, and by whom.

## Decision

**Remembered approvals.** The approval card offers *Always allow on {host}* next to *Approve* and *Decline*. Choosing it approves the action and stores one rule per risk category of the action for that host (`agent.siteApprovals` in settings):

- The key is the page's hostname without `www.`. Subdomains are separate sites, and the scheme and port are ignored.
- The scope is the risk categories of the approved action (`submit`, `send`, `delete`, `account`, `external_navigation`), or `action` for actions without a category, which are only asked under *Confirm every action*. The next action on that host runs without asking only if rules cover **all** of its categories.
- It is never offered or applied for critical actions: purchases, payments, credentials. The policy's critical rule stays absolute. Settings normalization drops such rules even if they are written into storage directly.
- The host comes from the page URL that the preflight reports for the target frame, not from the model's arguments.
- Rules are listed and revocable under *Settings → Approvals*.

**Audit log.** Each permission decision for a consequential action is written to an `audit` store in the extension's IndexedDB:

| Decision | When |
| --- | --- |
| approved / declined | The user answered an approval card (with a note when *Always allow* was chosen) |
| remembered | A rule allowed the action without asking |
| allowed | The action had risk categories but needed no approval (category off, or *Autonomous*) |
| blocked | The policy refused the action |

Each entry records time, task, host, tool, action title and categories. It is pruned with the history retention. *Settings → Approvals* shows the newest entries.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Remember per registrable domain | A rule for `mail.example.com` would also cover `evil-upload.example.com` on shared hosting domains |
| Remember per exact URL or form | Breaks on query strings and IDs; users would answer again and again |
| Remember any approval for the host, regardless of category | Approving a newsletter signup would also allow deleting data |
| Allow remembering critical actions | One click would turn a purchase approval into a standing authorization |
| Store the audit log in chrome.storage | Size limits; content scripts can read chrome.storage.local, but not the extension's IndexedDB |

## Consequences

- Trusted routines ask once per kind of action on each site.
- A compromised page on an approved host can trigger the approved categories without a prompt. The categories bound this, and critical actions still ask. The audit log shows what happened.
- Action titles in the log contain page-derived text. They are rendered as text, never as HTML.
