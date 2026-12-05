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
| Two response models | `wire_compare` with `filters.models` | WIRE answers with a rejection and what it can show instead: pass that on |

Examples of `wire_compare` sides:

- workiq-ask against workiq-retrieve, last 30 days: `a: { label: "workiq-ask", days: 30, filters: { tools: ["workiq-ask"] } }`, `b` the same with `workiq-retrieve`.
- Human against Agent prompts: `filters: { promptAuthors: ["user"] }` against `["agent"]`.
- App against CLI: `filters: { origins: ["app"] }` against `["cli-windows", "cli-wsl"]`.

Vocabulary for filters: [the Analyze filters](../wire-analyze/references/filters.md).

## 2. Set the periods

- Resolve relative dates to exact local dates and state them: "this week" is the last 7 days including today; "last week" is the 7 days before that, or the previous calendar week (see the answer patterns).
- Prefer equal periods. If they differ, say so and compare rates, not counts.

## 3. Read the result

See [reading-comparisons.md](references/reading-comparisons.md). Key rules:

- Rate differences are in **percentage points**, not percent.
- Under about 20 calls on either side, lead with counts and say the rate is unstable.
- A difference shows *that* something differs, not *why*. Look for a cause with `wire-diagnostic` only if the user asks.

## Show it

Present with `wire-visualize`: a Grouped Bar Chart for several measures, a Slope Chart for one rate per item. Each `wire_compare` side has its own `wireView`; `wire_compare_periods` has one Compare view.

`compare_needs_wire` (Microsoft 365 Copilot sources): offer to open Compare in WIRE.

**Hidden activity:** when a result carries `hidden`, each side counts visible activity only. Say so and that some activity is hidden, without saying how much or when, and never suggest restoring it.

**Every answer** (details in [answer-patterns.md](../wire-visualize/references/answer-patterns.md)):
- Before querying: if the user's words have readings that give different WIRE answers ("errors", "last week", "slow", "usage"; see the reference) and nothing in the conversation settles it, ask once with `ask_user`, each reading as a prompt.
- Open with the result's `reading.interpretation` in one line.
- End with its `reading.alternatives` and `suggestions` as prompts the user can paste, and only those.
- `responseType: clarification`: ask once with `ask_user`, offering exactly its `options`. `rejection`: say what WIRE can do instead, without calling it an error.
