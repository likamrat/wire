# Working on WIRE

- Before choosing an approach, read [why WIRE exists and what finished answers need](docs/product.md). For privacy, consent or operations, follow [the rule that decides](SECURITY.md#find-the-rule-that-decides).
- [Choose a development skill](.github/skills/README.md#wire-development-skills). Follow only this checkout's relevant references.
- [Set up native Node.js](docs/development.md#run-locally) and run `npm ci`.
- [Run a feature checkout](docs/development.md#run-a-feature-checkout-beside-main) with `npm run dev`, not `npm start`. Use the printed address. [Changing ports](docs/development.md#changing-the-local-port) doesn't isolate data.
- [Find the owning code](docs/development.md#find-the-owning-code) and its [contract](docs/README.md#contributor-references) first.
- Use [only invented examples](CONTRIBUTING.md#keep-examples-safe) and [isolated stores with invented fixtures](docs/development.md#disposable-fixtures-and-tests).
- [Check a screen change](docs/design.md#check-a-screen-change) in both themes. Reuse [design tokens](docs/design.md#palettes-and-tokens); keep screen and report styles separate.
- [Test what you changed](docs/development.md#check-a-change): `npm run test:files -- <file>`. Show bugs failing before, passing after. Retest later edits. Run any required full suite once, on the final combination. Don't benchmark or repeat passing checks unless asked. For hard-to-reproduce bugs or risky changes, check as much as you need.
- Deliver only the requested user outcome. List other work last; leave it alone.
- [Prepare for review](CONTRIBUTING.md#make-a-change), reporting failures and skips.
