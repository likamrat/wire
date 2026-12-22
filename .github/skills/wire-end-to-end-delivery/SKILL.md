---
name: wire-end-to-end-delivery
description: Reproduce WIRE bugs, deliver features, audit coverage, check access, qualify or install builds, prepare evaluated releases, release notes or What's new, verify stable updates or retire test channels.
license: MIT
---

# WIRE end-to-end delivery

## 1. Name the success criterion

Verify the reported entry against the checkout and [guide](../../../docs/user-guide.md),
not just a handoff. Record entry, expected result, proof and permission limits.
Reuse verified facts; ask only about gaps affecting the decision.

## 2. Follow the affected path

Trace the screen or request through validation, producer, stored facts and
each consumer. Identify missing contracts. Make the smallest change through
existing code. Consult only affected owners:

- [Collection, adapters, history and accounts](../wire-source-integration/SKILL.md)
- [Counts, filters, outcomes, authors, services and timing](../wire-evidence-semantics/SKILL.md)
- [Drafts, report preparation, comparisons, exports and saved reading](../wire-report-integrity/SKILL.md)
- [Search corpus, matching, highlights, Open and invalidation](../wire-local-search/SKILL.md)
- [Screen acceptance](../wire-ux-finish/SKILL.md)

For [access renewal or withdrawal](../../../docs/runtime-access.md#check-an-access-change),
check admission, clearance and late responses across panels. New access
cannot authorize old work. Only proven pre-dispatch refusal means not started.
Use [safe recovery](../wire-safe-recovery/SKILL.md) for Refresh, repair,
recollection, deletion and uncertain effects. Never replay to resolve uncertainty.

[Coordinate](../wire-coordination/SKILL.md) assignments, custody and nomination.
[Quick-test](../wire-coordination/references/quick-test.md) answer changes before
replacing the baseline. Follow [Build](references/build-delivery.md) for
composition, qualification and replacement. Read [release](references/release.md)
before sealing for final evaluation, release preparation, live verification
or cleanup. Documentation and Build read [release notes](references/release-notes.md)
before drafting, revising or checking changelogs, GitHub release bodies or
What's new. This is contributor work, not a plugin capability.

## 3. Implement and prove the requested behavior

For bugs, reproduce the reported symptom at its entry with a check that
fails before the fix and passes on the candidate. Call a failure inherited
only after reproducing it on the baseline with identical input and route.
For wrong or missing data, trace one invented record through source, store,
screen projection and display.
Name the first disagreement and any unobservable step. Reproduction doesn't
establish historical cause.

Choose the smallest [check](../../../docs/development.md#check-a-change)
in `package.json` covering the change and regressions. Expand only for
dependencies, observed failures or acceptance. Prove normal entry when
required, not seeded state. Check asynchronous results after the matching
read: Search Back can restore text before row focus.

Audit passing tests too. Add only for a named missed regression. Before
dropping a test, name its regression and the retained case that fails for
the same reason, or show the behavior was retired or the assertion proves
nothing. Move obsolete tests to supported routes without losing coverage.
For product defects retain assertions and send reproductions to owners.

Check exact-case documentation and skill links, GitHub anchors and embedded
images. For screenshots or changed-control explanations, operate only the
necessary journey with invented [fixture data](../../../docs/development.md#capture-documentation-screenshots).

Test mutations on invented records in disposable stores. Register cleanup
at acquisition so failures release pending requests, browser and server.
This grants no collection, private reads, authentication, disclosure or
destructive operations.

## 4. Finish the owned outcome

Verify results, errors and preserved behavior. Fix defects. For required
full suites report the unfiltered exit status on the exact combined revision.
Distinguish focused, interrupted and separate qualification runs.

Handle authorized delivery as sole owner or give Build the exact input,
scope, proof, limits and next action. Stop at the authorized stage. A source
fix doesn't close untested data, screen or live criteria. Tell users what
works, where and what remains blocked. Keep logs and hashes in the task record.
