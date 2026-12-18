---
name: wire-analyze
description: WIRE Analyze. Load first for totals, rankings or rates across recorded Work IQ interactions, filters, Analyze charts, paging, repeated fetches and Copilot facts such as saved results, context limits, failure type, version and effort. Use wire-compare for two named sides, wire-trends for changes over time, wire-diagnostic for failure lists or causes, and wire-interaction for one card.
---

# WIRE Analyze

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

Load `wire-visualize` in the same step as this skill, before the first WIRE call.

## 1. Find the scope

"This chart", "what I'm seeing", with nothing named: `wire_current_view` and use its page's filters and period. For a specific card fact use `wire-interaction`; for a diagnosis or general review of its problems use `wire-diagnostic`.

## 2. Ask WIRE once

Use one `wire_query` with WIRE's filters and the requested topics in `asked`. WIRE de-duplicates calls. Don't query each group separately.

**Do the compared histories cover all recorded calls?** This check applies immediately after a `wire_compare` where both sides used the same dates and time zone and filtered only by `origins`. Use one unfiltered `wire_query` for tool calls, without a time bucket. Keep the explicit dates unless the user changes the period. Don't drop other requested filters to get this check.

Use the returned `sourceCoverage` finding and keep any unread-chat warning. Include its `chartBlock` when supplied. If WIRE can't match the full call list to the total, give the dated limitation. Only an explicit empty result means no visible calls. Without a history breakdown, don't infer coverage from equal totals or substitute success rates.

1. Use explicit dates, then the referenced view or retained scope. Default to 7 days, including rankings. For vague recent periods such as "lately", use 7 days and name the previous calendar week as the alternative. Only WIRE may widen a sparse default to 30 days when that adds matches. State the dates used.
2. Only the filters the user implied. Vocabulary: the `filters` reference (`wire_reference`).
3. `groupBy` for "which…" or "by…"; `bucket` for "per day" inside one period.
4. Keep `layer` as `tool` unless the user asks about API paths or HTTP.

Group services by `workload`. Include both prompt authors, labeled, unless the user specifies one. For all models use `groupBy: "model"` with WIRE's attribution rule and measured rates, not answer quality. For two named sides use `wire-compare`; for change over time use `wire-trends`.

**Copilot facts:** Use `copilotFacts` for results too large for chat and saved to a file, chat fullness, failure type and step, app or CLI version and effort. Use `copilotFacts.limits` for result and context limits. Answer yes-or-no questions from those same fields, never from Search. A missing field doesn't mean WIRE records none of these facts.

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

When asked for an explanation, describe measured differences and outliers. Check a specific comparison with one targeted query if needed. Counts and durations don't establish causes.

## Chart the measured result

Follow `wire-visualize`. For source coverage, use only the supplied chart; never draw one from a limitation or an empty result.

**Hidden activity:** when a result carries `hidden`, WIRE's aggregate is replaced by `visibleOnly`, counted over visible activity. Say the numbers cover visible activity and that some activity is hidden, without saying how much or when, and never suggest restoring it.

Answer the usage question asked; don't look up failures the user didn't ask about. When the result's ready answer has a **Why calls failed** section (each failure group with its error, step and link), it stays as written: a usage answer that counts failed calls also says why they failed.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Don't reconstruct counts from other sources.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
