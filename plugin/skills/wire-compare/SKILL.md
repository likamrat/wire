---
name: wire-compare
description: WIRE Compare. Use when the user wants two things side by side in their Work IQ activity, such as two periods (this week versus last, before and after a change), two tools, services, operations, sources or surfaces (app versus CLI), Human versus Agent prompts, two models, or one call against its peers.
---

# WIRE Compare

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

Anything against anything the user asks for, counted by WIRE. One comparison call answers the question; don't build a comparison from several queries.

Load `wire-visualize` in the same step as this skill, before the first WIRE call: it says how this answer's numbers and chart are shown.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Pick the tool by what's compared

| The user compares… | Tool | Each side |
|---|---|---|
| Two periods, same scope | `wire_compare_periods` | `baseline` and `later` dates, shared `filters`. WIRE's own Compare page, with change details. |
| Two tools, services, operations, sources, surfaces, chat states, outcomes or prompt authors, in one period or two | `wire_compare` | `a` and `b`, each with its own period and `filters` and a short `label` |
| One call against the same operation elsewhere | `wire_compare_call` | the call's `interactionId` and `toolCallId` |
| How the models did, or two response models | `wire_query` with `groupBy: "model"` for every model; `wire_compare` with `filters.models` for two named ones | WIRE counts each model's Work IQ tool calls by its attribution rule; state the rule, then rates with counts. If WIRE answers with a rejection (it doesn't count per model), say so and offer its alternatives. Never estimate per-model numbers from days, periods or filters where one model dominated. |

Examples of `wire_compare` sides:

- workiq-ask against workiq-retrieve, last 30 days: `a: { label: "workiq-ask", days: 30, filters: { tools: ["workiq-ask"] } }`, `b` the same with `workiq-retrieve`.
- Human against Agent prompts: `filters: { promptAuthors: ["user"] }` against `["agent"]`.
- App against CLI: `filters: { origins: ["app"] }` against `["cli-windows", "cli-wsl"]`.

Vocabulary for filters: the `filters` reference (`wire_reference`).

## 2. Set the periods

- No period given: the last 30 days for both sides.
- Resolve relative dates to exact local dates silently and give them in the answer's reading line, never in a message of their own: "this week" is the last 7 days including today; "last week" is the 7 days before that, or the previous calendar week (see the answer patterns).
- Keep the periods the person named, even if they differ in length. "This year" runs from January 1 through today; "last year" is the full preceding January 1 through December 31. Only shorten it for a requested matching period or explicit dates. Compare rates, not raw counts, across unequal periods.

## 3. Read the result

**Source coverage:** Immediately after a `wire_compare` with the same dates and time zone on both sides and only `origins` filters, the user may ask whether those histories account for all recorded calls. Use one unfiltered `wire_query` for tool calls with the same explicit dates or the period now requested. Preserve any new constraints. If the period needs clarification, ask before comparing.

For this check, give the returned `sourceCoverage` finding and any unread-chat warning. Include its `chartBlock` when supplied. Keep other histories separate from unknown ones. If membership is incomplete, give the dated limitation, not a zero. Without a history breakdown, equal totals don't prove coverage. Don't give success rates or repeat the earlier comparison.

For a two-sided comparison, see the `reading-comparisons` reference (`wire_reference`). Key rules:

- Under about 20 calls on either side, say so once, each side percentage first with its count ("66.7% (2 of 3)").
- Keep WIRE's difference line when supplied and both dated WIRE links. A difference in percentage points describes the recorded calls, not which side is more reliable. When one side had no calls, it has no rate: give the counts and the other side's rate, not a difference or a verdict.
- For failure rates across two periods, compare failed calls out of all calls on each side. Don't filter to failures or subtract success from 100%: incomplete and unknown outcomes are separate. Keep the same measure in the headline, chart and closing.
- For a change in ranking, use a fresh `wire_compare` of the same periods and filters with the requested `groupBy`. Use its group change finding and chart instead of the overall comparison. Give both rates and the change for the named groups, including ties. Never rank from the ten listed alone or treat an absent group as zero. See the reference's "Which group got worse (or better) the most".
- A difference shows *that* something differs, not *why*. Look for a cause with `wire-diagnostic` only if the user asks.

## Chart the measured comparison

Every measured two-sided comparison needs a chart, with the two sides next to each other in one unit. Draw the result's `chart` exactly as given (or pick one with `wire-visualize` when there's none), in the chat, before any canvas or link. Bullets alone or the WIRE canvas alone isn't an answer. Each `wire_compare` side has its own `wireView`; `wire_compare_periods` has one Compare view, which you may link after the chart. A source coverage check uses the separate rule above.

**Hidden activity:** when a result carries `hidden`, each side counts visible activity only. Say so and that some activity is hidden, without saying how much or when, and never suggest restoring it.
