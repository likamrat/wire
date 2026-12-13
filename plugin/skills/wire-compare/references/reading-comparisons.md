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

A follow-up such as "which tool got worse the most?" is answered from the same result, its periods and filters unchanged:

- Pair `baseline.topGroups` and `later.topGroups` by `label`. Each group's change is its later `successPercent` minus its baseline `successPercent`, in percentage points, one decimal.
- Rank by that change, the largest drop first (largest rise for "better"), never by `calls` or list order: the lists are ordered by volume.
- Give the group's change, then both periods' rates with their counts, each period named by its dates: "workiq-fetch dropped 30 percentage points: 100% (10 of 10) Dec 1 to Dec 7, 70% (7 of 10) Dec 8 to Dec 14."
- Each list holds only that period's 10 busiest groups. A group in only one list has no change to rank: say it wasn't among the other period's busiest, never that it fell to zero.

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
