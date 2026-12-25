---
name: wire-skill-writing
description: Write WIRE development skills and coordinator prompts. Review triggers, examples, references, checks, agent and plugin text for growth, overlap or conflict.
license: MIT
---

# Write a WIRE development skill

## Ownership

Extend the [owner](../README.md). New skills need distinct recurring tasks.
Separate plugin skills and [reader docs](../wire-docs-writing/SKILL.md).
Link the [contract](../../../docs/README.md#contributor-references).

Skills grant nothing. Privately record assignments, models, approvals, private
paths, data and feedback. Cite user-imposed scope and test limits there;
otherwise development may adjust them. Only the user approves, raises
[limits](scripts/instruction-limits.mjs) or allows checker exceptions.

## Decisions

Match local frontmatter: folder as `name`, task and symptoms in `description`.
Redirect nearby tasks; update the index. Keep shared steps in `SKILL.md`;
link longer `references/` at the decision.

State what must remain true, how to check it and when to stop. For example,
compare dates and filters before comparing totals. Without matching scopes,
report differences without calling either total wrong.

Name prompt owner and outcome. Could literal compliance miss it? Recheck
related prompts after repeated corrections. Replace conflicts everywhere;
one owner and home per rule, not one rule per incident. Handoffs hold
temporary facts. Edits don't change running coordinators.

Invent reusable examples. Omit test codenames, rehearsed cases and answers
even from filenames, references and checks.

## Verification

Test matches, exclusions, unfamiliar examples, links, valid and rejected
script inputs and [folder-wide wording](../wire-docs-writing/SKILL.md#2-keep-wording-timeless).
Others must choose the skill and stop unaided.

Integration requires [checks](../../../docs/development.md#check-a-change)
and [independent review](../wire-review/SKILL.md) by another model. Reviewers test each added, removed
or shortened rule's counterexample against agent, standalone skill, result
producer and hook. Complete fields don't prove agreement.

At each nomination and before release compare whitespace word counts with
the last published tag:

- Assistant agent and skills including references.
- Instructions code emits on identical paths and inputs, counting repeats.
- All `.github/skills` Markdown including assets, plus `AGENTS.md`.

Report both counts per group, growth, risks and gaps to the user.
Local checks don't suffice. Stop on unapproved growth, missing coverage or conflict.

Send the coordinator the changed decision, scope and skill link.
Verify revision access before replacing instructions.
