# Release the evaluated build

Keep evaluation, permission to ship and proof of the user's outcome separate.
This procedure grants none of them. Check the user's release instruction for
the exact candidate, authorized actions and later holds. Neither a passing
report nor permission to install a test build authorizes a release. Without
release approval, stop at local preparation. If the version stays unpublished,
keep that version and its accepted source. Respect any cutoff: don't start a
repair, another build or a round on the strength of a verdict.

## Before the final evaluation

Follow [documentation writing](../../wire-docs-writing/SKILL.md) **before
sealing** the candidate. Match the README, guides, embedded Help, captions
and diagrams to the actual behavior. Capture
screenshots from that build with mock data in the [documentation fixture](../../../../docs/development.md#capture-documentation-screenshots).
Check rendered pages, links and images in context. Record what changed.
Include the documentation in the [evaluated build](../../wire-coordination/references/nomination.md),
regardless of the expected verdict. A later edit needs a separately approved
candidate, not a last-minute addition to the release.

## Match the release to the evidence

During grading, prepare locally only. Keep the public changelog separate
from the private evidence map, update plan and live checks. At handback,
reconcile the sealed report, exact revision, frozen scope, installation
custody, remote main, draft, publication and update state. Resume at the
first unconfirmed step. Inspect actual state and receipts before any retry.
Never replay an uncertain push, draft, installation, update or live check.

Require a passing evaluation on the approved settings. Completion alone is
not a pass. Only an explicit user exception scoped to this version and exact
candidate can waive the pass. Record its limits privately. It expires at
publication and changes neither the verdict nor safety or custody requirements.
Missing reports, unfinished grading or uncertain handback still block release.

At the authorized cut, pause repairs, audits and candidate creation. Confirm
other workers have saved and stopped. Preserve pending work, evidence, the
running host and fallback. Before drafting, map each frozen outcome once.
No agent prompts during release, even to fill a gap.

- **Plugin answers:** reuse final reviewed rows and decisions, with scenario,
  model, evidence and limits. Separate passes, partials, failures, exclusions
  and untested branches. Record pass rate and graded coverage separately.
  Never infer a pass from installation, an earlier candidate or a related case.
- **Screens and Help:** group remaining checks by user journey. Name one
  observable result for each change. Reuse shared navigation and existing
  evidence. Check factual support separately from clarity. Leave missing
  proof visible.

Build checks remote `main` and ancestry. Start from the evaluated
[unstamped host parent](../../../../docs/development.md#test-a-build-on-an-existing-windows-installation),
never the temporary branch. Compare the **entire release tree** to the
evaluated stamp. Allow only these stable differences:

| File | Permitted differences |
| --- | --- |
| [Plugin manifest](../../../../plugin/plugin.json) | Plugin version |
| [Marketplace](../../../../.github/plugin/marketplace.json) | Plugin version and source reference to the release tag |

Keep test-channel history and private files off main. Reuse matching proof.
Check packaging, startup and paths affected by the stamps. Reconcile any
other difference or concurrent change before pushing. Never force an update.

## Verify one unpublished draft

Before the first draft and every revision, the coordinator checks
[release notes](release-notes.md) for full coverage since publication,
accuracy against the release and public content only. Include user-visible
optimizations without claiming unmeasured gains. Missing test coverage alone
is not a product limitation. Pass the offline check and give Build only
the clean changelog. The [preparation command](../../../../docs/development.md#prepare-a-release-without-actions)
prints a commit inventory. Don't use `--draft` to post that inventory.

If already published, skip drafting. Otherwise Build alone pushes the
authorized revision to `main` if needed and verifies it there. Reconcile
existing drafts and tags. Reuse the matching draft or, if absent and
authorized, create one unpublished draft targeting that exact commit.
Build the setup bundles and checksums from the same commit. Reread before
editing, preserve author changes and specify the intended tag explicitly.
After each write, compare the full body with the clean copy. Verify identity,
draft visibility, title, proposed tag, exact target and asset digests. The
draft URL does not prove the tag. Resolve mismatches on that draft. Never
create a tag or publish as a workaround.

## Check the stable transition

Before handoff, check that the host supports the
[release update](../../../../docs/development.md#when-wire-offers-an-update).
The stable tag must point to a compatible descendant of the unstamped host
at or above the test's target version. A draft isn't an update offer. If the
host cannot offer the release, hold until Build has an authorized
[compatible route](build-delivery.md#replace-only-under-actual-authority).
Preserve the original store, one writer, fallback and test channel through
both transitions. Never start an older incompatible host or roll back data.
If test setup was interrupted, keep hosts stopped while reconciling the
[recorded selection](../../../../docs/development.md#test-a-build-on-an-existing-windows-installation).
Registration recovery is not an update.

For an unpublished release, share the verified draft link and update steps
privately once. **The user publishes and chooses Update and restart.** Resume
on confirmed publication or an update report. Verify actual state; don't
repeat either action.

Confirm the release is Latest and its tag resolves to the verified revision.
Check the app plugin separately. If outdated or pinned to the test channel,
Build, when authorized, runs the [marketplace installer](../../../../docs/development.md#open-wire-in-the-github-copilot-app)
without `--channel`. Confirm one enabled `wire@wire`
registration, stable source, version, shipped contents and actual skill and
agent discovery in the app. Files alone do not prove loading. If approval
or reload is needed, name the action and resume at discovery.

After the user's update, Build verifies the release tag and source, sole
hidden host on the original endpoint and store, loaded client assets and
matching stable plugin. If either still shows a test build, reconcile before
any authorized recovery. Hold live claims until both match.

For an empty journey list, use Build's update evidence alone. Otherwise,
give one fresh independent verifier (not Build or a feature owner) only the
journey list, expected results and limits. Use existing headless Playwright
and authorized reads on the user's instance. Visit each changed journey once,
from normal entry to result and back. Use one browser and one page at a time.
Check affected
themes, navigation, scrolling, focus, motion and Help. Record what a reader
could understand and act on, including consequential ambiguities. Reuse the
update record. No writes, prompts, suites, extra installs, replays or second
pass. If stuck, try one different safe observation of the missing fact.
Check progress every ten minutes. Stop when covered and always before one
hour. Remove the check on completion or interruption. Mark
unfinished checks unverified, not failed on time alone.

## Clean up and hand off

After both transitions and any live check, remove only authorized, owned,
verified-unused resources. Removing a local registration does not delete a
remote branch.

1. Build checks explicit deletion authority and matches the temporary
   branch's repository, full name and tip to the last verified test push.
   Check for unpreserved work, open pull requests,
   installations, evaluations and fallback dependencies. If safe, delete only
   that remote branch with an expected-commit guard. Stop if the tip changed.
   Never select by pattern or touch `main`, tags or unrelated work.
2. The coordinator independently lists remote branches. Verify absence,
   `main` and the release tag. Record the branch, last commit and proof
   even if already absent. A failed lookup proves nothing. Leave uncertain
   cleanup open with its owner and next action.
3. Check removal of obsolete registrations, staging resources, helpers and
   schedules. Preserve the running installation, store, fallback, protected
   sessions, evidence and unrelated work.

Lead the private closeout with the user's assessment when given. Distinguish
proved results, remaining defects and unverified checks. Link reused grades
separately from live evidence. Reconcile the handoff, tracked outcomes and
private plan. Carry each gap once with its evidence, proposed owner and first
action. Close consumed intake and grants. Only after publication replace a
same-version handoff with the shipped version and intended next version.
Verify saved paths, worker stops and cleanup. Pending writes, unowned
operations or unresolved cleanup block retirement. Preserve development
sessions and the running host. Don't start a successor or another round.
