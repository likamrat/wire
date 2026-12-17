# Write public WIRE release notes

Documentation and Build use this before drafting, revising or handing off a
GitHub release body or What's new. It does not authorize publication.

## Check the whole release

1. Identify the last published stable tag and exact target revision. Compare
   the **whole** range, not just the latest fixes. Reconcile the private
   change-to-evidence map with the net diff. Account for every change once:
   a public entry, a related entry that covers it, or a private reason to
   omit it. Check removals, renamed controls, help, setup and limitations.
2. Keep proof and internal decisions in that map. Check each public claim
   against what a person can do on the target. Remove reverted changes,
   duplicate bullets and carryovers from earlier releases. Never imply that
   a local example proves a released capability. Recheck if the target moves.
3. Draft the summary and notes in a separate file. The output of release
   preparation is a commit inventory, not the text to publish. Compare the
   reviewed public copy with the eventual GitHub body and in-app notes.

## Keep change types, group by area

Keep the opening summary and existing change-type headings and order when
revising. For a new draft use `### Added`, `### Changed`, `### Fixed` and
`### Removed`, omitting a type only when the map confirms it has no entries.
Retain an existing `### Known limits` section if applicable.

Under **each** heading use short `####` area subheadings, even for a single
area. Use only populated areas. Name screen and interaction changes clearly,
for example **Screens and design (UI/UX)**. Other useful headings include
**WIRE agent answers**, **Reports**, **Setup and updates** and **Data collection**.
Put each bullet under the most useful area. Lead with the biggest change.
Use one plain line per entry, saying what someone can do or what changed.
Use actual control names. Don't substitute bold paragraphs for headings.
Put documentation updates under the change type they belong to. In a mixed
area, prefix plugin-only entries with `WIRE plugin:` so readers know which
update they need.

Only public information belongs here. Never include internal notes, review
or worker discussions, test lists, evaluation steps, scores, verdicts, build
history, private links, personal data, local paths or unfinished work.
Distinguish real user-facing features such as saving test cases from the
team's own testing. Confirm every link is public and right for this release.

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

Run the [offline check](../scripts/check-release-notes.mjs) on the public
draft, never on the private map. It reads only the supplied Markdown.

```powershell
$check = '.\.github\skills\wire-end-to-end-delivery\scripts\check-release-notes.mjs'
node $check $draft
```

By default it expects all four change types. For a smaller release, supply
the exact set from the map, for example `node $check $draft --sections=Changed,Fixed`.
Never derive that list from a possibly incomplete draft. Fix every reported
line and check again. Then read the headings and bullets in context: the check
doesn't establish completeness, privacy, working links or accuracy on its own.
