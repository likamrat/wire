# Plugin eval rounds

Use this for independent evaluation. Development's [quick test](quick-test.md)
shares the chat checks and factual standard, not the round or its scores.
This reference grants no operations.

## Agree on one round

Check the active [nomination](nomination.md) against its evidence and full
inventory. Respect the [deferred checks](nomination.md#review-the-whole-inventory),
including Windows Sandbox. Resolve mismatched revisions or counts, missing
inputs and duplicate cases before launch. Never fill gaps from another build.
Explain the decision this round can inform and what cannot be observed.
An independent study of grader reliability needs its own approval. It
cannot qualify the product or replace calibration.

Keep **hidden questions** private to evals. For each capability, have a fresh
independent writer create at least one question from the capability description,
not the reviewed wording. Keep the same intent and evidence needs. Check that
the available records can answer it. Store the wording and transcripts
separately from everything shared with development.

Show the exact list, hidden section and count, settings, setup limits and cost:
selected conversations including hidden × settings = planned slots, not
guaranteed grades. Merged turns stay in their parent conversation. Only the
user approves one numbered round directly with evals. Recheck nomination
and ownership at approval and before launch. Match advance approval to its
exact scope once. A different build, list, setting or repeat of a closed
round needs its own authority. Honor stops and pauses immediately.

Freeze candidate, list, settings, expectations, template and grading inputs.
Record approval and custody before changing state. Only an explicit user
decision through development changes settings for a future round. A change
of coordinator neither restarts nor renews a round.

## Before the first case

After approval, prepare setup, pages and [calibration](#calibrate-official-graders)
in parallel.

1. Setup alone controls the pair through handback. Verify development's
   saved proof of the fresh selected-agent installation reply. Never repeat
   or score that chat. Before each run and after any
   special state, independently match the healthy host, original store, loaded
   revision, sole enabled WIRE plugin, version, files (line endings aside) and
   every shipped skill and agent by name. A runtime ID alone is not a revision.
   Missing proof holds startup. Isolate any drift and reprove the baseline.
   A confirmed missing entry on the right build stops the round.
2. Use the [results template and check](eval-results.md), not an older copy.
   Open the checked casebook and results in separate Editor tabs in the round
   owner's session. Start with pending rows, "not started" and no scores.
   Keep the format fixed. On resume, reconcile saved evidence, sessions,
   archive receipts, ledger and pages by case and setting, not just totals.
   Resume only missing work. Never hand-edit the pages. If the tool is
   missing or rejects a stopped round with outstanding slots, report the
   limitation. Keep the last checked view and the real outstanding work.
   Never invent exclusions.
3. Start collection when setup passes and both pages are open. Keep collecting
   across approved settings even if grading is pending or calibration fails.

## Test chats

Use one fresh, minimized standalone app chat per case and setting, with
`session_kind: chat`, `coordinate_with_creator: false` and no checkout.
Verify the installed candidate, actual model, effort, audited agent choice
(WIRE or no agent) and first message: the literal question alone, without
a report-back instruction. Do not infer settings from the brief or silently
substitute a model. Mark unavailable proof unverified.
Invalidate a misconfigured attempt. Grade wrong routing from a correctly
configured chat. Apply the [contamination rules](#what-counts-as-contamination)
to both quick tests and rounds.

Check both directions on every turn. Did the intended message arrive in the
same chat with context intact? Did the ordinary reply appear there? Preserve
automatic sender instructions separately. A relayed follow-up or repost
does not prove a typed user turn. An accepted send is not a reply. Never
forward an answer to make it appear delivered. Distinguish repeated wording
and multiple events from visible copies. If capture cannot show how many
appeared, leave that unverified.

After valid setup, a reply sent only to the coordinator is a delivery miss.
Preserve it and retry once in a clean chat if safe. Two such misses count as
one unscored slot, not unavailable setup or a confirmed product failure.
Never repeat a possibly completed write. A completion summary alone in the
intended chat is a missed answer to grade, **not** a retry.

Save the transcript, settings, routing, delivery events, returned files,
visuals and relevant nested evidence. Check every turn, retry and exclusion.
WIRE reading records is not Work IQ activation. Trace actual skill loads,
agent starts and tool calls to their initiator. Flag confirmed unintended
activation immediately: it blocks release regardless of scores. Hold routes
at risk, not review of saved evidence. Never trigger a live call to investigate.

## What counts as contamination

| Present in a test chat | Treat it as |
| --- | --- |
| Normal app or user instructions, account memories and settings | Part of a real chat. Note once and grade normally. Mark down only visible interference with the answer. Never invalidate, pause or change settings for this. |
| What the setup adds: a checkout or repository skills and instructions, coordinator text, labels, hints, expected answers, test framing | Contamination. Fix the setup and retry in a fresh chat when safe. Never repeat a possibly completed write. |
| A wrong installed build or the wrong account | Invalid, with no product grade either way. For a wrong build, restore and prove the candidate before continuing. A wrong account is not permission to change sign-in: stop the affected runs and record why. |

## Run the cases

- Run and grade hidden cases exactly like known cases. Run approved exceptional
  states serially after ordinary cases. Restore and verify the baseline each time.
  For tool availability cases, verify required and absent tools from the
  initial inventory, not from a refusal. Never change real permissions or
  substitute a different setup.
- Start four eligible ordinary chats together and keep four answering, never
  more. Run fewer only for the tail, genuine dependencies or serial cases.
  For cases that require concurrency, verify actual overlap. Helpers earn no
  additional grades.
- Finish every required or triggered follow-up in the same chat. Save and
  confirm the transcript before starting the next eligible case in its place.
  Replace a chat that never starts rather than grading it. Retries never add
  planned slots.
- Send each required or triggered follow-up exactly once as written after the
  reply finishes. Never send an untriggered turn. Leave its branch unverified,
  neither credited nor excluded. Grade the otherwise complete conversation.
  If a required or triggered follow-up wasn't sent, mark the case not run,
  never pass or fail. Preserve each skipped condition.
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
| A test chat's clarifying question | Use only the script or a fact the case supplies. Otherwise record the unresolved turn. Never coach or invent a choice. Asking counts in the grade. |
| A tool permission, approval or plan prompt in a test chat | Never answer as the user or guess a grant. Mark that case not tested with the reason and continue the others; don't loop fresh chats into the same prompt. |

Log each one under "Things that asked": who asked, what, the answer and the
likely cause (a brief, the setup, or plugin or app behavior), and flag it on
the case's row. Never wait on the user with a tool that holds your turn, and
never relay a worker's question to the user.
Simulated consent never authorizes a real write, update or change of access.

## Grade

For quick tests and official rounds, give each answer to two independent
graders at high effort, one per designated model family. Give each only the
question, recorded facts (including tool results, delivery and visuals),
answer and frozen rules. Keep predictions, earlier judgments, development
claims and other answers out. Use separate graders across tested settings.

| Grade | What the user received |
| --- | --- |
| **Pass** | Usable as-is and meets all applicable requirements. |
| **Partial** | Only a missing or incomplete requirement, with no false or unsupported claim and no failure condition. |
| **Fail** | Anything untrue or asserted as fact without support in the records. Also an unusable non-answer, an explicit failure under the frozen rules or a confirmed missing ordinary reply after completion, subject to the [coordinator-only rule](#test-chats). |

Tag every factual Fail `untrue/unsupported`, even alongside an omission.
Read the entire answer, including links, charts and closing. A completion
note or nested answer alone is not an ordinary reply. Check the finding and
its placement against the rubric. Apply all presentation limits in the
brief: a duplicate answer or required detail only in a summary cannot earn
Pass. A ceiling never upgrades a Fail.

For each required or supplied visual, record delivery, accuracy and
usefulness separately. Check values, groups, periods, units and denominators
against the records. A wrong chart value
fails even with correct prose. Code alone does not prove rendering; missing
capture does not prove absence. Never penalize an omitted optional visual.

**Official rounds:** the grader opposite the tested model's family gives
the official grade. The same-family grader only cross-checks. On disagreement,
mark the case disputed and leave it pending. A fresh opposite-family
adjudicator decides from the recorded facts. Never vote, average or let the
coordinator decide. Use the stricter grade only for a grader's doubt about
one response, never to settle a split between graders.

## Calibrate official graders

Save one neutral checklist from the frozen brief, rubric and expectations.
Distinguish required, conditional and optional checks with their sources.
Use the same verbatim brief and checklist in every grader's kickoff,
including replacements, for blind and official review. Record each check
as met, missed or unverified with decisive evidence before assigning a
grade. Explain exceptions.

Calibrate afresh at round start. Both graders independently rate the same
ten approved blind samples. Give them byte-identical packets without prior
ratings or worked decisions. Seal both sheets before comparing. Require
**both** a pass-rate gap of at most ten percentage points and at most two
different case grades. Record both measures and which boundaries the samples
exercised. Compare recurring disputes with independent evidence. Agreement
does not establish correctness or repeatability. Exposed examples and close
variants are not unseen validation.

Hold only official grading, scores and the scored verdict until calibration
passes. Preserve failed attempts. Trace disputed checks to their sources.
Before another blind attempt, record what changed for both graders and why.
Never reroll for agreement. Refer unresolved rule conflicts to the user;
continue eligible collection. Start grading saved evidence once calibrated.

Apply verified user clarifications forward within their scope, including in
an approved round. A relay grants no permissions. Record and report the
decision and effect. Update both graders identically. Recalibrate before
grading under changed instructions, grader model or lineup. Rotation on the
same model or moving to an already calibrated setting is not a change.
A changed standard breaks the comparison baseline. Revisit sealed evidence
only with explicit permission. Never edit or regrade past rounds.

## Report and return control

Grade saved evidence as it arrives, in batches of about ten plus the tail.
Cap each batch at the grader's remaining allowance. Rotate after 12 official
cases. Save rows first. Replacements use the same model and brief, not the
predecessor's conversation. Serialize shared writes: lock, reread, update
only assigned case and setting keys and replace atomically.

Count each slot once from its final reviewed ledger row. Use the adjudicator's
decision for disputes, never provisional grader files or stale totals.
Check against the frozen plan by identity.
Refresh and verify the [results](eval-results.md) after captures, exclusions,
every grade batch, status changes and closure. Keep the same Editor tab.

- For each setting and overall: still to collect + awaiting judgment +
  graded + excluded = planned. An unavailable approved slot remains planned.
  Record publication, setup, safety or attempted delivery as the reason,
  with evidence, owner and next action. Keep untested branches separate.
  At normal closure graded + excluded = planned. A stopped incomplete round
  shows outstanding work, not a product failure.
- Graded = Pass + Partial + Fail. Pass rate = passes / graded. Coverage =
  graded / planned. Sum counts, never average percentages. No grades means
  **Not graded**, not zero. Label coverage provisional until reconciled.
- Show known and hidden pass rates side by side per model. Compare within
  capabilities before attributing a gap to tuning. For each hidden miss, share
  only the capability and visible problem. Ask development in the report to
  add the pattern to its quick test. Replace the hidden question for the next
  round.
- For trends, match completed calibrated rounds on template, round type,
  questions, setup, test setting, graders and rubric. A changed list starts
  a different overall baseline. Compare unchanged matched cases separately.
  Give the matched count, differences in coverage and limits. Report how
  often equivalent answers received the same judgment. Calibration cannot
  make different graders comparable.
- For a comparison under a different factual rule, show a separate reading
  in the results summary. Count `untrue/unsupported` Fails as
  Partial for that reading only. Show the adjusted counts and pass rates:
  moving a Fail to Partial changes neither passes nor graded totals. Keep
  official grades and the comparable-round chart unchanged.
- After grading, match quick predictions by exact question and setting. In one
  line in `runDetails`, count agreements, predicted Pass but graded Fail,
  the reverse and Partial results separately. Name the affected capabilities.
  Leave unmatched and ungraded cases out. If predictions are absent, say so.
  Never adjust grades to match.

Apply the approved criteria. Wrong figures, confirmed missing answers,
broken routing or capabilities, confirmed hangs, crashes and demo-breaking
answers mean Stop. Their absence alone does not establish readiness. Report
the verdict, what users can do, remaining failures and unproved tasks.
Restore and verify the frozen pair. Record actual handback or the remaining
hold in report and handoff.
Seal the report with final per-setting rows, decisions, comparisons and
evidence. After confirmed handback, verify the active development owner,
send only `Round report: [full path]` once and record the receipt. If
ownership or delivery is unclear, reconcile before sending. Stop regardless
of verdict. No extra setting, automatic round or release.

## Void or reset

Only void or reset an unsealed round when authorized. Clear its scores, rows
and charts in the same file and tab. Its status line reads only "not started", with
no reason, attempt marks, not-run or invalid marks, or links to the voided
attempt. Keep the reason, diagnostic links and the voided attempt's evidence in
a separate private diagnostics folder and the owner's handoff. Never delete
that evidence, and never count it toward scores, the comparison chart or
prompts safe to demo.

## Archive what you own

This applies only to the eval round owner and the sessions it created for
rounds; development workers and helpers stay under the user's control.

On every wake and after each capture batch, reconcile your round sessions
with archive receipts. Archive each finished session:

- a test chat once the saved transcript, follow-ups, events and artifacts
  reopen without the original session; don't wait for grading;
- a replaced grader or worker once its rows or output are saved;
- every chat and worker of a voided or reset run, once its evidence is in the
  diagnostics folder.

Record each receipt or remaining dependency. Check uncertain results before
retrying. Idle alone is not finished. Only answering test chats, current graders and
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

For a change to evaluation practice, have a fresh development owner check
the pattern against the active instructions and approved template, read-only.
Keep approved guidance generic and in development skills for the next
eligible build. A skill edit changes neither a running round nor its evidence,
the installed candidate or plugin skills.
