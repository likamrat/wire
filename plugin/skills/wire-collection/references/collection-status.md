# Reading WIRE's collection status

`wire_collection_status` returns `status` and the `wireUrl` of WIRE's Collection status page.

| Field | Meaning |
|---|---|
| `state` | Whether WIRE collects: `collecting` (checking now), `collecting-on-interval` (checks on a schedule), `paused`, `error`, `disconnected` (no approved source) or `stopped`. `connected` says whether a source connection is live. |
| `lastCheckedAt` | When WIRE last looked for new activity. |
| `lastNewDataAt` | When that check last found something new. Activity after this time isn't in WIRE until a later check finds it. |
| `checkedWindow.since`, `until` | The period WIRE reads from its sources. Older activity is only what WIRE already kept. |
| `lastCheck` | The result WIRE saved from its last recorded check. It can be older than `lastCheckedAt`. |
| `lastCheck.coverage` | That check's sources: `eligible`, `readable`, `unavailable`, `limited`. `groups` names why some were limited (for example `oversized`, `truncated`, `missing`). |
| `lastCheck.coverage.excluded` | Chats WIRE didn't read, by reason, for example `archived` or `unmapped-workspace-session`. |
| `lastCheck.outcome` | `complete` or `partial`. Partial means some sources couldn't be read in full. |
| `sources.<origin>` | Per surface (`app`, `cli-windows`, `cli-wsl`): `approved`, `paused`, `state` (`available`, `pending`, `paused` or `not-approved`), and what WIRE holds. |
| `lastFailure`, `lastCheckWarning`, `error` | What went wrong in the last check, in WIRE's words. Quote them. `lastFailure.nextCompletedAt` is when a later check completed: collection carried on, but that check can still be partial. |

## Reading rules

- Compare times in WIRE's time zone and say which zone you used.
- `partial` with `unavailable` or `limited` sources means "no activity" there isn't proof of absence.
- Counts of chats are WIRE's. Don't add them up across reasons; a chat can be limited for more than one reason.
