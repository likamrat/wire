# Reading one interaction

What `wire_get_interaction` returns, and how it maps to WIRE's reader.

| Field | Meaning |
|---|---|
| `interactionId` | WIRE's identity for the interaction. Use it with other WIRE tools. |
| `recorded`, `recordedAt`, `timeZone` | The time the card shows, in WIRE's time zone, and the exact instant. |
| `sourceHost`, `evidenceLayer`, `limit` | Where the activity was recorded and, in `limit`, what WIRE couldn't observe, in plain words. |
| `promptAvailable` | Whether WIRE kept the prompt text. The full text is never included here. |
| `request` | One line naming the request: a short prompt excerpt (or why WIRE has none), who wrote it, the model, the chat and app, and when. A field WIRE didn't record says so. |
| `failureFacts` | `null` when no call failed. Otherwise, use `wire-diagnostic`. |
| `calls[]` | One row per Work IQ tool call: `tool`, `service`, `operation`, `method`, `outcome`, `httpStatus`, `started`, `startedAt`, `durationMs`, `evidenceUrl`, `copilotFacts`. |
| `calls[].copilotFacts` | What Copilot itself recorded about the call, or `null` when WIRE didn't keep it for that call. `savedToFile`: the result was too large to hand to the model directly, so Copilot saved it to a file and gave the model the file; this can lead Copilot to fetch the same data again. `contextTokens` of `contextTokenLimit`: how full the chat's context was when the call finished. `copilotFailure` (`category`, `stage`, `text`): Copilot's own failure type and step, given beside WIRE's kind of failure, never instead of it. |
| `setup` | The chat's Copilot version (`copilotVersion`) and reasoning effort (`reasoningEffort`) when the chat started, or `null` when WIRE didn't keep them. |
| `calls[].copilotIntention` | The one line Copilot recorded about what this call was for, in Copilot's own words. Present only while the user keeps **Save Copilot's call intentions locally** on, and only for calls read since. Quote it as Copilot's note, not as WIRE's finding or the model's reasoning, and keep it out of saved files unless the user asks. |
| `callIntentions` | Says whether WIRE is saving call intentions. When it isn't, a question about why a tool was picked can't be answered from WIRE: say so and point to the setting. |

A `null` field means it wasn't recorded: say so, and never give a missing value as zero.

## How to describe it

- Order calls by `started`. Name each tool and its service; give durations as each call's `duration` ("11.6 s").
- `outcome: success` means the tool call completed. It doesn't mean the answer was relevant or correct.
- `operation: null` means WIRE recorded no API path for that call. Say so rather than guessing one.
- WIRE doesn't keep what a call returned; say so only when the user asks about its content.
