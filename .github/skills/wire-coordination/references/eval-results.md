# WIRE evaluation results

Use this for a **new** round's private Markdown page. Keep the approval,
grading, calibration and reset rules in [eval rounds](eval-rounds.md).
Leave active and sealed rounds alone. This tool never starts WIRE or a test.

## Start with the decision

Open **results** first. A reader should be able to decide whether to trust
the answers without scrolling through a single batch update. Use the title,
one status line and link to **details**, then these sections in order:

1. **The answer:** up to three short bullets. State what works, the biggest
   remaining problem and its consequence. No timestamps or running commentary.
2. **Scores:** pass rate, change in percentage points since the last comparable
   round, known and hidden rates. Keep coverage distinct from pass rate.
3. **What's still wrong:** up to eight causes by affected answers, with
   one example question per cause. Write reasons in plain language.
4. **What got better:** up to five matched answers that improved.
5. **Not tested:** count exclusions separately from checks outside the plan.
6. **Prompts safe to demo:** green first, up to five examples. The full
   table ends the details page.

Keep results within 60 lines and 400 words outside tables and charts.
Use **details** for all prompt rows, run details, causes, exclusions, changes,
evidence, Windows Sandbox, things that asked and logs. Never append a status
paragraph or batch history to results. On the results page, details page and
casebook, keep navigation to a short vertical list with one link per line.
Never join links with middle dots.

## One linked pair per round

1. In the round owner's private folder, export `results.json` from the
   approved plan and the latest saved grades. Use the [invented example](../assets/example.json)
   for the shape, not its numbers. Don't maintain a second set of scores.
   Reconcile prompt numbers and model labels with the plan, not just the total.
2. Run the [offline checker](../scripts/eval-results.mjs) with Node.js 24+
   from the tooling checkout, **outside the answering chats**. The script
   uses [one template for both pages](../assets/round-results-template.md).

   ```powershell
   $tool = '.\.github\skills\wire-coordination\scripts\eval-results.mjs'
   node $tool $snapshot --write
   node $tool $snapshot $page
   node $tool --check-navigation $casebook
   ```

   `$snapshot` is the full path to `results.json`. `--write` stages and checks
   both pages beside it, updating `wire-eval-<build>-r<round>-details.md`
   before `wire-eval-<build>-r<round>.md`. `$page` is the printed **results**
   path. The second command checks both files without writing. If the round
   has a casebook, run the last command on its path before opening or refreshing
   it. This checks only navigation, never grades. On a nonzero exit, keep the previous
   view, correct the export or template and recheck. Never edit a score in
   Markdown to make a check pass.
3. Before the first case, open the checked file in a **new Editor tab in the
   round owner's session**. Name it for the exact build and round. Keep it
   open. After **every grade batch**, save the grades, export again, check
   and refresh that same file and tab. Do the same on resume, a change of
   status and closure. Don't save a stale Editor buffer over the file.
4. Read the preview. Confirm the first bullet explains what works or
   still goes wrong in everyday language. Follow the link to details and
   back. Check the rendered axes, labels, evidence links and the last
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
  supply `summary` (one finding or an array of up to three, each a single
  line of at most 280 characters) and `activity` (what's running or waiting, in
  details only). Set `calibrated: true` only after calibration.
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
  Change it when any of these change. Provide earlier snapshots in increasing
  round order, omitting their nested history. Match the same prompt numbers,
  labels, kinds and models. Use only the last comparable snapshot for model
  changes and improvements (fail to partial or pass, partial to pass).
  The line compares overall passes / graded, never an average of model
  percentages. A prior record with only `round`, `basis`, `passed` and
  `graded` can support the line but not individual changes. Omit if unsure.
- `deferred` names unverified checks outside the plan, including any
  deferred setup. `questions` records who asked, what, the answer and likely
  cause. `runDetails` and `logs` are optional arrays of single-line notes;
  `sandbox` is a short description of the actual setup or deferral. Clear
  attempt-specific entries on reset. Keep the private `evidence/grades.csv`
  and `transcripts/` links relative to this round. Don't paste transcripts.
