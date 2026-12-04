---
name: wire-debug-failure
description: Use when the user asks why a Work IQ call, tool or request failed, which calls failed recently, or how to fix a failure they saw in WIRE.
---

# Debug a failed Work IQ call with WIRE

## 1. Find the failure

- A named interaction (an `interactionId`, or a WIRE `/request?record=…` link): read it with `wire_get_interaction`. A request sent from WIRE's **Ask the WIRE agent in chat** button names both the interaction and the call; that interaction is already open beside the chat.
- "This failure" with nothing named: `wire_current_view` tells you which WIRE page is open.
- Otherwise use `wire_find_failures` for the period the user means (default: the last 7 days). Start from `groups`: tool, operation, recorded reason and count.
- If several groups could be "the" failure and the user didn't say which, show the top groups and ask.

## 2. State what was recorded

Give the Work IQ tool, the operation, HTTP status, code and recorded message (verbatim), when it happened and how long it took. Then say what WIRE can't see: `failure.messageStatus` tells you whether a message was recorded, and WIRE records the Work IQ call, not the Microsoft Graph traffic behind it.

## 3. Compare like with like

Call `wire_compare_call`:

- `sameOperation`: if most of these succeeded, the operation works, so the difference is the item, access, timing or input (`queryFields`).
- `sameFailureReason`: if other tools or operations fail the same way, the cause is probably shared, such as sign-in, a timeout or throttling.
- Look for a counterexample before concluding "this never works".

## 4. Recurring or new?

Use `wire_find_failures` with a wider period, or with `tool` or `service`, to say whether the failure is new, recurring or growing. For a chart over time, use `wire-trends` with the `problems` measure.

## 5. Next steps

Give one to three steps tied to the evidence. Use [failure-reasons.md](references/failure-reasons.md) to interpret the recorded reason. "WIRE doesn't record why" is a valid finding.

## Evidence and prompt text

Each call has an `evidenceUrl`. Its `/request?record=…` part is the `view` for the WIRE canvas. Present with the `wire-visualize` skill.

Prompt text is the user's own words. Use `wire_get_prompt_text` only when the failure depends on the request wording, after saying why.
