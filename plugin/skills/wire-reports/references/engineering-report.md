# Engineering report in the chat

A report the agent writes in the conversation, structured so another agent or a person can act on it: file a bug, open a ticket or improve a Work IQ eval. It's built from WIRE's tool results in this conversation. It isn't saved by WIRE and doesn't replace a WIRE report: for a frozen, shareable report, use a draft and WIRE's **Prepare preview** and **Save**.

## Shape

1. A title line and two or three sentences: what was examined, the period, the time zone by name and ID ("Los Angeles time (America/Los_Angeles)").
2. One short Markdown section per finding, for people.
3. One fenced block with the language `json` holding the findings in the schema below, for agents: one entry per finding, each with its tool, recorded error word for word, counts and `suggestedAction.type`. It's the last thing in the report, and it's valid JSON.

Write the report as ordinary Markdown in your reply, not inside another code block, so the `json` block stays its own block. Just before the report, say in one line that it lives in this chat only and nothing was saved in WIRE.

## Schema (`wire.engineering-report` version 1)

```json
{
  "schema": "wire.engineering-report",
  "version": 1,
  "generatedAt": "2026-12-04T18:00:00-08:00",
  "source": { "product": "WIRE", "timeZone": "America/Los_Angeles", "period": { "from": "2026-12-01", "to": "2026-12-03" }, "basis": "all activity | visible activity only" },
  "findings": [
    {
      "id": "F1",
      "title": "workiq-fetch share links refused with accessDenied",
      "kind": "failure | slowness | missing-result | pattern",
      "affected": { "tool": "workiq-fetch", "operation": "/shares/{id}/driveItem", "service": "Files", "source": "app" },
      "recorded": { "message": "verbatim recorded message, or \"no message recorded\"", "code": "accessDenied", "httpStatus": null, "mcpError": null },
      "derived": { "statusInMessage": null },
      "counts": { "failed": 1, "of": 6, "unit": "Work IQ tool calls", "scope": "this request" },
      "recurrence": { "failed": 2, "of": 172, "unit": "Work IQ tool calls", "from": "2026-11-10", "to": "2026-12-01" },
      "timeRange": { "first": "2026-12-01T07:07:25-08:00", "last": "2026-12-01T07:07:25-08:00" },
      "evidence": [ { "interactionId": "history-…", "toolCallId": "call_…", "wireView": "/request?record=interaction-bookmark-v1-…" } ],
      "reproduction": [ "Ask Copilot to fetch a file through a sharing link the account can't open." ],
      "interpretation": "Agent's reading, labelled as inference, or null.",
      "suggestedAction": { "type": "bug | eval | docs | none", "summary": "One line on what the action should achieve." }
    }
  ],
  "limits": [ "WIRE records the Work IQ call, not the Microsoft Graph traffic behind it." ]
}
```

## Rules

- **WIRE's facts only** in `recorded`, `counts`, `recurrence`, `timeRange` and `evidence`, copied from tool results without rewording. Every count has its denominator (`of`) and `unit`. Use `null` only for a single field WIRE didn't record; never fill a gap with a guess.
- **Recorded means recorded:** `recorded` holds WIRE's fields exactly as the tool result has them, `null` included. A value read out of other text, such as an HTTP status that appears only inside the message, goes in `derived` (the result's `statusInMessage`), never into a recorded field. The same holds for every other WIRE-fact field.
- **A missing message is said, not hidden:** when WIRE kept the code but no message text, `recorded.message` is "no message recorded" and `recorded.code` holds the code, so the reader sees what is known.
- **Inference stays in `interpretation`**, `reproduction` and `suggestedAction`. Reproduction steps describe the kind of request, not the user's words.
- **suggestedAction.type**: `bug` for a Work IQ or connector defect, `eval` for a case Work IQ should be tested on, `docs` for a behaviour users need explained, `none` when nothing should change.
- **Prompt text** goes in only if the user agrees. Ask first, then read it with `wire_get_prompt_text` (Copilot asks permission too), and include only the part that matters, in a `prompt` field on that finding.
- **Hidden activity** is never included. When a result carried `hidden`, set `source.basis` to "visible activity only" and add a limit saying some activity was hidden. Never describe it or say how much.
- One report per request. Don't call more WIRE tools than the findings need.
