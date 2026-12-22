---
name: wire-local-search
description: Maintain WIRE's literal on-device Search over retained evidence, corpus admission, Unicode highlights, Current Analyze scope, exact Open/Back and withdrawal.
license: MIT
---

# WIRE local Search

Settings and draft pickers filter their own options, not evidence or analysis.

## Match authorized original text

Use one on-device [matcher](../../../docs/live-search.md#matching-and-original-text-ranges),
never a browser copy. Keep versioned normalization and case-insensitive
literal substrings. No AI, Copilot or provider sessions,
credits, embeddings, semantic inference or intent veto.

Match [admitted](../../../docs/search-corpus.md#admitted-sources) titles,
content and source labels separately. Exclude operational IDs, private paths
and secrets. `POWER` and `owerp` find `PowerPoint`; `repair the car` matches
`did not repair the car`.

Map Unicode ranges to whole original graphemes even when normalization
changes length. Highlight with inert text nodes. Show the matching body
excerpt, not an unrelated opening or summary.

## Preserve result identity and lifecycle

Index all admitted text and return all matches before paging.
Partial hits allow navigation, not [analysis](../../../docs/live-search.md#retrieval-and-live-protocol).
Current Analyze uses interactions and calls only. Analysis needs complete
coverage and a current stored analysis receipt, never a navigation receipt.
Distinguish no match, incomplete, loading, stale, failed and unavailable.

At indexing, disclosure and [Open](../../../docs/search-corpus.md#exact-open),
recheck owner, source, permission, exact target, revision and saved bytes.
Never substitute another record or whole chat, borrow library access or
widen collection. Keep queries, derived text and indexes out of logs, URLs
and persistent caches.

Retire results and actions on query replacement, Clear, cancellation,
permission or source changes, deletion, sign-out, disconnect or expiry.
Reject late responses. On [withdrawal](../../../docs/live-search.md#withdrawal-and-return),
abort work and scrub queries, held text and attributes, receipts and return
state before detaching. Don't navigate, restore focus or send requests.
Renewal cannot revive old responses or replay writes.

Keep one shared stationary capsule with results as users type, no expansion
or separate mode. Dismissal isn't Clear. Back restores selection, reading
position and focus without overriding newer input.

## Focused proof

On the exact candidate prove affected fields, Unicode ranges, all-page
membership and exact Open/Back without widening access. Counts or screenshots
alone don't prove identity or authority.

For withdrawal, type through the reported route, revoke access, then release
a delayed result. Neither field, held text nor Back target may restore the
old query or match. Dismissing a picker tests another path.

Use [report integrity](../wire-report-integrity/SKILL.md) for report selection
and [UX finish](../wire-ux-finish/SKILL.md) for presentation.
