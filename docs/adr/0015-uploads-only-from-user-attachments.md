# ADR 0015 – Upload only files the user attached to the task

> **Status:** Accepted · **Date:** 2026-12-17

## Context

Many forms need a file: a CV, an invoice, a photo. The agent could not fill them, because a file input opens the operating system's file dialog. Neither synthetic events nor the debugger can answer that dialog, and an agent that could choose files from the disk would let a page or a prompt injection pull arbitrary local files.

## Decision

- **The user chooses the files.** The workspace and the command bar have a paperclip button (and the workspace accepts dropped files). The chosen files are sent with the message to the background and kept in the task's memory (`LiveSession.files`), at most 25 MB per task. Names are made unique within the task.
- **The model sees metadata only.** The user turn lists name, type and size. The bytes never go to the model.
- **One tool, `upload_file(ref, files)`.** It names attached files. The background attaches their bytes to the page request; unknown names are an error. In the page, the content script builds `File` objects and either sets them on a file input (`input.files` from a `DataTransfer`, then `input` and `change` events) or, for an area that asks for dropped files, dispatches `dragenter`, `dragover` and `drop` with the files. The file input is found from the target: the input itself, a label's control, a single input inside the target or a near ancestor, or the page's only file input when the target says it uploads.
- **Uploading is sending.** The policy classifies every `upload_file` as `send`, whatever the target says, so it asks by default and can be remembered per site like other sending.
- **No file dialogs.** Clicking a file input or its label is refused with a hint to use `upload_file`.
- **Not persisted.** Attachments are not stored in history, exports or `chrome.storage`. After a service-worker restart the agent is told to ask the user to attach them again.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Answer the file dialog through `chrome.debugger` (`Page.setInterceptFileChooserDialog`, `DOM.setFileInputFiles`) | Needs the debugger permission for every upload and a path on disk, so the agent would choose local files |
| Let the model pick files from the downloads folder or a fixed directory | A prompt injection could exfiltrate any file there |
| Send file contents to the model so it can decide | Costs tokens, and sends private documents to the provider without need |
| Store attachments in IndexedDB so they survive restarts | Keeps private files on disk after the task, longer than the user expects |

## Consequences

- Upload forms that use file inputs or standard drop zones work. *Update 2026-12-17:* so do file inputs a page creates on click, `showOpenFilePicker()` and paste handlers. A page-world shim (`background/filePicker.ts`) hands the attached files to the picker the page opens during the upload's click, for a few seconds only; without that offer the page's picker works as usual.
- A page can receive only the files the user attached to that task, and only after approval (by default).
- Long-idle tasks may lose their attachments; the user attaches them again.
