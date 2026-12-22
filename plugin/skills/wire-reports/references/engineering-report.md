# Engineering report in the chat

Write one report per request in ordinary Markdown, not inside a code block. Use this conversation's WIRE results and only the calls the findings need. A draft is a selection for **Prepare preview** and user **Save**, not this chat report.

## Shape

Before the report, say once that it lives only in this chat and nothing was saved in WIRE. A draft offer stating both counts as that line. If `partsReading` is present, give it verbatim once as the only scope line before the report. Its `parts` cover the last 7 days; use those findings, not an empty report.

1. **Title and summary:** two or three sentences covering what was examined, the period and WIRE's time zone name (ID only in JSON).
2. **Requested breakdown:** start with the same period's `wire_query` grouped by model, tool or service (`groupBy`). For prompt author, use only a supplied breakdown for that period: `promptAuthors` is a filter, not a grouping. Before the findings, copy the matching percentage-first `groupLines` or `say` phrases and ready chart unchanged: `modelBlock` with `modelLines` for failures by model, `shareBlock` for shares, otherwise `chartBlock`. Without a matching chart use a short table of the available figures, never a hand-built chart.
3. **One short section per finding:** tool, operation, when, counts, exact recorded error, meaning and action. State each finding-specific limit there once. Put shared limits in one closing line before the JSON, not in each section. Include the limits in `limits`.
4. **Handoff:** put any draft offer before the JSON. End with one fenced `json` block containing valid JSON in the schema below, one entry per finding. Nothing follows the fence, including suggested questions.

## Schema (`wire.engineering-report` version 2)

```json
{
  "schema": "wire.engineering-report",
  "version": 2,
  "generatedAt": "<ISO 8601 time with offset>",
  "source": { "product": "WIRE", "timeZone": "<IANA time zone ID>", "period": { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }, "basis": "all activity | visible activity only" },
  "findings": [
    {
      "id": "F1",
      "title": "<tool, operation and what went wrong, in one line>",
      "kind": "failure | slowness | missing-result | pattern",
      "failure": "<WIRE's kind of failure or null>",
      "affected": { "tool": "<Work IQ tool>", "operation": "<operation or null>", "service": "<service or null>", "source": "<where it was recorded or null>" },
      "request": "<the result's request line as written: short prompt excerpt, who wrote it, the model and the chat>",
      "recorded": { "message": "verbatim recorded message, or the result's words for a missing one", "code": "<recorded code or null>", "httpStatus": null, "mcpError": null, "requestId": null },
      "derived": { "statusInMessage": null, "returnedEntryStatuses": [] },
      "counts": { "failed": 0, "of": 0, "unit": "<the calls `of` counts>" },
      "recurrence": { "failure": "<the kind of failure `failed` counts>", "failed": 0, "of": 0, "unit": "<the calls `of` counts, completed ones included>", "requests": 0, "historyFrom": "YYYY-MM-DD", "historyTo": "YYYY-MM-DD", "firstFailure": "YYYY-MM-DD", "lastFailure": "YYYY-MM-DD" },
      "timeRange": { "firstStarted": "<ISO 8601 time with offset>", "lastStarted": "<ISO 8601 time with offset>", "lastEnded": "<ISO 8601 time with offset or null>" },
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

- **Preparation time:** while `pages.next` is present, finish reading the findings before deciding. Copy the final page's `reportHeader` as supplied, `source` included. If the completed findings have no header, including when reusing an earlier diagnosis, keep `"generatedAt": null` and state in `limits` that WIRE supplied no preparation time. Never guess, use the current clock, substitute a request or call time, borrow another result's timestamp or make a lookup just for the time.
- **WIRE's facts only:** copy each `reportFindings` entry across all pages whole into `findings`, adding only `title`, `reproduction`, `interpretation`, `suggestedAction`, a `prompt` the user asked for, and from its line any missing `request` or `recorded.message`. Never rename, relabel, merge or recount. Support IDs that differ by call sit in `evidence`. Without `reportFindings`, use only what the results state, each count with its `of` and `unit`, full links, and `null` for the rest.
- **Recorded means recorded:** a value read out of other text, such as an HTTP status that appears only inside the message, stays in `derived`, never in a recorded field.
- **A missing message is said, not hidden:** when WIRE kept the code but no message text, `recorded.message` is the result's own words for that (its `noMessage`: "no message recorded" only when the source supplied none, otherwise why WIRE didn't keep the text, such as "the error text wasn't saved") and `recorded.code` holds the code, so the reader sees what is known.
- **Inference stays in `interpretation`**, `reproduction` and `suggestedAction`. It restates WIRE's kind of failure and never says whose side failed (the service's, the user's) or why, which WIRE doesn't record. Reproduction steps describe the kind of request, not the user's words.
- **suggestedAction.type**: `bug` for a Work IQ or connector defect, `eval` for a case Work IQ should be tested on, `docs` for a behaviour users need explained, `none` when nothing should change.
- **Failure evidence:** when a lookup is needed, use `wire_find_failures` for the period with `report` in `asked`, without `details` unless a group needs individual calls. Keep every group, including `otherGroups`, across all pages. Use its own `request` or `models`, full `recorded` text and link from the result (`parts` and `otherParts` when supplied). Don't open cards one by one, shorten messages, report supplied facts as missing or narrate checks.
- **The request** behind a finding: the result's `request` line as given, short prompt excerpt included (who wrote it, the model and the chat too), in the finding's section and, as written, in a `request` field on that finding, so whoever files the bug knows what was asked. The excerpt is WIRE's own short one; the full prompt text goes in only if the user asks for it: ask first, then read it with `wire_get_prompt_text` (Copilot asks permission too), and include only the part that matters, in a `prompt` field on that finding.
- **A field WIRE didn't record is said in words** in the prose, from the failure line ("no HTTP status or Work IQ request ID was recorded"), once per finding: never "null", "is null" or a field name. `null` stays in the JSON only.
- **Hidden activity** is never included. When a result carried `hidden`, set `source.basis` to "visible activity only" and add a limit saying some activity was hidden. Never describe it or say how much.
