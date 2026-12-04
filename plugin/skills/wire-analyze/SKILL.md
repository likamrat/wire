---
name: wire-analyze
description: Load first, before any wire_ tool, when the user asks about the activity, chart or numbers they see on the canvas or in the WIRE panel ("analyze what I'm seeing on the canvas", "what does this chart show"), even without saying "WIRE". Also for how much, which, where, how often or how well recorded Work IQ or Copilot tool activity went, by any mix of dates, source, surface, tool, service, operation, result, prompt author, project or chat. For an issue, problem, error or failure, use wire-debug-failure instead.
---

# Analyze recorded activity with WIRE

WIRE counts what was recorded. Start from its counts, then add your own analysis.

## 1. Find what the user is looking at

"This", "here", "on the canvas" or "this chart", with nothing named: call `wire_current_view` first and use its filters and period. If it shows a request with failed calls, or the user asks why something went wrong, switch to `wire-debug-failure`.

## 2. Ask WIRE for its counts

Translate the request into **one** `wire_query` call with WIRE's own filters. Don't call once per value and add the results yourself: WIRE de-duplicates calls, and your sum can be wrong.

1. Pick the period: `days`, or `from` and `to`. Default: the last 7 days, or the period on screen.
2. Add only the filters the user implied. Vocabulary: [filters.md](references/filters.md).
3. Pick `groupBy` for "which…" or "by…" questions, and `bucket` for "over time" or "per day".
4. Keep `layer` as `tool` unless the user asks about API paths or HTTP. See filters.md.

If the user compares values inside one period ("Mail vs Calendar"), group by `workload` in one call. If they compare **periods**, use `wire-compare`. For change over time, use `wire-trends`.

## 3. Read WIRE's answer exactly

- `totals` are WIRE's counts for the whole filtered population; `groups` can overlap. Never add groups up to make a total.
- Pass on every `notes` entry that changes the meaning, for example "Tool success is a runtime outcome, not Graph HTTP or task correctness."
- Use WIRE's numbers as they are. If you count differently, say what you counted and why the numbers differ.
- Empty results: say which filters produced nothing. If that's surprising, check `wire_collection_status`.

## 4. Then analyze freely

WIRE's counts are a starting point, not a box. Look for what matters to the user: concentrations, outliers, changes, tools or services that behave differently, failures that cluster in time, and what the user could do differently. Use more queries (another grouping, a narrower period, `wire_find_failures`, `wire_compare_call`) to test an idea before you state it. Label your interpretation as yours ("This suggests…") and keep it separate from what WIRE recorded.

If you find a pattern WIRE could count itself, mention it plainly.

Present with the `wire-visualize` skill: percentage first, then the count in parentheses. `wireView` is the same filtered Analyze page in WIRE.
