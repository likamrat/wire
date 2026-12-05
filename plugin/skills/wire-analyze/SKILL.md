---
name: wire-analyze
description: WIRE Analyze. Load first, before any other wire_ tool, when the user asks how much, which, where, how often or how well recorded Work IQ or Copilot tool activity went across many interactions, by any mix of dates, source, surface, tool, service, operation, result, prompt author, project or chat, or about the numbers or chart they see on WIRE's Analyze page ("what does this chart show"), even without saying "WIRE". Not for failures (what failed, errors or why something went wrong belong to wire-diagnostic), and not for one card (wire-interaction).
---

# WIRE Analyze

Counts across many interactions, as WIRE's Analyze page computes them. WIRE does the counting; you read and explain.

## 1. Find the scope

"This chart", "what I'm seeing", with nothing named: `wire_current_view` and use its page's filters and period. If it shows one card, switch to `wire-interaction`, or to `wire-diagnostic` for a card with problems.

## 2. Ask WIRE once

Translate the question into **one** `wire_query` with WIRE's own filters. Don't call once per value and add results yourself: WIRE de-duplicates calls, and a sum of groups can be wrong.

1. Period: `days`, or `from` and `to`. Default: the last 7 days, or the period on screen.
2. Only the filters the user implied. Vocabulary: [filters.md](references/filters.md).
3. `groupBy` for "which…" or "by…"; `bucket` for "per day" inside one period.
4. Keep `layer` as `tool` unless the user asks about API paths or HTTP.

Comparing values inside one period ("Mail vs Calendar"): group by `workload` in the same call. Two periods: `wire-compare`. Change over time: `wire-trends`.

## 3. Read WIRE's answer exactly

- `totals` count the whole filtered population; `groups` can overlap. Never add groups up to make a total.
- Pass on every `notes` entry that changes the meaning.
- Empty results: say which filters produced nothing. If that's surprising, `wire-collection` explains whether WIRE has the data.

## 4. Analyze when the question asks for it

If the user wants an explanation, not just numbers, look for what matters: concentrations, outliers, tools or services that behave differently. Test an idea with one more targeted query before stating it, and label your interpretation as yours. Don't run exploratory queries the question didn't call for.

## Show it: always a chart

Every answer from this skill includes a chart; only a single number goes without. Draw the result's `chart` exactly as given (or pick one with `wire-visualize` when there's none), in the chat, before any canvas or link. Bullets alone or the WIRE canvas alone isn't an answer. Percentage first, then the count in parentheses. `wireView` is the same filtered Analyze page.

**Hidden activity:** when a result carries `hidden`, WIRE's aggregate is replaced by `visibleOnly`, counted over visible activity. Say the numbers cover visible activity and that some activity is hidden, without saying how much or when, and never suggest restoring it.

**Every answer** (details in [answer-patterns.md](../wire-visualize/references/answer-patterns.md)):
- Before querying: if the user's words have readings that give different WIRE answers ("errors", "last week", "slow", "usage"; see the reference) and nothing in the conversation settles it, ask once with `ask_user`, each reading as a prompt.
- Open with the result's `reading.interpretation` in one line.
- End with its `reading.alternatives` and `suggestions` as prompts the user can paste, and only those.
- `responseType: clarification`: ask once with `ask_user`, offering exactly its `options`. `rejection`: say what WIRE can do instead, without calling it an error, and stop there: never rebuild the refused answer from other WIRE results.
