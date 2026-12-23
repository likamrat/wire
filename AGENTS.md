# Working on WIRE

- [What WIRE does](package.json): Work IQ Request Explorer, a [local server with a browser interface](docs/development.md#development) for inspecting recorded Work IQ activity.
- [Choose a development skill](.github/skills/README.md#wire-development-skills). Follow only this checkout's relevant references.
- [Set up native Node.js](docs/development.md#run-locally) and run `npm ci`.
- [Run a feature checkout](docs/development.md#run-a-feature-checkout-beside-main) with `npm run dev`, not `npm start`. Use the printed address. [Changing ports](docs/development.md#changing-the-local-port) doesn't isolate data.
- [Find the owning code](docs/development.md#find-the-owning-code) and its [contract](docs/README.md#contributor-references) first.
- Use [only invented examples](CONTRIBUTING.md#keep-examples-safe) and [isolated stores with invented fixtures](docs/development.md#disposable-fixtures-and-tests).
- [Check a screen change](docs/design.md#check-a-screen-change) in both themes. Reuse [design tokens](docs/design.md#palettes-and-tokens); keep screen and report styles separate.
- [Run the tests for what you changed](docs/development.md#check-a-change), once: `npm run test:files -- <file>`. Run the full suite once, on the final combined version. Don't benchmark, compare old and new or rerun passing tests unless asked or required. For hard-to-reproduce bugs or risky changes, check as much as you need.
- Do what was asked. List other work worth doing at the end and leave it alone.
- [Prepare for review](CONTRIBUTING.md#make-a-change) and report failures and skips.
