# WIRE Search rules

What `wire_search` matches, and how to read its result.

## Matching

- Literal and case-insensitive substring: "Accelerator" doesn't match "Accelator", and "sign in" doesn't match "sign-in". "budget" does match "Budgets".
- No stemming, synonyms or meaning. Two words match only as the exact phrase given.
- It searches what WIRE kept on this computer: prompts, recorded results and replies it's allowed to read, report text, tool and service names, and WIRE's settings.

## Result fields

| Field | Meaning |
|---|---|
| `query` | The exact text searched. |
| `state` | `complete`, `partial`, or a transient state such as `stale`. The tool retries a stale search before returning. |
| `total` | Matches WIRE found. `matches` holds the first ones; `omitted` counts the rest. |
| `matches[]` | `type`, `category`, `title`, `excerpt`, `field`, and an `interactionId` or `wireView` to follow. |
| `coverage.unreadableSources[]` | Kinds of source Search couldn't read, by reason, for example replies it isn't authorized to read. |
| `hidden` | Present while some activity is hidden in WIRE: hidden activity, saved reports and comparisons were left out. |
| `note` | What to say when nothing visible matched. |

## Reading rules

- Report `total` as WIRE gave it; don't count matches yourself.
- An excerpt can quote the user's own words. Quote only what shows where the text appears.
