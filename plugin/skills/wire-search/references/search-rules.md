# WIRE Search rules

What `wire_search` matches, and how to read its result.

## Matching

- Literal and case-insensitive substring: "colour" doesn't match "color", and "sign in" doesn't match "sign-in". "budget" does match "Budgets".
- No stemming, synonyms or meaning. Two words match only as the exact phrase given.
- It searches what WIRE kept on this computer: prompts, recorded results and replies it's allowed to read, report text, tool and service names, and WIRE's settings.

## Result fields

| Field | Meaning |
|---|---|
| `query` | The exact text searched. |
| `state` | `complete`, `partial`, or a transient state such as `stale`. The tool retries a stale search before returning. |
| `total` | Matches WIRE found. The first ones are listed; `omitted` counts the rest. |
| `found` | The opening line, as written: how many matches (not calls or requests) and in how many interactions. |
| `sections[]` | One per category, in order: its `heading` with its count, and its `lines`, one ready line per match with its time, where the text appears, its quote and its link. For messages, the sender belongs to the matched text, not the surrounding request. An unverified sender stays unverified. WIRE marks shortened text with "…". |
| `unsearched` | One line on what Search couldn't read, for example replies it isn't allowed to read. |
| `hidden` | Present while some activity is hidden in WIRE: hidden activity, saved reports and comparisons were left out. |
| `note` | What to say when nothing visible matched. |

## Reading rules

- Report `total` as WIRE gave it; don't count matches yourself.
- Write each section's `heading` and `lines` exactly as given: dates, times, quotes and links are WIRE's text, never retyped. An excerpt can quote the user's own words; never cut a quote shorter or end it mid-word.
