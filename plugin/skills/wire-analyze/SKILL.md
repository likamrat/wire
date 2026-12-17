---
name: wire-analyze
description: WIRE Analyze. Load first, before any other wire_ tool, when the user asks how much, which, how often or how well recorded Work IQ or Copilot tool activity went across many interactions ("how did my calls to <service> go over <period>"), by any filter (dates, source, surface, tool, service, operation, result, prompt author, project or chat), or about the numbers or chart on WIRE's Analyze page, even without saying "WIRE". Also for Copilot's own recorded facts across a period (results saved to a file, size or context limits, failure type, Copilot version, effort), and for paging or repeated fetches over a period; never a Search. Not for failures or why something went wrong (wire-diagnostic), and not for one card (wire-interaction).
---

# WIRE Analyze

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

Counts across many interactions, as WIRE's Analyze page computes them. WIRE does the counting; you read and explain.

Load `wire-visualize` in the same step as this skill, before the first WIRE call: it says how this answer's numbers and chart are shown.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Find the scope

"This chart", "what I'm seeing", with nothing named: `wire_current_view` and use its page's filters and period. If it shows one card, switch to `wire-interaction`, or to `wire-diagnostic` for a card with problems.

## 2. Ask WIRE once

Translate the question into **one** `wire_query` with WIRE's own filters. Don't call once per value and add results yourself: WIRE de-duplicates calls, and a sum of groups can be wrong.

**Do the compared histories cover all recorded calls?** This check applies immediately after a `wire_compare` where both sides used the same dates and time zone and filtered only by `origins`. Use one unfiltered `wire_query` for tool calls, without a time bucket. Keep the explicit dates unless the user changes the period. Don't drop other requested filters to get this check.

Use the returned `sourceCoverage` finding and keep any unread-chat warning. Include its `chartBlock` when supplied. If WIRE can't match the full call list to the total, give the dated limitation. Only an explicit empty result means no visible calls. Without a history breakdown, don't infer coverage from equal totals or substitute success rates.

1. Period: `days`, or `from` and `to`. Default: the last 7 days, or the period on screen.
2. Only the filters the user implied. Vocabulary: the `filters` reference (`wire_reference`).
3. `groupBy` for "which…" or "by…"; `bucket` for "per day" inside one period.
4. Keep `layer` as `tool` unless the user asks about API paths or HTTP.

Comparing values inside one period ("Mail vs Calendar"): group by `workload` in the same call. Two periods: `wire-compare`. Change over time: `wire-trends`.

**Copilot's own facts over a period:** results too big to show in the chat and saved to a file instead (also asked as yes or no: "were results too big?"), the large-result size limit or threshold, the context window size, how full the chats were, Copilot's failure type and step, the Copilot app or CLI version, and the effort or reasoning setting chats ran with ("my chats", "last month") are one `wire_query` for that period; answer from its `copilotFacts` (limits from `copilotFacts.limits`). They are recorded facts, not text: never `wire_search` for them, and never say WIRE doesn't record them unless the result has no `copilotFacts`. For one interaction, use `wire_get_interaction` (`wire-interaction`).

**Measurement coverage:** Use `file` for how many saved results had a recorded size. The base is confirmed saved results, not all calls. For amounts, report the full file size and the text left in chat separately, each with its own measured count. Zero bytes is a measurement, not a missing size. Use `experiment` for signal coverage. The three signal states use calls with kept details; calls without kept details are separate. A signal isn't proof of participation. Keep the supplied chart with its own base.

File and chat summaries don't pair measurements by call. Even when both sizes are known, the chat text isn't necessarily part of the saved result, so subtraction can't measure omitted text. A call can lack either measurement.

**Paging or fetching again over a period:** whether the agent paged through results or fetched the same thing again, whether a result saved to a file was fetched again, or whether Copilot trimmed the chat history before a call fetched again, is one `wire_query` for that period; answer from its `fetchPatterns`, never `wire_search`, and never say WIRE doesn't record it unless the result has no `fetchPatterns`.

- `repeats`: calls that asked for an operation an earlier call in the same request already fetched. Each is `nextPage` (paging: the earlier result pointed to another page and this call asked for it), `fetchedAgain` (the same operation again, not a next page) or `unclear` (WIRE can't tell, because the earlier call's page information wasn't available). Unclear is too little evidence, never a loop and never paging.
- `afterLargeResult` and `afterHistoryTrim`: repeats that came after a result saved to a file, or after Copilot trimmed the chat history. They give the order things happened in, never the cause. When `afterHistoryTrim.trimsKept` doesn't cover every repeat, say WIRE didn't keep trims for the rest, never that none happened.
- `nextPage`: separate a link to another page (`present`), no link (`absent`), unreadable page information (`unavailable`, including `savedToFile`) and no result to check (`noResult`). Older readings may leave some calls unclassified. Don't count them as absent, as missing results or as evidence of a loop. `notKept` is outside that breakdown.
- Each figure's `text` is WIRE's share, percentage first with the count in parentheses: quote it as given with what it's out of (all calls, kept calls or repeats). Say the result's `meaning` once, in plain words, when you name a kind of repeat.

## 3. Read WIRE's answer exactly

- `totals` count the whole filtered population; `groups` can overlap. Never add groups up to make a total.
- Pass on a `caveats` entry only when it changes how the numbers read, in plain words.
- Empty results: say which filters and dates produced nothing. No recorded calls alone doesn't establish that collection covered the period. Keep any scoped gap note. For collection status, use `wire-collection`; don't substitute today's check for historical coverage.
- "What did Work IQ find in my email" (or files, chats, meetings): WIRE keeps Work IQ's calls and outcomes, never what they returned. Say so in one line (Work IQ in Copilot has that content), then WIRE's calls to that service as recorded activity; never say the mailbox held nothing or Work IQ found nothing. Never give an app note (no account connected) as the reason.

## 4. Analyze when the question asks for it

If the user wants an explanation, not just numbers, look for what matters: concentrations, outliers, tools or services that behave differently. Test an idea with one more targeted query before stating it, and label your interpretation as yours. Don't run exploratory queries the question didn't call for.

## Chart the measured result

Every measured breakdown needs a chart. For source coverage, use only the supplied chart; never draw one from a limitation or an empty result. For other measurements, draw the result's `chart` exactly as given (or pick one with `wire-visualize` when there's none), except for a single number or category. Put it in the chat before any canvas or link. Bullets alone or the WIRE canvas alone isn't an answer. Percentage first, then the count in parentheses. `wireView` is the same filtered Analyze page, for opening the panel only: link it with `wireUrl`, never show the path.

**Hidden activity:** when a result carries `hidden`, WIRE's aggregate is replaced by `visibleOnly`, counted over visible activity. Say the numbers cover visible activity and that some activity is hidden, without saying how much or when, and never suggest restoring it.

Answer the usage question asked; don't look up failures the user didn't ask about. When the result's ready answer has a **Why calls failed** section (each failure group with its error, step and link), it stays as written: a usage answer that counts failed calls also says why they failed.
