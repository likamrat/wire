---
name: wire-evals
description: WIRE Evals. Load for how often a failed Work IQ call had a later match or completion, or what happened after a problem in a request. Also for Work IQ eval cases, eval candidates or test scenarios from recorded activity, including failures, timeouts, unanswered calls or repeated requests. Produces suggested cases in the chat, as JSON and as a Markdown file.
---

# WIRE Evals

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

Turns patterns in failed Work IQ interactions into **suggested** eval cases: generalized scenarios another eval system can run, never the user's own prompts. WIRE counts; you generalize.

Load `wire-visualize` in the same step as this skill, before the first WIRE call: it says how this answer's numbers and chart are shown.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Find the patterns

Call `wire_eval_patterns` once for the period meant (default: the last 30 days). Use `kind` for the outcome. In `asked`, `calls` asks for records and `rates` asks for shares. Include `retry` only for questions about a later attempt.

| What the user may call it | Where it is in the result |
|---|---|
| Failed tool calls with a recorded error | `byKind` entries and `patterns`, with WIRE's `kind` and the `recorded` error |
| Timeouts, including replies too long or slow for the MCP connection (for example MCP error 1004 "Work IQ took too long to respond", or -32001) | kind `timeout` (and `unavailable` when the connector proxy was unavailable), with `mcpErrors` |
| Empty reads, calls with no result recorded, or both | `kind`: `completed-empty`, `no-result`, or `empty-or-missing` respectively. `asked: ["calls"]` requests records, not a failure filter. |
| Partial results or connection failures without a response | `partial` and `transport` count as incomplete. A recorded "Not delivered" error (`delivery`) counts as a failure. |
| What happened after each failed call | `afterFailedCalls` gives a ready answer, not a case shortlist. Keep the dated finding, chart when supplied and evidence lines intact. Both bars use all failed calls: a later match and a later completion. The first matching call's completion rate uses only known first outcomes, in words. Other actions can intervene. Say "later match" for the same tool and operation in the same chat, as the tool's lead says: in the period, or after it through `readThrough` when the result gives it. Never place a repeat after the period inside it, or leave it out. Pass `repeatTimes: true` only when the person asks when the failed calls were tried again (times, dates, days or how long after, in any wording); WIRE then lists each failed call: keep every line, with its own repeat time and outcome, as written. Leave it out for how often, whether or a usual pattern: those keep the short finding. Completion proves neither retry intent nor success for a particular item. |
| Later messages or activity per request | `afterProblems` counts requests. When operation names are missing, `confirmedAfter` gives confirmed matches only, not an exact rate. Give `repeatLimit` once. If the chart subtitle or opening already says it, don't add it again. Never use a group's history to assign a later outcome to each failed call. |
| Calls that completed but whose answer looked empty or wrong | kinds `recorded-empty`, `explicit-null` and `zero-results` for empty reads. WIRE can't judge whether an answer was wrong. |

For frequency alone, post the ready answer with its dated finding, separate outcomes, gaps, chart when supplied and link to the underlying failed calls. Stop there. A request count is not a failed-call count. Don't add a case list or individual diagnostics. For a specific failure or requested breakdown, keep the exact operation, recorded reason, status, codes, Work IQ request IDs and direct links. If both are requested, put the figures first.

For one incident, give the operation and error first, then what happened later in that chat. Say whether the first match completed, failed or has an unknown outcome. A subsequent completion is a separate fact. Keep the step, request and link. Don't turn one observation into percentages unless the user asks for a measure or chart.

For cases, call the tools silently. Pass `details` with the ids of the patterns you'll build cases from (up to 5) for their times, durations, every recorded error, what happened afterwards and evidence links. When `morePatterns` is present, `kind` or `tool` lists the rest; pattern ids stay the same. Don't use other tools' counts for the same calls.
## 2. Pick the candidates

In each pattern, `promptAuthors` counts distinct requests. Several calls can belong to one request. Keep its author unknown when the records disagree.

Count the unit the user asked about. A request with several failed calls is one request but several failures. If both units are mentioned and it's unclear which to count, clarify before reporting a rate.

Keep the period and filters when the user asks for cases from those results. Change them only when asked. `classes` counts only the selected kinds. A zero outside that filter tells you nothing about other kinds. Distinguish an empty read from a missing result, including when both counts are zero. Keep the dates and any other reading in the opening.

For a shortlist with later activity or overlap, rank all candidates first. Use `asked: []` in both reads, then use each case's `afterward` and the selected cases' chart. A new request is not a follow-up within the original request. Count both outcomes together only when the same interaction has a confirmed human follow-up and a later matching completion. Do not use `followUp` or `retry` merely to compare outcomes.

Keep "not confirmed" in summaries and tables. It doesn't mean you never wrote again or a call never completed. A later match means the same tool and operation in the same chat. Whether it completed doesn't tell you whether the original request was resolved.

When the person restricts the cases to follow-ups, use `asked: ["followUp"]`. Only confirmed human messages in the same request after the problem count. A whole pattern qualifies only if every request in it meets that condition. When none qualify, give the matching evidence and stop: no unrelated cases, JSON or save offer.

