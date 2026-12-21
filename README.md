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

WIRE shows the Work IQ calls behind a request in the GitHub Copilot app or
the GitHub Copilot command-line interface (CLI). In **Analyze**, open an
interaction and choose [Calls](docs/user-guide.md#calls-and-results).
Check what each tool tried to reach, how long it ran and what it returned.
A call can complete even when one of the items it returned has an error.

If you're building an agent, use a recurring failure or an unexpected
follow-up to [design a test case](docs/user-guide.md#suggest-work-iq-eval-cases).
See [how we check the WIRE agent's answers](docs/evaluations.md) against
the recorded calls.

[![Analyze's figures for interactions, tool calls, why calls failed and tokens. All four failures came from workiq-fetch. The workiq-get_schema row shows zero. In the open interaction, one of two calls completed and the workiq-fetch call to Mail timed out.](docs/images/wire-overview.png)](docs/images/wire-overview.png)

The [Search box in WIRE](docs/user-guide.md#find-saved-text) finds saved
text on your computer without AI or provider calls. Reports save locally as
HTML, PDF, JSON or Markdown. WIRE masks detected personal details by default.

<a id="how-wire-fits"></a>

## Architecture

Your WIRE instance reads recorded Work IQ activity from the **GitHub Copilot
app** and the **GitHub Copilot CLI** without rerunning their calls, then keeps
a private copy on your computer for inspection and reports.

<a href="docs/images/wire-architecture-dark.svg#gh-dark-mode-only"><img src="docs/images/wire-architecture-dark.svg" alt="The GitHub Copilot app and CLI call Work IQ and are WIRE's data sources. Your WIRE instance reads their history read-only and keeps your Work IQ activity for Analyze, Trends, Compare and Reports. The WIRE plugin in GitHub Copilot queries your WIRE instance, which keeps your Work IQ activity local." width="982"></a>
<a href="docs/images/wire-architecture.svg#gh-light-mode-only"><img src="docs/images/wire-architecture.svg" alt="The GitHub Copilot app and CLI call Work IQ and are WIRE's data sources. Your WIRE instance reads their history read-only and keeps your Work IQ activity for Analyze, Trends, Compare and Reports. The WIRE plugin in GitHub Copilot queries your WIRE instance, which keeps your Work IQ activity local." width="982"></a>

The [architecture guide](docs/architecture.md) shows what runs inside a WIRE
instance and where it keeps its data.

<a id="supported-coding-agent-harnesses"></a>

### Copilot chat histories WIRE can read

- GitHub Copilot app
- GitHub Copilot CLI on Windows
- GitHub Copilot CLI in Windows Subsystem for Linux (WSL)

<a id="start"></a>

## Getting started

In the Copilot app, open WIRE beside your chat. In the app or CLI, ask the
**WIRE** agent about your recorded activity or have it suggest test cases
from recurring failures. WIRE runs on your computer (Windows, WSL or Linux)
and also opens in a browser.

<!-- macos-support:start -->
> [!NOTE]
> WIRE doesn't fully support macOS. To run it on a Mac, use the
> [install prompt](docs/development.md#install-with-a-coding-agent). The guide
> beside it lists what doesn't work on a Mac.
<!-- macos-support:end -->

### Add WIRE to GitHub Copilot

<a id="add-the-wire-plugin"></a>

Copilot needs Git to add a plugin marketplace. Check that it's installed:

```sh
git --version
```

If that fails, install Git from <https://git-scm.com/downloads>, then open a
new terminal or restart the Copilot app so it can find Git.

1. In a terminal, add the WIRE marketplace:

   ```sh
   copilot plugin marketplace add likamrat/wire
   ```

2. Install WIRE for Copilot:

   ```sh
   copilot plugin install wire@wire
   ```

3. If you use WIRE in the Copilot CLI, turn on its experimental features, which
   WIRE's tools need:

   ```sh
   copilot config experimental on
   ```

4. Open **WIRE** from the Canvas picker in the Copilot app, or ask the **WIRE**
   agent a question. On Windows or WSL, this starts setup if needed.

If **WIRE** isn't in the Canvas picker, reload extensions in the Copilot app.
In the CLI, start a new session and allow **Launch extension "plugin:wire:wire"**
when Copilot asks.

Or paste the [install prompt](docs/copilot-plugin.md#ask-your-coding-agent-to-install-it)
into the Copilot CLI or app.

See [Use WIRE in GitHub Copilot](docs/copilot-plugin.md) for what you can ask.

<a id="install-and-run"></a>

### Install and start WIRE

**From Copilot (Windows or WSL):** opening WIRE or asking the WIRE agent
starts setup if needed. The panel or chat shows each step, including any
downloads such as Node.js or Git.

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

The first time you open WIRE, choose **Review and connect**, check the
local paths and history window, then approve the sources you want.
**Not now** leaves your history disconnected. Reading token records uses
no tokens and costs nothing. To connect later or add the Copilot CLI, see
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
- [How we evaluate the WIRE agent](docs/evaluations.md)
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
