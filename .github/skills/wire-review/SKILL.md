---
name: wire-review
description: Independently challenge WIRE designs, review engineering changes and assess recurring defects or retries. For evaluation grading use wire-coordination.
license: MIT
---

# Review a WIRE outcome

Reviewer, coordinator and worker must be distinct in coordinated development.
Before coding, agree on the outcome, preserved behavior and what would
disprove the design. Challenge its assumption with an unfamiliar case
and a working control. Reconsider disproved designs. Reserve unseen examples.

Review the exact submission against the [contract](../../../docs/README.md#contributor-references).
Compare complete user actions on matched inputs. What needs adding,
correcting or removing? Separate accuracy, usefulness and presentation.
Give a verdict per cause with independent evidence. Distinguish losses,
blockers, missing proof and unrelated findings. Preserve official grades.

[Coordinators](../wire-coordination/SKILL.md) and reviewers check the
[private history](../../../docs/development.md#review-a-coordinated-change)
before coding and acceptance. Verify receipts against the source.
Log submissions before review.
Count them per cause across examples, owners and handoffs,
including rejections and accepted fixes that fail later.
After two failures or an earlier user limit, stop. Explain which
assumption failed and propose a different approach. Only the user can reopen
work. Renaming never resets attempts.
