---
name: wire-compare
description: WIRE Compare. Use for two periods, tools, services, operations, sources, surfaces, prompt authors or models side by side. For one call against its peers use wire-diagnostic.
---

# WIRE Compare

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

For one call against its peers, switch to `wire-diagnostic` before choosing dates. The two-sided defaults and sample warnings below don't apply. For a ranking within one population use `wire-analyze`.

Use one comparison call with the requested `asked` topics where supported.

Load `wire-visualize` in the same step as this skill, before the first WIRE call.

## 1. Pick the tool by what's compared

| The user compares… | Tool | Each side |
|---|---|---|
| Two periods, same scope | `wire_compare_periods` | `baseline` and `later` dates, shared `filters`. WIRE's own Compare page, with change details. |
| Two tools, services, operations, sources, surfaces, chat states, outcomes or prompt authors, in one period or two | `wire_compare` | `a` and `b`, each with its own period and `filters` and a short `label` |
| Two response models | `wire_compare` with `filters.models` | State WIRE's attribution rule and rates with counts. For all models use `wire-analyze`. On rejection follow `next` without estimating rankings. |

Examples of `wire_compare` sides:

- workiq-ask against workiq-retrieve, last 30 days: `a: { label: "workiq-ask", days: 30, filters: { tools: ["workiq-ask"] } }`, `b` the same with `workiq-retrieve`.
- Human against Agent prompts: `filters: { promptAuthors: ["user"] }` against `["agent"]`.
- App against CLI: `filters: { origins: ["app"] }` against `["cli-windows", "cli-wsl"]`.

Vocabulary for filters: the `filters` reference (`wire_reference`).

## 2. Set the periods

- Use the requested dates, then the referenced view or retained scope. Otherwise default to 30 days for both sides. For a vague recent period such as "lately", start with 7 days and name the previous calendar week as the alternative.
- Resolve relative dates silently. Give the actual local dates. For ambiguous weeks use the `answer-patterns` reference (`wire_reference`).
- Keep unequal periods. "This year" means the calendar year through today. "Last year" means the full preceding calendar year unless matching dates were requested. Compare rates, not raw counts, across unequal periods.

## 3. Read the result

**Source coverage:** To check whether the compared histories account for all calls, follow `wire-analyze` with the same dates unless changed. Keep other histories separate from unknown ones.

For a two-sided comparison, see the `reading-comparisons` reference (`wire_reference`). Key rules:

- Keep WIRE's supplied warning once, even when the user didn't ask about sample size. Below 5 or with a missing count, its no-verdict warning replaces the caution for fewer than 20 calls. Never add a second warning. A missing count isn't zero. An empty side has no rate or difference.
- Give measured rates with their bases, both dated links and only the percentage-point change WIRE presents. If asked to judge the sample, explain the supplied limits and counts. An observed change doesn't establish reliability.
- For failure rates across two periods, compare failed calls out of all calls on each side. Don't filter to failures or subtract success from 100%: incomplete and unknown outcomes are separate. Keep the same measure in the headline, chart and closing.
- For a change in ranking, use a fresh `wire_compare` of the same periods and filters with the requested `groupBy`. Use its group change finding and chart instead of the overall comparison. Give both rates and the change for the named groups, including ties. Never rank from the ten listed alone or treat an absent group as zero. See the reference's "Which group got worse (or better) the most".
- A difference shows *that* something differs, not *why*. Look for a cause with `wire-diagnostic` only if the user asks.

## Chart the measured comparison

Use `wire-visualize` for measured comparisons, showing both sides in one unit. Each `wire_compare` side has its own view; `wire_compare_periods` has a single Compare view. Link the matching view or views after the chart.

**Hidden activity:** when a result carries `hidden`, each side counts visible activity only. Say so and that some activity is hidden, without saying how much or when, and never suggest restoring it.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Never estimate either side.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
