---
name: wire-end-to-end-delivery
description: Reproduce WIRE bugs, deliver features, audit coverage, check access, qualify or install builds, prepare evaluated releases, release notes or What's new, verify stable updates or retire test channels.
license: MIT
---

# WIRE end-to-end delivery

## 1. Name the success criterion

Verify the entry against checkout and [guide](../../../docs/user-guide.md).
Record expected result, proof and permissions. Reuse evidence; ask only about consequential gaps.

## 2. Follow the affected path

Trace the entry through validation, producer, storage and consumers.
Find the first disagreement, missing contract and unobservable steps.
Explain why the cause recurs.
Before coding, [challenge the design](../wire-review/SKILL.md).
Make the smallest fix at the source, reusing existing code. Consult affected owners:

- [Collection, adapters, history and accounts](../wire-source-integration/SKILL.md)
- [Counts, filters, outcomes, authors, services and timing](../wire-evidence-semantics/SKILL.md)
- [Drafts, report preparation, comparisons, exports and saved reading](../wire-report-integrity/SKILL.md)
- [Search corpus, matching, highlights, Open and invalidation](../wire-local-search/SKILL.md)
- [Screen acceptance](../wire-ux-finish/SKILL.md)

Check [access changes](../../../docs/runtime-access.md#check-an-access-change).
New access cannot authorize old work. Only proven pre-dispatch refusal means not started.
Use [safe recovery](../wire-safe-recovery/SKILL.md) for Refresh, repair,
recollection, deletion and uncertain effects. Never replay uncertain actions.

[Coordinate](../wire-coordination/SKILL.md) assignments, custody and nomination.
[Quick-test](../wire-coordination/references/quick-test.md) answer changes before replacement.
Follow [Build](references/build-delivery.md) for composition, qualification and replacement.
Read [release](references/release.md) before final sealing, preparation,
live verification or cleanup. Documentation and Build follow
[release notes](references/release-notes.md) for changelogs, release bodies and What's new.

## 3. Implement and prove the requested behavior

Reproduce bugs at the reported entry: fail before, pass after. Claim
inheritance only on identical baseline inputs and route. Reproduction
cannot establish historical cause. Trace incorrect data with an invented
record from source through storage, projection and display.

Use the smallest [check](../../../docs/development.md#check-a-change)
covering change and regressions. Expand for dependencies, failures or
acceptance. Verify normal entry, not seeded state. Await matching reads
before judging asynchronous results.

Before claiming success prove each affected behavior's whole visible result
against its records: complete reply or screen, with any closing, links,
disclosures and effects. Reuse valid evidence or the first authorized
opportunity. Fields and tests are local proof; unobserved results stay unverified.

Audit passing tests. Add only for named gaps. Remove coverage only for
retired behavior, vacuous assertions or an identified equivalent test
that catches the same regression. Migrate obsolete routes. Keep assertions
for defects and send reproductions to owners.

Follow [documentation checks](../wire-docs-writing/SKILL.md#3-check-the-rendered-page).

Test mutations on invented records in disposable stores. Register cleanup
immediately for pending requests, browsers and servers. No collection,
private reads, authentication, disclosure or destruction authorized.

## 4. Finish the owned outcome

Verify errors and preserved behavior. Correct defects within limits.
Report required full suites' unfiltered exit status on the exact combined
revision. Separate focused, interrupted and qualification runs.

Deliver within authority or give Build exact inputs, scope, proof, limits
and next action. Keep logs and hashes. Report what works where and what's
blocked.
