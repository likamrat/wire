# Answer patterns for every WIRE skill

How to handle ambiguity, results and follow-ups. WIRE's tools decide the content (`responseType`, `reading`, `suggestions`); this is how to say it.

## Response types

Every WIRE tool result carries `responseType`:

| Type | Meaning | Say |
|---|---|---|
| `value` | WIRE answered. | The answer, with its `reading` and `suggestions`. |
| `clarification` | WIRE has several matching choices (`options`). | Ask once with `ask_user`, offering exactly those options. Don't pick one yourself. |
| `rejection` | WIRE correctly can't do this (`code`, `alternatives`). | "WIRE can't …; it can …" with the alternatives as prompts for what it can do, never the refused request again. It isn't an error: don't apologize or call it a failure. Stop there: don't work around it with other tools or rebuild it from other results (for example by picking days or filters where one value dominated). |
| `error` | Something broke, such as WIRE not running. | What broke in one sentence and what the user can do. One retry is fine. |

## Assume, expose, recover

When a result has `reading`, open with the finding that answers the question, then its interpretation in one short line, then the rest of the answer. A ready answer block already has them in that order. Close with the result's `nextBlock` as written: its heading says what the prompts are, and each other reading says which reading it asks for, so add no sentence of your own about them, for example:

> **You could ask WIRE next:**
> - "How did my Work IQ problems trend over the last 7 days?" (other reading: interactions with a problem)

Keep this even in a short answer. Offer only the prompts WIRE returned. Every prompt you offer is one WIRE can answer: when part of the question was something WIRE can't give, such as a cost, the prompt asks for what WIRE gave instead (token totals), never the same question for another period.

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

End a `value` answer with its `nextBlock` as written: the other readings and up to three `suggestions`, under a heading that says what they are. Use only WIRE's prompts, not your own; they're answerable by WIRE. Write no lead-in or closing line about them (what they'll do, or other help on offer): an offer such as a WIRE draft is its own sentence before the block. Leave it out when there is none. Never suggest restoring hidden activity.

## Bounded exploration

Start with the one tool that answers the question. At most two more WIRE calls to locate something (an interaction by date, a failing call). If that doesn't find it, stop: say what you tried and offer the closest answer WIRE has as a suggestion.
