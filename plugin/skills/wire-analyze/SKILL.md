---
name: wire-analyze
description: Use when the user asks how much, which, where or how well about recorded Work IQ activity in WIRE, by any mix of dates, source, Copilot surface, tool, service, operation, result, prompt author, project or chat.
---

# Answer Analyze questions with WIRE's filters

Translate the request into **one** `wire_query` call with WIRE's own filters. Don't call once per value and add the results yourself: WIRE de-duplicates calls, and your sum can be wrong.

1. Pick the period: `days`, or `from` and `to`. Default: the last 7 days.
2. Add only the filters the user implied. Vocabulary: [filters.md](references/filters.md).
3. Pick `groupBy` for "which…" or "by…" questions, and `bucket` for "over time" or "per day".
4. Keep `layer` as `tool` unless the user asks about API paths or HTTP. See filters.md.

If the user compares values inside one period ("Mail vs Calendar"), group by `workload` in one call. If they compare **periods**, use `wire-compare`. For change over time, use `wire-trends`. For a single failure, use `wire-debug-failure`.

## Read the answer

- `totals` are WIRE's counts for the whole filtered population; `groups` can overlap. Never add groups up to make a total.
- Pass on every `notes` entry that changes the meaning, for example "Tool success is a runtime outcome, not Graph HTTP or task correctness."
- Empty results: say which filters produced nothing. If that's surprising, check `wire_collection_status`.

Present with the `wire-visualize` skill. `wireView` is the same filtered Analyze page in WIRE.
