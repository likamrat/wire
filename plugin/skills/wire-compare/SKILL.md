---
name: wire-compare
description: WIRE Compare. Use when the user asks to compare two periods of Work IQ activity in WIRE, such as this week versus last week, before and after a change, or November first half versus second half.
---

# WIRE Compare

Two named periods side by side, as WIRE's Compare page computes them.

Use `wire_compare_periods` with explicit `baseline` (earlier) and `later` dates and the same `filters` for both. WIRE computes the comparison in one call. Don't compute it yourself from two `wire_query` calls.

- Resolve relative dates to exact local dates and state them: "this week" is the last 7 days including today, and "last week" is the 7 days before that.
- Prefer periods of equal length. If they differ, say so and compare rates, not counts.
- If the user wants values inside each period ("for Mail and Calendar separately"), the `topGroups` per period give that without extra calls.

## Read the result

See [reading-comparisons.md](references/reading-comparisons.md) for which fields to use. Key rules:

- Rate changes are in **percentage points**, not percent.
- Small denominators swing widely. Under about 20 calls in either period, lead with counts and say the rate is unstable.
- A difference shows *that* something changed, not *why*. Look for a cause with `wire-diagnostic` only if the user asks.

## Show it

Present with the `wire-visualize` skill. `wireView` opens WIRE's Compare page with both periods.

A request involving Microsoft 365 Copilot sources may be refused with `compare_needs_wire`. Then offer to open Compare in WIRE instead.

**Hidden activity:** when a result carries `hidden`, WIRE compared visible interactions only. Say both periods cover visible activity and that some activity is hidden, without saying how much or when, and never suggest restoring it.

**Every answer** (details in [answer-patterns.md](../wire-visualize/references/answer-patterns.md)):
- Before querying: if the user's words have readings that give different WIRE answers ("errors", "last week", "slow", "usage"; see the reference) and nothing in the conversation settles it, ask once with `ask_user`, each reading as a prompt.
- Open with the result's `reading.interpretation` in one line.
- End with its `reading.alternatives` and `suggestions` as prompts the user can paste, and only those.
- `responseType: clarification`: ask once with `ask_user`, offering exactly its `options`. `rejection`: say what WIRE can do instead, without calling it an error.
