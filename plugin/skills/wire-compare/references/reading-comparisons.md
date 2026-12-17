# Reading comparisons

## `wire_compare_periods`

| Field | Use it for |
|---|---|
| `baseline.totals`, `later.totals` | Calls, succeeded, failed and no result per period. |
| `comparison.outcomes.change` | Change in each outcome share, in **percentage points** (`deltaUnit`). |
| `comparison.outcomes.*.binaryOutcomeCoverage` | How many calls had a recorded success or failure. Below 100%, rates exclude unknown results. Say so. |
| `comparison.outcomes.overlap` | Calls counted in both periods. Normally 0; a nonzero value means overlapping dates. |
| `comparison.matchingCallTiming` | Median call duration per period, with `status`. If the status isn't `comparable`, don't compare timing. |
| `baseline.topGroups`, `later.topGroups` | The busiest groups per period, with their own success rates. |
| `*.changeSummary` | Interactions in the period and how many were affected by an issue. |
| `resultComparison` | Changes in recorded result facts. `status` other than `available` means not comparable. |

Wording:

- "Success rose from 91.1% (113 of 124) to 94.9% (112 of 118), up 3.8 percentage points."
- Never say "up 4%" for a percentage-point change.
- When a group appears in only one period, say it was absent, not "dropped to zero", unless WIRE shows zero calls.

### Which group got worse (or better) the most

- `wire_compare_periods` groups by service (WIRE's default), so its `topGroups` are services. For a tool, run a fresh `wire_compare` instead: `a` the earlier period, `b` the later one, the same filters, `groupBy: "tool"`. Never answer from groups remembered from earlier in the chat.
- When `groupChange.status` is `complete`, `largestDecline` (or `largestRise` for "better") is WIRE's pick over every group counted on both sides. Use the prepared finding and chart when available. If only one tool, service or operation was comparable, say so and keep the period-specific sample warning. The chart may show counts alongside the rates so a single success isn't mistaken for a reliable trend. For ties, give every named group's `line`, the number tied (`tied`) and how many more share the change (`moreTied`).
- Otherwise rank only the groups listed on both sides, by the change in their `successPercent` (later minus earlier, in percentage points, one decimal), never by `calls` or list order. Each list holds only that side's 10 busiest groups, so say "among the groups shown" unless both lists have fewer than 10 groups.
- Give the change, then both sides' rates with their counts, each side named by its dates: "workiq-fetch dropped 30 percentage points: 100% (10 of 10) Dec 1 to Dec 7, 70% (7 of 10) Dec 8 to Dec 14."
- A group on one side only has no change to rank. Explain that gap if the user asks about it. Don't list every excluded group or treat a missing rate as zero.

## `wire_compare`

| Field | Use it for |
|---|---|
| `a`, `b` | Each side's `label`, `period`, `filters`, `totals` (calls, succeeded, failed, success percent), `interactions`, `durationMs` (median and p95) and `topGroups`. |
| `difference` | `b` minus `a`: calls, failed, `successPoints` (percentage points) and `medianMs`. Each side's `durations` gives the times in seconds to quote. |
| `groupBy` | How `topGroups` were broken down: tool, workload or endpoint. |
| `a.wireView`, `b.wireView` | Each side as WIRE's Analyze page. |

- Name each side by its `label`, then its period, for example "workiq-ask, <from> to <to>".
- The two sides can overlap (the same call can match both); say so when the filters overlap.
- Durations are per call, start to completion. A missing median means no timed calls on that side.
