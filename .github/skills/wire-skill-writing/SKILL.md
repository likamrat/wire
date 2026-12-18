---
name: wire-skill-writing
description: Use when adding, revising or reviewing WIRE development skills, their trigger descriptions, references, examples or checks.
license: MIT
---

# Write a WIRE development skill

## 1. Choose the rule's home

Find the task in the [skill index](../README.md). Extend the skill that
already covers the decision. Give a distinct, recurring task its own skill
under `.github/skills`. Keep plugin skills separate.
For reader instructions, use [documentation writing](../wire-docs-writing/SKILL.md).
Keep product contracts in the [contributor references](../../../docs/README.md#contributor-references)
and link to the section that governs the work.

Keep assignments, model choices and approval records in the private task
record. Skills describe procedures and grant no permissions. Keep private
paths, data and feedback out of the skill and its supporting files.

## 2. Teach the decision

Match the neighboring `SKILL.md` frontmatter. Use the folder name for `name`.
Write a `description` that names the task and the symptoms that should trigger
it. Explain where to use a different skill. Add the route to the index.

State what must remain true, how to check it and when to stop. For example,
if two views show different totals, compare the selected dates and filters
before comparing counts. If you can't establish the same scope, report what
differs and stop short of calling either total wrong.

Use invented examples that work with different inputs. Leave out test prompt
code names, rehearsed cases and their expected answers, including in filenames,
references and checks. Keep the usual steps in a short `SKILL.md`.
Put longer procedures for specific branches in
`references/` and link them at the decision that calls for them. Give each
rule one home.

## 3. Check the skill and communicate changes

Try the description against a matching task and a nearby task it should
exclude. Follow the steps with an unfamiliar example. Check links and run
the [timeless wording check](../wire-docs-writing/SKILL.md#2-keep-wording-timeless)
on the whole skill folder. For a script, test both valid and rejected inputs
with the [focused test runner](../../../docs/development.md#check-a-change).

If a change affects ongoing work, give the responsible coordinator the changed
decision, its scope and the skill link. Check which revision they can read
before relying on the change. Don't replace working instructions with a link
the recipient can't open.

**Ready:** another contributor can choose the right skill and tell when to
stop without seeing the case that prompted it.
