# Reading WIRE's collection status

`wire_collection_status` returns `status` and the `wireUrl` of WIRE's Collection status page.

| Field | Meaning |
|---|---|
| `state` | Whether WIRE collects: `collecting` (checking now), `collecting-on-interval` (checks on a schedule), `paused`, `error`, `disconnected` (no approved source) or `stopped`. `connected` says whether a source connection is live. |
| `lastCheckedAt` | When WIRE last looked for new activity. |
| `lastNewDataAt` | When that check last found something new. Activity after this time isn't in WIRE until a later check finds it. |
| `checkedWindow.since`, `until` | The period WIRE reads from its sources. Older activity is only what WIRE already kept. |
| `lastCheck` | Saved manual check, not necessarily the latest check (`lastCheckedAt`). Its `sourcesChecked` and `eligibleSources` count chats across histories, not individual sources. |
| `lastCheck.coverage` | Chats in that check: `eligible`, `readable`, `unavailable`, `limited`, `pending`. `groups` gives reasons for limits such as `oversized`, `truncated` or `missing`. |
| `lastCheck.coverage.excluded` | Chats WIRE didn't read, by reason, for example `archived` or `unmapped-workspace-session`. |
| `lastCheck.outcome` | `complete` or `partial`. Even a check covering every eligible chat can be partial: checked doesn't mean read in full. |
| `sources.<origin>` | Per surface (`app`, `cli-windows`, `cli-wsl`): `approved`, `paused`, `state` and what WIRE holds. For an unapproved command-line history, `detected.available` means found, not approved; pending detection and WSL not running are not a confirmed absence. An approved history can still be paused, pending or unavailable. |
| `lastFailure`, `lastCheckWarning`, `error` | Keep the recorded failure separate from the saved check. Use the error and consequence as the reading gives them. A stopped save isn't repeated. `lastFailure.nextCompletedAt` means a later check completed, not that every chat was read. |

## Reading rules

- Give times as the result's `times` (WIRE's time zone, named as WIRE's screens name it), never UTC.
- `historyGap` describes current saved chats. Don't subtract the saved check's totals from today's list to count missed chats. Current availability and saved activity don't identify histories read earlier.
- With `partial` coverage, no activity in `unavailable` or `limited` chats doesn't prove absence.
- Counts of chats are WIRE's. Don't add them up across reasons; a chat can be limited for more than one reason.