WIRE ranks every pattern by how strongly its counts support a case (`strength` and `why`); `morePatterns` sums up the rest. Build from the strongest and write the result's `ranking` line as written; add nothing else about how the cases were chosen or what they leave out. When the question is about requests the user asked again, give each case only its afterward words ("you wrote again in the same request"), not its share phrase, which would read as a follow-up rate. One case per behaviour worth testing, not one per call. Patterns with the same `recordedAs` on different tools (for example MCP error 1004 on two tools) can share a case when their severity and what happened afterwards match too; patterns recorded differently never do, even when WIRE gives them the same kind, and a case never joins patterns with different severities or outcomes under one rating. Prefer patterns that recur across interactions or chats, block the task, or were followed by the user writing again. A single unexplained call is a weak candidate: say so, or leave it out.

## 3. Generalize

Follow the `generalizing` reference (`wire_reference`). Every case describes the **kind** of request, with `{placeholders}`, and what a good outcome looks like. It never contains the user's words, names, files, people, dates or tenant details.

Prompt text is private. Work from outcome evidence: tool, operation, service, recorded error, argument names and timing. Read the text only when the intent can't be told otherwise, only with `wire_get_prompt_text` (Copilot asks the user's permission), and say why first. Use it to name the intent; never quote or paraphrase it. The one exception is WIRE's own `request` line under each evidence link you name in the chat (a short excerpt, who wrote it, the model and the chat), as every WIRE answer about a failed request gives it; it never goes into a case, the JSON or a saved file, which carries it without the excerpt.

## 4. Write the cases

If the user declines a save, confirm only that you didn't save this file. Use that same fact in the closing, not a generic acknowledgment. Don't make claims about other files or folder contents.

Use the `wire.eval-cases` version 1 schema in the `eval-case-format` reference (`wire_reference`). Copy the structure, not the example's diagnosis. Every case has `status` "suggested" and lists the `evidence.patternIds` it comes from. Pattern ids stay in tool calls and the JSON: the prose names a pattern by its tool and kind (its `label`), never "P3". Don't label cases as new or already known.

Lead with the dated finding and share from `opening`, or the save receipt for a saved file. For a ranking, name the selected cases in evidence order. `caseId` identifies a case, not its rank. Keep the same order in the explanations and JSON, without regrouping by class. For a combined case use the first contributing pattern's case ID. After the highlights and chart, give:

1. The suggested cases, each labeled with its `failureClass`, followed by the cases by severity: a chart when there are 4 or more cases whose severities differ (percentage first, plain labels), otherwise `severityLine` when the selected cases match the suggestions. Give each severity's percentage and count out of the suggested cases, not calls or requests. For each: title, intent, generalized prompt template, expected behaviour, pass criteria, the observed failure with the recorded error word for word, dates, severity and WIRE evidence links: one for every interaction the case cites (its pattern's `link` and `alsoLinks`), never only the first. Keep the whole `afterward` statement with that case, including both later messages and tool outcomes. Don't substitute the overall figures.
2. The whole document as one final `json` block. No questions or offers after it. After a save, that block is the document you saved, with each case's `evidence.patternIds` exactly as the save result's `casePatterns` gives them; cases from different patterns can share an evidence link, so a link never tells you a case's pattern.

Each pattern's `phrase` is its one denominator (its share of that tool's calls in the period); `byKind` phrases are shares of all calls. Every case lists problem calls, so it never has a success rate.

## 5. Offer to save

Put the result's `saveOffer` line, word for word, before the final JSON. When the user's own request already asked to save, that's the yes: call `wire_save_eval_cases` with `userAgreed` true and the same document instead; WIRE copies each pattern's counts, dates, recorded errors and links into the file. If it answers `saved: false`, correct only listed validation errors; never repeat a save with an uncertain outcome or missing consent. After a save, give the returned `file` path in full and say it opens with charts of problem kinds and the patterns the cases rest on (and cases by severity when they differ), each with a table of the same numbers, say every case is a suggestion, and say nothing was saved in WIRE. Never save without that yes.
**Hidden activity:** never build a case from a hidden interaction.

**Nothing to build from:** when the period has no problem calls (no `overall`), say so with WIRE's count of calls, suggest no cases and offer a longer period. Never invent a case, and add nothing else: no collection check, no general caveats.

**Afterwards, per case:** what happened after a case's failures comes only from that case's own pattern details; the overall figures describe all problem interactions together.

**What WIRE can't judge:** WIRE records outcomes, not answer quality. Use `wire_eval_patterns` and state that limit once. Give the recorded failure, empty and missing result shares as separate leads, not evidence of wrong answers. Offer to review the recorded failures if no follow-up qualifies. Otherwise use the strongest qualifying pattern and its link.

**Who wrote the prompt:** only when the user asks to compare their prompts with prompts an agent wrote, call `wire_eval_patterns` with `authors: true` and write the result's `byAuthor` lines as written (one line per side, percentage first, and the gap in points) before any case. When a side has too few calls to judge, `byAuthor` opens with "Too little data to judge" and has no gap: open with it and give no verdict (no yes or no, and no "they differ" or "they don't"). Build at least one case from each side that has a pattern: `agentWritten` lists the patterns whose prompts an agent wrote. Say whose prompts each case came from, from its details' `promptAuthors`; never say all cases came from one author unless those show it. Don't compare failure counts, and don't filter a comparison to failed calls: that leaves no success rate to compare.

**Every answer** follows the WIRE agent's rules, the `answer-rules` reference (`wire_reference`) and the result's own `reading`, `present`, `say` and `chart`; wording in the `answer-patterns` reference (`wire_reference`).
