---
name: wire-compare
description: WIRE Compare. Use when the user wants two things side by side in their Work IQ activity, such as two periods (this week versus last, before and after a change), two tools, services, operations, sources or surfaces (app versus CLI), Human versus Agent prompts, two models, or one call against its peers.
---

# WIRE Compare

Anything against anything the user asks for, counted by WIRE. One comparison call answers the question; don't build a comparison from several queries.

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
- Resolve relative dates to exact local dates and state them: "this week" is the last 7 days including today; "last week" is the 7 days before that, or the previous calendar week (see the answer patterns).
- Prefer equal periods. If they differ, say so and compare rates, not counts.

## 3. Read the result

See the `reading-comparisons` reference (`wire_reference`). Key rules:

- Rate differences are in **percentage points**, not percent.
- Under about 20 calls on either side, lead with counts and say the rate is unstable.
- A difference shows *that* something differs, not *why*. Look for a cause with `wire-diagnostic` only if the user asks.

## Show it: always a chart

Every comparison answer includes a chart, with the two sides next to each other in one unit. Draw the result's `chart` exactly as given (or pick one with `wire-visualize` when there's none), in the chat, before any canvas or link. Bullets alone or the WIRE canvas alone isn't an answer. Each `wire_compare` side has its own `wireView`; `wire_compare_periods` has one Compare view, which you may link after the chart.

**Hidden activity:** when a result carries `hidden`, each side counts visible activity only. Say so and that some activity is hidden, without saying how much or when, and never suggest restoring it.

**Every answer** follows the WIRE agent's rules and the result's own `reading`, `present`, `say` and `chart`; wording in the `answer-patterns` reference (`wire_reference`). Call WIRE's tools without announcing them or narrating each step, then reply once with the whole answer. In autopilot that reply is an ordinary message posted before `task_complete`, which then gets one sentence, the main finding; an answer written only into `task_complete` isn't a reply. The reply holds every part the result hands you (its blocks pasted as written, links, next step), however long; no word limit or brevity habit applies. Answer in the reply itself, never through an app tool that publishes or shares messages.
