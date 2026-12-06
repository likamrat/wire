<p align="center">
  <a href="docs/images/wire-readme-logo-dark.svg#gh-dark-mode-only">
    <img src="docs/images/wire-readme-logo-dark.svg" alt="WIRE" width="560">
  </a>
  <a href="docs/images/wire-readme-logo.svg#gh-light-mode-only">
    <img src="docs/images/wire-readme-logo.svg" alt="WIRE" width="560">
  </a>
</p>

# Work IQ Request Explorer

**Contents:** [Getting started](#getting-started) ·
[Use WIRE from GitHub Copilot](#use-wire-from-github-copilot) · [How WIRE fits](#how-wire-fits) ·
[Trends](#trends) · [Reports](#reports) · [Compare](#compare) · [Guides](#guides) ·
[Contributing](#contributing) · [Security](#security) · [License](#license)

WIRE shows what happened after a person or an agent asked for something in the
GitHub Copilot app or the GitHub Copilot CLI. Open a recorded interaction to
see the prompt, the Work IQ tools it used and the results each call returned.

Use those records to find patterns in your own work. If you're building an
agent, a failed call or an unexpected follow-up can give you a concrete case
to test that a synthetic evaluation might have missed.

[![Analyze with activity, outcome and token charts beside an open interaction whose first call timed out, with the recorded reason and WIRE's interpretation.](docs/images/wire-overview.png)](docs/images/wire-overview.png)

Search runs on-device without AI or provider calls. Reports save locally as
HTML, PDF, JSON or Markdown, with detected personal details hidden by default.

<a id="start"></a>

## Getting started

### Platforms

Run WIRE with Node.js 24 or newer on:

- Windows
- WSL
- Linux
- macOS

Collection also needs accessible, supported GitHub Copilot app or CLI history.
See [platform setup](docs/development.md#windows-wsl-and-linux) for source
requirements and running separate instances.

### Coding agent

Copy this prompt into your coding agent:

```text
Set up and run WIRE locally from the main branch of
https://github.com/likamrat/wire.

Follow README.md and docs/development.md for this machine. Check for
Node.js 24+ and a running WIRE instance before installing or starting
anything. Preserve existing work and data.

Use npm ci, npm run build and npm start for a new installation. Open the printed local
URL and verify that WIRE loads. Leave it running and tell me how to
reopen it. Ask me when setup choices need my input. Leave source
approval and reply-saving consent to me in WIRE.
```

<a id="install-and-run"></a>

### Manual setup

```sh
git clone https://github.com/likamrat/wire.git
cd wire
npm ci
npm run build
npm start
```

The default browser address is `localhost:4000`. Keep the terminal running with
`npm start`, or use the [Windows launcher without a terminal](docs/development.md#start-wire-on-windows-without-a-terminal).

On Windows or WSL, a clean `main` clone checks for updates by default.
When WIRE offers a release, choose **Update and restart** in the notice or in **Settings > General**.
For other installations, see [Updating WIRE](docs/development.md#updating-wire).

### Connect your history

Choose **Review and connect**, check the local paths and history window, then
approve collection. The **Token records** switch starts on; reading those
records uses no tokens and costs nothing. **Not now** leaves the prompt in Analyze.
See [Connect local history](docs/user-guide.md#connect-local-history) to connect later,
or [Connect a Copilot CLI](docs/user-guide.md#connect-a-copilot-cli) to add the GitHub Copilot CLI.

### Your data

- Activity and reports stay in a [per-user data folder](docs/collection.md#store-ownership)
  outside the repository.
- Independent instances need separate data folders and ports, with their own
  source approval, collection progress and reports.
- Saving Copilot replies needs separate approval. Review report copies before
  sharing; local masking can miss confidential information.

## Use WIRE from GitHub Copilot

The WIRE plugin opens WIRE beside your conversation in the GitHub Copilot app
and adds a **WIRE** agent that answers questions using WIRE's own numbers.
Install it from a terminal:

```sh
copilot plugin marketplace add likamrat/wire
copilot plugin install wire@wire
```

To update it after a WIRE release, choose **Update** next to **wire** in the
app's **Settings > Plugins**. See [Use WIRE in GitHub Copilot](docs/copilot-plugin.md)
and [what you can ask the agent](docs/copilot-plugin.md#skills).

## How WIRE fits

WIRE reads recorded Work IQ activity from the **GitHub Copilot app** and the
**GitHub Copilot CLI** without rerunning their calls, then keeps a private copy
on your computer for inspection and reports.

### Supported coding agent harnesses

- GitHub Copilot app
- GitHub Copilot CLI (Windows)
- GitHub Copilot CLI (WSL)
- Claude Code (coming soon)
- Codex (coming soon)

<a href="docs/images/wire-architecture-dark.svg#gh-dark-mode-only"><img src="docs/images/wire-architecture-dark.svg" alt="The GitHub Copilot app and CLI call Work IQ and are WIRE's data sources. WIRE reads their history read-only and keeps your Work IQ activity for Analyze, Trends, Compare and Reports. The WIRE plugin in GitHub Copilot talks to WIRE over local HTTP. Everything stays on your computer, and Search uses no AI." width="950"></a>
<a href="docs/images/wire-architecture.svg#gh-light-mode-only"><img src="docs/images/wire-architecture.svg" alt="The GitHub Copilot app and CLI call Work IQ and are WIRE's data sources. WIRE reads their history read-only and keeps your Work IQ activity for Analyze, Trends, Compare and Reports. The WIRE plugin in GitHub Copilot talks to WIRE over local HTTP. Everything stays on your computer, and Search uses no AI." width="950"></a>

### What the plugin includes

- **WIRE panel**: WIRE opens beside your chat in the GitHub Copilot app.
- **WIRE agent**: answers questions with WIRE's own numbers, in the app or the CLI.
- **Nine skills** for the agent: Analyze, Interaction, Diagnostic, Trends,
  Compare, Search, Reports, Collection and Visualize.
- **WIRE tools**: the agent and skills read your running WIRE over local HTTP.

See [Use WIRE in GitHub Copilot](docs/copilot-plugin.md) for details, and
[Architecture](docs/architecture.md) for the local runtime and storage boundaries.

## Trends

Follow changes in daily tool use, errors or timing. Select a day to inspect
the calls behind it, or compare two measures over the same dates.
See [Trends](docs/user-guide.md#trends) for the nine measures and what each counts.

[![Trends shows a day with two interactions and no recorded errors.](docs/images/trends-overview.png)](docs/user-guide.md#trends)

## Reports

In Analyze, open an interaction and choose **Add to report** in the reader to
[add it to a named draft](docs/reporting.md#keep-interactions-in-a-draft).
To report on a pattern instead, open **Reports** and select **Errors & failures**
under **New report**. [Read the preview](docs/reporting.md) and check its text
before saving a local copy.

[![Report choices, including Errors & failures and Custom report, beside drafts and recent reports.](docs/images/report-choices.png)](docs/reporting.md)

[![An Errors & failures preview with its finding, text masking and Save report.](docs/images/report-preview.png)](docs/reporting.md)

<a id="comparisons"></a>

## Compare

Compare a selected period with a baseline, including call results and token
usage. Open either period's count to see the calls it includes. See
[Compare two periods](docs/reporting.md#compare).

[![Compare with call results for each period: 0 of 4 baseline calls failed, versus 4 of 16 selected calls.](docs/images/compare-periods.png)](docs/images/compare-periods.png)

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
