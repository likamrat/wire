# WIRE's facts about a failed request

`wire_get_interaction` returns `failureFacts` for an interaction with failed tool calls. The card's **Problem** block and the calls reader show the same facts.

| Field | Meaning |
|---|---|
| `calls.total`, `completed`, `failed`, `noResult`, `other` | The request's Work IQ tool calls by recorded outcome. Completion is the tool's runtime outcome, not answer correctness. |
| `failures[]` | One entry per failed operation and recorded reason. |
| `failures[].toolCallIds`, `tool`, `operation`, `service` | Which calls, the Work IQ tool, requested path (`null` includes batches; `[endpoint unavailable]` isn't one) and service. |
| `failures[].message`, `codes`, `status`, `mcpError`, `signal`, `messageStatus` | The recorded reason. Quote `message` verbatim. `messageStatus` covers only the call's own text. |
| `failures[].kind` | WIRE's family for the recorded reason: `timeout`, `access`, `sign-in`, `unavailable`, `too-large`, `throttled`, `not-found`, `invalid`, `service`, `delivery`, `unknown` (an error WIRE doesn't recognize) or `not-recorded`. |
| `failures[].durationsMs` | How long each failed call ran. |
| `failures[].sameToolHere` | Calls of the same tool in this request (`calls`) and how many completed (`completed`). |
| `failures[].recurrence` | Across every tool call WIRE kept: how many calls of the same tool failed with the same `kind` (`failed`), in how many requests (`interactions`, or `interactionsAtLeast` when uncertain), first and last start time (`firstAt`, `lastAt`), and that tool's kept calls (`toolCalls`). An `unknown` kind matches only the identical recorded reason. |
| `failures[].limit` | WIRE's note when it changes the next step (for example asking for access to the item itself), or `null`. Show it only when present. |
| `failures[].laterInChat` | Calls in the same chat to the same tool and operation after the group's first failed call (a batched call that included the operation counts): how many (`calls`), how many the group's own (`repeats`), how many completed (`completed`); its own started after another failed (`startedAfterFailure`); any outside result unknown (`unknownResults`; absent proves nothing); earliest-starting completed match: `runSpan` start/end, or `laterCallStarted`; `gapMs` between starts. `sameTarget` is true only for a sole completion sharing one known path with every failure. Otherwise infer no path match or difference. A completed batched call says nothing about each of its targets. |
| `failures[].arguments` | Only for calls with an operation. Argument and field names (never values) compared with the completed calls to the same operation WIRE kept: how many (`completed`), names only the failed calls used (`onlyFailed`, as `argument:<name>`, `parameter:<name>` or `field:$select:<name>`) and how many completed calls used exactly the same names (`sameAsCompleted`; `null` when the failed calls differ among themselves). |
| `failures[].durations` | Only for timeouts. Calls of the same tool with a recorded duration (`calls`), how many ran longer than these and still completed (`longerCompleted`) and the longest completed one (`longestCompletedMs`). WIRE doesn't record the deadline. |
| `shown.failures[].sentences`, `shown.failures[].insights` | The reader's exact words for these facts. Each insight has its `lead` (**Later in this chat**, **Arguments**, **Timing**) and appears only where WIRE has the fact. |
| `retainedFrom`, `retainedTo` | The span of tool calls WIRE kept. Recurrence counts nothing outside it. |

## How to use them

- These counts describe recorded calls. A past failure rate doesn't explain the cause or predict whether a failure will recur.
- Recurrence uses all kept activity, not the user's Analyze filters. Say so if you also count a narrower period.
- While some activity is hidden, `recurrence`, `laterInChat`, `arguments` and `durations` are `null`, `shown` carries no history sentences or insights, and `historyWithheld` says so. Use only the request's own counts; don't rebuild the history from other tools.
- If `failureFacts` is `null`, the interaction has no failed call. Use `wire-interaction`.

## Go beyond them, when the question needs it

Things WIRE doesn't count, which you can check with one targeted call each:

- Time clustering: did several failures happen within minutes, across tools?
- The request itself: argument values such as date ranges, item counts, capabilities or sources asked for, compared with calls of the same tool that succeeded. WIRE compares only names.
- What happened next beyond the same operation: a narrower request, another tool or another route that got the answer.
- Whether a timeout's length was the limit: WIRE shows how many calls ran longer and completed, not the configured deadline.
- Whether failures are growing or fading over weeks.

Label these as your findings, not WIRE's.
