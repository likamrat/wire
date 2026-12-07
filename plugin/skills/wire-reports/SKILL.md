---
name: wire-reports
description: WIRE Reports. Load whenever the user asks for a report of Work IQ activity, including a report of failures or problems that another agent or a person could use to file bugs, open tickets or improve Work IQ evals (a structured report in the chat), or a WIRE report draft of chosen interactions (adding or removing interactions in a draft, or which drafts they have). For generalized Work IQ eval cases, use wire-evals instead.
---

# WIRE Reports

Two kinds of report:

- **A WIRE report** (sections 1–4): a draft in WIRE's Reports page. You choose the interactions; WIRE prepares the report; the user saves it. You can't prepare, save, export or delete a report.
- **An engineering report in the chat** (section 5): findings written for another agent or a person to act on, such as filing a bug, opening a ticket or adding a Work IQ eval. Use it when the user asks for a report to act on rather than one to keep in WIRE; when it's unclear, ask which they want.

## 1. Agree on what goes in

Use the interactions already found in the conversation, or find them with one call through the matching skill (`wire-diagnostic`, `wire-analyze`, `wire-search`). Show the list you intend to include: tool, operation, outcome and date, a few rows. Say how many there are.

## 2. Ask only what the user hasn't said

If the user hasn't said which interactions or which draft (a new name, or an existing draft from `wire_report_drafts`), ask in one question. Don't ask about formats: the user picks them in WIRE when preparing (see the `report-formats` reference (`wire_reference`) if they ask).

Before calling `wire_edit_report_draft`, say in one line what you'll add and to which draft, so the user knows what Copilot's permission dialog is for. Copilot asks them to approve the change once; "allow for this conversation" covers later edits to the same draft.

## 3. Build the draft

Call `wire_edit_report_draft` with every chosen `interactionId` in one call. Report what was added and anything in `skipped`, with WIRE's reason.

## 4. Hand over to WIRE

Open `wireView` (`/reports`) in the WIRE canvas in the app, or give the link in the CLI. Then tell the user exactly what to do there; follow the `save-and-consent` reference (`wire_reference`).

Never say a report was created or saved. Say the draft is ready to prepare.

## 5. Engineering report in the chat

Follow the `engineering-report` reference (`wire_reference`): a short summary, one section per finding, then one `json` block in the `wire.engineering-report` schema as the report's last part. Build it from WIRE results already in the conversation, adding only the calls the findings need (usually `wire_find_failures` for the period). Ask before including any prompt text. Say plainly that it lives in the chat and nothing was saved in WIRE; for a frozen report the user can save, offer a WIRE draft.

**Hidden activity:** an interaction the user hid can't go into a draft; WIRE skips it with reason `hidden`. When a result carries `hidden`, draft counts cover visible members only. Say some activity is hidden, without describing it or saying how much, and never suggest restoring it.

**Every answer** follows the WIRE agent's rules and the result's own `reading`, `present`, `say` and `chart`; wording in the `answer-patterns` reference (`wire_reference`). Call WIRE's tools without announcing them or narrating each step, then reply once with the whole answer. In autopilot that reply is an ordinary message posted before `task_complete`, which then gets one sentence, the main finding; an answer written only into `task_complete` isn't a reply. The reply holds every part the result hands you (its blocks pasted as written, links, next step), however long; no word limit or brevity habit applies. Answer in the reply itself, never through an app tool that publishes or shares messages.
