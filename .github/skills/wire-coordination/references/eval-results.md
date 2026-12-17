# WIRE evaluation results

Use this for a **new** round's private Markdown page. Keep the approval,
grading, calibration and reset rules in [eval rounds](eval-rounds.md).
Leave active and sealed rounds alone. This tool never starts WIRE or a test.

## One page per round

1. In the round owner's private folder, export `results.json` from the
   approved plan and the latest saved grades. Use the [invented example](../assets/example.json)
   for the shape, not its numbers. Don't maintain a second set of scores.
   Reconcile prompt numbers and model labels with the plan, not just the total.
2. Run the [offline checker](../scripts/eval-results.mjs) with Node.js 24+
   from the tooling checkout, **outside the answering chats**. The script
   uses the [one page template](../assets/round-results-template.md).

   ```powershell
   $tool = '.\.github\skills\wire-coordination\scripts\eval-results.mjs'
   node $tool $snapshot --write
   node $tool $snapshot $page
   ```

   `$snapshot` is the full path to `results.json`. `--write` checks a staged
   page, replaces only the round's page beside the snapshot and checks it
   again. `$page` is the printed path, `wire-eval-<build>-r<round>.md`.
   The second command is read-only. On a nonzero exit, keep the previous
   view, correct the export or template and recheck. Never edit a score in
   Markdown to make a check pass.
3. Before the first case, open the checked file in a **new Editor tab in the
   round owner's session**. Name it for the exact build and round. Keep it
   open. After **every grade batch**, save the grades, export again, check
   and refresh that same file and tab. Do the same on resume, a change of
   status and closure. Don't save a stale Editor buffer over the file.
4. Read the preview. Confirm the first sentence explains what works or
   still goes wrong in everyday language. Keep the question list below the
   scores. Check the rendered axes, labels, evidence links and the last
   table. A file check cannot prove wording quality, screen rendering, that
   the Editor stayed open or that the export includes the newest batch.

## What to export

- `build` is the exact version tag including the candidate suffix. `round`
  is its positive round number. `models` lists the approved settings in
  display order, including effort when needed. `planned` is the frozen slot
  count. One selected conversation per model is one slot, not one per turn,
  helper, retry or grader. Keep `prompts` in plan order.
- Each row has a unique `number`, a `kind` of `known` or `hidden`, and
  `grades` keyed by the exact model labels. Give known rows a short, plain
  `prompt`. Never export hidden wording or private excerpts, including in
  explanations. Use `pending`, `pass`, or an object with `status` of
  `partial`, `fail` or `excluded` and a short `reason`. Use one primary
  cause per partial or failure. Only known prompts passing on every model
  are green in **Prompts safe to demo**.
- Start with `state: "not started"` and all slots pending. For `"in progress"`,
  supply a short `summary` and `activity` (what's running or waiting).
  Set `calibrated: true` only after calibration. The `summary` is one line
  of at most 280 characters, without a list or hand-calculated scores.
  For `"complete"` or `"stopped"`, supply the owner's actual `verdict`.
  Reconcile unrun slots with reasons before closing. Never invent a grade.
  Graded + excluded + pending = planned; at closure pending must be zero.
- Pass rate is passes / graded. Coverage is graded / planned. Known and
  hidden use their own graded denominators. Zero passes is a measured 0%;
  no grades means **Not graded**, below the chart, never a zero bar.
  The charts are inline Mermaid `xychart-beta` only. No images, cards,
  progress bars or literal `\n` in the page.
- `history` is optional. Include only completed, calibrated earlier results.
  Use the same nonempty `basis` only after verifying identical template,
  round type, selected cases, setups, model settings, graders and rubric.
  Change it when any of these change. Each prior row gives its `round`,
  `basis`, `passed` and `graded`. The line compares overall passes / graded,
  never an average of model percentages. Omit history if unsure.
- `deferred` names unverified checks outside the plan, including any
  deferred setup. `questions` records who asked, what, the answer and likely
  cause. Use empty arrays when none. Keep the private `evidence/grades.csv`
  and `transcripts/` links relative to this round. Don't paste transcripts.
