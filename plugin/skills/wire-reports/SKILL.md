---
name: wire-reports
description: WIRE Reports. Use when the user wants a WIRE report of chosen Work IQ interactions, wants to add or remove interactions in a report draft, or asks which report drafts they have.
---

# WIRE Reports

Report drafts, as WIRE's Reports page keeps them. You choose the interactions; WIRE prepares the report; the user saves it. You can't prepare, save, export or delete a report.

## 1. Agree on what goes in

Use the interactions already found in the conversation, or find them with one call through the matching skill (`wire-diagnostic`, `wire-analyze`, `wire-search`). Show the list you intend to include: tool, operation, outcome and date, a few rows. Say how many there are.

## 2. Ask only what the user hasn't said

If the user hasn't said which interactions or which draft (a new name, or an existing draft from `wire_report_drafts`), ask in one question. Don't ask about formats: the user picks them in WIRE when preparing (see [report-formats.md](references/report-formats.md) if they ask).

Before calling `wire_edit_report_draft`, say in one line what you'll add and to which draft, so the user knows what Copilot's permission dialog is for. Copilot asks them to approve the change once; "allow for this conversation" covers later edits to the same draft.

## 3. Build the draft

Call `wire_edit_report_draft` with every chosen `interactionId` in one call. Report what was added and anything in `skipped`, with WIRE's reason.

## 4. Hand over to WIRE

Open `wireView` (`/reports`) in the WIRE canvas in the app, or give the link in the CLI. Then tell the user exactly what to do there; follow [save-and-consent.md](references/save-and-consent.md).

Never say a report was created or saved. Say the draft is ready to prepare.

**Hidden activity:** an interaction the user hid can't go into a draft; WIRE skips it with reason `hidden`. When a result carries `hidden`, draft counts cover visible members only. Say some activity is hidden, without describing it or saying how much, and never suggest restoring it.

**Answer patterns:** follow [answer-patterns.md](../wire-visualize/references/answer-patterns.md) for WIRE's `responseType`, how it read the question, asking "what did you mean?" and suggested next prompts.
