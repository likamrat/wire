---
name: wire-reports
description: WIRE Reports. Load whenever the user asks for an issue for the Work IQ product team, an engineering report in the chat of Work IQ activity or failures for bugs, tickets or evals, or a WIRE report draft of chosen interactions (adding or removing interactions in a draft, or which drafts they have). For generalized Work IQ eval cases, use wire-evals instead.
---

# WIRE Reports

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

For advice about saving, privacy or a missing confirmation, use the `save-and-consent` reference (`wire_reference`) only. No draft, activity or file access. For an uncertain save, give its recovery paragraph intact, without the normal Save steps. For privacy, explain what stays, where to inspect it and the limits of masking.

**Reports with numbers:** Load `wire-visualize` in the same step as this skill, before the first WIRE call: it says how this answer's numbers and chart are shown.

If the intent is unclear, ask which the user wants:

- **A WIRE draft** (1–4) keeps references to chosen interactions. WIRE prepares the preview; only the user saves the report. You can't prepare, save, export or delete reports.
- **An issue for the Work IQ product team:** one `wire_get_interaction` per request, `about: ["issue"]` or `["issueJson"]`. Section 5 doesn't apply.
- **An engineering report** (5) gives findings in chat for bugs, tickets or evals.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Agree on what goes in

Use the interactions already found in the conversation, or find them with one call through the matching skill (`wire-diagnostic`, `wire-analyze`, `wire-search`). Show the list you intend to include: tool, operation, outcome and date, a few rows. Say how many there are.

## 2. Ask only what the user hasn't said

If the user hasn't said which interactions or which draft (a new name, or an existing draft from `wire_report_drafts`), ask in one question. Don't ask about formats: the user picks them in WIRE when preparing (see the `report-formats` reference (`wire_reference`) if they ask).

Before `wire_edit_report_draft`, name the draft and what you'll add or remove in one line. Copilot asks for approval; "allow for this conversation" covers later edits to that draft.

## 3. Build the draft

Pass all chosen `interactionId` values in one `wire_edit_report_draft` call. Report confirmed changes and each `skipped` reason. If unconfirmed, don't repeat the edit. Have the user check the draft in Reports before another change.

## 4. Hand over to WIRE

Open `wireView` (`/reports`) in the WIRE canvas in the app, or give the link in the CLI. Then tell the user exactly what to do there; follow the `save-and-consent` reference (`wire_reference`).

Say the confirmed draft is ready to prepare, not that a report was created or saved.

## 5. Engineering report in the chat

Follow the `engineering-report` reference (`wire_reference`): summary and requested breakdown with its chart first, one section per finding, then one final `wire.engineering-report` JSON block. Reuse this chat's WIRE results; add only necessary calls. Use each `request` line as given, including its excerpt. Ask before including fuller prompt text. Disclose once that this is chat only and nothing was saved in WIRE. For a frozen report, offer a draft before the JSON. An offer stating both facts is the disclosure.

**Hidden activity:** an interaction the user hid can't go into a draft; WIRE skips it with reason `hidden`. When a result carries `hidden`, draft counts cover visible members only. Say some activity is hidden, without describing it or saying how much, and never suggest restoring it.
