# Write public WIRE release notes

Documentation and Build follow this before drafting, revising or handing off
GitHub release notes or What's new. No publication authority.

## Check the whole release

Map the full net diff from the last published stable tag to the exact
target. Recheck if it moves. Privately record evidence and one decision
per change: own bullet, covering bullet or omission reason. Include removals,
renamed controls, Help, setup and limits.

Write a separate public draft, not the commit inventory. Verify claims against
user-visible behavior on the target, not local examples. Drop reverted,
duplicate and previously released changes. For optimizations and missing
tests, use only [the "Include" sentence and the next](release.md#verify-one-unpublished-draft).

Exclude internal notes, reviews, worker discussions, test lists, evaluation
steps, scores, verdicts, build history, unfinished work, personal data,
private links and local paths. Saving test cases can be a feature; the
team's own testing isn't.

## Keep change types, group by area

Preserve the summary, change headings and order on revision. Start new drafts
with a summary, then `### Added`, `### Changed`, `### Fixed`, `### Removed`.
Omit only types the map proves empty. Retain applicable `### Known limits`.

Use short, populated `####` headings even for one area per section, not bold
paragraphs. Name screen and interaction changes clearly. Put each change,
including documentation, under its type and best area. Biggest first, one
plain line per bullet: actual control names and what users can do.
In mixed areas prefix plugin-only entries with `WIRE plugin:`.

## Example excerpt

```markdown
You can compare the results of two weeks without losing the dates you selected.

### Changed

#### Screens and design (UI/UX)

- Compare keeps the dates visible while you scroll through the tools.

#### WIRE agent answers

- Ask which tool changed most to see both success rates and the call counts behind them.
```

## Check before handoff

Run the [offline check](../scripts/check-release-notes.mjs) only on public
Markdown, never the private map.

```powershell
$check = '.\.github\skills\wire-end-to-end-delivery\scripts\check-release-notes.mjs'
node $check $draft
```

Default: all four types. For fewer, supply the exact set from the map,
never the draft: `node $check $draft --sections=Changed,Fixed`.
Fix all findings and rerun.

The checker validates structure and flags some private text and links.
Review headings and bullets together for order, coverage, accuracy and privacy.
Verify every link works publicly for this release. Compare reviewed copy
with the GitHub body and in-app notes.
