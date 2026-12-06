# Architecture

WIRE reads recorded Work IQ activity from the **GitHub Copilot app** and the
**GitHub Copilot CLI** on Windows and in WSL. It does not rerun those calls. Normal startup does not connect Microsoft 365 Chat
or Cowork. The [README overview](../README.md#how-wire-fits) shows how that
history reaches your WIRE instance and where the WIRE plugin fits.

**Contents:** [Local runtime](#local-runtime) · [Evidence boundaries](#evidence-boundaries) ·
[Diagram sources](#diagram-sources)

## Local runtime

A WIRE instance is one local Node server that your browser talks to.
Collection, analysis, literal Search and report preparation are modules in that
server, not independently deployed services. Arrows point from each component to the resource it accesses.

<a href="images/wire-runtime-dark.svg#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-runtime-narrow-dark.svg">
    <img src="images/wire-runtime-dark.svg" alt="In a WIRE instance, the browser accesses one local Node server. That server reads approved GitHub Copilot app and CLI history, commits the WIRE instance's own evidence and state, and saves or opens separate report files." width="982">
  </picture>
</a>
<a href="images/wire-runtime.svg#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-runtime-narrow.svg">
    <img src="images/wire-runtime.svg" alt="In a WIRE instance, the browser accesses one local Node server. That server reads approved GitHub Copilot app and CLI history, commits the WIRE instance's own evidence and state, and saves or opens separate report files." width="982">
  </picture>
</a>

The GitHub Copilot app's metadata database (SQLite) and history files are
**read-only inputs**, and so are each Copilot CLI's history files. Each source
has its own approval, and their chats are never merged. To fill gaps in
historical token counts, WIRE can also
read [Copilot's token records](collection.md#the-copilot-apps-usage-index)
if you approve that file for the current account.
Each WIRE instance's data directory holds its own content-addressed evidence snapshots,
state, collection cursors, settings, consent and saved report files. Each
directory has one writer. Concurrent WIRE instances need distinct data directories
and reachable ports; each WIRE instance's writable state and saved reports remain separate.
See [store ownership](collection.md#store-ownership).

Trends and Compare, like Analyze, read WIRE's retained evidence without
starting collection or calling Work IQ.

When WSL reads Windows-owned live metadata, a bounded, short-lived Windows
Node process runs the same fixed read-only metadata projection. History files
still use the bounded file reader. This helper is not a second WIRE instance
or a persistent bridge; see [source reading](collection.md#source-mapping-and-bounded-reads).

## Evidence boundaries

- **Recorded, not inferred.** Prompts, authors, calls, results and timing retain
  their qualified source associations. Missing, partial and unknown evidence
  are not zero or failure. WIRE does not judge answer quality or generate
  evaluations. See [evidence and membership](report-contract.md#evidence-and-membership).
- **Search stays on-device.** Deterministic literal matching reads authorized
  retained content and verified saved files, without AI or provider queries.
  Its index is process-private, not a new collection source. See
  [Search](live-search.md) and the [authorized corpus](search-corpus.md).
- **Preparation does not save.** Choosing a report freezes its facts and file
  bytes. Text inspection and edits are optional; Save records the local-save
  choice for those exact files. Keeping chat details requires its warning
  confirmation. Later collection does not rewrite saved reports. See
  [the report contract](report-contract.md#preparation-disclosure-and-save).

Source approval, withdrawal and uncertain operations follow
[runtime access](runtime-access.md). For implementation entry points, use
[the existing code map](development.md#find-the-owning-code).

## Diagram sources

Both diagrams come from one script, so they share panels, icons, arrows and
one type scale. Edit `scripts/build-doc-diagrams.mjs`, not the SVGs, then run
`node scripts/build-doc-diagrams.mjs` to regenerate the README overview
([light](images/wire-architecture.svg), [dark](images/wire-architecture-dark.svg))
and the local runtime, wide and narrow, in light and dark. Each SVG embeds
Asta Sans with its license and the Lucide icons it uses. Any new document
diagram should use the same script and style.

GitHub's theme-specific links select light or dark artwork using the page's
theme, including a manual override of the OS preference. The nested picture
only chooses the wide or narrow layout. The README logo has separate generated
files in `docs/images`; regenerate them with
`node scripts/build-brand-lockups.mjs`. App and saved-report artwork stays separate.
