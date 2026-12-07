# Authorized search corpus

`lib/search-corpus.mjs` supplies process-private admitted text to
[literal retrieval](live-search.md); `lib/search-corpus.d.mts` defines its
consumer interface. It reads authorized retained content; it does not collect
original history, grant permission, render UI or persist an index.

**Contents**

- [Admitted sources](#admitted-sources)
- [Saved-file extraction](#saved-file-extraction)
- [Index, delivery and invalidation](#index-delivery-and-invalidation)
- [Exact Open](#exact-open)
- [Validation](#validation)

## Admitted sources

| Type | Authoritative input and reader | Destination and limit |
| --- | --- | --- |
| Interaction/context | Complete accepted `mergeEvidenceWithState` roster and `createRequestContext.select`, not a date/page slice | Exact interaction/message context; no task clustering or reconstructed chat |
| Retained reply | Assessment read model and the same retained-response reader used by the evidence action | Original interaction; source/consent/membership checked before and after a bounded group of reads; every payload verified individually |
| Recorded action | Canonical activity analytics and exact call investigation across supported layers | Exact request/layer/call; returned entries also bind snapshot revision |
| Tool/service | Names actually present in qualified retained actions | Existing all-scope filter destination, not automatic analytical membership |
| Saved report | Registered saved-file reader, disclosure manifest and exact bytes/hash | Exact bundle/format/manifest/file identity, without source regeneration |
| Saved comparison | Verified frozen manifest and compatibility reader | Exact independent saved comparison, not its source reports' current contents |
| View/setting | Fixed current navigation/settings registry | Reveal/navigate only; never click a control or open approval |

View and setting targets use public page paths. Targets derived from record IDs,
calls, tool names or service names are private navigation descriptors; do not
copy them into a public link path or query string. No source-path or live permission
DOM values become setting text.

| Text or identity | Rule |
| --- | --- |
| Canonical ID | Typed identity hash; can survive content changes |
| Revision | Binds content, source, coverage and target; changes with them |
| Matched fields | Admitted title, content and readable source label only |
| Excluded from matching | Operational IDs, hashes, private paths, target descriptors and raw source fields |
| Interaction/context/reply title | Original slice up to 120 graphemes; empty/unavailable stays qualified |
| Automatic continuation | May have that title and an empty body; no invented missing-prompt error or retained host instructions |

Derived text removes recognized credentials, private URLs, local paths and
opaque identifiers. Screening is not complete DLP or permission to add a field.
Report titles require verified manifest provenance, not just a title-shaped string.

Recorded actions may include their already-retained screened diagnostics.
A tool call and its exact returned entry keep their own scopes/revision;
Search does not read the original error envelope or response body to enrich them.

## Saved-file extraction

Choose HTML -> JSON -> Markdown -> PDF only when the earlier format was
genuinely not saved. A declared missing/corrupt file, inconsistent inventory,
unsupported schema/encoding or failed extraction is an error, not permission
to try a lower format.

| Saved format | Extraction |
| --- | --- |
| HTML | Inert visible body text and verified title; exclude scripts, styles, hidden content and attributes |
| JSON | Validate frozen snapshot/manifest identity, then read allowlisted projected facts and copies |
| Markdown | Inert source text, including code/prompt lines; follow no links/resources |
| PDF | Read the verified text layer locally, without OCR; encrypted, unsupported, textless and failed parses stay unavailable |

Optional recorded context requires the matching closed schema, identical
snapshot/manifest copies and context hash as well as ordinary hashes/privacy
checks. Result-text copies retain their saved representation, coverage,
membership and interpretation. Missing facts stay unavailable.
Extraction never rewrites saved bytes.

Typing or returning from a saved file does not reparse an unchanged PDF.
Search rereads and verifies the registered file and manifest, then reuses its
extracted text only within the same accepted corpus and artifact revision.
Invalidating or closing that corpus discards the extraction.

The selected file's size limit remains 32 MiB. PDF.js runs in a short-lived
owned Node child using `--disallow-code-generation-from-strings` and a minimal
system/temp environment. Preloads, debugger/NODE_OPTIONS/provider/data-dir
variables and inherited stdout/stderr are excluded. Only verified bytes cross
local IPC.

The byte/text-only parser:

1. Checks the code-generation restriction before loading PDF.js.
2. Disables external resources, font loading, Wasm, XFA, GPU/image/rendering
   and other active paths.
3. Rejects extraction on any decoder diagnostic, without retaining its text
   or presenting repaired success.
4. On cancellation, terminates the owned parser and waits for closure.

This constrained path is not an OS sandbox or a secure-erasure guarantee.

## Index, delivery and invalidation

Construct `createSearchCorpus(session,{source,onInvalidate})` for the existing
store. `source(state)` is required, synchronous and read-only, supplying the
current collector source. Persisted authorization cannot replace an unavailable
current source. Missing/malformed callback results fail; unavailable reply
authority does not block independently authorized saved artifacts.

The corpus starts uninitialized with no disk index. Every rebuild and index
read revalidates retained inputs. Artifact checks run inside the existing
board serialization boundary; up to eight reply payload reads share a before/after
state and source check outside the writer queue. A changed grant or cancellation
discards the group before delivery and prevents the next group from starting.
Each check rereads the store. For file-backed evidence it uses the SHA-256
verified against those bytes by that read, rather than serializing all parsed
records again. Inline evidence still compares the records themselves.
A final state/source stamp check linearizes publication
against owned changes. Delivery for the generation an index was built from
reuses that accepted read: its final check rereads the store, compares the
state/source stamp and reverifies saved files. Any change makes the delivery
stale, and the next index reads every retained input again.

| Method | Contract |
| --- | --- |
| `rebuild()` | Construct current entries and return content-free status. |
| `index(build,publish)` | Run local-only computation under cancellation; allow synchronous publication only while the state/source stamp and generation are unchanged. |
| `deliver(ticket,disclose)` | Recheck every ID/revision and authority before synchronous disclosure. |
| `invalidate()` | Abort owned work, drop derived content and synchronously notify consumers. |
| `close()` | Permanently invalidate and drain owned operations. |

Store reads use the internal read-only path: absent or migration-required state
fails before initialization/directories/writes, and save callbacks reject.
That is a guarantee about owned store operations, not arbitrary supplied code.

Invalidation must precede acknowledgement of source, consent, deletion,
evidence or artifact changes. Consumers synchronously clear index references,
queued/displayed excerpts and targets; failed status/transport also invalidates.

Old builder results cannot authorize render/Open. JavaScript cannot erase
content already disclosed to another process or the user.

Ready/partial describes retained availability, not complete source history.
Stale, superseded, unavailable and closed are not no-match. Type-qualified issues
can distinguish an unrelated saved-file gap from incomplete analytical activity,
but cannot discard a relevant coverage gap to manufacture complete membership.
Per-file text completeness is separate from whether every admitted item was read.

## Exact Open

Targets are a closed data union, never executable actions or caller paths.
After delivery, the live owner may dispatch only the corresponding read-only
report/comparison/request/view destination. Saved non-HTML targets carry their
exact format and original file digest, not a text-extraction digest.

Open rechecks original owner, source, target revision and exact saved bytes.
Do not put capabilities, query text or private paths in URLs. A source change
can retire Search authority without revoking an independently approved library
copy; a removed saved artifact cannot be opened through either path.

## Validation

Use the corpus and format suites to check source/consent/deletion fences,
complete populations, saved-file verification and parser closure.
Packaging changes also need the [production-only check](development.md#check-a-change).
