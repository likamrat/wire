# Plugin eval rounds

Use this reference when you own, brief or change how a WIRE plugin eval round
runs: test chats, grading, the round report, voids and resets. It neither
starts a round nor grants an operation; the user approves each round.

## Before each nomination (development only)

For each weak capability, write a few fresh questions from its description
and add them to the quick test. Vary the situation or decision; paraphrases
don't count. Never request or use hidden questions. Never run the quick test
while an evaluation round holds the installation.

In the nomination, list every question the quick test covered, new or retained,
with its capability and expected pass or fail. Keep these predictions separate
from independent grades. They don't change the approved round or its results.

## Before the first case

For a new round, use the [results template and check](eval-results.md) before
opening the page, after each grade batch and at closure. Never switch formats
partway through a round or replace an explicitly approved round template.

1. **Prove the exact installed candidate.** The build owner already ran the
   [plugin load preflight](../../wire-end-to-end-delivery/references/build-delivery.md#plugin-skills-and-agents-load)
   (metadata and load by name). Before the first case, the round owner proves the
   installed copy: the plugin reports the candidate's version, its files match
   the candidate's plugin folder (line endings aside), and one fresh chat with the
   WIRE agent selected answers from that version with every shipped skill and
   agent available by name. A missing entry stops the round before any case and
   becomes the verdict's reason. Prove it again after any special state.
2. **Open a new report.** Create the round's own file from the approved results
   template and, before the first case, open it in a new tab of the round
   owner's own canvas, the one the user reads, not only in a worker's session.
   Name the tab for the version and round and show "not started" rather than
   zero scores. Never reuse an earlier round's file or tab.
3. **Keep identities apart.** The report names only the candidate under test.
   Earlier builds appear only on the comparison chart, which includes only rounds
   with the same template, round type, prompt list and model settings; a changed
   prompt list is not like-for-like. With none, it says there is nothing to
   compare yet.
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
- Four chats answer from the first batch onward: start four together, never a
  solo probe, never more than four. A slot frees only when its case is finished,
  including every required or triggered follow-up. Then save the transcript,
  confirm the file exists and start the next case while cases remain. Refilling
  never skips a later turn another case still needs. A chat that never starts
  is replaced, not graded.
- Send a scripted follow-up exactly as written, after the reply finishes. Send
  a conditional one only when its condition holds; if the condition never held,
  nothing is missing. A case is not tested only when a required or triggered
  follow-up wasn't sent: mark it not run, never pass or fail.
- During a round: no test suites, load, stress or repeat loops, and no Computer
  Use or Browser Use; the answering chats are the only load on the host.
  Record anything stuck past two minutes and move on. Fresh-machine (Windows
  Sandbox) checks run last, after every approved run is graded.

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
- Grade saved transcripts only, as the user would read the reply. In doubt, the
  stricter grade wins. Update the report after every grading batch.
- Paste the saved grader brief word for word into every grader's kickoff, adding
  only the round folder and the next transcript.
- After a grader has graded 12 chats, replace it with a fresh grader on the same
  model. The outgoing grader finishes its transcript and saves its rows; the
  successor resumes from the persisted grades and report, never the old
  conversation. Rotation never changes a grade or the rubric. A rubric fix
  means regrading every round that used it.

## Void or reset

Return the current report to "not started": the same file and tab, with its
scores, rows and charts cleared. Its status line reads only "not started", with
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
continuing setup or fresh-machine workers stay open, along with anything whose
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
