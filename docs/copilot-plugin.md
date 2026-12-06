# Use WIRE in GitHub Copilot

The WIRE plugin puts WIRE inside GitHub Copilot. In the GitHub Copilot app,
WIRE opens beside your conversation. In the app or the GitHub Copilot CLI, the
**WIRE** agent answers questions about your recorded Work IQ activity using
WIRE's own numbers. It's the same WIRE and the same data you use in the
browser; nothing is copied.

**Contents:** [Install the plugin](#install-the-plugin) ·
[First-time setup](#first-time-setup) · [Three ways in](#three-ways-in) ·
[How the agent answers](#how-the-agent-answers) ·
[What it asks before doing](#what-it-asks-before-doing) · [Skills](#skills)

## Install the plugin

The WIRE repository is also a Copilot plugin marketplace. In a terminal, run:

```sh
copilot plugin marketplace add likamrat/wire
copilot plugin install wire@wire
```

The app and the CLI share installed plugins, so this installs it for both.
**Settings > Plugins** in the Copilot app then lists **wire** with the version
of the latest WIRE release, or of a later plugin-only update.

### Update the plugin

After a WIRE release, update WIRE as usual, then choose **Update** next to
**wire** in the app's **Settings > Plugins**, or run `copilot plugin update wire`.
Copilot installs the plugin from that release, not from unreleased changes, so
its version matches WIRE's again. Between releases, a plugin-only update can
arrive the same way, with a version such as `0.2.12-plugin.1`; it changes only
the plugin, and your WIRE instance stays as it is. After installing or
updating, reload extensions in the Copilot app.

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

## How the agent answers

The agent does what you'd do by hand in WIRE, with WIRE doing the counting.
Every answer:

- Opens with one line on how it read your question. If your words could mean
  things with different answers, such as "errors", "last week" or "slow", it
  asks you once which you mean.
- Gives a few highlights with WIRE's numbers, then the explanation. Rates read
  percentage first, then the count, such as "68.4% (13 of 19 Work IQ tool
  calls) succeeded". An answer with counts across many requests (activity,
  failures over a period, trends, comparisons) always includes a chart in the
  reply itself; only a single number goes without. In the CLI, the chart is a
  table. The agent mentions a chart only when it drew one.
- Links to the matching WIRE page. In the CLI, you open those links in your
  browser.
- Ends with two or three prompts you can paste next, each one WIRE can answer.

About a failed call, the agent quotes the facts the reader shows, such as how
many of the request's calls completed and how often that failure recurs. It
works from WIRE's saved evidence and says when something goes beyond it.

<img src="images/copilot-agent-answer.png" alt="An example WIRE agent answer from the Copilot CLI, shown as a page, not a screenshot of the Copilot app. Asked why Work IQ calls failed on November 24, it opens with highlights: 2 of 5 calls failed and workiq-retrieve also succeeded twice. Then a table of the two failed calls with their recorded causes and durations, the exact messages, an interpretation and links to the failed calls in WIRE." width="600">

*An example WIRE agent answer from the Copilot CLI, shown as a page. It isn't a
screenshot of the Copilot app.*

The agent can't prepare, save, export or delete reports, retry calls, change
settings or sources, or start collection. It says what it can do instead, or
what to do in WIRE.

**Hidden interactions.** The agent leaves out interactions you've hidden in the
WIRE panel: it doesn't list, read, quote or report them, in any chat. While any
are hidden, its numbers cover only what you can see, and it says that some
activity is hidden without saying how much. Interactions hidden in a browser
tab stay hidden in that browser only.

## What it asks before doing

Reading counts, outcomes and errors doesn't ask. Copilot asks your permission
before the agent:

- reads the text of a prompt you wrote,
- shows Search excerpts from your saved activity, or
- changes a report draft. The agent first says what it will add to which draft.

You can allow once or choose a broader Copilot permission option. Saving a
report is always your click in WIRE's Reports page.

## Skills

The agent uses one skill for each kind of question and picks it from what you
ask. The examples below each start the skill they're listed under.

### Analyze

Counts across many interactions, as on WIRE's Analyze page: how much, which
and how well, with any filters. Links open Analyze with the same filters.

> Which Work IQ tools did I use most between Nov 24 and Dec 4, and how well did each one work?

### Interaction

One request from start to finish: what it did, which tools and services it
used and how long each call took. **Ask the WIRE agent** on a row without
problems starts this skill.

### Diagnostic

Why something failed and what to do: the recorded reason word for word, WIRE's
counted facts, what they likely mean and next steps. **Ask the WIRE agent** on
a row with problems, or asking about "the issue I'm seeing", starts this
skill. Links open the failed call in WIRE.

> What failed in Work IQ from Dec 1 to Dec 3?

### Trends

Change over days or weeks, including several series side by side: by tool,
service, outcome, operation or surface, per day or per week. Links open the
matching Trends view.

> Show my Work IQ failures by tool per week from Nov 1 to Dec 4.

### Compare

Two things side by side: two periods, two tools, services, operations,
sources or surfaces, your prompts against agent prompts, or one call against
its peers. Response models can't be compared side by side; the agent offers
the models trend instead. Links open WIRE's Compare page for two periods, or
each side in Analyze.

> Compare workiq-ask with workiq-retrieve over the last 30 days.

### Search

WIRE's literal Search over your recorded activity, replies, reports and
settings. Copilot asks permission first, because matches can quote your text.

> Where have I seen "took too long"?

### Reports

Two kinds of report:

- **A WIRE report draft.** With your permission, the agent adds or removes
  interactions in a named draft. You prepare and save it in WIRE's Reports
  page.
- **An engineering report in the chat.** Findings for people, followed by one
  JSON block another agent can use to file a bug, open a ticket or add a Work
  IQ eval. WIRE doesn't save it. Prompt text goes in only if you agree, and
  hidden interactions never do. See the
  [`wire.engineering-report` format](../plugin/skills/wire-reports/references/engineering-report.md).

> Write an engineering report of the Work IQ failures from Dec 1 to Dec 3 that another agent can use to file bugs or improve evals.

### Collection

Whether WIRE's data is current and complete: whether it's collecting, when it
last checked, when it last found new activity, and which sources and chats it
left out. Links open WIRE's collection status.

> Is WIRE up to date? When did it last pick up new Work IQ activity?

### Visualize

How answers are shown: highlights, then one chart that fits the data, from
bars and lines to donuts and heatmaps. Time runs from oldest on the left to
newest on the right, with a week cut off by your dates or still in progress
marked as partial. Rankings put the largest first.

> What share of my Work IQ calls went to each tool from Nov 24 to Dec 4? Show it as a chart.