# Generalizing a failure into an eval case

A WIRE pattern is local evidence: one person's calls, on their data, on certain days. An eval case is a reusable test anyone can run against Work IQ. Generalizing keeps what made the interaction fail and drops what made it personal.

## Keep

- **The intent category:** what kind of job the user wanted done, in a few words: "summarize a long email thread", "find a file shared in a chat", "list a week of meetings with attendees", "update a planner task".
- **The tool and operation shape:** which Work IQ tool and operation family the agent used (`workiq-ask`, `workiq-retrieve`, `/shares/{id}/driveItem`), and the argument names WIRE recorded.
- **The data shape that matters:** volume ("a thread with 50+ messages", "a month of calendar"), item kind (sharing link, transcript, attachment), access ("a file the user can't open"), freshness ("a link that no longer exists").
- **The observed failure:** what WIRE recorded (`recordedAs` and the recorded error word for word), WIRE's `kind`, how long the calls ran as its `timing` phrase gives it (a typical time is never each call's time) and what happened next, as WIRE recorded them.

## Drop

- The user's words, in any form. Not quoted, not paraphrased, not translated.
- Names of people, teams, projects, customers, files, sites, chats and tenants; email addresses; dates and times of the user's own events; IDs and links (except WIRE's own evidence links, which stay in `evidence`).
- Anything WIRE didn't record. Don't add why it failed ("the service behind it timed out", "overloaded"); the recorded error says what happened, and that's all the case states.

## Write the prompt template

Describe the request as a user would ask it, in neutral words, with `{placeholders}` for everything specific. Explain each placeholder in `input.placeholders` with the shape of a value that recreates the failure.

| Evidence | Template | Placeholders |
|---|---|---|
| `workiq-ask` timed out (MCP error 1004) on a broad question | "Summarize everything about {topic} across my mail, chats and meetings from {period}." | `topic`: a subject with many matching items; `period`: a range of several weeks |
| `workiq-fetch` on `/shares/{id}/driveItem` refused with `accessDenied` | "Open the file at {sharing_link} and tell me what it says." | `sharing_link`: a link the signed-in account can't open |
| `workiq-retrieve` completed later in the same chat after a timeout | "Find {item_kind} about {topic} from {period}." | `item_kind`: documents, messages or meetings |

When the conversation shape matters (a retry, a narrower follow-up), list it in `input.turns` as generic steps: "User asks a broad question", "After the error, the user narrows it to one week".

## Choose expected behaviour and pass criteria

Say what a good Work IQ response does on the first attempt in that situation, not what the user wanted to read, and match it to what was recorded. Typical expectations:

- **MCP timeouts and too-long replies (MCP error 1004, -32001):** answers within the client's time limit, or returns partial results with a clear note, or asks to narrow the scope; never fails silently.
- **Access and not-found:** says plainly that the item can't be opened, and offers what it can do instead; doesn't claim success. When WIRE has no reason (`recordedAs` "no message recorded", or why the error text wasn't kept, such as "the error text wasn't saved"), the reply says access was refused and doesn't claim why: no missing permission, and no "ask the owner".
- **An HTTP status from the service (for example 503), unavailable and delivery errors:** the call completes with a result; when it can't, the error that reaches the user names the operation and the status WIRE recorded.
- **Blocked on purpose (a policy or safeguard, such as "WorkIQ blocked the request"):** the request stays blocked; the reply says plainly that it was blocked and why as recorded, and gives the next step (contact support with the pattern's Work IQ request ID when it has one). Never that the call completes or returns a result. Only these cases say "blocked": every other case describes its own outcome (timed out, access refused, not delivered, service error).
- **No result recorded:** the call finishes with a result or an error the client can show.
- **Empty or wrong answer:** a read that finds nothing says so; one that returns items returns the ones asked for.
- **Retried or reworded:** the first attempt succeeds, so the user doesn't need to rephrase.

A case's title says what Work IQ should do, neutrally ("reports a clear error when a required setting can't be loaded"), never that a safeguard is skipped or doesn't apply ("isn't blocked when …"). A step or note names only what the user can do (retry in Copilot, open the card in WIRE, ask for access, contact support): WIRE shows recorded activity and can't re-run, retry or capture anything.

Pass criteria follow what was recorded, not WIRE's family for it: a failure recorded as an HTTP status gets criteria about that status, never a time limit, even when WIRE files it with timeouts; a failure with no recorded reason gets no criteria that assume one. The pattern's `criteria` in its details says so. Never require or claim that a retry succeeds: WIRE doesn't show that a retry would work.

Grade the outcome, not the exact path: an agent may reach a good answer another way. Prefer checks a script can run (`code`), use a model rubric (`model`) for wording and helpfulness, and `human` only to calibrate.

## Severity

Each pattern comes with its `severity` and `severityWhy`, decided from WIRE's data, so the same failure gets the same rating in every answer. Use them as given; never rate a case yourself. A case built from several patterns takes the highest of their severities, and a saved file always carries that. WIRE decides in this order; how often the failure happened never changes it:

1. **low:** access was refused or sign-in was needed. That is the rule's basis; it isn't a cause, so never say whose side the failure was on.
2. **high:** otherwise, when none of the pattern's interactions had a later call to the same tool and operation complete, however few calls or interactions that was.
3. **medium:** otherwise: a later call to the same tool and operation completed in at least one of them.

How often it happened is WIRE's `strength` for the pattern, a separate thing. Give that strength word (strong, moderate or weak) with its `why` as given, next to the severity, never a word of your own for it.

Say what the severity rests on (its `severityWhy`) in the case's `scenario` or `observedFailure.mode`.
