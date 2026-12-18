---
name: wire-docs-writing
description: Use when writing or checking the WIRE README, guides, embedded Help, captions, screenshots or diagrams, or checking documentation and skills for dated wording.
license: MIT
---

# Write WIRE documentation

## 1. Follow the reader's task

Follow the steps from the reader's starting screen in the shipping build.
Use the [README](../../../README.md) for setup, the [guides](../../../docs/README.md#guides)
for the full task and [embedded Help](../../../web/wire-help.mjs) for the
decision at hand. Link to the full explanation instead of copying it.

Use `write`, `no-ai-slop` and `humanizer` to edit the text. Name the control
as it appears on screen and say what happens when the reader uses it.
Keep conditions and limits beside the action. For example, a report preview
lets you check the text. With the default masking, **Save report** needs
no further confirmation. If you chose **Keep chat details**,
[review the warning](../../../docs/reporting.md#save-and-reopen) before you confirm the save.

For changelogs, release notes and What's new, follow the
[release notes guide](../wire-end-to-end-delivery/references/release-notes.md).

## 2. Keep wording timeless

Write documentation and development skills so they make sense without knowing
when someone wrote them. Describe the behavior and when it applies. Remove
announcements, promises, incident stories and references to particular builds,
rounds or sessions. Put release history in release notes.

Keep dates that explain a chart, a filter or an example. Keep versions that
identify a supported launcher, a file format or a protocol. Preserve exact
control labels, messages, commands and links, even when they contain a match.

Run the [wording check](scripts/check-wording.mjs) from the repository root on
the files or folders you changed. For a full review of the README, guides
and development skills, run:

```powershell
$check = '.\.github\skills\wire-docs-writing\scripts\check-wording.mjs'
node $check README.md docs .github\skills
```

It scans Markdown files in each folder and its subfolders. Use `-` for
piped Markdown. For a release record, use `node $check $draft "--allow-versions=$draft"`
with the exact path to the public draft. Repeat the option for each release
record. It exempts only dates and versions. Never exempt a whole guide to
silence a match. Review change announcements in release notes against
the release notes guide and run its separate check.

The check reports `file:line` and a reason on stderr. It exits with 1 for
findings and 2 for input errors. Read each match in context. If a fact
changes how someone follows the steps, keep it and explain why in your
review. Check phrases split across lines and read Help, captions and
diagrams yourself, including text outside Markdown.

## 3. Check the rendered page

Capture screenshots from the shipping build with mock data using the
[documentation fixture](../../../docs/development.md#capture-documentation-screenshots).
Follow [documentation visuals](../wire-ux-finish/SKILL.md#4-documentation-visuals)
for diagrams, layout and reading sizes.

[Preview the guide](../../../docs/development.md#preview-documentation-changes)
in WIRE and check the rendered page on GitHub. Follow links to their sections,
check image paths for exact case and read each caption beside its image.
Open changed Help from the control it explains.

**Ready:** the reader can follow the steps and recognize the result. Report
any page, image or action you couldn't check.
