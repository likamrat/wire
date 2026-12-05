# Reading one interaction

What `wire_get_interaction` returns, and how it maps to WIRE's reader.

| Field | Meaning |
|---|---|
| `interactionId` | WIRE's identity for the interaction. Use it with other WIRE tools. |
| `recorded`, `recordedAt`, `timeZone` | The time the card shows, in WIRE's time zone, and the exact instant. |
| `sourceHost`, `evidenceLayer`, `coverageNote` | Where the activity was recorded and what WIRE could observe. `coverageNote` is a limit worth passing on. |
| `promptAvailable` | Whether WIRE kept the prompt text. It's never included here. |
| `failureFacts` | `null` when no call failed. Otherwise, use `wire-diagnostic`. |
| `calls[]` | One row per Work IQ tool call: `tool`, `service`, `operation`, `method`, `outcome`, `httpStatus`, `started`, `startedAt`, `durationMs`, `evidenceUrl`. |

## How to describe it

- Order calls by `started`. Name each tool and its service; give durations in seconds when over 1,000 ms.
- `outcome: success` means the tool call completed. It doesn't mean the answer was relevant or correct.
- `operation: null` means WIRE recorded no API path for that call. Say so rather than guessing one.
- WIRE records the Work IQ call, not the Microsoft Graph traffic behind it, and doesn't keep returned content.
