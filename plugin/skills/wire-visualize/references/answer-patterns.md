# Answer patterns for every WIRE skill

How to handle ambiguity, results and follow-ups. WIRE's tools decide the content (`responseType`, `reading`, `suggestions`); this is how to say it.

## Response types

Every WIRE tool result carries `responseType`:

| Type | Meaning | Say |
|---|---|---|
| `value` | WIRE answered. | Give the finding and scope in the requested format. |
| `clarification` | WIRE has several matching choices (`options`). | Ask once with `ask_user`, offering exactly those options. Don't pick one yourself. |
| `rejection` | WIRE correctly can't do this (`code`, `alternatives`). | "WIRE can't …; it can …" with the alternatives as prompts for what it can do, never the refused request again. It isn't an error: don't apologize or call it a failure. Stop there: don't work around it with other tools or rebuild it from other results (for example by picking days or filters where one value dominated). |
| `error` | Something broke. | Give the reason and next step. Never repeat an uncertain write. |

## Assume, expose, recover

Give the actual dates in the opening. Don't offer alternatives to exact dates or widen a period yourself. Keep the scope of a referenced view or follow-up unless changed. If WIRE supplies a second reading for a quiet calendar period, distinguish its dates and counts from the requested period.

## "What did you mean?"

Ask before querying only when the user's words map to WIRE answers that differ in substance and nothing in the conversation or the panel settles it. Ask once per conversation, with `ask_user`, offering each reading as a prompt the user could have typed; then go with the best reading and expose it.

| The user says… | Readings that differ in WIRE |
|---|---|
| errors, failures, problems | failed tool calls (`wire_find_failures`) · interactions with a problem (`wire_trends` `problems`) · calls with no recorded result (`wire_query` outcome `unknown`) |
| last week | the last 7 days, including today · the previous calendar week |
| this week, this month, today | the calendar period so far (WIRE's own "This week" starts on Monday) · an alternative rolling period only when WIRE supplies it |
| slow | tool call duration (`timing`) · the time to the final answer |
| usage | tool calls (`rhythm`) · tokens (`usage`) |

Otherwise, don't ask: assume, expose and recover.

## Endings

Follow `wire-visualize` for suggestions and notices. Offer only WIRE's supplied, answerable prompts. Never repeat a refused request or suggest restoring hidden activity. A structured handoff ends at the JSON fence.
