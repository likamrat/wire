---
name: wire-skill-writing
description: Use when writing or reviewing WIRE development skills, triggers, references, examples or checks, or checking skill, agent and plugin guidance for growth, duplication or conflicting rules.
license: MIT
---

# Write a WIRE development skill

## 1. Choose the rule's home

Find the task in the [skill index](../README.md). Extend the skill that
owns the decision. Reserve separate development skills for distinct recurring
tasks. Keep plugin skills separate.
For reader instructions, use [documentation writing](../wire-docs-writing/SKILL.md).
Keep product contracts in the [contributor references](../../../docs/README.md#contributor-references)
and link to the section that governs the work.

Skills grant no permissions. Keep assignments, model choices, approvals,
private paths, data and feedback in the private task record.

## 2. Teach the decision

Match neighboring `SKILL.md` frontmatter. Use the folder name for `name`.
Describe the task and its symptoms in `description`. Point out nearby tasks
that belong elsewhere. Add the route to the index.

State what must remain true, how to check it and when to stop. For example,
if two views show different totals, compare the selected dates and filters
before comparing counts. If you can't establish the same scope, report what
differs and stop short of calling either total wrong.

Use invented examples that work with different inputs. Leave out test prompt
code names, rehearsed cases and their expected answers, including in filenames,
references and checks. Keep common steps in `SKILL.md`. Link specialist
procedures in `references/` where needed. Give each rule one home.

Replace the losing rule wherever it appears. Check the agent, standalone
skill, tool guidance and hooks against the same counterexample. Stop if
they disagree. Only the user can raise [limits](scripts/instruction-limits.mjs).

## 3. Check the skill and communicate changes

Try the description against a matching task and a nearby task it should
exclude. Follow the steps with an unfamiliar example. Check links and run
the [timeless wording check](../wire-docs-writing/SKILL.md#2-keep-wording-timeless)
on the whole folder. Test valid and rejected script inputs. Follow the
[instruction checks](../../../docs/development.md#check-a-change) before integration.
Have an independent reader check meaning, including what cleanup preserves.

For ongoing work, give the coordinator the changed decision, scope and skill
link. Verify they can read that revision before relying on it.

**Ready:** another contributor can choose the right skill and tell when to
stop without seeing the case that prompted it.
