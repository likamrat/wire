# WIRE evaluation results

Adopt only for new private rounds. Never migrate active rounds or change
sealed results. [Eval rounds](eval-rounds.md) governs approval, calibration
and grading. The offline checker doesn't start WIRE, run tests or grade.

## Start with the decision

Open **results** first. Keep the [template](../assets/round-results-template.md)
order: title, one status line, details link, then:

1. **The answer:** up to three plain bullets on what works, the biggest
   obstacle and its consequence. Improvement alone doesn't prove the task.
2. **Scores:** pass rates by setting, known and hidden rates, percentage-point
   change from the last comparable round. Show coverage separately.
3. **What's still wrong:** up to eight causes by affected answers, one example
   question each. For hidden cases give only capability and visible problem.
4. **What got better:** up to five matched improvements.
5. **Not tested:** exclusions by reason, separate from out-of-plan deferrals.
6. **Prompts safe to demo:** up to five known prompts, green first.
   Green requires every setting to pass; otherwise red.

Limit results to 60 lines and 400 words outside charts and tables. No
timestamps, commentary or extra status paragraphs. **Details** holds run
information, all prompt rows, causes, changes, exclusions, Windows Sandbox,
evidence, Things that asked, logs and the full demo table last. On both pages
and the casebook, use short vertical navigation, one link per line, never
middle-dot rows.

## One linked pair per round

Export the approved plan and latest committed ledger to `results.json` in
the round owner's private folder. Match prompt numbers and model labels,
not totals alone. Use the [example](../assets/example.json) for shape only.
Never keep parallel scores.

From the tooling checkout outside answering chats, run the [checker](../scripts/eval-results.mjs)
with Node.js 24+. Set `$snapshot` to the full JSON path and `$page` to the
results path printed by `--write`:

```powershell
$tool = '.\.github\skills\wire-coordination\scripts\eval-results.mjs'
node $tool $snapshot --write
node $tool $snapshot $page
node $tool --check-navigation $casebook
```

`--write` stages and checks both files beside the snapshot, publishing
`wire-eval-<build>-r<round>-details.md` before `wire-eval-<build>-r<round>.md`.
The second command verifies both without writing. Run the last on the casebook
path before opening or refreshing it; it checks navigation only.

If unavailable or rejected, report why and keep the last checked view.
Recheck corrected inputs or tooling before refreshing. Never hand-edit pages
or overwrite from a stale buffer.

Before testing, open checked results in a new Editor tab named for the exact
build and round in the owner's session, separate from the casebook. Keep it
open. On resume, captures, exclusions, every grade batch, status changes and
closure, save rows first, export, check and refresh the same file and tab.
Check freshness against committed rows every wake.

Inspect each render, especially first exclusions and grades. Check that the
first bullet explains the outcome plainly. Verify headings, spacing, tables,
chart titles, axes, labels, accessibility text, evidence links and final table.
Follow details and back.
File checks prove neither rendering nor freshness.

## What to export

**Plan:** exact `build` tag including suffix, positive `round`, approved
`models` in display order with effort where needed. Freeze `planned` at
selected conversations times settings, including hidden and excluded slots.
Turns, helpers, retries and graders add none.

**Rows:** keep `prompts` in plan order with unique positive `number`,
`kind` (`known` or `hidden`) and `grades` keyed by every exact model label.
Only known rows have a short plain `prompt`. Never export hidden wording
or private excerpts, even in reasons. Use `pending`, `pass` or an object
with `status` (`partial`, `fail`, `excluded`) and one short primary `reason`
in plain language.

**State:** start with `state: "not started"`, all pending. Otherwise give
`summary` as one finding or an array of one to three, each one line up to
280 characters. For `"in progress"` include `activity` (running or waiting,
details only). Require successful calibration before `calibrated: true` or
scores. Only `"complete"` and `"stopped"` take the owner's actual `verdict`
(40 characters maximum). Graded + excluded + pending = planned. Closure
requires zero pending and reasons for unrun slots. If stopped with outstanding
slots, report them and the tool limitation; retain the last checked view.
Never invent grades or exclusions.

**Charts:** inline Mermaid `xychart-beta` only. No images, cards, chart files,
progress bars or literal `\n`. Plot pass rate (passes/graded) per setting
on a shared 0–100% axis. Check settings on the x-axis and exact percentages
and passes/graded below the bars; report placement gaps. Plot measured zero;
list ungraded settings below as **Not graded**, without bars. Known and
hidden rates use their own graded counts. Keep coverage (graded/planned),
pending and exclusions in tables. Coverage stays provisional until reconciled.

**Trends:** optional `history` needs [comparable rounds](eval-rounds.md#report-and-return-control).
Match completed calibrated rounds on template, round type, cases, setups,
settings, graders and rubric. Change the nonempty `basis` on any difference.
Supply earlier snapshots in increasing round order without nested history;
match prompt numbers, labels, kinds and models. Plot overall passes/graded,
never averaged percentages. Omit uncertain history. Without a comparable
round, explain why in one sentence instead of drawing a line.
Use only the last comparable snapshot for model changes and improvements
(fail to partial or pass, partial to pass). Aggregate-only `round`, `basis`,
`passed`, `graded` support the line alone; never substitute older rows.

**Details:** `deferred` lists out-of-plan checks and setups by name and reason.
Describe Windows Sandbox setup or deferral in `sandbox`. Record `questions`
with who asked, what, answer and likely cause. Optional `runDetails` and
`logs` hold arrays of single-line notes. Distinguish excluded prompts from
affected settings, uncollected from ungraded. Link private `evidence/grades.csv`
and `transcripts/` relative to the round; never paste transcripts. Clear
attempt-specific entries on [authorized reset](eval-rounds.md#void-or-reset).
