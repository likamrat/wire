# Reading comparisons

## `wire_compare_periods`

| Field | Use it for |
|---|---|
| `baseline.totals`, `later.totals` | Each side's calls, succeeded, failed, partial and no result recorded. |
| `comparison.outcomes.change` | Later minus baseline for each outcome share, in **percentage points** (`deltaUnit`), not relative percent. |
| `comparison.outcomes.*.binaryOutcomeCoverage` | Share with recorded success or failure. When below 100%, explain that partial and unknown outcomes remain in the base for both rates, not in either numerator. |
| `comparison.outcomes.overlap.sharedCount` | Calls counted in both periods, not the dates requested. |
| `comparison.matchingCallTiming` | Median call duration per period, with `status`. If the status isn't `comparable`, don't compare timing. |
| `baseline.topGroups`, `later.topGroups` | The busiest groups per period, with their own success rates. |
| `*.changeSummary` | Interactions in the period and how many were affected by an issue. |
| `resultComparison` | Changes in recorded result facts. `status` other than `available` means not comparable. |

`comparison` and `resultComparison` come with `details: true`. Use the returned dates and reading, including any adjustment WIRE reports. An unlisted group isn't necessarily absent: `topGroups` shows only the busiest groups. Say zero only for a measured zero.

### Which group got worse (or better) the most

- `wire_compare_periods` groups by service by default. Use a fresh `wire_compare` with `a` earlier, `b` later, the same filters and `groupBy` set to `tool`, `workload` or `endpoint`. Never reuse groups from chat.
- Only `groupChange.status: "complete"` supports ranking. Otherwise give the limitation without a ranking or movement chart. Neither side's ten busiest groups can establish the result.
- WIRE selects `largestDecline` or `largestRise` across all comparable groups using unrounded success rates. Use its prepared finding and chart, not a difference calculated from displayed percentages. Give the change in percentage points (later minus earlier), then both dated rates with counts and bases. Plot rates, not counts.
- For ties give every named group's `line`, the total tied (`tied`) and how many more (`moreTied`). Preserve the period-specific sample warning. For one comparable group, say so and keep both counts and bases beside the rates in the title, even when the change went the other way.
- Distinguish no comparable groups from no change in the requested direction. Keep WIRE's finding; don't substitute a winner.
- A group confirmed on one side only was absent on the other, not down to zero. It has no change to rank. Explain the gap if asked; don't list every excluded group or treat a missing rate as zero.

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
