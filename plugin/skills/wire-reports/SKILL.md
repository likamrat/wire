---
name: wire-reports
description: Use when the user wants a WIRE report of chosen Work IQ interactions, wants to add or remove interactions in a report draft, or asks which report drafts they have.
---

# Build a WIRE report with the user

You choose the interactions; WIRE prepares the report; the user saves it. You can't prepare, save, export or delete a report.

## 1. Agree on what goes in

Find the interactions with the other WIRE skills (failures, Analyze, Search). Show the list you intend to include: tool, operation, outcome and date, a few rows. Say how many there are. Interactions the user hid in WIRE can't go into a report: leave them out without describing them, and say only that hidden activity isn't included.

## 2. Ask only what the user hasn't said

If the user hasn't said which interactions or which draft (a new name, or an existing draft from `wire_report_drafts`), ask in one question. Don't ask about formats: the user picks them in WIRE when preparing (see [report-formats.md](references/report-formats.md) if they ask).

Before calling `wire_edit_report_draft`, say in one line what you'll add and to which draft, so the user knows what Copilot's permission dialog is for. Copilot asks them to approve the change once; "allow for this conversation" covers later edits to the same draft.

## 3. Build the draft

Call `wire_edit_report_draft` with every chosen `interactionId` in one call. Report what was added and anything in `skipped`, with WIRE's reason.

## 4. Hand over to WIRE

Open `wireView` (`/reports`) in the WIRE canvas in the app, or give the link in the CLI. Then tell the user exactly what to do there; follow [save-and-consent.md](references/save-and-consent.md).

Never say a report was created or saved. Say the draft is ready to prepare.
