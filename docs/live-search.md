# Local text Search

Search is deterministic, on-device literal matching over the
[authorized corpus](search-corpus.md). Queries and saved content stay on-device,
without AI, provider calls or credit spending.

For the user task, see [Find saved text](user-guide.md#find-saved-text).

**Contents**

- [Matching](#matching-and-original-text-ranges)
- [Retrieval and live protocol](#retrieval-and-live-protocol)
- [Corpus authority and Open](#corpus-authority-and-open)
- [Screen behavior](#screen-behavior)
- [Withdrawal and return](#withdrawal-and-return)
- [Check a Search change](#check-a-search-change)

## Matching and original-text ranges

`lib/search-text.mjs` owns matching:

1. Apply JavaScript `trim()` only to query ends.
2. Independently normalize query and fields with
   `normalize("NFKC").toLowerCase().replace(/\u03c2/gu, "\u03c3")`.
3. Use literal `indexOf` within each admitted title, content or source label.
4. If a field misses as stored, match it again as WIRE displays it: runs of the
   inline Markdown emphasis and code markers `*`, `~`, `` ` `` and `_` that touch
   text are skipped. A marker between spaces and an `_` inside a word, such as
   `fetch_blob`, remain text. So `incident record evaluator` finds
   `**incident record** evaluator`, and a search for `**` or a backtick still
   matches the stored characters. The range maps back to the stored text and
   includes any markers inside the match. Interaction, context and reply results
   show their title and excerpt the same way, with those markers removed and the
   highlight on the visible words; a match that begins or ends on markers keeps
   them, as typed.

Internal whitespace, accents and punctuation are not stripped. A match cannot
cross field boundaries. `POWER` and `owerp` find `PowerPoint`;
`repair the car` also finds `did not repair the car`. This is not a claim of
locale-specific linguistic matching, synonym expansion, stemming or spelling
correction.

Rank whole-title matches before title substrings, then content/source matches,
with canonical ID ties. Return the complete admitted matching population
before display paging. Interaction, context and reply titles show up to 120
graphemes of the original text. If the first word alone exceeds that limit,
the title cuts it short. The full admitted content remains searchable.
IDs, hashes, paths and target descriptors are not query text.
Before removing the body from these message hits, Search marks `titleExtent`
(`full`, `prefix` or fallback `label`) and `excerptTruncated` (the excerpt
ends before the matched field does). Both refer to retained text only.

Every hit has `match: "text"` and a range in the original text:

```js
textMatch: {
    field: "title" | "content" | "source",
    start,
    end,
    excerptStart
}
```

`start` marks the first character of the match. `end` points just past the last:
`Power` in `PowerPoint` has `start: 0` and `end: 5`, so the second `P` stays
outside the highlight. Offsets count UTF-16 code units in the original field.
`source` means `source.label`.
Length-changing normalization maps back to whole original graphemes and
surrogate pairs. An excerpt surrounds the actual match and retains the
normalization context; it cannot substitute an unrelated leading paragraph.
Search tries to keep whole words at the excerpt edges. It can extend an edge
by up to 32 UTF-16 code units or trim back to a break outside the match.
If neither fits, the excerpt can cut a long word but keeps the match intact.
The browser validates bounds and uses inert text nodes/marks, never another
matcher or injected HTML.

## Retrieval and live protocol

`createSearchRetrieval` builds an in-memory index through corpus `index` and
discloses only through freshly revalidated `deliver`. `search` and `discover`
use the same text population; `discover` returns `matches`.
Index identity binds text policy, corpus generation and canonical revisions.

The shared serializable wire contract uses schema 3 for handshake/query.
Purpose is `navigation | analysis`; type sets remain closed, unique and
canonical. A receipt binds panel, epoch, request, generation, index, revision,
purpose, effective types and text policy. Unsupported schemas, enums, policies
and malformed ranges reject rather than being silently converted.

Analysis requires a current stored analysis-purpose receipt and complete
coverage of its analytical types. Exact interactions/actions then narrow
charts, rows, both comparison periods and current-view report preparation
before paging. Navigation hits cannot become analytical membership by editing
a purpose string. Partial navigation results remain useful but do not prove
a complete analytical population.

Saved reports use their own frozen schemas, not a current live receipt.

## Corpus authority and Open

Index publication, hit delivery and Open recheck current owner, source,
permission, exact identity/revision and saved-file integrity. Missing,
corrupt, unreadable and changed content remain partial/unavailable/stale,
not a complete no-match or an alternate target.
The same known coverage cause is shown with or without matches: a missing report
or a report that cannot be verified does not become an unexplained empty search.

Query replacement, Clear, cancellation, source/permission/deletion changes,
disconnect and expiry retire owned results and their actions. Closing waits
for active corpus work, including the owned non-AI PDF parser. Queries, derived
content and index state are not persisted or put in URLs/logs. Search never
widens collection, retention or history permission.

Verified report Open retains its Search owner/receipt; it cannot borrow the
Reports library's independent authority after reload or invalidation.
Exact request/call/result targets retain their original revision guards and
Back/return ownership.

## Screen behavior

The [Search interaction reference](interaction-design.md#search) defines the
typed-results capsule, grouping, excerpts and Open behavior.
Clear resets query/result work and paging while preserving scope/type;
Escape/outside dismissal hides the popup without clearing text.

Use the shared `web/search-field.mjs` for field paint and Clear behavior.
Callers own their query, scope, results, debounce and lifetime. Settings,
saved-report metadata, issue and report-picker searches keep their separate
normalization/scope; they are not aliases for global evidence Search.

## Withdrawal and return

`mountLiveSearch` requires the shared transport's `publicationToken`,
`isCurrent` and validated `accessState`. Tokens are synchronous/non-null and
checks must return literal true. Capture the owner before callouts and recheck
after them; withdrawal followed by readiness cannot rebind old work.

Local `withdrawAccess` aborts streams/timers and scrubs query, results,
receipts, return maps, analysis and document preparations without navigation,
focus restoration or requests. Clear actual held Text/Attr values before
detachment. Shared owners independently clear analytical membership, private
history and readers. Resume enables only new intent.

| Event | Permitted continuation |
| --- | --- |
| Idle for 120 seconds | Runtime releases the Search owner |
| Hidden/pagehide/window blur, shared access still current | Clear displayed authority; in-memory reading intent may remain |
| Return to the page | One fresh read/query; a released owner gets a fresh stream |
| Same-owner/epoch `idle`, `session-released` or `runtime-stopped` fence | Automatic EOF recovery is allowed |
| Protocol/network/parsing failure, unfenced EOF or explicit cancellation | Visibility changes do not restart work |
| Validated unbound-to-unbound renewal | That mode's limited reading intent may continue through a new owner/read |
| Enforced renewal | Withdraw old intent and require fresh authority |
| `collected` fence after committed collection | May coalesce a fresh visible navigation query; not recovery from deletion, permission loss or integrity failure |

Neither renewal path retries mutations. Late query, error, document and
return-focus callbacks retain both original Search sequence and publication
ownership, and check before their own effects.

Back restores Search focus only after reader closure and underlying reading
restoration settle. If you edit the query during that return, Search keeps
your new query. If focus has already moved to a Search result while the reader
is closing, it stays there. Opening a prompt match expands and focuses that
retained prompt.

## Check a Search change

Use `search-text.test.mjs` for matching and Unicode ranges,
`live-search-text*.test.mjs` for lifecycle, and `search-corpus*.test.mjs` for
admission and saved-file integrity. Browser suites cover typed results and
exact Open/Back behavior. Include complete-population and cancellation cases
when changing retrieval or delivery.
