---
name: wire-source-integration
description: Trace approved WIRE sources from discovery to retained readback. Check collectors, adapters, Windows/WSL access, journal formats, continuation, checkpoints and account changes.
license: MIT
---

# WIRE source integration

Normal startup reads approved local GitHub Copilot app and CLI metadata
and history.

## Establish the source contract first

Check current user decisions and [source mapping](../../../docs/collection.md#source-mapping-and-bounded-reads).
Observed paths or endpoints, supported access, sign-in and application
authorization are distinct. Old prompts cannot authorize rejected registration,
borrowed tokens, endpoint replay, VPN requirements or obsolete collection
methods. Report the exact limitation, not universal failure from one refusal.

Require source evidence for:

- **Identity:** principal, namespace and account binding. Configuration,
  matching IDs and page loads prove none. Require fresh source proof for
  legacy compatibility; never rekey, replace or merge namespaces by ID alone.
- **Coverage:** normal discovery, not supplied chat or task IDs. Verify paging,
  continuation, end conditions, late activity and reconnect. Counts and null
  cursors alone don't prove completeness.
- **Time:** each activity's timestamp, unit and basis, not chat recency,
  capture or commit. Separate acquisition bounds, retention and view dates.
- **Fidelity:** original message, part, call and result identities, order,
  provenance and nested failures, not event totals.

## Keep input and instance state separate

Open Copilot metadata read-only. Instances may independently approve the
same input. Never share writable stores, approvals, reply consent, collection
windows, cursors, settings or reports. A different port doesn't isolate data.

Check [platform setup](../../../docs/development.md#windows-wsl-and-linux)
for Windows/WSL changes. For Windows-owned metadata in WSL reuse the
[native reader](../../../docs/collection.md#native-metadata-reads): the bounded
Windows Node helper projects read-only metadata and exits. No second server,
daemon or database copy. Validate source identity and freshness before writing.
Never bypass locks or remove store-owner bindings.

## Deliver one integrated slice

Follow normal source review and approval through discovery, collection,
the existing writer and retained readback. Check [committed progress](../../../docs/collection.md#event-reading-and-committed-progress):
evidence and consented replies precede checkpoints, index and manual receipts.
Verify affected incremental reads, restart and reconnect. A late completion
can resolve an unknown result without adding a call.

Trace affected Analyze views, cards, reader, Search and reports using
canonical selectors and the complete-population query, not one page.
Preserve GitHub behavior and independently qualified evidence units. Use
shared source filters, account controls and Settings.

Pause stops automatic collection, not retained reading or bounded approved
manual Refresh. Signing out of WIRE stops collection and hides private
content without deleting it or signing out other apps. Revoke access across
tabs, pending responses and streams.

## Prove the actual requirement

For bounded readers put an eligible record beyond the first read budget.
Follow continuation or identify where coverage stops. Unread history cannot prove an empty
selection. Cancel or withdraw access between reads: verify no next read
or commit.

Use disposable fixtures for decoding, lifecycle and integration. For framing,
recognition, retention or historical recovery changes run the
[journal compatibility check](../../../docs/development.md#changing-a-copilot-journal-format).
Compare ordinary collection and late mapping on identical invented originals:
prompt, author, call, start, recorded completion and outcome.

When real acquisition matters, verify the normal path under actual permission
and read back committed results. Fixtures don't prove account access.
Neither fixtures, sign-in nor one chat proves complete history. Report each
required surface as proved, partial or blocked with the exact gap.
Diagnostics aren't delivery.

Use [evidence semantics](../wire-evidence-semantics/SKILL.md) for changed
units or attribution and [report integrity](../wire-report-integrity/SKILL.md)
for affected reports. This skill grants no provider, private-data, account
or runtime operations.
