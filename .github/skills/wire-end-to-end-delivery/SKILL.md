---
name: wire-end-to-end-delivery
description: Reproduce a WIRE bug, deliver a feature, audit regression coverage, qualify or install a build, prepare an evaluated release or public release notes and What's new, verify a stable update or retire a test channel.
license: MIT
---

# WIRE end-to-end delivery

Make the smallest change that works through the existing application.

## 1. Name the success criterion

Confirm the reported entry in [the user guide](../../../docs/user-guide.md)
and checkout. A handoff may describe an older or unshipped route. Record
the entry, expected result, proof and permission limits with the task.
Reuse verified facts. Ask only about gaps that change the decision.

## 2. Follow the affected path

Trace the screen or request through validation, the producer, stored facts
and each consumer. Identify missing contracts. Reuse existing code and
owners rather than building a parallel path.

Load only the skills whose branches apply:

| Branch | Skill |
| --- | --- |
| Collection, source adapters, native history or account integration | [Source integration](../wire-source-integration/SKILL.md) |
| Counts, filters, outcomes, authorship, service or timing meaning | [Evidence semantics](../wire-evidence-semantics/SKILL.md) |
| Draft membership, report preparation, comparison reports, exports or saved reading | [Report integrity](../wire-report-integrity/SKILL.md) |
| Search corpus, matching, highlights, result opening or invalidation | [Local Search](../wire-local-search/SKILL.md) |
| Refresh, repair, recollection, deletion or uncertain operations | [Safe recovery](../wire-safe-recovery/SKILL.md) |
| Screen acceptance | [UX finish](../wire-ux-finish/SKILL.md) |
| Assignments, custody or nomination | [Coordination](../wire-coordination/SKILL.md) |
| Answer changes, before replacing the baseline | [Quick test](../wire-coordination/references/quick-test.md) |

For combining accepted work, qualifying or replacing a build, read
[build delivery](references/build-delivery.md).
Before sealing the final evaluation candidate, and for release preparation,
live verification and cleanup, read [release](references/release.md).
Documentation and Build must read [release notes](references/release-notes.md)
before drafting, revising or checking a changelog, GitHub release body or
What's new. This is a development task, not a plugin capability.

## 3. Implement and prove the requested behavior

For a bug, use the entry where the failure was reported. Get a check that fails
on that symptom before the fix and passes on the candidate. For missing or
incorrect data, follow one invented record from source to store to screen to
find the first disagreement, including the projection the screen reads. If you
cannot observe a step, say which one. A fixture can reproduce a defect without
establishing why an earlier request failed.

Use [Development](../../../docs/development.md#check-a-change) and `package.json`
for the smallest check covering the change and related regressions. Expand
only for a dependency, observed failure or acceptance requirement.

When auditing tests, review passing cases too. Before dropping one, name the
regression it catches and the retained case that would fail for the same reason,
or show why the behavior is retired or the assertion proves nothing. Before adding
a case, name the regression the existing tests miss. For an async UI action,
check the result the user sees after the matching read completes. Search Back,
for example, can restore the query before the matching row regains focus.

For documentation or skill links, check exact-case paths, GitHub heading
anchors and embedded images. When replacing screenshots or explaining a
changed control, operate that path with invented data in the [documentation
fixture](../../../docs/development.md#capture-documentation-screenshots). Keep the rest
of the app out of the test unless it supplies a necessary step.

Use invented records and disposable stores for mutation tests. Register cleanup
as each fixture acquires a resource so a failed setup or assertion releases
pending requests and closes its browser and server. Real collection,
private-data reads, authentication, disclosure and destructive operations retain
their actual permission gates; this skill supplies none. Prove ordinary product
entry when that is the acceptance criterion, rather than seeding backend state.

Call a failure inherited only after reproducing it on the baseline with the same
input and route. If a test opens a retired screen, move it to the supported
entry and keep the behavior it protected. If it exposes a product defect,
keep the assertion and send the reproduction to the feature owner. When a
full suite is required, report the unfiltered run's exit status on the exact
combined revision. Report focused passes, interrupted runs and separate
qualification lanes as such.

## 4. Finish the owned outcome

Check the result, error paths and preserved behavior. Correct defects.
For authorized delivery, follow [Build's steps](references/build-delivery.md)
yourself as sole owner or hand the assigned owner the exact input, scope,
proof, limits and next action. Stop at the authorized stage. A source fix
can be complete while live acceptance is pending. Leave untested data and
screen criteria open.

Give the user only the material result: what works, where to use it and any real
limit or blocker. Keep intermediate logs and hashes in the task record.
