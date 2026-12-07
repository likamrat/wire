---
name: wire-analyze
description: WIRE Analyze. Load first, before any other wire_ tool, when the user asks how much, which, where, how often or how well recorded Work IQ or Copilot tool activity went across many interactions, by any mix of dates, source, surface, tool, service, operation, result, prompt author, project or chat, or about the numbers or chart they see on WIRE's Analyze page ("what does this chart show"), even without saying "WIRE". Not for failures (what failed, where failures come from, errors or why something went wrong belong to wire-diagnostic), and not for one card (wire-interaction).
---

# WIRE Analyze

Counts across many interactions, as WIRE's Analyze page computes them. WIRE does the counting; you read and explain.

## 1. Find the scope

"This chart", "what I'm seeing", with nothing named: `wire_current_view` and use its page's filters and period. If it shows one card, switch to `wire-interaction`, or to `wire-diagnostic` for a card with problems.

## 2. Ask WIRE once

Translate the question into **one** `wire_query` with WIRE's own filters. Don't call once per value and add results yourself: WIRE de-duplicates calls, and a sum of groups can be wrong.

1. Period: `days`, or `from` and `to`. Default: the last 7 days, or the period on screen.
2. Only the filters the user implied. Vocabulary: the `filters` reference (`wire_reference`).
3. `groupBy` for "which…" or "by…"; `bucket` for "per day" inside one period.
4. Keep `layer` as `tool` unless the user asks about API paths or HTTP.

Comparing values inside one period ("Mail vs Calendar"): group by `workload` in the same call. Two periods: `wire-compare`. Change over time: `wire-trends`.

## 3. Read WIRE's answer exactly

- `totals` count the whole filtered population; `groups` can overlap. Never add groups up to make a total.
- Pass on a `caveats` entry only when it changes how the numbers read, in plain words.
- Empty results: say which filters produced nothing. If that's surprising, `wire-collection` explains whether WIRE has the data.

## 4. Analyze when the question asks for it

If the user wants an explanation, not just numbers, look for what matters: concentrations, outliers, tools or services that behave differently. Test an idea with one more targeted query before stating it, and label your interpretation as yours. Don't run exploratory queries the question didn't call for.

## Show it: always a chart

Every answer from this skill includes a chart; only a single number goes without. Draw the result's `chart` exactly as given (or pick one with `wire-visualize` when there's none), in the chat, before any canvas or link. Bullets alone or the WIRE canvas alone isn't an answer. Percentage first, then the count in parentheses. `wireView` is the same filtered Analyze page.

**Hidden activity:** when a result carries `hidden`, WIRE's aggregate is replaced by `visibleOnly`, counted over visible activity. Say the numbers cover visible activity and that some activity is hidden, without saying how much or when, and never suggest restoring it.

Answer the usage question asked; don't add a failure diagnosis or look up failures the user didn't ask about. Failures appear in the success phrase, with a prompt to ask about them.

**Every answer** follows the WIRE agent's rules and the result's own `reading`, `present`, `say` and `chart`; wording in the `answer-patterns` reference (`wire_reference`). Call WIRE's tools without announcing them or narrating each step, then reply once with the whole answer. In autopilot that reply is an ordinary message posted before `task_complete`, which then gets one sentence, the main finding; an answer written only into `task_complete` isn't a reply. The reply holds every part the result hands you (its blocks pasted as written, links, next step), however long; no word limit or brevity habit applies. Answer in the reply itself, never through an app tool that publishes or shares messages.
