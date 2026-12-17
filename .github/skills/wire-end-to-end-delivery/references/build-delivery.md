# Build and in-place delivery

Use for composition and release, not every local edit. When coordination is
delegated, the active coordinator assigns one build owner; feature owners
continue their independent outcomes. A single-owner delivery needs no new worker.

Before drafting, revising or handing off public notes, follow
[release notes](release-notes.md). The commit list is not release copy.

## Compose the agreed batch

Recover the actual runtime/endpoint, process custody, current source and store
compatibility through supported evidence. Use the current
[development guide](../../../../docs/development.md) for the local Node/browser
launch path, not a machine-specific port or a desktop-packaging assumption.
Keep four states separate: implemented candidate, accepted composition,
published source and running build. A URL responding does not prove the
intended version is loaded.

Compose exact admitted deltas and their dependencies, preserving newer accepted
work. Do not import an older donor's entire branch or a default branch merely
because it is clean. Resolve actual shared-hunk conflicts with their owners.

Coalesce admitted changes before sealing a named batch. Qualify that exact batch;
later candidates enter the next increment. Preserve the agreed combined scope
without waiting for unrelated work or silently shrinking it to ship.

## Qualify proportionately

Run focused checks for the actual composition and its compatibility seams.
Feature corrections return to their owners. Independent work continues while
the batch is building, failing or waiting for a real prerequisite.

Open the requested browser or canvas entry and try the action the user needs.
Record the server build, loaded client and renderer, access binding, and whether
the store is a disposable fixture or the authorized delivery store. A tab may
still have the previous client loaded. Report fixture results as such.

### Plugin skills and agents load

A candidate that changes or ships the WIRE plugin qualifies only when every
skill and agent it ships actually loads:

1. **Check every entry's metadata against its format.** Inventory every
   `SKILL.md` and `*.agent.md` under `plugin/`, not only the changed ones. A
   skill follows the [Agent Skills specification](https://agentskills.io/specification):
   `name` matches its folder (lowercase letters, digits and single hyphens, at
   most 64 characters) and `description` is 1 to 1,024 characters. An agent
   file has its own format; don't apply the skill limit to it without evidence
   from that format's documentation or loader.
2. **Check the installed candidate, not the checkout.** Install the candidate
   into a disposable Copilot home and list what the normal client loader exposes:
   every expected skill and agent must appear by name. One missing entry blocks
   qualification. Matching bytes or one working answer doesn't prove the others
   loaded.

Keep this development check apart from eval validity. A skill or agent missing
from the right, cleanly installed candidate is a product defect: it blocks
qualification and goes to its owner, whatever chat exposed it. A trial run with
the wrong install (an older plugin or another build), on the wrong account, or
with content the test setup injected is invalid: it earns no product grade either
way, and whether to run it again is the eval owner's decision. What the Copilot
app adds to every chat by itself is not grounds to invalidate a run; see
[eval rounds](../../wire-coordination/references/eval-rounds.md#what-counts-as-contamination).

## Replace only under actual authority

Recover any applicable standing same-address/port update grant and later holds.
When that grant applies, an active build owner proceeds without another routine
approval. This reference itself is not a grant. A standby or planning-only role
cannot deploy.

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

Give one working-URL handoff with included scope, delivered version, whether
refresh is needed and the short action/result the user can try. Keep the exact
delivery record available to the coordinator without duplicate announcements
or an acknowledgment gate.
