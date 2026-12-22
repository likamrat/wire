# Answer patterns for every WIRE skill

Follow WIRE's specific instructions for the result and requested format. Keep supplied blocks intact. A result doesn't grant permission.

## Response types

Use `responseType`:

| Type | Meaning | Say |
|---|---|---|
| `value` | WIRE answered. | When there's a `reading`, lead with the finding and scope together, including any alternative reading. Use the supplied opening once. |
| `clarification` | WIRE needs a choice or detail. | Ask once with `ask_user`. Offer exactly the supplied `options` when present. Never choose for the user. |
| `rejection` | WIRE can't do this. | Follow `next`. Unless it directs another lookup, state the limit and offer only the supplied `alternatives` as prompts, then stop. Don't apologize, call it a failure, repeat the refused request, use other tools to bypass it or reconstruct it from other results. |
| `error` | Something broke. | Say what broke in one sentence and give the user's next step. Follow the specific recovery instructions. |

If an edit, save or other write may have completed, say it's unconfirmed. Never repeat it. Without a specific recovery step, retry only a failed WIRE read, at most once within the skill's limits and permissions.

Missing registration is different: if the tool couldn't run because it wasn't registered or was withdrawn, retry that tool once after a few seconds. If still unavailable, say so and suggest a new chat. Never substitute another tool or guess.

## "What did you mean?"

Ask before querying only when the user's words map to WIRE answers that differ in substance and nothing in the conversation or the panel settles it. Ask once per conversation, with `ask_user`, offering each reading as a prompt the user could have typed; then go with the best reading and expose it.

| The user says… | Readings that differ in WIRE |
|---|---|
| errors, failures, problems | failed tool calls (`wire_find_failures`) · interactions with a problem (`wire_trends` `problems`) · calls with no recorded result (`wire_query` outcome `unknown`) |
| last week | the last 7 days, including today · the previous calendar week |
| this week, this month, today | the calendar period so far (WIRE's own "This week" starts on Monday) · the last 7 or 30 days, including today; when the calendar period has almost no activity, give both |
| slow | tool call duration (`timing`) · the time to the final answer |
| usage | tool calls (`rhythm`) · tokens (`usage`) |

Otherwise, don't ask: assume, expose and recover.

## Suggested next prompts

For a structured handoff, put any offer before the final JSON block. Omit suggested questions. Nothing follows the block.

For an ordinary `value` answer, even a short one, include `nextBlock` once as written when supplied, at the end before any required update note. Keep its heading, other readings and up to three `suggestions` without commentary. Don't invent prompts, repeat an unsupported request for another period or suggest restoring hidden activity.

## Bounded exploration

Start with the one tool that answers the question. Use at most two more WIRE calls to locate evidence. If still missing, stop and say what you tried. When suggestions apply, offer the closest answer WIRE supports without running it.
