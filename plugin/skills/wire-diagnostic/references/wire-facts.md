# WIRE's facts about a failed request

`wire_get_interaction` returns `failureFacts` for an interaction with failed tool calls. The card's **Problem** block and the calls reader show the same facts.

| Field | Meaning |
|---|---|
| `calls.total`, `completed`, `failed`, `noResult`, `other` | The request's Work IQ tool calls by recorded outcome. Completion is the tool's runtime outcome, not answer correctness. |
| `failures[]` | One entry per failed operation and recorded reason. |
| `failures[].toolCallIds`, `tool`, `operation`, `service` | Which calls, the Work IQ tool, the API path WIRE recorded (`null` if none) and its service. |
| `failures[].message`, `codes`, `status`, `mcpError`, `signal`, `messageStatus` | The recorded reason. Quote `message` verbatim. `messageStatus` says whether text was recorded or left out. |
| `failures[].kind` | WIRE's family for the recorded reason: `timeout`, `access`, `sign-in`, `unavailable`, `too-large`, `throttled`, `not-found`, `invalid`, `service`, `delivery`, `unknown` (an error WIRE doesn't recognize) or `not-recorded`. |
| `failures[].durationsMs` | How long each failed call ran. |
| `failures[].sameToolHere` | Calls of the same tool in this request (`calls`) and how many completed (`completed`). |
| `failures[].recurrence` | Across every tool call WIRE kept: how many calls of the same tool failed with the same `kind` (`failed`), in how many requests (`interactions`), first and last start time (`firstAt`, `lastAt`), and how many calls of that tool WIRE kept (`toolCalls`). An `unknown` kind matches only the identical recorded reason. |
| `failures[].limit` | What the recorded reason can't tell, in WIRE's words. |
| `retainedFrom`, `retainedTo` | The span of tool calls WIRE kept. Recurrence counts nothing outside it. |

## How to use them

- Restate them before anything else, in the same numbers. Percentages first, counts in parentheses: "73% (8 of 11) of the calls completed".
- They are counts, not causes. A recurrence shows the failure isn't a one-off; it doesn't show why.
- Recurrence uses all kept activity, not the user's Analyze filters. Say so if you also count a narrower period.
- While some activity is hidden, `recurrence` is `null` and `historyWithheld` says so. Use only the request's own counts; don't rebuild the history from other tools.
- If `failureFacts` is `null`, the interaction has no failed call. Use `wire-interaction`.

## Go beyond them, when the question needs it

Things WIRE doesn't count, which you can check with one targeted call each:

- Time clustering: did several failures happen within minutes, across tools?
- The request itself: date ranges, item counts, capabilities or sources asked for, compared with calls of the same tool that succeeded.
- What happened next: a retry, a narrower request or another route that got the answer.
- Whether failures are growing or fading over weeks.

Label these as your findings, not WIRE's.
