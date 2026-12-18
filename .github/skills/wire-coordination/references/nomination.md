# Nominate a test build for plugin evaluation

Development prepares one frozen host and plugin pair and one reviewed list
for the [round decision](eval-rounds.md#agree-on-one-round). Keep intake
closed until installation, review, required quick checks and inputs are
verified. This is a test build for plugin evaluation, not release approval.

## Review the whole inventory

One review owner accounts for every question on each combined build.
Start alongside the build and installation where safe. Name the user goal,
what should change and the decision the evidence will inform. Reuse review
only where the behavior, dependencies and criteria still match. Revisit
affected cases and broaden the check if the impact is unclear.

Check natural wording, capability, risk, required evidence, starting state,
agent choice, permissions and whether the answer can be graded fairly.
Keep expectations separate from the exact conversation. Include follow-up
text, conditions, clarification facts and stopping point. Check what the
setup can prove about delivery. Similar wording can hide different risks.

Give every reviewed question one disposition and a reason:

| Disposition | Record |
| --- | --- |
| Selected | The conversation proposed for the round and what it tests. |
| Merged | The parent conversation, exact turn, setup and trigger that preserve each distinct check. |
| Deferred | The unverified case, missing prerequisite, owner and next action. |
| Not selected | Why the script stays in the inventory but outside this plan. |

A merge adds no slot. Follow the parent's selection and eligibility. If
the parent is omitted or the required turn never happens, the merged check
is not covered. Distinguish retained scripts outside selection, deliberate
deferrals and selected cases awaiting setup.

Keep deferred Windows Sandbox checks unverified and unrun.
List them once, outside execution, scores and completion.
Distinguish stopped-host startup from installation requiring publication.
Do not prepare or request a Sandbox for deferred checks. Never substitute a
different setup.

Show the full inventory and one recommended list together in the Editor.
Apply existing decisions, flag proposals and derive counts from rows. For
a repair, pair the original miss with a working neighbor and name the fact
or action that must improve. Explain what local proof settles, what needs
an installed answer and what the setup cannot show. State the cost and
limits of narrowing or reordering. Recheck previous exclusions. Resolve
omissions and duplicates. Selection changes neither scope nor permissions.

## Seal and prove both halves

Verify the user's installation decision, its scope (one build or later
builds of the same version too), cutoff and holds. Check the matching evals
handoff. If authority or handback is unclear, or evals retains control
including during grading, prepare locally only. Do not overwrite its nomination.
Resume a matching cutoff at its first missing proof. Reconcile uncertain
pushes or installs before retrying.

1. Follow [build delivery](../../wire-end-to-end-delivery/references/build-delivery.md).
   Account for included and omitted outcomes. Resolve findings affecting the
   build before sealing. Include content needed for safe installation or
   tested behavior even in intermediate builds. Follow the
   [release guidance](../../wire-end-to-end-delivery/SKILL.md#2-follow-the-affected-path):
   finish all shipping documentation before sealing the candidate for final
   evaluation. Later edits need a different candidate.
2. Build stamps both halves with the next unused test number. Record source,
   stamped revision and exact differences. Preflight the sealed artifact in
   a disposable home: check metadata, descriptions under 1,024 characters
   and every skill and agent by name. Confirm safe recovery, close prior
   intake and recheck custody before switching. Build verifies the authorized
   test-channel push and retains repository, full branch, commit and owner
   for cleanup. Use the channel installer. Never patch a sealed candidate.
3. Match the active host, original store and loaded assets to that revision.
   Verify the sole enabled WIRE plugin, version, contents and discovery of every
   skill and agent. Resolve unexplained differences. Only the development
   coordinator creates the fresh installation chat with WIRE selected.
   Verify one ordinary reply and reopen the saved proof before archiving.
   Never grade or repeat that chat.
4. Complete the [quick test](quick-test.md), including fresh questions before
   each nomination. Any known quick-test gap blocks nomination.

## Hand off once

Keep one "Next test build for evals" section in the private development
handoff, separate from history. Record full paths to the verified inputs:

- Installed build number, source and stamped revisions, channel, host and
  plugin locations, proof and limits. Include changes since publication and
  omissions by Tracker name with reasons.
- Inventory, proposed conversations, expectations map, setup requirements,
  [approved template](../assets/round-results-template.md), rubric, grader
  brief and calibration inputs. Include the user's decision, exact test
  models, efforts and independent grader assignments.
- For **every** question the quick test covered, give the question, capability,
  [repeated or new](quick-test.md#keep-one-private-question-set) and expected
  **Pass** or **Fail** per model. Keep predictions apart from grading inputs.

Reopen each input. Tell the user once, with the handoff path, proof, limits,
review and proposed counts separately, deferrals, remaining decisions and
proposed slots by setting. Record when fixes were ready, installation proved
and nomination available, with reasons for waits.

The user starts independent evals and approves the round there. Development
does not contact or direct evals. Freeze both installations at nomination.
Preserve the nomination and actual custody across handoffs. Once claimed,
the pair stays frozen until confirmed handback, even if collection has ended.
Reconcile the matching report once without replying. Close consumed intake
and check the user's cutoff before any repair. A final
round or pause after grading stops further work on either verdict. No
automatic rebuild, round or release.
