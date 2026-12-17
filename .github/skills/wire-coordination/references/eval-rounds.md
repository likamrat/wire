# Plugin eval rounds

Use this reference when you own, brief or change how a WIRE plugin eval round
runs: test chats, grading, the round report, voids and resets. It neither
starts a round nor grants an operation; the user approves each round.

## Before each nomination (development only)

For each weak capability, write a few fresh questions from its description
and add them to the quick test. Vary the situation or decision; paraphrases
don't count. Never request or use hidden questions. Never run the quick test
while an evaluation round holds the installation.

After an answer change is installed, check the affected questions, past misses
and nearby behavior that should still work. Use a fresh, minimized standalone
chat per case, without a checkout or coordination with the creator. Verify the
installed candidate, approved model, effort, agent choice and first message
(prompt alone, no report-back instructions). Invalidate a misconfigured
attempt, but grade wrong routing from a correctly configured chat.

Give fresh independent reviewers only the question, recorded facts, reply and
frozen rubric. Apply the [same factual standard](#grade). Settle disputes
from the evidence. Fix setup errors or return product misses to the fix owner.
Recheck affected cases. Resolve known quick-test gaps before nomination.

Mark each question **repeated** or **new**. Report passes / graded separately
for each group on each model. In the nomination, list every question, its
capability, group and expected pass or fail. These predictions never count
as official grades or change the approved round or its results.

## Agree on one round

Development reviews every case against the candidate, in parallel with
installation where safe. Reuse valid review work; recheck changes and their
dependencies. Nominate only after installation is proved and review is complete.
The independent round owner accounts for each reviewed case once: selected,
explicitly deferred or not selected. List deferred cases by name as unverified.
Only selected cases enter the plan. Resolve missing or duplicate cases before
launch.

Nomination is not approval. The user approves one numbered round with the
independent round owner. Freeze its candidate, selected cases and settings.
Only an explicit user decision through development changes the settings for a
future round. Neither a template nor a verdict adds work or starts another round.

## Before the first case

For a new round, use the [results template and check](eval-results.md) before
opening the page, after each grade batch and at closure. Never switch formats
partway through a round or replace an explicitly approved round template.

1. **Prove the exact installed candidate.** The build owner already ran the
   [plugin load preflight](../../wire-end-to-end-delivery/references/build-delivery.md#plugin-skills-and-agents-load)
   (metadata and load by name). The independent round owner verifies development's
   saved proof that the WIRE agent answered normally from the candidate in the
   ungraded installation chat. Do not repeat that chat. Before the first case
   and after any special state, verify the installed version, matching plugin
   files (line endings aside) and availability of every shipped skill and agent
   by name. A confirmed missing entry stops the round and becomes the verdict's
   reason.
2. **Open a new report.** Use the approved template for layout. Before the
   first case, open the round's own file in a new tab of the round
   owner's own canvas, the one the user reads, not only in a worker's session.
   Name the tab for the version and round and show "not started" rather than
   zero scores. Never reuse an earlier round's file or tab.
   Match report and ledger by case identity, not just totals: one planned slot
   per selected case per approved setting. On resume, reconcile saved evidence
   and grades with those slots and resume only missing work.
3. **Keep identities apart.** The report names only the candidate under test.
   Earlier builds appear only on the comparison chart. Compare only calibrated
   rounds with the same template, selected cases, setups, settings, graders
   and rubric. With none, it says there is nothing to compare yet.
4. **Save one grader brief** (rubric, grading instructions, how to update the
   report and grade ledger) before the first grader starts.

## What counts as contamination

| Present in a test chat | Treat it as |
| --- | --- |
| What the Copilot app adds to every new chat by itself: account memories, app or user instructions, normal settings | Part of a real user's chat. Note it once in the run details and grade normally; mark an answer down only when it visibly follows that text instead of the question. Never invalidate, pause or hold the chat or round, toggle the user's settings, or wait for the user to change them. |
| What the round's setup adds: a checkout or repository skills and instructions, coordinator text, labels, hints, expected answers, test framing | Contamination. The chat is invalid; fix the setup and run the case again in a fresh chat. |
| A wrong installed build or the wrong account | Invalid, with no product grade either way. For a wrong build, restore and prove the candidate before continuing. A wrong account is not permission to change sign-in: stop the affected runs and record why. |

## Run the cases

- One case per new standalone chat without a checkout, with the listed agent
  choice and the run's model set and confirmed. The first message is the prompt
  alone; confirm that in the transcript before trusting the result.
- Start four eligible ordinary chats together and keep four answering, never
  more. Run fewer only for the tail, genuine dependencies or serial cases.
  For cases that require concurrency, verify actual overlap. Helpers earn no
  additional grades.
- Finish every required or triggered follow-up in the same chat. Save and
  confirm the transcript before starting the next eligible case in its place.
  Replace a chat that never starts rather than grading it. Retries never add
  planned slots.
- Send a scripted follow-up exactly as written, after the reply finishes. Send
  a conditional one only when its condition holds; if the condition never held,
  nothing is missing. If a required or triggered follow-up wasn't sent, mark
  the case not run, never pass or fail.
- During a round: no test suites, load, stress or repeat loops, and no Computer
  Use or Browser Use; the answering chats are the only load on the host.
- Monitor progress. Elapsed time alone is not a deadline, a failure or a reason
  to retry or discard a reply. Grade a slow but completed answer on what the
  user received. A pending reply is not missing. Record evidence of a stall
  or of completion without a delivered answer before reporting either.

## Questions, permissions and approvals

Every worker brief says not to ask the user. On every wake, check every worker
and test chat for pending input, answer what is within your authority, and keep
the other cases moving:

| Pending input | Response |
| --- | --- |
| A worker's question | The choice that keeps the user's data safe and the round moving; fix the brief that missed it. |
| A test chat's clarifying question | A plain reply that adds no hint or expected answer. Asking counts in that case's grade. |
| A tool permission, approval or plan prompt in a test chat | Never answer as the user or guess a grant. Mark that case not tested with the reason and continue the others; don't loop fresh chats into the same prompt. |

Log each one under "Things that asked": who asked, what, the answer and the
likely cause (a brief, the setup, or plugin or app behavior), and flag it on
the case's row. Never wait on the user with a tool that holds your turn, and
never relay a worker's question to the user.

## Grade

- A run is never graded by the model family that answered it.
- Calibrate graders independently on the same blind samples. Until calibration
  passes, continue eligible collection but hold official grades, scores and
  the scored verdict. Give all graders the same approved clarifications and
  recalibrate before grading under them. A changed standard starts a new
  comparison baseline.
- In quick tests and official rounds, use saved transcripts and evidence only.
  Check the whole visible reply, including visuals. Any false claim or fact
  asserted without support is **Fail**. Tag it `untrue/unsupported` even if
  the reply also omits something. Reserve **Partial** for missing or incomplete
  information alone. Keep any comparison under a different rule separate
  from actual grades. In doubt about a reply, use the stricter grade.
  Update the report after every official grading batch.
- Report pass rate (passes / graded slots) and coverage (graded / planned
  slots). If an approved case cannot run on a setting, keep that slot in the
  plan as excluded with its reason, not as a deferral. Show outstanding work
  separately. At normal closure every planned slot is graded or excluded
  exactly once. Stop after the approved round, regardless of verdict.
- Paste the saved grader brief word for word into every grader's kickoff, adding
  only the round folder and the next transcript.
- After a grader has graded 12 chats, replace it with a fresh grader on the same
  model. The outgoing grader finishes its transcript and saves its rows; the
  successor resumes from the persisted grades and report, never the old
  conversation. Rotation never changes a grade or the rubric.
- Revisit a sealed result only with explicit user permission. Never edit or
  regrade earlier rounds. Record the evidence, the decision and its effect on
  future grading separately from the original results.

## Void or reset

Only void or reset an unsealed round. Clear its scores, rows and charts in
the same file and tab. Its status line reads only "not started", with
no reason, attempt marks, not-run or invalid marks, or links to the voided
attempt. Keep the reason, diagnostic links and the voided attempt's evidence in
a separate private diagnostics folder and the owner's handoff. Never delete
that evidence, and never count it toward scores, the comparison chart or
prompts safe to demo.

## Archive what you own

This applies only to the eval round owner and the sessions it created for
rounds; development workers and helpers stay under the user's control.

On every wake, list your round sessions and archive each finished one:

- a test chat once its full transcript, follow-ups included, is saved and
  confirmed; grading reads the saved copy, so don't wait for grading;
- a replaced grader or worker once its rows or output are saved;
- every chat and worker of a voided or reset run, once its evidence is in the
  diagnostics folder.

Idle alone is not finished. Only answering test chats, current graders and
continuing setup workers stay open, along with anything whose
evidence isn't saved yet or that the user protected. Never archive a session
you didn't create, delete evidence or ask for routine approval to archive.
Before reporting a round or reset done, confirm none of your finished sessions
remains open.

An outgoing round owner closes its own finished sessions before handing off,
and hands over only live responsibilities, each with its saved state. A
successor never archives its predecessor's sessions.

## Boundaries

A round never grants publication, archiving outside your ownership, bypassing a
native approval, or changing the installed candidate or host outside the round's
custody.

A change to how evals run is development intake for the next build: assess it
as a new or improved development skill or reference. It never changes a running
eval coordinator, a round in progress, the installed candidate or plugin skills.
