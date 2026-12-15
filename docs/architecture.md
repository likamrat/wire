# Architecture

WIRE reads recorded Work IQ activity from the **GitHub Copilot app** and the
**GitHub Copilot CLI** on Windows and in WSL. It does not rerun those calls.
Normal startup does not connect Microsoft 365 Chat or Cowork. The
[README overview](../README.md#architecture) shows how that history reaches
your WIRE instance and where the WIRE plugin fits.

**Contents**

- [Local runtime](#local-runtime)
- [Refresh and opening a view](#refresh-and-opening-a-view)
- [Evidence boundaries](#evidence-boundaries)

## Local runtime

A WIRE instance is one local Node server that your browser talks to.
Collection, analysis, literal Search and report preparation are modules in that
server, not independently deployed services. The WIRE plugin in GitHub Copilot
reaches the same server over local HTTP. In both diagrams below, arrows point
from each part to the part it asks or accesses.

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
has its own approval, and their chats are never merged. When collecting new
activity, WIRE can also read [Copilot's token records](collection.md#the-copilot-apps-usage-index)
if you approve that file for the current account. To identify the
[Work IQ plugin and MCP server](collection.md#work-iq-plugin-and-address),
WIRE checks specific Copilot settings files in each source's home folder.
It doesn't infer those settings from chat history.

Each WIRE instance's data directory holds its own content-addressed evidence snapshots,
state, collection cursors, settings, consent and saved report files. Each
directory has one writer. Concurrent WIRE instances need distinct data directories
and reachable ports; each WIRE instance's writable state and saved reports remain separate.
See [What WIRE saves and where](collection.md#what-wire-saves-and-where) for
what's kept, where the folder is on each platform and what isn't copied, and
[store ownership](collection.md#store-ownership) for the storage rules.

When WIRE runs in WSL, it uses a short-lived Windows Node process to read
live Windows metadata. That process reads the same limited set of fields
without writing to the database. WIRE reads history files separately,
in bounded chunks. See [source reading](collection.md#source-mapping-and-bounded-reads).

## Refresh and opening a view

<a href="images/wire-journey-dark.svg#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-journey-narrow-dark.svg">
    <img src="images/wire-journey-dark.svg" alt="Refresh: you choose Refresh, the browser UI asks the local Node server over local HTTP, and the server reads approved Copilot app and CLI history and commits the new calls, results and cursors to evidence and state, and the browser UI then updates the view. Open a view: you open Analyze, Trends or Compare, the browser UI asks the server, the server reads only what WIRE kept and the result comes back to you, with evidence and state unchanged." width="982">
  </picture>
</a>
<a href="images/wire-journey.svg#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-journey-narrow.svg">
    <img src="images/wire-journey.svg" alt="Refresh: you choose Refresh, the browser UI asks the local Node server over local HTTP, and the server reads approved Copilot app and CLI history and commits the new calls, results and cursors to evidence and state, and the browser UI then updates the view. Open a view: you open Analyze, Trends or Compare, the browser UI asks the server, the server reads only what WIRE kept and the result comes back to you, with evidence and state unchanged." width="982">
  </picture>
</a>

- **Refresh** reads approved Copilot app and CLI history now, commits what's
  new and then updates the view you're on, or shows a notice while you're
  reading an interaction, reviewing a report or editing Settings. It reads even while collection is
  paused; while collection is on, the same read also runs on its schedule.
  Without an approved source, Refresh only rereads what WIRE kept.
- **Opening a view** (Analyze, Trends, Compare, Search, a report or the WIRE
  agent's answers) reads what WIRE kept, including saved reports. It doesn't
  read Copilot history or call Work IQ, so a view shows what the last read
  found. If you choose to [check for missing calls](collection.md#explicit-recollection),
  WIRE reads the approved chats you select.

## Evidence boundaries

- **Recorded, not inferred.** WIRE links prompts, authors, calls, results and
  timing only when the source records support the link. Missing or incomplete
  records don't prove a count was zero or a call failed. A completed call means Copilot recorded completion,
  not that the answer was right. WIRE does not judge answer quality. See
  [evidence and membership](report-contract.md#evidence-and-membership).
- **Separate units.** Interactions, tool calls and returned API entries are
  counted separately; don't add one to another.
- **Search stays on-device.** WIRE looks for the text you type in saved
  activity and verified files you can access. It keeps the index in memory
  and doesn't ask an AI model or another service to find matches. See
  [Search](live-search.md) and the [authorized corpus](search-corpus.md).
- **Preparation does not save.** The preview fixes the activity included in
  a report. You can check the text and edit report copies before saving.
  **Save report** records your choice to save those files locally. If you
  keep chat details, WIRE asks you to confirm. Later collection doesn't
  rewrite saved reports. See
  [the report contract](report-contract.md#preparation-disclosure-and-save).

Source approval, withdrawal and uncertain operations follow
[runtime access](runtime-access.md). For implementation entry points, use
[the code map](development.md#find-the-owning-code).
