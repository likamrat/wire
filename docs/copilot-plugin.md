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

The plugin isn't in a marketplace yet, so you install it from a copy of the
WIRE repository (a checkout). Use a checkout at the same version as the WIRE
you run; **Settings > General** shows your version. For example:

```sh
git clone https://github.com/likamrat/wire.git
cd wire
git checkout v0.2.8
copilot plugin install ./plugin
```

Copilot keeps its own copy of the plugin, so updating WIRE doesn't update it.
After WIRE updates, bring your checkout to the new version (for example
`git fetch --tags` and `git checkout v0.2.9`), then run:

```sh
copilot plugin update wire
```

This copies the plugin again from the folder you installed it from. Running
`copilot plugin install ./plugin` again does the same. You don't need to
uninstall first. If you install from a different folder, that folder replaces
the earlier one. Copilot warns that installing from a local folder is
deprecated; that's expected until the plugin has a marketplace entry.

After installing or updating, reload extensions in the Copilot app. If an older **WIRE** item from a
personal extension (`~/.copilot/extensions/workiq-evidence`) is still there,
remove that folder first so only one **WIRE** appears.

In the Copilot CLI, extensions are experimental. Start the CLI with
`--experimental`, or run `/settings experimental on` once.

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
- **Ask about a failed call.** In WIRE's reader inside the Copilot app, choose
  **Ask the WIRE agent in chat** under a failed call. Copilot switches the
  current conversation to the WIRE agent and asks it to debug that call. Only
  references to the call are sent, not its text. The button appears only
  inside Copilot, not in browser WIRE.

  <img src="images/copilot-ask-agent.png" alt="A failed workiq-retrieve call in WIRE's reader: Work IQ took too long to respond, what this means and what you can do, then the Ask the WIRE agent in chat button." width="560">
- **Use WIRE's tools from any agent.** Another agent can call WIRE's tools,
  such as `wire_query` or `wire_find_failures`, without switching.

When you say "this" or "what I'm looking at", the agent reads the page open in
the WIRE panel.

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
