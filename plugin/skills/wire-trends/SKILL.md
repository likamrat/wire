---
name: wire-trends
description: WIRE Trends. Use when the user asks how Work IQ activity, failures, tools, services, timing, prompt authors, prompt size, models or token usage changed over days or weeks in WIRE, including several series side by side ("failures by tool over the weeks", "each service per day").
---

# WIRE Trends

Change over days or weeks, as WIRE's Trends page measures it. One `wire_trends` call answers most questions.

Use `wire_trends` for change over time. Don't rebuild a trend by splitting a period into halves with `wire_compare_periods`; that's a different question, so use it only when the user names two periods.

## Map the question to measures

| The user says… | Measure |
|---|---|
| failures, errors, problems, reliability | `problems` |
| how much, activity, busy days | `rhythm` |
| which tools, tool mix | `tools` |
| which services, Mail, Calendar, Files… | `services` |
| slow, latency, duration | `timing` |
| me versus agents, who asked | `authors` |
| prompt length | `prompt-size` |
| models | `models` |
| tokens, cost, usage | `usage` |

Request only the measures the question needs; several are fine. Without `measures`, WIRE returns `rhythm` and `problems`. A measure with too many daily entries returns its overall values and `dailyOmitted`: answer from those, or ask for a shorter period. Measures don't all share a unit. Read [measures.md](references/measures.md) before you state a number from one, because `problems` counts **interactions**, not calls.

## Several series instead of one line

When the user wants a trend broken down ("failures by tool over the weeks", "each service by day", "outcomes per week", "how each surface changed"), use one `wire_trends` call with `splitBy` and `bucket`:

| The user says… | `splitBy` | Add |
|---|---|---|
| by tool, per tool | `tool` | |
| by service, Mail vs Calendar… | `service` | |
| succeeded vs failed vs no result | `outcome` | |
| by operation or API path | `operation` | `filters.tool` to keep it readable |
| app vs CLI, by surface or source | `source` | |
| two dimensions (services × outcome) | the one to compare across | `filters` for the other, or `splitBy: "outcome"` with `filters.service` |

`bucket: "week"` for periods over about a month. Each series has calls, failed calls and interactions per bucket; the busiest eight values come first, then Other. Don't merge series or add them up. Prompt authors and models are measures (`authors`, `models`), not splits.

## Period

- Default: the last 30 days. "This week" is the last 7 days, including today.
- Today is incomplete (`complete: false`). Say so and don't compare a partial day with full ones.
- An empty period is a valid answer. If the user expected activity, `wire-collection` explains whether WIRE has it.

## Show it: always a chart

Every answer from this skill includes a chart; only a single number goes without. Draw the result's `chart` exactly as given (or pick one with `wire-visualize` when there's none), in the chat, before any canvas or link. Use each bucket's `label` unchanged, oldest on the left, so partial weeks and today stay marked. The matching Trends view for each measure is in `wireViews`; in the app, you may open the one that answers the question after the chart. Trends views carry the measure and the dates, not your filters, so say which filters you applied.

**Hidden activity:** when a result carries `hidden`, WIRE's measures are withheld and `visibleOnly.daily` gives calls, failed calls and interactions per day over visible activity. Use those, say they cover visible activity and that some activity is hidden, without saying how much or when, and never suggest restoring it.

**Every answer** (details in [answer-patterns.md](../wire-visualize/references/answer-patterns.md)):
- Before querying: if the user's words have readings that give different WIRE answers ("errors", "last week", "slow", "usage"; see the reference) and nothing in the conversation settles it, ask once with `ask_user`, each reading as a prompt.
- Open with the result's `reading.interpretation` in one line.
- End with its `reading.alternatives` and `suggestions` as prompts the user can paste, and only those.
- `responseType: clarification`: ask once with `ask_user`, offering exactly its `options`. `rejection`: say what WIRE can do instead, without calling it an error, and stop there: never rebuild the refused answer from other WIRE results.
