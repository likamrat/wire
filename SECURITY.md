# Security

**Contents**

- [Report a vulnerability](#report-a-vulnerability)
- [Test without exposing data](#test-without-exposing-data)
- [Find the rule that decides](#find-the-rule-that-decides)

## Report a vulnerability

Email suspected WIRE vulnerabilities to [likamrat@microsoft.com](mailto:likamrat@microsoft.com).
Do not post vulnerability details, credentials or private history in GitHub issues.

Include what you can safely share:

- The affected WIRE commit or version, operating system and Node version.
- Steps to reproduce using invented data, with a minimal example if possible.
- The expected behavior, what happened and the potential security impact.

Coordinate disclosure with the maintainer before publishing technical details.

## Test without exposing data

Use an isolated WIRE data directory and sources you own or have permission to test.
Remove credentials, personal prompts, reports and browser-profile data from
attachments. Local masking can miss confidential information, so review examples
before sending them.

## Find the rule that decides

Read the rule before changing any of these. If none fits, ask the maintainer first.

| A change to | Rule |
| --- | --- |
| What WIRE reads, keeps or copies | [What WIRE saves](docs/collection.md#what-wire-saves-and-where) |
| Source approval or collection | [Permissions](docs/collection.md#operations-and-permissions) |
| What the agent reads, writes or asks | [What it asks first](docs/copilot-plugin.md#what-it-asks-first) |
| What a report shows, masks or saves | [Disclosure and Save](docs/report-contract.md#preparation-disclosure-and-save) |
| Sign-in, sign-out or panel access | [Access effects](docs/runtime-access.md#authority-and-operation-effects) |
| Deletion or rereading | [Deletion](docs/collection.md#deletion), [recollection](docs/collection.md#explicit-recollection) |
| An operation with an unknown result | [Uncertain outcomes](docs/collection.md#refresh-and-uncertain-outcomes) |
| Search | [Local text Search](docs/live-search.md) |
