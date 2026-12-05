# Use WIRE in GitHub Copilot

The WIRE plugin puts WIRE inside GitHub Copilot. In the GitHub Copilot app,
WIRE opens beside your conversation. In the app or the GitHub Copilot CLI, the
**WIRE** agent answers questions about your recorded Work IQ activity using
WIRE's own numbers. It's the same WIRE and the same data you use in the
browser; nothing is copied.

**Contents:** [Install the plugin](#install-the-plugin) ·
[First-time setup](#first-time-setup) · [Three ways in](#three-ways-in) ·
[What the agent can do](#what-the-agent-can-do) ·
[What it asks before doing](#what-it-asks-before-doing)

## Install the plugin

The WIRE repository is also a Copilot plugin marketplace. In a terminal, run:

```sh
copilot plugin marketplace add likamrat/wire
copilot plugin install wire@wire
```

The app and the CLI share installed plugins, so this installs it for both.
**Settings > Plugins** in the Copilot app then lists **wire** with the same
version as the latest WIRE release.

### Update the plugin

After a WIRE release, update WIRE as usual, then choose **Update** next to
**wire** in the app's **Settings > Plugins**, or run `copilot plugin update wire`.
Copilot installs the plugin from that release, not from unreleased changes, so
its version matches WIRE's again. After installing or updating, reload
extensions in the Copilot app.

If you installed the plugin from a checkout, switch to the marketplace once:
run `copilot plugin uninstall wire`, then the two install commands. If an older
personal extension (`~/.copilot/extensions/workiq-evidence`) is still there,
remove that folder so only one **WIRE** appears.

In WSL, install the plugin in the WSL CLI too. Its tools use the WIRE running
on Windows, so you still have one WIRE and one set of data.

## First-time setup

Choose **WIRE** in the app's Canvas picker. If WIRE is already running, Analyze
opens. If it's installed but stopped, the panel shows **Starting WIRE** and
opens Analyze when it's ready. WIRE keeps running after you quit Copilot, and
you can still open it in your browser.

<img src="images/copilot-panel.png" alt="The WIRE panel inside Copilot shows Analyze with 5 Work IQ tool calls on one day, 2 of them failed." width="480">

On a computer without WIRE, the panel says **WIRE isn't set up on this
computer**. Nothing is installed until you choose:

- **Set up and start WIRE** sets WIRE up on Windows.
- **Use WSL instead** sets it up in WSL.

Setup needs Git (on Windows, Git for Windows). It installs Node.js 24 for your
user if it's missing, after checking the download against the checksum
nodejs.org publishes. Then it downloads WIRE, builds it and registers WIRE's
launcher. The first time takes a few minutes. If setup stops, the panel says
why. It never overwrites a folder that isn't a WIRE installation.

After setup, [connect your history](user-guide.md#connect-local-history) in
WIRE as usual.

## Three ways in

- **Pick the WIRE agent.** In the Copilot app, choose **WIRE** in the agent
  picker. In the CLI, run `/agent` and choose **WIRE**, or start with
  `copilot --agent wire:wire`.
- **Ask about an interaction.** When WIRE is open in the Copilot app's panel,
  each Analyze row shows **Ask the WIRE agent** under its outcome. On a row
  with failed calls, it asks about all of them in one answer; on any other
  row, it asks the agent to analyze the interaction. The reader has the same
  control above its failed calls. Only references are sent, not the prompt or
  results, and the button then reads **Sent to your chat**. Browser WIRE
  doesn't show the control.

  <img src="images/copilot-ask-agent.png" alt="Two Analyze rows in the Copilot panel, each with Ask the WIRE agent under its outcome: one where 2 tool calls completed and one where 3 of 4 tool calls failed." width="560">
- **Use WIRE's tools from any agent.** Another agent can call WIRE's tools,
  such as `wire_query` or `wire_find_failures`, without switching.

When you say "this" or "what I'm looking at", the agent reads the page and the
interaction open in the WIRE panel.

## What the agent can do

The agent does what you'd do by hand in WIRE, with WIRE doing the counting:

| Ask about | For example |
| --- | --- |
| Failures | Why a call failed, compared with similar calls that succeeded, related failures and what to try next |
| Analyze | Counts by tool, service, outcome, source or author, with any filters |
| Trends | How errors, timing or tool use changed over 7, 14, 30 days or custom dates |
| Compare | One period against another, with the same filters |
| Search | Where some text appears in your saved activity, using WIRE's literal Search |
| Report drafts | Adding or removing interactions in a named report draft |

Answers start with a few highlights using WIRE's numbers, then the explanation
and links that open the matching WIRE page. In the CLI, those are links you
open in your browser.

- About a failed call, the agent quotes the same facts the reader shows, such
  as how many of the request's calls completed and how often that failure
  recurs.
- It works from WIRE's saved evidence and says when something goes beyond it.
- It leaves out interactions you've hidden in WIRE: it doesn't list, read or
  quote them, and while any are hidden its numbers cover only what you can see.
- Its Search matches text as WIRE shows it, like WIRE's own Search.

<img src="images/copilot-agent-answer.png" alt="An example WIRE agent answer from the Copilot CLI, shown as a page, not a screenshot of the Copilot app. Asked why Work IQ calls failed on November 24, it opens with highlights: 2 of 5 calls failed and workiq-retrieve also succeeded twice. Then a table of the two failed calls with their recorded causes and durations, the exact messages, an interpretation and links to the failed calls in WIRE." width="600">

*An example WIRE agent answer from the Copilot CLI, shown as a page. It isn't a
screenshot of the Copilot app.*

The agent can't prepare, save, export or delete reports, retry calls, change
settings or sources, or start collection. It tells you what to do in WIRE
instead.

## What it asks before doing

Reading counts, outcomes and errors doesn't ask. Copilot asks your permission
before the agent:

- reads the text of a prompt you wrote,
- shows Search excerpts from your saved activity, or
- changes a report draft.

You can allow once or choose a broader Copilot permission option. Saving a
report is always your click in WIRE's Reports page.
