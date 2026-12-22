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
| `total` | Matches WIRE found. One line can represent several matches. |
| `found` | Opening with the match count and, when supplied, how many are listed or belong to interactions. |
| `sections[]` | Each category's `heading` counts matches. Its `lines` include the match location, quote, time and link when available. The sender belongs to the matched text, not the surrounding request. An unverified sender stays unverified. "…" marks a cut, even inside a word. |
| `omitted` | Result lines beyond the listing limit, not a match count. |
| `sectionsLeftOut`, `linesLeftOut` | Sections or lines left out to fit the result, not items Search couldn't read. |
| `unsearched` | One line on what Search couldn't read, for example replies it isn't allowed to read. |
| `hidden` | Present while some activity is hidden in WIRE: hidden activity, saved reports and comparisons were left out. |
| `note` | What to say when nothing visible matched. |
