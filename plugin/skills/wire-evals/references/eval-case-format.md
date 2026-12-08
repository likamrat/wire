# The wire.eval-cases format

One document holds every suggested case from one run: the chat's last `json` block and the end of the saved Markdown file are the same document. `wire_save_eval_cases` checks it before writing.

## Why this shape

It follows established practice for writing agent evals:

- A **task** (test case) has defined inputs and success criteria; **graders** score it, each with one or more checks; deterministic checks come first, model rubrics where needed, humans to calibrate; the outcome is graded, not the exact path. Real failures are the recommended starting set. ([Anthropic, Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents))
- An evaluation dataset row carries the input (`query`, or messages with tool calls), optional `ground_truth`, and is scored by evaluators such as intent resolution, task adherence and tool call accuracy. ([Microsoft Foundry, evaluation dataset schema](https://learn.microsoft.com/azure/foundry/observability/how-to/evaluation-dataset-schema); [agent evaluators](https://learn.microsoft.com/azure/ai-foundry/concepts/evaluation-evaluators/agent-evaluators))
- A sample is an `input` plus a `target`, scored by a scorer, with metadata. ([Inspect, tutorial](https://inspect.aisi.org.uk/tutorial.html))

So each case maps directly: `input.promptTemplate` (with placeholders filled) is the input or query; `expectedBehavior` is the target or reference answer; `passCriteria` are the graders' checks; `intentCategory` serves intent-resolution scoring; `evidence` and `observedFailure` are metadata.

## Schema (`wire.eval-cases` version 1)

```json
{
  "schema": "wire.eval-cases",
  "version": 1,
  "generatedAt": "<ISO 8601 time>",
  "source": { "product": "WIRE", "timeZone": "<IANA time zone>", "period": { "from": "<YYYY-MM-DD>", "to": "<YYYY-MM-DD>" } },
  "cases": [
    {
      "id": "C1",
      "status": "suggested",
      "title": "Broad cross-source summary finishes or degrades within the client time limit",
      "intentCategory": "Summarize a topic across mail, chats and meetings",
      "failureClass": "timeout",
      "severity": "high",
      "scenario": "A user asks for a summary that spans several Microsoft 365 sources and weeks of items. Work IQ ran until the MCP client stopped waiting.",
      "input": {
        "promptTemplate": "Summarize everything about {topic} across my mail, chats and meetings from {period}.",
        "placeholders": { "topic": "A subject with many matching items", "period": "A range of several weeks" },
        "turns": []
      },
      "preconditions": [ "The account has at least a few hundred matching items across mail, chats and meetings." ],
      "dataShape": "High-volume mailbox and chat history; the answer needs content from more than one service.",
      "expectedBehavior": [ "Returns a summary within the client's time limit, or a partial summary that says what was left out.", "Never ends with only a timeout error." ],
      "passCriteria": [
        { "check": "The tool call completes with a result before the client's timeout.", "grader": "code" },
        { "check": "The answer covers the topic from each requested source, or names the sources it skipped.", "grader": "model" }
      ],
      "observedFailure": {
        "recorded": [ "MCP server 'workiq': McpError: MCP error 1004: Work IQ took too long to respond" ],
        "derived": { "summary": "The call timed out; a later call in the same chat sometimes completed.",
          "note": "Written by the agent from WIRE's evidence; only recorded holds WIRE's own words." }
      },
      "evidence": {
        "patternIds": [ "<pattern id>" ],
        "patterns": [ { "id": "<pattern id>", "tool": "workiq-ask", "operation": null, "service": null, "kind": "Timed out", "recordedAs": "MCP error 1004",
          "phrase": "<percent>% (<calls> of <of> workiq-ask calls)", "calls": "<calls>", "of": "<of>", "unit": "workiq-ask calls", "interactions": "<count>",
          "when": "<first day> to <last day>", "mcpErrors": [ "1004" ] } ],
        "interactions": [ { "interactionId": "<interaction id>", "started": "<recorded time>", "wireView": "/request?record=<bookmark>" } ]
      }
    }
  ],
  "limits": [ "WIRE holds no correctness judgment for any interaction: a completed call isn't a correct answer." ]
}
```

## Fields

Values in `<…>` stand for what WIRE fills in. You write the generalized parts; `wire_save_eval_cases` fills in WIRE's facts from `evidence.patternIds` (the `wire_eval_patterns` ids for the same `source.period`): `evidence.patterns`, `evidence.interactions` (up to 20, with WIRE links), `observedFailure.recorded` (always WIRE's own words, never yours), `source.timeZone` and `source.basis`. If anything is wrong it answers `saved: false` with every field to fix.

| Field | Rule |
|---|---|
| `status` | Always `suggested`. |
| `failureClass` | `failed-call`, `timeout`, `no-result`, `incomplete`, `retried-after-failure` or `empty-or-wrong-answer`. |
| `severity` | `high`, `medium` or `low`: the pattern's `severity` as WIRE gives it, the highest when a case uses several (see the `generalizing` reference). |
| `input.promptTemplate` | Generalized, with at least one `{placeholder}`; every placeholder explained in `input.placeholders`. |
| `preconditions`, `expectedBehavior` | Lists of plain statements. |
| `passCriteria[]` | `check` plus `grader`: `code`, `model` or `human`. |
| `observedFailure.mode` | What happened, in plain words. It's saved as `observedFailure.derived.summary`, marked as yours. Text you offer as `recorded` that WIRE doesn't hold word for word is saved as `derived.notRecorded`. |
| `evidence.patternIds` | The pattern ids the case comes from. Interaction ids or WIRE links in `evidence.interactions` are accepted too. |
| `evidence.patterns[].phrase` | The pattern's one denominator: its share of that tool's calls in the period. |
| `evidence.patterns[].service` | `null` when WIRE couldn't attribute a Microsoft 365 service. |

The save tool refuses a case that repeats a run of the user's own prompt words or rests on a hidden interaction.