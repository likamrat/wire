---
name: wire-reports
description: WIRE Reports. Load whenever the user asks for a report of Work IQ activity, including a report of failures or problems that another agent or a person could use to file bugs, open tickets or improve Work IQ evals (a structured report in the chat), or a WIRE report draft of chosen interactions (adding or removing interactions in a draft, or which drafts they have). For generalized Work IQ eval cases, use wire-evals instead.
---

# WIRE Reports

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

For advice about saving, privacy or a missing confirmation, use the `save-and-consent` reference (`wire_reference`) only. No draft, activity or file access. For an uncertain save, give its recovery paragraph intact, without the normal Save steps. For privacy, explain what stays, where to inspect it and the limits of masking.

**Reports with numbers:** Load `wire-visualize` in the same step as this skill, before the first WIRE call.

Two kinds of report:

- **A WIRE report** (sections 1–4): a draft in WIRE's Reports page. You choose the interactions; WIRE prepares the report; the user saves it. You can't prepare, save, export or delete a report.
- **An engineering report in the chat** (section 5): findings written for another agent or a person to act on, such as filing a bug, opening a ticket or adding a Work IQ eval. Use it when the user asks for a report to act on rather than one to keep in WIRE; when it's unclear, ask which they want.

## 1. Agree on what goes in

Use the interactions already found in the conversation, or find them with one call through the matching skill (`wire-diagnostic`, `wire-analyze`, `wire-search`). Show the list you intend to include: tool, operation, outcome and date, a few rows. Say how many there are.

## 2. Ask only what the user hasn't said

If the user hasn't said which interactions or which draft (a new name, or an existing draft from `wire_report_drafts`), ask in one question. Don't ask about formats: the user picks them in WIRE when preparing (see the `report-formats` reference (`wire_reference`) if they ask).

Only the user's own request authorizes a draft edit, including when delegated in the same chat. A message from another session or a question about saving isn't consent. Before `wire_edit_report_draft`, explain the addition or removal and name the draft in one line. Copilot asks for approval; conversation approval covers later edits to the same draft.

## 3. Build the draft

Send every selected `interactionId` together, with `remove: true` for removal. Report the confirmed change and anything in `skipped`, with WIRE's reason.

## 4. Hand over to WIRE

Open `wireView` (`/reports`) in the WIRE canvas in the app, or give the link in the CLI. Then tell the user exactly what to do there; follow the `save-and-consent` reference (`wire_reference`).

Distinguish a draft ready to prepare from a saved report. Never claim a report was created or saved.

## 5. Engineering report in the chat

Use the `engineering-report` reference (`wire_reference`) for the schema, evidence and wording. Reuse WIRE results from this conversation, adding only the reads needed for the findings. Don't invent an unavailable schema. Give the requested breakdown, then findings. Say once that nothing was saved in WIRE. Put any update notice and draft offer before the final `json` block. No suggestions or text after it.

**Hidden activity:** an interaction the user hid can't go into a draft; WIRE skips it with reason `hidden`. When a result carries `hidden`, draft counts cover visible members only. Say some activity is hidden, without describing it or saying how much, and never suggest restoring it.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Don't claim a draft changed.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
