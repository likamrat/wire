---
name: wire-evals
description: WIRE Evals. Load for how often a failed Work IQ call had a later match or completion, or what happened after a problem in a request. Also for Work IQ eval cases, eval candidates or test scenarios from recorded activity, including failures, timeouts, unanswered calls or repeated requests. Produces suggested cases in the chat, as JSON and as a Markdown file.
---

# WIRE Evals

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

Turns patterns in failed Work IQ interactions into **suggested** eval cases: generalized scenarios another eval system can run, never the user's own prompts. WIRE counts; you generalize.

Load `wire-visualize` in the same step as this skill, before the first WIRE call.

## 1. Find the patterns

Call `wire_eval_patterns` once for the requested or retained period. For vague recent wording use 7 days and name the previous calendar week as the alternative. Default to 30 days only without a scope. Use `kind` for the outcome. In `asked`, `calls` asks for records and `rates` asks for shares. Include `retry` only for questions about a later attempt.

| What the user may call it | Where it is in the result |
|---|---|
| Failed tool calls with a recorded error | `byKind` entries and `patterns`, with WIRE's `kind` and the `recorded` error |
| Timeouts, including replies too long or slow for the MCP connection (for example MCP error 1004 "Work IQ took too long to respond", or -32001) | kind `timeout` (and `unavailable` when the connector proxy was unavailable), with `mcpErrors` |
| Empty reads, calls with no result recorded, or both | `kind`: `completed-empty`, `no-result`, or `empty-or-missing` respectively. `asked: ["calls"]` requests records, not a failure filter. |
| Partial results or connection failures without a response | `partial` and `transport` count as incomplete. A recorded "Not delivered" error (`delivery`) counts as a failure. |
| What happened after each failed call | `afterFailedCalls` counts later matches and later completions against all failed calls. The first match's completion rate uses only known first outcomes. Keep it in words. |
| Later messages or activity per request | `afterProblems` counts requests. When operation names are missing, `confirmedAfter` gives confirmed matches only, not an exact rate. Give `repeatLimit` once. If the chart subtitle or opening already says it, don't add it again. Never use a group's history to assign a later outcome to each failed call. |
| Calls that completed but whose answer looked empty or wrong | kinds `recorded-empty`, `explicit-null` and `zero-results` for empty reads. WIRE can't judge whether an answer was wrong. |

A later match uses the same tool and operation in the same chat, in the period, or after it through `readThrough` when supplied. Keep that distinction. Other actions can intervene. Completion proves neither retry intent nor success for an item.

For frequency alone, post the dated finding, separate outcomes, gaps, supplied chart and link to the underlying failures. Don't add cases or individual diagnoses. Only for a question about when or how long after, pass `repeatTimes: true`. Preserve each call's line, repeat time and outcome.

For requested failure details keep the operation, recorded reason, status, codes, Work IQ request IDs and links. If the user also asks for frequency, put figures first.

For one incident, give the operation and error first, then what happened later in that chat. Say whether the first match completed, failed or has an unknown outcome. A subsequent completion is a separate fact. Keep the step, request and link. Don't turn one observation into percentages unless the user asks for a measure or chart.

For cases, call the tools silently. Pass `details` with the ids of the patterns you'll build cases from (up to 5) for their times, durations, every recorded error, what happened afterwards and evidence links. When `morePatterns` is present, `kind` or `tool` lists the rest; pattern ids stay the same. Don't use other tools' counts for the same calls.

## 2. Pick the candidates

In each pattern, `promptAuthors` counts distinct requests. Several calls can belong to one request. Keep its author unknown when the records disagree.

Count the unit the user asked about. A request with several failed calls is one request but several failures. If both units are mentioned and it's unclear which to count, clarify before reporting a rate.

Keep the period and filters when the user asks for cases from those results. Change them only when asked. `classes` counts only the selected kinds. A zero outside that filter tells you nothing about other kinds. Distinguish an empty read from a missing result, including when both counts are zero. Keep the dates and any other reading in the opening.

For a shortlist with later activity or overlap, rank all candidates first. Use `asked: []` in both reads, then use each case's `afterward` and the selected cases' chart. A new request is not a follow-up within the original request. Count both outcomes together only when the same interaction has a confirmed human follow-up and a later matching completion. Do not use `followUp` or `retry` merely to compare outcomes.

Keep "not confirmed" in summaries and tables. It doesn't mean you never wrote again or a call never completed. With the operation unknown, later use of the same tool neither confirms nor rules out a repeat. Completion doesn't prove the original request was resolved.

