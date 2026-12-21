---
name: wire-skill-writing
description: Write or review WIRE development skills, triggers, references, examples and checks. Check skill, agent and plugin guidance for growth, duplication or conflicts.
license: MIT
---

# Write a WIRE development skill

## Ownership

Find the owner in the [skill index](../README.md). Extend that skill.
Reserve new development skills for distinct recurring tasks. Keep plugin skills
separate. For reader instructions, use [documentation writing](../wire-docs-writing/SKILL.md).
Link to the governing product contract in the
[contributor references](../../../docs/README.md#contributor-references).

Skills grant no permissions. Keep assignments, model choices, approvals,
private paths, data and feedback in the private task record, out of skills
and supporting files.

Privately cite user-imposed testing/scope restrictions; otherwise development may adjust them. Approvals stay user-only.

## Decisions

Match neighboring `SKILL.md` frontmatter. Use the folder name for `name`.
Describe the task and symptoms in `description`. Route nearby tasks elsewhere.
Update the index.

State what must remain true, how to check it and when to stop. For example,
compare dates and filters before comparing totals. Without matching scopes,
report differences without calling either total wrong.

Use invented examples that work with different inputs. Leave out test prompt
code names, rehearsed cases and their expected answers, including in filenames,
references and checks. Keep common steps in `SKILL.md`. Link longer procedures
in `references/` at the decision that needs them. Give each rule one home.

Replace the losing rule wherever it appears. Only the user can raise
[limits](scripts/instruction-limits.mjs) or approve checker exceptions.

## Verification

Try matching and excluded tasks. Follow an unfamiliar example. Check links and run
the [timeless wording check](../wire-docs-writing/SKILL.md#2-keep-wording-timeless)
on the whole folder. Test valid and rejected script inputs. Follow the
[instruction checks](../../../docs/development.md#check-a-change) before integration.
An independent reader must check every added, removed or shortened rule
against the agent, standalone skill, result producer and hook using its
counterexample. Stop on disagreement. Completed fields don't prove agreement.

For ongoing work, give the coordinator the changed decision, scope and skill
link. Verify access to that revision. Never replace working instructions
with an inaccessible link.

**Ready:** another contributor can choose the right skill and tell when to
stop without seeing the case that prompted it.
