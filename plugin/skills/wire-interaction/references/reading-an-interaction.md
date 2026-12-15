# Reading one interaction

What `wire_get_interaction` returns, and how it maps to WIRE's reader.

| Field | Meaning |
|---|---|
| `interactionId` | WIRE's identity for the interaction. Use it with other WIRE tools. |
| `recorded`, `recordedAt`, `timeZone` | The time the card shows, in WIRE's time zone, and the exact instant. |
| `responseTiming` | `durationMs` from the recorded prompt to the final response only when `status` is `measured`. An unavailable or unverifiable interval cannot be reconstructed from call times. |
| `sourceHost`, `evidenceLayer`, `limit` | Where the activity was recorded and, in `limit`, what WIRE couldn't observe, in plain words. |
| `promptAvailable` | Whether WIRE kept the prompt text. The full text is never included here. |
| `tokenLines` | With `tokens` in `about`, the card's added input, its sources when known, context re-read or re-sent, and output. The prompt includes attached context, and setup at chat start. Result groups measure growth in the main conversation, not returned text size or separate charges per call. Output includes working steps and sub-agent writing. Keep known output even when input or final-answer attribution is unavailable. |
| `request` | One line naming the request: a short prompt excerpt (or why WIRE has none), who wrote it, the model, the chat and app, and when. A field WIRE didn't record says so. |
| `failureFacts` | `null` when no call failed. Otherwise, use `wire-diagnostic`. |
| `calls[]` | One row per Work IQ tool call: `tool`, `service`, `operation`, `method`, `outcome`, `httpStatus`, `started`, `startedAt`, `durationMs`, `evidenceUrl`, `copilotFacts`, `fetchPattern`. |
| `calls[].returnedTextBytes` | Recorded text size in the chat. A full result sent to a file has its own `copilotFacts.originalBytes`. Zero bytes and a missing measurement are different. |
| `calls[].returnedEntries` | Each entry's recorded service, safe operation template, outcome, HTTP status and duration in milliseconds. Keep its own error code, diagnostic or exclusion with it. Label conflicting reported and diagnostic statuses separately. An operation marked `single call target` comes from the call. Never assign batch targets by position or reuse the call's duration. No recorded entries does not prove the result was empty. |
| `calls[].copilotFacts` | What Copilot itself recorded about the call, or `null` when WIRE didn't keep it for that call. `savedToFile`: the result was too large to hand to the model directly, so Copilot saved it to a file and gave the model the file; whether a later call fetched it again is in `fetchPattern`. `contextTokens` of `contextTokenLimit`: how full the chat's context was when the call finished. `copilotFailure` (`category`, `stage`, `text`): Copilot's own failure type and step, given beside WIRE's kind of failure, never instead of it. |
| `setup` | The chat's Copilot version (`copilotVersion`) and reasoning effort (`reasoningEffort`) when the chat started, or `null` when WIRE didn't keep them. |
| `calls[].fetchPattern` | Paging and repeated fetches for this call, read only from how the calls were made, never from what they returned. `nextPage.status`: `present` (the result pointed to another page), `absent` (it had no next page), `unavailable` (WIRE couldn't read its page information; `reason` says why, such as `saved-to-file`) or `not-kept` (WIRE saved the call before it kept page information). `repeat` is `null` when no earlier call in the request fetched the same operation; otherwise its `kind` is `next-page` (the earlier result pointed to another page and this call asked for it), `fetched-again` (the same operation again, not a next page) or `unclear` (WIRE can't tell, usually because the earlier call's page information wasn't available). `afterLargeResult` (an earlier call to the same operation whose result went to a file) and `afterHistoryTrim` (Copilot trimmed the chat history in between) give order only; `historyTrims: "not-kept"` means WIRE didn't keep trims for it. `plain` holds WIRE's own sentences for all of these. |
| `calls[].copilotIntention` | Copilot's one-line description of what this call was for, in its own words. Present when **Save what each Work IQ call was for** (Settings > Privacy & saved data) is on, as it is by default, and Copilot recorded one after saving started. Call it the call description when you name it. Quote it as Copilot's note, not as WIRE's finding or the model's reasoning, and keep it out of saved files unless the user asks. |
| `callIntentions` | Says whether WIRE is saving call descriptions. If the user turned it off, a question about why a tool was picked can't be answered from WIRE: say so and point to the setting. Descriptions are kept in WIRE's local data on the computer running WIRE. |

A `null` field means it wasn't recorded: say so, and never give a missing value as zero.

## How to describe it

- Order calls by `started`. Name each tool and its service; give durations as each call's `duration` ("11.6 s").
- `outcome: success` means the tool call completed. It doesn't mean the answer was relevant or correct.
- `operation: null` means WIRE recorded no API path for that call. Say so rather than guessing one.
- WIRE doesn't keep what a call returned; say so only when the user asks about its content.
- Paging or a repeated fetch: quote the call's `fetchPattern.plain` sentences as written. `unclear` is too little evidence, never a loop; `unavailable` or `not-kept` is never "no next page"; a result saved to a file or a history trim came before the repeat, and never caused it in your words.
