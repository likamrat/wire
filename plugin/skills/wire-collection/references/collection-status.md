# Reading WIRE's collection status

`wire_collection_status` returns `status` and the `wireUrl` of WIRE's Collection status page.

| Field | Meaning |
|---|---|
| `state` | Whether WIRE collects: `collecting` (checking now), `collecting-on-interval` (checks on a schedule), `paused`, `error`, `disconnected` (no approved source) or `stopped`. `connected` says whether a source connection is live. |
| `lastCheckedAt` | When WIRE last looked for new activity. |
| `lastNewDataAt` | When that check last found something new. Activity after this time isn't in WIRE until a later check finds it. |
| `checkedWindow.since`, `until` | The period WIRE reads from its sources. Older activity is only what WIRE already kept. |
| `lastCheck` | The result WIRE saved from its last recorded check. It can be older than `lastCheckedAt`. |
| `lastCheck.coverage` | That check's chats: `eligible`, `readable`, `unavailable`, `limited`. `groups` names why some were limited (for example `oversized`, `truncated`, `missing`). `sourcesChecked` and `eligibleSources` count chats, not distinct history sources. A check can be partial even if it checked every eligible chat. |
| `lastCheck.coverage.excluded` | Chats WIRE didn't read, by reason, for example `archived` or `unmapped-workspace-session`. |
| `lastCheck.outcome` | `complete` or `partial`. Partial means some sources couldn't be read in full. |
| `sources.<origin>` | Per surface (`app`, `cli-windows`, `cli-wsl`): `approved`, `paused`, `state` and what WIRE holds. For an unapproved command-line history, `detected.available` means found, not approved; pending detection and WSL not running are not a confirmed absence. An approved history can still be paused, pending or unavailable. |
| `lastFailure`, `lastCheckWarning`, `error` | What went wrong in the last check. Say it in plain words, as the result's `reading` does; give codes only if the user asks. `lastFailure.nextCompletedAt` is when a later check completed: collection carried on, but that check can still be partial. `lastFailure.retrying: true` means chats were changing while WIRE read them, such as a chat an agent is still writing; WIRE reads them again on its own, so collection carries on. |

## Reading rules

- Give times as the result's `times` (WIRE's time zone, named as WIRE's screens name it), never UTC.
- `partial` with `unavailable` or `limited` sources means "no activity" there isn't proof of absence.
- Counts of chats are WIRE's. Don't add them up across reasons; a chat can be limited for more than one reason.
