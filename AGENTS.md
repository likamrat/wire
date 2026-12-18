# Working on WIRE

- [What WIRE does](package.json): Work IQ Request Explorer runs as a [local server with a browser interface](docs/development.md#development) for inspecting recorded Work IQ activity and preparing feedback reports.
- [Choose a development skill](.github/skills/README.md#wire-development-skills) for the task. Follow only the relevant references in this checkout.
- [Set up native Node.js](docs/development.md#run-locally) matching the [engine requirement](package.json) and run `npm ci` where WIRE will run.
- [Run a feature checkout](docs/development.md#run-a-feature-checkout-beside-main) with `npm run dev` rather than the installation's `npm start`. Use the printed address. [Changing ports](docs/development.md#changing-the-local-port) does not isolate data.
- [Find the owning code](docs/development.md#find-the-owning-code) and read its [contract](docs/README.md#contributor-references) before changing behavior.
- [Keep examples safe](CONTRIBUTING.md#keep-examples-safe) with [isolated stores and invented fixtures](docs/development.md#disposable-fixtures-and-tests). Leave personal history and local configuration out of examples.
- [Check a screen change](docs/design.md#check-a-screen-change) in both themes. Reuse [design tokens](docs/design.md#palettes-and-tokens) and keep screen styles separate from report styles.
- [Check the change](docs/development.md#check-a-change) with `npm run test:files -- <file>` for focused coverage. `npm run check` covers syntax, install sources and instructions, not behavior.
- [Prepare for review](CONTRIBUTING.md#make-a-change) with regression coverage, affected instructions and screenshots, and any failed or skipped checks.
