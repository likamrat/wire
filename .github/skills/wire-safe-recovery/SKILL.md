---
name: wire-safe-recovery
description: Recover uncertain WIRE operations, lost Refresh, Save or Delete responses, receipts and missing historical records. Check repairs and recollection.
license: MIT
---

# WIRE safe recovery

## Identify the operation

Diagnosis grants no access or mutation. Recover the original grant, owner,
target, revision and available receipt. For lost responses follow the
[owner's recovery rules](../../../docs/runtime-access.md#existing-owner-responsibilities).

Separate retained reads, approved source checks, configuration, reply saving,
recollection and deletion. Dates and filters don't authorize collection.
**Refresh** never enrolls sources, widens history, enables reply saving or
resumes automatic collection. Pause still permits bounded manual checks
of approved GitHub history.
[Recollection](../../../docs/collection.md#explicit-recollection) requires
source approval, active acquisition and separate confirmation of a current
preview of missing, nondeleted activity.

Separate source failure, transport uncertainty, failed retained reads and
successful no-change. Historical errors don't prove current connection
problems or authorize rereads.

- Lost [Refresh](../../../docs/collection.md#refresh-and-uncertain-outcomes):
  read stored activity or status, never retry to check. A newer timestamp
  doesn't settle it. **Read current connection** reconciles settings, not
  a lost write.
- Lost draft deletion: read the named draft list. For saved files or collected
  activity check that workflow's original receipt. Don't replay Delete.
- For Save or frozen files use [report integrity](../wire-report-integrity/SKILL.md).

## Preserve state through the existing seam

Use existing single-writer, checkpoint and maintenance paths. Prove persistence
through commit, restart and later append where relevant, not a projection
alone. Restore only source-qualified facts; expose gaps and conflicts.

For authorized live repairs bind the exact population and compare before and after.
Preserve unselected data, consent, Pause, cursors, unresolved receipts and
saved report bytes. Keep private proof outside source. Use synthetic stores
for destructive and crash recovery tests. Independent instances need separate
stores and grants even with shared input. Different ports don't isolate data.

## Recover uncertainty instead of replaying

A lost response is not a confirmed no-effect failure. Read the original
operation receipt/state through its supported recovery path before deciding
whether any new operation is permitted. Preserve unresolved effects;
neither takeover nor a fresh operation ID resets their authority.

Bind the [deletion](../../../docs/collection.md#deletion) preview to membership.
Require separate explicit confirmation showing scope and consequences.
Scope changes invalidate previews. Reset and clearing selection never delete.
Later collection must respect suppression and reimport rules.

## Finish at the real boundary

Use focused existing tests for normal UI recovery, no-change, failure, stale
and uncertain outcomes as applicable. Check [bounded reads](../wire-source-integration/SKILL.md#prove-the-actual-requirement)
for partial scans and continuation. Better wording doesn't fix collection.

Separate prevention from restoration. A restart can prove future collection,
not historical recovery. Count only calls identified by both the approved
operation's receipt and retained readback, never a preview. List unresolved
members separately. Keep the existing owner and diagnostics. Report the
actual result or the precise blocked action and next actor.
