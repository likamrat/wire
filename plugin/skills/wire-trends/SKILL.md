---
name: wire-trends
description: Use when the user asks how Work IQ activity, failures, tools, services, timing, prompt authors, prompt size, models or token usage changed over days or weeks in WIRE.
---

# Read WIRE Trends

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

Request only the measures the question needs; several are fine. Measures don't all share a unit. Read [measures.md](references/measures.md) before you state a number from one, because `problems` counts **interactions**, not calls.

## Period

- Default: the last 30 days. "This week" is the last 7 days, including today.
- Today is incomplete (`complete: false`). Say so and don't compare a partial day with full ones.
- An empty period is a valid answer. If the user expected activity, check `wire_collection_status`.

## Show it

Use the `wire-visualize` skill. The matching Trends view for each measure is in `wireViews`. In the app, open the one that answers the question. Trends views carry the measure and the dates, not your filters, so say which filters you applied.
