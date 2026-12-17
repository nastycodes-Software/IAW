# User guide

## Install

1. Build the extension with `npm i` followed by `npm run build`. See [Development](../development/development.md).
2. Open `brave://extensions` (or `chrome://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the `dist/` folder.
4. The settings page opens. Add a provider under **AI providers**. See [Providers](providers.md).

## Invoking IAW

| Shortcut | Action | Scope |
| --- | --- | --- |
| <kbd>Alt</kbd>+<kbd>I</kbd> | Open the command bar at the cursor | In-page; can be changed in *Shortcuts & cursor* |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd> | Same, as a browser command | Global; change at `brave://extensions/shortcuts` |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> | Open the workspace side panel | Global |
| Toolbar icon | Open the workspace | — |

IAW does not run on browser-internal pages (`brave://`, the Web Store, PDF viewers), or on sites listed under *Privacy & context → Disabled sites*.

## The command bar

The command bar opens next to the cursor and captures context:

- **Target:** the element under the cursor, shown as a chip. Click ⌖ to pick a different element, or remove the chip.
- **Selection:** text you had selected is attached.
- **Files:** click the paperclip to attach files for the task (see [Uploading files](#uploading-files)).
- **Quick actions:** context-aware shortcuts — *Explain*, *Summarize*, *Translate*, *Improve* for a selection; *Summarize page*, *Find on page*, *What can I do here?* for the page; *Explain this*, *Use this* for a target element.

Press <kbd>↵</kbd> to run. Press <kbd>Esc</kbd> to close the bar; a running task keeps running. Drag the bar by its handle if it covers something.

While a task runs, the bar turns into a compact task card: the current step, its progress and any approval request. The page edge glows, and an animated agent cursor shows where IAW clicks and types. You can turn the cursor off.

## The workspace

The side panel shows the task for the current tab:

- **Timeline:** streamed answers, the plan, and every tool call. Expand a call to see its input and output.
- **Controls:** pause, resume, stop and retry. Retry continues from the stored conversation.
- **Follow-ups:** ask more questions in the same session; the context is kept.
- **History:** earlier sessions, stored locally. Open one to read it or continue it.
- **Provider switcher:** change the provider or model for the next run.

### Uploading files

IAW can upload files to a page, for example a CV to an application form, but only files you attach yourself. Click the paperclip next to the input field in the workspace or the command bar, or drop files on the input field in the workspace. The files appear as chips; remove one with ×. When you send the message, IAW tells the AI their names, types and sizes, never their contents. The AI can then put them into a file field, drop them on an upload area, paste them into a text field, or click an upload button: if the page then asks for a file, it gets yours and no file dialog opens. While files are still being read in, sending waits.

- Every upload asks for approval (category *Sending messages*), unless you turned that category off, work autonomously, or chose *Always allow* for the site.
- IAW never opens a file dialog itself, and it cannot read files from your computer that you did not attach.
- Attachments are limited to 25 MB per task. They are kept in memory for the task and are not stored in the history. If the browser stops IAW's background in the meantime, attach them again.

### Tasks in several tabs

To compare or collect across pages, IAW can open more tabs for a task. They open in the background, next to your tab, in a tab group named after the task, so you can keep working. The side panel of each of these tabs shows the same task. Closing one of them just removes it from the task; closing the tab where the task started stops the task.

## Approvals

Some actions have consequences. IAW pauses before such an action and shows what it wants to do and why, for example *Click button "Create account"* with the reason *Submitting forms*. Choose **Approve** or **Decline**. When you decline, the agent is told and continues without that action.

Pages sometimes ask with the browser's own dialogs (*Are you sure?*). While IAW acts, these do not pop up: IAW dismisses messages and answers *Cancel* to questions, and the agent sees what the page asked. If the task needs a *Yes*, the agent repeats the action and answers *OK*; that asks for your approval, and the dialog's question is part of the reasons. This holds as long as a task works on the page, also between its steps. Once the task stops, the page's dialogs open as usual.

| Autonomy (*Agent & safety*) | Behaviour |
| --- | --- |
| Confirm every action | Every click, keystroke and navigation needs approval. |
| Confirm consequential actions (default) | Only the risk categories you have enabled need approval. |
| Autonomous | Acts without asking, **except** for purchases, payments and credentials, which always need approval. |

The risk categories are: submitting forms, sending messages, purchases, payments, deleting data, account changes, credentials, and leaving the site with data. Purchases, payments and credentials are locked on.

**Always allow on a site.** For routines you trust, choose **Always allow on *site*** instead of *Approve*. IAW then stops asking for that kind of action on that site, for example for submitting forms on `intranet.example.com`. Each kind is remembered separately, so allowing form submissions does not allow deleting data. Purchases, payments and credentials always ask. A step allowed by a rule shows a note when you expand it in the timeline.

**Settings → Approvals** lists the sites and kinds you allowed. Remove one kind (×) or a whole site. Below the list, the audit log shows each decision: what you approved or declined, what a rule allowed, what was blocked, and consequential actions that needed no approval. The log is kept as long as the task history. How IAW classifies actions is described in the [Security model](../architecture/security.md#permission-policy).

## Settings

| Section | Contents |
| --- | --- |
| AI providers | Add, test and select providers and models |
| Agent & safety | Autonomy, risk categories, step and time limits, custom instructions, screenshots, trusted input |
| Approvals | Sites with “Always allow”, audit log of permission decisions |
| Shortcuts & cursor | In-page shortcut, where the bar opens, target highlight, agent cursor |
| Privacy & context | What context is sent to the model (page, selection, target), form-value redaction, disabled sites |
| Appearance | Language, theme (system, light or dark), accent colour, reduced motion |
| History & data | Retention and session limit, clearing history, backup (export and import) |

### Language

IAW's interface is available in English, German, French and Spanish. *Appearance → Language* is *Automatic* by default, which follows the browser's language (English for any other language). The change applies at once to the settings, the workspace and the command bar on open pages. The language of the interface does not limit tasks: you can write to the AI in any language, and it answers in the language you use or the one your custom instructions ask for. Page text quoted in the timeline stays as it is.

### Backup and transcripts

Under *History & data → Backup*:

| Item | Export | Import |
| --- | --- | --- |
| Settings | A JSON file with providers, safety, approvals, shortcuts and appearance. **API keys are never included.** | Replaces all settings after a summary (autonomy, categories without approval, sites with “Always allow”). Keys still stored in this browser stay attached to their providers; add missing ones under *AI providers*. |
| Task history | A JSON file with all stored tasks and their timelines, including page text quoted in tool results. | Adds the tasks that are not already present. Tasks older than the retention are skipped. Imported tasks can be read but not continued. |

To save one task as a readable Markdown transcript, open it in the workspace and choose **Export transcript** (download icon) in the header.

### Trusted input

A few sites ignore simulated clicks and typing. Turn on **Agent & safety → Input → Trusted input** to have IAW act through the browser's debugger instead. The browser asks for the permission when you turn it on. While IAW acts, it shows a bar saying that IAW is debugging the browser. Closing that bar, or having DevTools open on the tab, makes IAW fall back to simulated input. Turning the setting off gives the permission back.

With trusted input on, IAW can also take screenshots of a task's background tabs, without switching to them. Without it, screenshots work only for the tab you are looking at.

All data stays in your browser profile. API keys are stored separately from other settings and are never readable by web pages.
