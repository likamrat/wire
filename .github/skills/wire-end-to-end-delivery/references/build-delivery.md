# Build and in-place delivery

Build owns composition, qualification and installation. In single-owner
delivery the owner performs these steps without another implementer.
Independent review still applies. For combined work use
[coordination](../../wire-coordination/SKILL.md#3-build-in-parallel).
For stable delivery follow [release](release.md).

## Compose the agreed batch

Confirm the source, process, endpoint, custody and store compatibility.
Use the [documented launch path](../../../../docs/development.md#run-locally).
Combine only admitted changes and dependencies. Preserve accepted work;
resolve overlaps with owners. Never import whole donor branches, drop
agreed scope or wait for unrelated changes.

Before integration, Build runs the [trusted checker](../../../../docs/development.md#check-a-change)
of the last accepted export from the candidate root, even for `[]`.
Require exit zero, the matching `WIRE integration passed` receipt and
independent review of every changed rule. Stop if any is missing.

## Qualify proportionately

Run focused checks on the exact batch and shared paths. Try the requested
action through its browser or canvas entry. Record server build, loaded
client and renderer, access binding and store (fixture or authorized live
store). A responding address can still serve the wrong client.

Resolve build findings before sealing. Include everything needed for safe
installation and tested behavior, even on intermediate builds. Complete
[shipping documentation](release.md#before-the-final-evaluation) before
sealing for final evaluation. Never patch a sealed build.

### Plugin skills and agents load

For plugin qualification, inventory every `SKILL.md` and `*.agent.md`
under `plugin/`. Validate each format separately. A
[skill](https://agentskills.io/specification) needs a matching folder name
(lowercase letters, digits and single hyphens, at most 64 characters) and
a description of 1 to 1,024 characters. For test builds require descriptions
**under** 1,024 characters for both skills and agents.

Preflight the exact artifact in a disposable Copilot home. Confirm the
normal loader discovers every skill and agent by name. A missing entry on
a clean matching install blocks qualification as a product defect. Return
it to its owner. For official rounds, evals decides
[chat validity](../../wire-coordination/references/eval-rounds.md#what-counts-as-contamination)
and retries.

## Install a test build

1. Verify [installation scope and custody](../../wire-coordination/references/nomination.md#check-custody-before-switching).
   Use the next unused [test stamp](../../../../docs/development.md#test-a-build-on-an-existing-windows-installation).
   Record the unstamped host parent, stamped revision and exact differences.
   [Preflight](#plugin-skills-and-agents-load) that stamp before pushing.
2. Confirm [safe replacement](#replace-only-under-actual-authority) and the
   custody recheck. Push only the authorized test channel.
   Verify the remote commit and retain repository, full branch, tip and owner
   through cleanup. Use the test stamp procedure for the host and the
   [channel installer](../../../../docs/development.md#open-wire-in-the-github-copilot-app)
   for the plugin.
   Reconcile uncertain pushes or installs before retrying.
3. Verify the hidden host runs the parent on the original endpoint and
   store. Match loaded assets to source. Check the sole enabled WIRE plugin,
   displayed version, installed contents and discovery of every skill and
   agent against the stamp. Resolve unexplained differences before returning
   proof for the [coordinator's installation chat](../../wire-coordination/references/nomination.md#check-the-installed-pair).

## Replace only under actual authority

Check the standing same-endpoint update grant and later holds. When it
applies, active Build need not ask again. Neither standby, planning nor
this reference authorizes deployment.

Before replacement, establish the exact qualified artifact, supported stop/start
route, current single-writer custody, applicable preservation checks and a
compatible fallback. Preserve data, settings, frozen reports and the usable
prior artifact. New artifact schemas may make older readers an invalid rollback;
check the proposed fallback against a report from the candidate writer using
the [saved-reader compatibility check](../../wire-report-integrity/SKILL.md#inspect-the-saved-artifact).
Never restore old data or strip bindings to downgrade.
Follow [store ownership](../../../../docs/collection.md#store-ownership):
independent instances may share approved read-only input, not writable stores,
cursors or consent.

Replace only the owned runtime using supported controls. Keep the same endpoint;
verify health, qualified version, normal loaded page and affected behavior.
If replacement fails, recover the prior usable version only when compatible
with current stored state; otherwise preserve state and report the exact recovery
blocker. Do not guess process identities or start a second writer.

Code-update authority does not include provider/source activation, new consent,
store migration, private-data recovery, GitHub publication or destruction.
Publication, when separately requested, transfers only approved source and
invented fixtures, not operational artifacts or private evidence.

## Finish

For live delivery, hand off the working address once with scope, version,
refresh needs and an action the user can try. Share proof with the coordinator
without a second announcement or waiting for acknowledgment.
