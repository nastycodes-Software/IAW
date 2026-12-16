# ADR 0011 – Qualify refs with their tab, group a task's tabs

> **Status:** Accepted · **Date:** 2026-12-17

## Context

Comparing offers, collecting data from several pages or checking a source while filling a form needs more than one tab. Until now a task acted in a single tab. Every tab has its own content script and ref registry, so the same ref (`e12`) can exist in two tabs and mean different elements. If the model used a ref from the tab it had just left, IAW would act on the wrong element without noticing.

## Decision

A task has tabs with handles `t1`, `t2`, …. `t1` is the tab where it started. `open_tab` opens a URL in a new background tab next to the task's tabs and makes it current. `switch_tab`, `list_tabs` and `close_tab` manage the tabs. `close_tab` never closes `t1`.

Refs in additional tabs carry their tab: `t2.e5`, `t2.f3.e7`. `TabToolHost` routes every call with a ref to the tab that ref names, whatever tab is current. Tools without a ref act on the current tab. Refs in `t1` stay unprefixed, so single-tab tasks look as before.

The first additional tab creates a tab group titled `IAW · <task>`. It includes the home tab if that tab is not already in a group of the user's. The side panel of every task tab shows the task. Closing an extra tab only removes it from the task. Closing `t1` still cancels the task.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Only a current tab; unqualified refs resolve there | A ref from another tab can silently hit a different element with the same ref |
| Clear all registries on every tab switch | Forces a new observation after every switch, so comparing pages takes twice as many steps |
| One session per tab, linked | Splits the conversation and the plan; the model cannot combine results |
| Open new tabs in the foreground | Takes the user's focus away while they work in parallel |

## Consequences

- A ref can never act in another tab than the one it was observed in.
- `open_tab` is validated and classified like `navigate`, including the *leaving the site with data* check and approval under *confirm every action*.
- Screenshots need a visible tab. Background tabs cannot be captured until the user switches to them.
- At most 8 tabs per task. The tab list is kept in `chrome.storage.session`, so a retry after a service-worker restart keeps the tabs.
- The `tabGroups` permission is needed to name the group. It has no install warning.