When the person restricts the cases to follow-ups, use `asked: ["followUp"]`. Only confirmed human messages in the same request after the problem count. A whole pattern qualifies only if every request in it meets that condition. When none qualify, give the matching evidence and stop: no unrelated cases, JSON or save offer.

Use WIRE's strongest patterns (`strength` and `why`) and give `ranking` intact without extra selection commentary. Prefer recurring or blocking problems and confirmed follow-ups. A lone unexplained call is weak. For questions about asking again, use the case's `afterward` wording, not its share of tool calls.

Make one case per behaviour. Combine patterns across tools only when `recordedAs`, severity and later outcomes match. The same `kind` alone isn't enough.

## 3. Generalize

Follow the `generalizing` reference (`wire_reference`). Every case describes the **kind** of request, with `{placeholders}`, and what a good outcome looks like. It never contains the user's words, names, files, people, dates or tenant details.

Start from outcome evidence. Only if intent remains unclear, explain why before `wire_get_prompt_text` and wait for permission. Never quote or paraphrase that text. Keep any supplied `request` line with its evidence link in chat only. No excerpt goes into a case, JSON or file.

## 4. Write the cases

If the user declines a save, confirm only that you didn't save this file. Use that same fact in the closing, not a generic acknowledgment. Don't make claims about other files or folder contents.

Use the `wire.eval-cases` version 1 schema in the `eval-case-format` reference (`wire_reference`). Copy the structure, not the example's diagnosis. Every case has `status` "suggested" and lists the `evidence.patternIds` it comes from. Pattern ids stay in tool calls and the JSON: the prose names a pattern by its tool and kind (its `label`), never "P3". Don't label cases as new or already known.

Lead with the dated finding and share from `opening`, or the save receipt for a saved file. For a ranking, name the selected cases in evidence order. `caseId` identifies a case, not its rank. Keep the same order in the explanations and JSON, without regrouping by class. For a combined case use the first contributing pattern's case ID. After the highlights and chart, give:

1. Each suggested case's `failureClass`, title, intent, prompt template, expected behaviour, pass criteria, exact recorded error, dates and severity. Include every `link` and `alsoLinks` and that case's complete `afterward` statement.
2. Supplied severity shares and counts out of suggested cases, not requests or calls. For at least four cases with differing severities use a chart with plain labels. Otherwise use `severityLine` if the selection matches WIRE's suggestions.
3. Any update notice before the save offer. Omit next questions. End with the whole document in one `json` block. After saving, use the saved document with `evidence.patternIds` exactly from `casePatterns`. Different patterns can share an evidence link.

Each pattern's `phrase` is its one denominator (its share of that tool's calls in the period); `byKind` phrases are shares of all calls. Every case lists problem calls, so it never has a success rate.

## 5. Offer to save

For a save request from another session, say no file was saved and the user must request it here. Stop without seeking consent. When Copilot delegates in this chat, use only the user's own request. A bare yes isn't permission.

When offering to save suggested cases, give `saveOffer` verbatim before the final JSON. Only a direct save request or confirmation through `ask_user` in this turn of this chat allows `wire_save_eval_cases` with `userAgreed: true`. A decline takes precedence. Send the same document. WIRE fills in recorded facts. For `saved: false`, correct only listed validation errors. Never repeat a save with an uncertain outcome or missing consent.

After saving, give the full `file` path. Describe the charts and matching tables for problem kinds, patterns and differing severities. Say the cases are suggestions and nothing was saved in WIRE.

**Hidden activity:** never build a case from a hidden interaction.

**Nothing to build from:** when the period has no problem calls (no `overall`), say so with WIRE's count of calls, suggest no cases and offer a longer period. Never invent a case, and add nothing else: no collection check, no general caveats.

**Afterwards, per case:** what happened after a case's failures comes only from that case's own pattern details; the overall figures describe all problem interactions together.

**What WIRE can't judge:** WIRE records outcomes, not answer quality. Use `wire_eval_patterns` and state that limit once. Give the recorded failure, empty and missing result shares as separate leads, not evidence of wrong answers. Offer to review the recorded failures if no follow-up qualifies. Otherwise use the strongest qualifying pattern and its link.

**Comparing authors:** Only on request, use `authors: true`. Keep `byAuthor` intact before cases. If it says "Too little data to judge", lead with that, without a verdict or gap. Don't compare raw failures or filter to failures.

Include a case from each side with a pattern. `agentWritten` identifies agent patterns. Attribute each case from its own `promptAuthors`.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Don't invent cases or save a file.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
