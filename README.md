<p align="center">
  <a href="docs/images/wire-readme-logo-dark.svg#gh-dark-mode-only">
    <img src="docs/images/wire-readme-logo-dark.svg" alt="WIRE" width="560">
  </a>
  <a href="docs/images/wire-readme-logo.svg#gh-light-mode-only">
    <img src="docs/images/wire-readme-logo.svg" alt="WIRE" width="560">
  </a>
</p>

# Work IQ Request Explorer

**Contents**

- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Trends](#trends)
- [Reports](#reports)
- [Compare](#compare)
- [Guides](#guides)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

WIRE shows what happened after a person or an agent asked for something in the
GitHub Copilot app or the GitHub Copilot CLI. Open a recorded interaction and
choose [Calls](docs/user-guide.md#calls-and-results) to compare the Work IQ
tools, what each one tried to reach, how long it took and what it reported.
A tool can complete even when one of the items it returned has an error.

Use those records to find patterns in your own work. If you're building an
agent, a failed call or an unexpected follow-up can give you a concrete case
to test that a synthetic evaluation might have missed.

[![Analyze's figures for interactions, tool calls, why calls failed and tokens. In the open interaction, Result shows that one of two calls completed and the workiq-fetch call to Mail timed out.](docs/images/wire-overview.png)](docs/images/wire-overview.png)

Search runs on-device without AI or provider calls. Reports save locally as
HTML, PDF, JSON or Markdown, with detected personal details hidden by default.

<a id="how-wire-fits"></a>

## Architecture

Your WIRE instance reads recorded Work IQ activity from the **GitHub Copilot
app** and the **GitHub Copilot CLI** without rerunning their calls, then keeps
a private copy on your computer for inspection and reports.

<a href="docs/images/wire-architecture-dark.svg#gh-dark-mode-only"><img src="docs/images/wire-architecture-dark.svg" alt="The GitHub Copilot app and CLI call Work IQ and are WIRE's data sources. Your WIRE instance reads their history read-only and keeps your Work IQ activity for Analyze, Trends, Compare and Reports. The WIRE plugin in GitHub Copilot queries your WIRE instance, which keeps your Work IQ activity local." width="982"></a>
<a href="docs/images/wire-architecture.svg#gh-light-mode-only"><img src="docs/images/wire-architecture.svg" alt="The GitHub Copilot app and CLI call Work IQ and are WIRE's data sources. Your WIRE instance reads their history read-only and keeps your Work IQ activity for Analyze, Trends, Compare and Reports. The WIRE plugin in GitHub Copilot queries your WIRE instance, which keeps your Work IQ activity local." width="982"></a>

The [architecture guide](docs/architecture.md) shows what runs inside a WIRE
instance and where it keeps its data.

### Supported coding agent harnesses

- GitHub Copilot app
- GitHub Copilot CLI (Windows)
- GitHub Copilot CLI (WSL)

<a id="start"></a>

## Getting started

Start with the WIRE plugin for GitHub Copilot. In the Copilot app, WIRE opens
beside your chat, and in the app or the CLI the **WIRE** agent answers
questions with WIRE's own numbers and turns recurring failures into suggested
Work IQ eval cases. WIRE itself runs on your computer (Windows,
WSL or Linux), reads the Copilot app or CLI history stored there, and
also opens in your browser.

<!-- macos-support:start -->
> [!NOTE]
> WIRE doesn't fully support macOS. To run it on a Mac, use the
> [install prompt](docs/development.md#install-with-a-coding-agent). The guide
> beside it lists what doesn't work on a Mac.
<!-- macos-support:end -->

### Add WIRE to GitHub Copilot

<a id="add-the-wire-plugin"></a>

WIRE's agent, skills and panel for Copilot work in both the Copilot app and the
CLI.

Copilot needs Git to add a plugin marketplace. Check that it's installed:

```sh
git --version
```

If that fails, install Git from <https://git-scm.com/downloads>, then open a
new terminal or restart the Copilot app. A Copilot that was already open
doesn't see Git until it starts again.

1. In a terminal, add the WIRE marketplace:

   ```sh
   copilot plugin marketplace add likamrat/wire
   ```

2. Install WIRE for Copilot:

   ```sh
   copilot plugin install wire@wire
   ```

3. If you use only the Copilot CLI, turn on its experimental features, which
   WIRE's tools need:

   ```sh
   copilot config experimental on
   ```

4. Open **WIRE** from the Canvas picker in the Copilot app, or ask the **WIRE**
   agent a question. The first time, WIRE sets itself up on this computer.

If **WIRE** isn't in the Canvas picker, reload extensions in the Copilot app.
In the CLI, start a new session and allow **Launch extension "plugin:wire:wire"**
when Copilot asks.

Or paste the [install prompt](docs/copilot-plugin.md#ask-your-coding-agent-to-install-it)
into the Copilot CLI or app.

See [Use WIRE in GitHub Copilot](docs/copilot-plugin.md) for what you can ask.

<a id="install-and-run"></a>

### Install and start WIRE

**From Copilot (Windows or WSL):** the first time you open WIRE or ask the WIRE
agent, setup runs by itself, step by step, like a WIRE update. It takes a few
minutes and gets anything that's missing, such as Node.js or Git.

- To run WIRE in WSL, choose **Use Windows Subsystem for Linux (WSL) instead**.
- In the CLI, the agent asks where WIRE should run.

**By hand (Windows, WSL or Linux, Node.js 24 or newer):**

```sh
git clone https://github.com/likamrat/wire.git
cd wire
npm ci
npm run build
npm start
```

WIRE opens at `localhost:4000`. Keep the terminal running, or use the
[Windows launcher without a terminal](docs/development.md#start-wire-on-windows-without-a-terminal).

**With a coding agent:** paste the [install prompt](docs/development.md#install-with-a-coding-agent)
into the Copilot CLI or app. It checks each step and stops if one fails.

### Connect your history

WIRE asks to connect the first time it opens. Choose **Review and connect**,
check the local paths and history window, then approve. Reading token records
uses no tokens and costs nothing. To connect later or add the Copilot CLI, see
[Connect local history](docs/user-guide.md#connect-local-history).

### Updates and your data

- On Windows and WSL, WIRE offers new releases in a notice and in
  **Settings > General**; choose **Update and restart**. To update the plugin,
  ask the WIRE agent or see [Use WIRE in GitHub Copilot](docs/copilot-plugin.md). For
  other installations, see [Updating WIRE](docs/development.md#updating-wire).
- Activity and reports stay in WIRE's data folder on the computer running
  WIRE, outside the repository. [What WIRE saves and where](docs/collection.md#what-wire-saves-and-where)
  shows what's kept and the folder for each platform. To run more than one WIRE instance, see
  [platform setup](docs/development.md#windows-wsl-and-linux).
- WIRE saves Copilot's one-line call descriptions by default. Saving replies
  needs your separate approval. Turning either setting off in
  [Settings > Privacy & saved data](docs/user-guide.md#privacy--saved-data)
  deletes that text from WIRE's activity but leaves saved reports intact.
  Review report copies before sharing; local masking can miss confidential information.

### Remove WIRE

Confirm that WIRE has stopped before deleting its folders or removing the
plugin. Your saved activity and reports stay unless you delete them too. See the
[steps for Windows and WSL](docs/copilot-plugin.md#remove-wire).

## Trends

Follow changes in daily tool use, errors or timing. Select a day to inspect
the calls behind it, or compare two measures over the same dates.
See [Trends](docs/user-guide.md#trends) for the nine measures and what each counts.

## Reports

In Analyze, open an interaction and choose **Add to report** in the reader to
[add it to a named draft](docs/reporting.md#keep-interactions-in-a-draft).
To report on a pattern instead, open **Reports** and select **Errors & failures**
under **New report**. [Read the preview](docs/reporting.md) and check its text
before saving a local copy.

<a id="comparisons"></a>

## Compare

Compare a selected period with a baseline, including call results and token
usage. Open either period's count to see the calls it includes. See
[Compare two periods](docs/reporting.md#compare).

## Guides

- [Use WIRE](docs/user-guide.md)
- [Read Trends and inspect supporting calls](docs/user-guide.md#trends)
- [Create and read reports](docs/reporting.md)
- [Use WIRE in GitHub Copilot](docs/copilot-plugin.md)
- [Develop and troubleshoot](docs/development.md)
- [Documentation index](docs/README.md)

## Contributing

[Report a bug or suggest an improvement](https://github.com/likamrat/wire/issues),
or see [Contributing](CONTRIBUTING.md) to submit a change.

## Security

Follow the [security reporting guide](SECURITY.md) for suspected vulnerabilities.

## License

WIRE is licensed under the [MIT License](LICENSE). Third-party components
retain their own licenses and notices.
