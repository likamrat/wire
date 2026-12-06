# Architecture

WIRE reads recorded Work IQ activity from the **GitHub Copilot app** and the
**GitHub Copilot CLI** on Windows and in WSL. It does not rerun those calls. Normal startup does not connect Microsoft 365 Chat
or Cowork. The [README overview](../README.md#how-wire-fits) shows how that
history reaches WIRE and where the WIRE plugin fits.

**Contents:** [Local runtime](#local-runtime) · [Evidence boundaries](#evidence-boundaries) ·
[Diagram sources](#diagram-sources)

## Local runtime

The browser talks to one local Node server. Collection, analysis, literal
Search and report preparation are modules in that server, not independently
deployed services. Arrows point from each component to the resource it accesses.

<a href="images/wire-runtime-dark.png#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-runtime-narrow-dark.png">
    <img src="images/wire-runtime-dark.png" alt="The browser accesses one local Node server. That server reads approved GitHub Copilot app and CLI history, commits instance-owned evidence and state, and saves or opens separate report files." width="800">
  </picture>
</a>
<a href="images/wire-runtime.png#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-runtime-narrow.png">
    <img src="images/wire-runtime.png" alt="The browser accesses one local Node server. That server reads approved GitHub Copilot app and CLI history, commits instance-owned evidence and state, and saves or opens separate report files." width="800">
  </picture>
</a>

The GitHub Copilot app's metadata database (SQLite) and history files are
**read-only inputs**, and so are each Copilot CLI's history files. Each source
has its own approval, and their chats are never merged. To fill gaps in
historical token counts, WIRE can also
read [Copilot's token records](collection.md#the-copilot-apps-usage-index)
if you approve that file for the current account.
WIRE's data directory holds its own content-addressed evidence snapshots,
state, collection cursors, settings, consent and saved report files. Each
directory has one writer. Concurrent instances need distinct data directories
and reachable ports; each instance's writable state and saved reports remain separate.
See [store ownership](collection.md#store-ownership).

Trends and Compare, like Analyze, read WIRE's retained evidence without
starting collection or calling Work IQ.

When WSL reads Windows-owned live metadata, a bounded, short-lived Windows
Node process runs the same fixed read-only metadata projection. History files
still use the bounded file reader. This helper is not a second WIRE server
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

The README overview is a pair of self-contained SVGs,
[light](images/wire-architecture.svg) and [dark](images/wire-architecture-dark.svg).
Each embeds Asta Sans with its license and the Lucide icons it uses, so edit
both files together. The runtime PNGs come from editable, self-contained HTML
with inline SVG: [local runtime](diagrams/wire-runtime.html). That source
includes light/dark and narrow layouts, bundled Asta Sans with its license,
and capture instructions. Edit it and regenerate the PNGs together.

GitHub's theme-specific links select light or dark artwork using the page's
theme, including a manual override of the OS preference. The nested picture
only chooses the wide or narrow layout. The README logo has separate generated
files in `docs/images`; regenerate them with
`node scripts/build-brand-lockups.mjs`. App and saved-report artwork stays separate.
