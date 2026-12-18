---
name: wire-diagnostic
description: WIRE Diagnostic. Load first for one call against its peers or an issue, problem, error or failure, including a card in the panel or on the canvas even without saying "WIRE". Covers failures in a period and failed, slow, timed-out, refused, denied, missing or partial Work IQ or Copilot tool calls, why they happened and what to do.
---

# WIRE Diagnostic

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

Start with the requested topics in `asked` for `wire_find_failures` or `about` for `wire_get_interaction`.

Load `wire-visualize` in the same step as this skill, before the first WIRE call.

## 1. Identify the call or failures

For one call against its peers, use `wire_compare_call` with `interactionId` and the target `toolCallId`. Use all recorded activity unless scoped. For a vague recent period such as "lately", pass `days: 7` and name the previous calendar week as the alternative. Don't apply two-sided defaults or sample warnings.

Keep other calls' outcomes separate from recent examples and same-reason matches. A missing operation doesn't confirm a match. Neither a different input nor a later success explains the failure.

- For an unnamed card or problem, call `wire_current_view` first. Follow its `note`. If it offers cards, use `ask_user` with exactly those options. Read the selected `record` with `wire_get_interaction`.
- A message from WIRE's **Ask the WIRE agent** control ("Analyze all N problems on this WIRE card: …") lists every problem call on the card. Read the interaction once with `wire_get_interaction` and answer all listed calls together: what they share, what differs, which matter most. It's already open beside the chat.
- A named interaction (an `interactionId`, or a `/request?record=…` link): `wire_get_interaction`.
- For a failure list, call `wire_find_failures` once. Respect named dates, then a referenced view or retained scope. Default to 30 days for recurring failures, 7 for current ones. For vague recent periods such as "lately", start with 7 days and also name the previous calendar week. Leave widening to WIRE and name the period it used. Start with `groups`, `kinds` and each `evidenceUrl`. Use `details: true` with a tool or date only for individual facts.
- Without a card or choices, follow the note to locate it by date and time. Never ask for a link or guess.

For an overview of a card without problems use `wire-interaction`.

## 2. State WIRE's facts first

If the failure only identifies a record and the user asks for a specific fact, give that fact and the matching evidence link instead of a diagnosis. Keep a returned entry's status separate from the call's own status. A fact about another call is not evidence of what caused this one.

To place a failure within a request, use `wire_get_interaction` on that failure's interaction with `about: ["failure", "timing"]`. Give the linked prompt offsets when supplied, not the time to the final reply. For support, keep that call's recorded boundaries and time zone with its operation, error and Work IQ request ID. The local card link is for the reader.

Read the `wire-facts` reference (`wire_reference`). To identify a request, lead with its `request` line. To explain one failure, lead with the tool, operation, status, code and recorded reason once. Give any later outcome and the next step, then the supporting request and link. Preserve the request line as given: a short excerpt of the prompt, who wrote it, the model, the chat and when. Don't turn an incident into a period comparison. `failureFacts` on the interaction already holds, per failure:

- how many of the request's calls completed;
- the recorded reason: message (verbatim), code, HTTP status, MCP error;
- how the same tool did in this request;
- how often the same kind of failure recurs across retained calls, with dates;
- whether a later call to the same tool and operation in that chat completed, and how soon;
- for a call with an operation, which argument or field names only the failed calls used, compared with completed calls to that operation;
- for a timeout, how many calls of the same tool ran longer and still completed;
- where the evidence stops.

When `historyWithheld` is set, use only the request's own counts. Don't reconstruct withheld history. If visible figures differ, name both with their scopes, without recounting.

## 3. Go further only when the question needs it

Stop when WIRE's facts answer the question. For a diagnosis missing a reason or link, check the relevant detail within the lookup limit. State what remains unknown. For requested context:

- **Same operation elsewhere:** use the peer check above.
- **A cluster in time:** `wire_find_failures` with a narrow `from`/`to`.
- **The request's wording:** only when needed to understand intent and the outcome evidence isn't enough, explain why before `wire_get_prompt_text`. Copilot asks permission. Wording doesn't establish cause.

Use the `failure-reasons` reference (`wire_reference`) for what each recorded reason usually means.

## 4. Answer

For a diagnosis, give these parts. For a narrow fact, cover every matching call but omit unrelated details.

1. **What WIRE recorded:** the counted facts, with call numbers, the tool and when. Keep WIRE's time zone. `recorded` identifies the card; `asked` is the prompt time. Keep `started` and `ended` with their own call in prose and any structured output. Neither establishes the exact instant of failure. Even for a single timestamp, label the event it records. Never infer missing times from duration or a different event.
2. **What the error means:** quote the recorded message exactly, or give WIRE's wording for missing text and any specific code or status. Keep `kindTitle` as WIRE's classification, separate from the reason. Label interpretations. A matching service message or the call's own 5xx can indicate a service or server error. A delivery status doesn't identify the responder. An entry's error describes that entry alone. Neither classification nor a cluster establishes blame, an outage or a root cause. If WIRE doesn't say why, say so. Name supported alternatives without choosing between them or adding one.
3. **What to do next:** follow the recorded message's advice and conditions. For support, identify the tool, operation, call time, exact error, status, codes and Work IQ request IDs that belong to that failure. Say which requested facts are missing. Keep the WIRE link for the reader: it opens only on their computer. Never tell them to send it to support. Don't promise a retry will work; say what `laterInChat` shows about later calls, if anything.
4. **WIRE's note:** only when a failure has a `limit`, as part of its next step. No standing section on what WIRE can't tell.

A failure list gives each group as its ready `line`, whole and as written: keep the recorded error word for word, what was asked, who wrote it, the model, the chat, each call's recorded times, every Work IQ request ID and its [Open in WIRE] link together. Keep one bullet per group in the result's order, including smaller groups. A summary or chart goes above those lines, never instead of them.

Describe only recorded patterns. App notices, request size, timing and suggested remedies don't explain a failure. Use `wire-visualize` for measured breakdowns. Keep each call's `evidenceUrl`.

**Advice after a diagnosis:** Give each relevant call's operation, error, code, Work IQ request ID, link, action and conditions together. Keep Copilot's failure category and stage distinct. An ID is a reference, not a promise that support can locate the call. Retry in the original Copilot chat. Don't file anything or ask the person to report a WIRE bug.

For follow-ups, use start times for sequence, not list positions. Check the operation as well as the tool. A missing file or size doesn't explain why nothing was saved. Duration doesn't reveal a timeout setting.

**A report to act on:** when the user asks for a report of failures for filing bugs, tickets or evals, also load `wire-reports` and write it in its engineering-report format, ending with the `json` block.

**Hidden activity:** when a result carries `hidden`, its counts cover visible activity only. Say so, without saying how much or when, never describe a hidden interaction, and never suggest restoring it. `interaction_hidden` means the user hid that card: say only that it's hidden.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Don't diagnose from app notices.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
