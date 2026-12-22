---
name: wire-docs-writing
description: Write or check WIRE README, guides, embedded Help, captions, screenshots and diagrams. Review documentation and skills for dated wording.
license: MIT
---

# Write WIRE documentation

## 1. Follow the reader's task

Follow the task from the reader's starting screen in the shipping build.
Use the [README](../../../README.md) for setup, [guides](../../../docs/README.md#guides)
for complete tasks and [embedded Help](../../../web/wire-help.mjs) for the
immediate decision. Link rather than repeat.

Edit with `write`, `no-ai-slop` and `humanizer`. Use exact control names.
Explain the result, conditions and limits beside each action.

Example: Check the text in the preview. With default masking, **Save report**
saves without another step. If you chose **Keep chat details**,
[review the warning](../../../docs/reporting.md#save-and-reopen) before confirming.

## 2. Keep wording timeless

Describe behavior and when it applies. Omit announcements, promises, incidents
and specific builds, rounds or sessions from documentation and skills.
Keep dates explaining charts, filters or examples and versions identifying
supported launchers, formats or protocols. Preserve exact labels, messages,
commands and links even if flagged.

Run the [wording check](scripts/check-wording.mjs) from the repository root on
changed Markdown files or folders. For a full review:

```powershell
$check = '.\.github\skills\wire-docs-writing\scripts\check-wording.mjs'
node $check README.md docs .github\skills
```

Folders scan recursively. Use `-` for piped Markdown. Exit 1 reports
`file:line` and reason on stderr; 2 means invalid input. Review matches in
context. Keep facts that change the steps and explain why. Manually check
phrases across lines and Help, captions and diagrams, including non-Markdown text.

Reserve history for release notes. For changelogs, release notes and What's new,
follow the [release notes guide](../wire-end-to-end-delivery/references/release-notes.md),
review announcements and run its separate check.

For public release records use `node $check $draft "--allow-versions=$draft"`.
Repeat the option per exact draft path. It exempts only dates and versions.
Never exempt a whole guide.

## 3. Check the rendered page

Capture shipping-build screenshots with the [mock fixture](../../../docs/development.md#capture-documentation-screenshots).
Use [documentation visuals](../wire-ux-finish/SKILL.md#4-documentation-visuals)
for diagrams, layout and reading sizes.

Check the [WIRE preview](../../../docs/development.md#preview-documentation-changes)
and rendered GitHub page. Follow links to sections, verify exact-case image
paths and read captions beside images. Open changed Help from its control.

**Ready:** readers can follow the steps and recognize the result. Report
unchecked pages, images or actions.
