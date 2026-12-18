---
name: wire-trends
description: WIRE Trends. Use when the user asks how Work IQ activity, failures, tools, services, timing, prompt authors, prompt size, models or token usage changed over days or weeks in WIRE, including several series side by side ("failures by tool over the weeks", "each service per day"). Not for how a service, tool or period went overall ("how did my calls to <service> go over the last month"), which is wire-analyze, with its per-tool breakdown and failures, and not for Copilot's own recorded facts over a period (results saved to a file, chat fullness, Copilot version, effort setting), also wire-analyze.
---

# WIRE Trends

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

Include requested topics in `asked` on the first `wire_trends` call.

Load `wire-visualize` in the same step as this skill, before the first WIRE call.

Use `wire_trends` for change over time. Don't rebuild a trend by splitting a period into halves with `wire_compare_periods`; that's a different question, so use it only when the user names two periods.

## Map the question to measures

When a follow-up changes just the dates, keep the measure, unit, filters and grouping from the last answer. Read the requested period with `wire_trends` and lead with that period. A call success rate cannot stand in for the share of interactions with a problem. If the earlier answer used several date ranges, name which range anchors the follow-up.

| The user says… | Measure |
|---|---|
| failures, errors, problems, reliability | `problems` |
| how much, activity, busy days | `rhythm` |
| which tools, tool mix | `tools` |
| which services, Mail, Calendar, Files… | `services` |
| slow, latency, duration | `timing` |
| me versus agents, who asked | `authors` |
| prompt length, largest prompts, prompt size against failures | `prompt-size`, both authors (no `filters.author`) unless the user names one |
| models | `models` |
| tokens, input against output, cost | `usage` (add `usageBy` `model`, `author` or `tool` only when the user asks for tokens per model, prompt author or tool) |

Request only the measures the question needs; several are fine. Without `measures`, WIRE returns `rhythm` and `problems`. A measure with too many daily entries returns its overall values and `dailyOmitted`: answer from those, or ask for a shorter period. Measures don't all share a unit. Read the `measures` reference (`wire_reference`) before you state a number from one, because `problems` counts **interactions**, not calls.

## Several series instead of one line

When the user wants a trend broken down ("failures by tool over the weeks", "each service by day", "outcomes per week", "how each surface changed"), use one `wire_trends` call with `splitBy` and `bucket`:

For a split other than outcome, pass `splitMeasure`: `calls`, `failures`, `successRate` or `failureRate`. When only the interval or grouping changes, carry forward the measure, dates and filters. For a new question, use its own measure and dates instead. Declare `counts` only for counts, not rates. A group's share of calls isn't its success rate. If the earlier measure isn't clear, clarify it rather than changing the question. If a new read has a different total, name the change; don't reconcile across reads.

For a rate comparison regrouped by time alone, use `splitBy: "outcome"` with the requested `bucket`. Include `failures` in `asked` for failure rates. Keep both original periods: read separated windows individually, not the intervening dates. Each explicit weekly outcome rate can cover up to 366 days. Keep each period's year, link and chart together. Don't shorten the dates to the active weeks. If WIRE returns a coarser interval, say which one it used.

Use the whole bucket's calls as the base of its success and failure rates, not the calls in a single outcome group. A bucket with no calls has no rate. With one active bucket, give its rates beside the counts chart; there's no second rate to compare. Keep ties, including equal rates with different counts.

| The user says… | `splitBy` | Add |
|---|---|---|
| by tool, per tool | `tool` | |
| by service, Mail vs Calendar… | `service` | |
| succeeded vs failed vs no result, or a success or failure rate by day, week or month | `outcome` | `bucket`; its ready chart is the measure the question asks about: calls by result for "how many", the failure rate for failures or errors, otherwise the success rate. Only periods with calls have a rate. The problems measure counts interactions with a problem, not a rate of calls. |
| by operation or API path | `operation` | `filters.tool` to keep it readable |
| app vs CLI, by surface or source | `source` | |
| two dimensions (services × outcome) | the one to compare across | `filters` for the other, or `splitBy: "outcome"` with `filters.service` |

Leave `bucket` out unless the user names one: WIRE picks it from the period's length (days up to a month, weeks up to half a year, then calendar months) and says in the reading line when a bucket the user named was too fine for the period. Each series has calls, failed calls and interactions per bucket; the busiest eight values come first, then Other. Don't merge series or add them up. Prompt authors and models are measures (`authors`, `models`), not splits.

## Period

- Use explicit dates first, then a referenced view or retained scope. Otherwise default to 30 days. For a vague recent period, start at 7 days. Give the actual dates alongside the alternative reading, the previous calendar week. Only WIRE may widen an eligible sparse default to 30 days when it adds matches.
- Today is incomplete (`complete: false`). Say so and don't compare a partial day with full ones.
- An empty period is a valid answer. If the user expected activity, `wire-collection` explains whether WIRE has it.

## Show the trend

Follow `wire-visualize` for measured results. Link the matching measure in `wireViews` after the chart. Trends links carry dates and measure but not filters, so name any applied filters beside the link.

**Hidden activity:** when a result carries `hidden`, WIRE's measures are withheld and `visibleOnly.daily` gives calls, failed calls and interactions per day over visible activity. Use those, say they cover visible activity and that some activity is hidden, without saying how much or when, and never suggest restoring it.

"My prompts" or "my requests" means all prompts in the user's activity, theirs and agents', each labelled; filter to one author only when the user says so ("my own prompts", "prompts I wrote", "agent prompts"). Give each author's median, and list the largest prompts with their author.

A cost, price or dollar question: `usage` with no `usageBy`. The ready answer opens with a plain line that WIRE has no prices, then the period's tokens; post it as written, with no "No" or line of your own before it. A prompt you offer next asks for token totals, never a cost for another period.

Report only WIRE's verdict, never one inferred from daily counts. Comparing problem rates needs at least 10 eligible interactions in each half, not a call threshold. Otherwise say there are too few to judge.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Don't infer a trend from memory.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
