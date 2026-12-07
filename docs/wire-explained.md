# WIRE explained

WIRE (Work IQ Request Explorer) helps you understand Work IQ activity already
recorded by the GitHub Copilot app and CLI. It reads approved local history,
keeps its own evidence, and lets you explore calls, results and reports. It
doesn't replay Work IQ requests.

**Contents**

- [What WIRE does](#what-wire-does)
- [How it is constructed](#how-it-is-constructed)
- [From a user action back to the user](#from-a-user-action-back-to-the-user)
- [How to interpret the evidence](#how-to-interpret-the-evidence)
- [Where to find the code](#where-to-find-the-code)

## What WIRE does

- **Analyze** summarizes activity and lets you open an interaction to inspect
  its recorded calls and results. **Trends** follows measures over time, and
  **Compare** puts two periods side by side.
- **Search** finds literal text in authorized retained activity, reports and
  pages on this device. It doesn't call an AI provider or start collection.
- **Reports** prepare a reviewable snapshot of selected evidence. You choose
  what to disclose and save; preparing a report doesn't save it.
- The optional **WIRE agent** in GitHub Copilot can answer questions using the
  local instance and suggest generalized Work IQ eval cases. Saving cases
  requires your agreement and Copilot's permission.

See the [user guide](user-guide.md) for the controls and
[WIRE in GitHub Copilot](copilot-plugin.md) for the agent.

## How it is constructed

A browser talks to **one local Node server** over HTTP. Collection, analysis,
Search and report preparation are modules in that server, not separately
deployed services. Each WIRE instance owns its evidence snapshots, state,
settings and saved reports. Copilot app and CLI history are read-only sources,
approved separately.

<a href="images/wire-runtime-dark.svg#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-runtime-narrow-dark.svg">
    <img src="images/wire-runtime-dark.svg" alt="The browser accesses one local Node server. The server reads separately approved Copilot app and CLI history, keeps WIRE evidence and state, and saves or opens report files." width="982">
  </picture>
</a>
<a href="images/wire-runtime.svg#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-runtime-narrow.svg">
    <img src="images/wire-runtime.svg" alt="The browser accesses one local Node server. The server reads separately approved Copilot app and CLI history, keeps WIRE evidence and state, and saves or opens report files." width="982">
  </picture>
</a>

The normal browser client is the bundled DOM-based UI; React and TypeScript
provide a development evaluation lane. The optional Copilot plugin uses local
HTTP to reach the same WIRE instance. See
[architecture](architecture.md) for source and storage boundaries.

## From a user action back to the user

This example separates **Refresh**, which reads approved history, from opening
a view, which reads what WIRE has already retained. The dashed arrows in the
wide diagram return data.

<a href="images/wire-journey-dark.svg#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-journey-narrow-dark.svg">
    <img src="images/wire-journey-dark.svg" alt="Refresh goes from the person through the browser and server to approved Copilot history, then the server updates WIRE's evidence as needed. Separately, the person opens a view; the server reads retained evidence and returns a view or report preview to the browser and person." width="982">
  </picture>
</a>
<a href="images/wire-journey.svg#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-journey-narrow.svg">
    <img src="images/wire-journey.svg" alt="Refresh goes from the person through the browser and server to approved Copilot history, then the server updates WIRE's evidence as needed. Separately, the person opens a view; the server reads retained evidence and returns a view or report preview to the browser and person." width="982">
  </picture>
</a>

1. You choose **Refresh**. The browser asks the local server to read the
   already-approved sources; the server reads recorded activity and updates
   retained evidence and collection state as needed.
2. You open **Analyze**, **Search**, **Trends**, **Compare** or a report.
   The browser requests a view; the server reads retained evidence and returns
   the applicable results. Opening a view doesn't refresh the source.
3. You inspect a chart, interaction, search match or report preview. Report
   preparation freezes its facts and output bytes; reviewing disclosure and
   choosing **Save report** are separate steps.

Collection may also run on its approved schedule. Pausing it leaves retained
activity readable; opening a view doesn't approve a source or grant permission
to save replies. See [collection and private data](collection.md).

## How to interpret the evidence

- A completed tool call means completion was recorded, not that the answer was
  correct. Tool calls, returned API entries and interactions are different
  units; missing evidence isn't zero.
- Analyze normally counts current chats. **Not counted** identifies matching
  calls in chats no longer collected; **Show them** includes those calls.
- Model attribution follows recorded interaction or turn evidence. Compare
  shows calls in multi-model interactions it can't place under one model as
  **Several models**, rather than guessing.
- A saved report preserves its prepared membership and facts. Later collection
  doesn't rewrite it, and saving can disclose copies of selected content.

For precise membership, outcomes and disclosure rules, see the
[report contract](report-contract.md).

## Where to find the code

| Area | Starting points |
| --- | --- |
| Local HTTP server and browser UI | `lib/server.mjs`, `lib/render.mjs`, `web/client.mjs`, `web/` |
| Source discovery, collection and storage | `lib/source-discovery.mjs`, `lib/source-reader.mjs`, `lib/collector.mjs`, `lib/store.mjs` |
| Analysis and evidence projection | `lib/analytics.mjs`, `lib/activity-analytics.mjs`, `lib/activity-projection.mjs` |
| On-device Search | `lib/live-search.mjs`, `lib/search-corpus.mjs`, `lib/search-text.mjs` |
| Report preparation and output | `lib/export.mjs`, `lib/report-facts.mjs`, `lib/report-artifacts.mjs` |
| Copilot integration | `plugin/`, [plugin guide](copilot-plugin.md) |
| Build and focused tests | `scripts/`, `tests/`, [development guide](development.md) |

The [development code map](development.md#find-the-owning-code) links each
area to its governing contract.
