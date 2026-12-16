# Engineering report in the chat

A report the agent writes in the conversation, structured so another agent or a person can act on it: file a bug, open a ticket or improve a Work IQ eval. It's built from WIRE's tool results in this conversation. It isn't saved by WIRE and doesn't replace a WIRE report: for a frozen, shareable report, use a draft and WIRE's **Prepare preview** and **Save**.

## Shape

1. A title line and two or three sentences: what was examined, the period, the time zone by WIRE's name for it (its ID goes only in the JSON).
   When the report is "by" something (model, tool, service, prompt author), call `wire_query` with that `groupBy` for the same period first, and open the report with its summary: its `groupLines` (or `say` phrases) as written, percentage first, and its `chartBlock` pasted as written, before the findings.
2. One short Markdown section per finding, for people. Explain each limitation once alongside that finding. Don't restate missing text or repeat the same caution in a separate limitations section.
3. One fenced block with the language `json` holding the findings in the schema below, for agents: one entry per finding, each with its tool, recorded error word for word, counts and `suggestedAction.type`. It's the last thing in the report, and it's valid JSON.
4. When the failures result has `partsReading` (the period asked had almost no calls), its `parts` are the last 7 days: they are the report's findings, never an empty report. `partsReading` is the report's reading line: write it once, as written, before the report, with no reading line of your own.
5. Put any offer of a WIRE draft before the JSON. End the reply at the closing fence; no suggested questions or other text after the handoff.

Write the report as ordinary Markdown in your reply, not inside another code block, so the `json` block stays its own block. A chart in the report is a WIRE result's ready block for the dimension the report is about (`modelBlock` for a report by model, `shareBlock` for shares, otherwise `chartBlock`), copied character for character, never retyped or built by hand, with its ready lines (`modelLines`) as the report's summary; when no result has one for what you want to show, use a short table instead. Just before the report, say in one line that it lives in this chat only and nothing was saved in WIRE.

## Schema (`wire.engineering-report` version 1)

```json
{
  "schema": "wire.engineering-report",
  "version": 1,
  "generatedAt": "<ISO 8601 time with offset>",
  "source": { "product": "WIRE", "timeZone": "<IANA time zone ID>", "period": { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }, "basis": "all activity | visible activity only" },
  "findings": [
    {
      "id": "F1",
      "title": "<tool, operation and what went wrong, in one line>",
      "kind": "failure | slowness | missing-result | pattern",
      "affected": { "tool": "<Work IQ tool>", "operation": "<operation or null>", "service": "<WIRE's service label>", "source": "<where it was recorded>" },
      "request": "<the result's request line as written: short prompt excerpt, who wrote it, the model and the chat>",
      "recorded": { "message": "verbatim recorded message, or the result's words for a missing one", "code": "<recorded code or null>", "httpStatus": null, "mcpError": null, "requestId": null },
      "derived": { "statusInMessage": null },
      "counts": { "failed": 0, "of": 0, "unit": "Work IQ tool calls", "scope": "this request" },
      "recurrence": { "failed": 0, "of": 0, "unit": "Work IQ tool calls", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" },
      "timeRange": { "first": "<ISO 8601 time with offset>", "last": "<ISO 8601 time with offset>" },
      "evidence": [ { "interactionId": "history-…", "toolCallId": "call_…", "evidenceUrl": "http://127.0.0.1:4000/request?record=interaction-bookmark-v2-…" } ],
      "reproduction": [ "<the kind of request that fails, not the user's words>" ],
      "interpretation": "What WIRE's kind of failure means for this finding, labelled as inference, or null.",
      "suggestedAction": { "type": "bug | eval | docs | none", "summary": "One line on what the action should achieve." }
    }
  ],
  "limits": [ "<what these records leave open about the findings, such as why the service failed>" ]
}
```

## Rules

- **Full links:** `evidence[].evidenceUrl` is the result's full `evidenceUrl`, copied character for character, never a short path, so another agent can open it.
- **WIRE's facts only** in `recorded`, `counts`, `recurrence`, `timeRange` and `evidence`, copied from tool results without rewording. Every count has its denominator (`of`) and `unit`. Use `null` only for a single field WIRE didn't record; never fill a gap with a guess.
- **Recorded means recorded:** `recorded` holds WIRE's fields exactly as the tool result has them, `null` included. A value read out of other text, such as an HTTP status that appears only inside the message, goes in `derived` (the result's `statusInMessage`), never into a recorded field. The same holds for every other WIRE-fact field.
- **A missing message is said, not hidden:** when WIRE kept the code but no message text, `recorded.message` is the result's own words for that (its `noMessage`: "no message recorded" only when the source supplied none, otherwise why WIRE didn't keep the text, such as "the error text wasn't saved") and `recorded.code` holds the code, so the reader sees what is known. `recorded.requestId` is Work IQ's request ID when the result has one.
- **Inference stays in `interpretation`**, `reproduction` and `suggestedAction`. It restates WIRE's kind of failure and never says whose side failed (the service's, the user's) or why, which WIRE doesn't record. Reproduction steps describe the kind of request, not the user's words.
- **suggestedAction.type**: `bug` for a Work IQ or connector defect, `eval` for a case Work IQ should be tested on, `docs` for a behaviour users need explained, `none` when nothing should change.
- **Every finding's model and error come from the failures result itself:** each group's `request` line (or its `models`) and its `recorded` text, whole, for every group in `groups` and `otherGroups`, with no card opened one by one: ask `wire_find_failures` without `details` for the findings (it gives every group's error, models and link), and with `details` only for a group you need call by call. Never "not verified", "no error detail" or a shortened message when the result has them, and never a note about how you checked.
- **The request** behind a finding: the result's `request` line as given, short prompt excerpt included (who wrote it, the model and the chat too), in the finding's section and, as written, in a `request` field on that finding, so whoever files the bug knows what was asked. The excerpt is WIRE's own short one; the full prompt text goes in only if the user asks for it: ask first, then read it with `wire_get_prompt_text` (Copilot asks permission too), and include only the part that matters, in a `prompt` field on that finding.
- **A field WIRE didn't record is said in words** in the prose, from the failure line ("no HTTP status or Work IQ request ID was recorded"), once per finding: never "null", "is null" or a field name. `null` stays in the JSON only.
- **Hidden activity** is never included. When a result carried `hidden`, set `source.basis` to "visible activity only" and add a limit saying some activity was hidden. Never describe it or say how much.
- Keep it tight: a finding's section is its facts, meaning and action in a few lines. Limits go once, in `limits` and one closing line, never a hedge in every section.
- One report per request. Don't call more WIRE tools than the findings need.
