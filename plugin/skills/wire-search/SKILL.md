---
name: wire-search
description: WIRE Search. Load first, before any other wire_ tool and before searching chat or session history, when the user asks where they've seen, got or had a quoted word, phrase, error message or name ("where have I seen "…"?", "find "…"", "which requests mentioned …"), even without saying WIRE or Work IQ. WIRE's Search covers their recorded Work IQ requests, replies, error messages, tools, services, reports and WIRE settings. Also to find a request by words they remember from it.
---

# WIRE Search

WIRE's own Search: literal, case-insensitive text on this computer. No AI, no synonyms, no "related" results. See [search-rules.md](references/search-rules.md).

## 1. Search for the user's words

- Search for the exact words the user gave, not a paraphrase. For something conceptual ("anything about budgets"), say Search is literal and ask which words to look for.
- Matches can quote the user's own text, so Copilot asks permission. Say what you'll search for before calling `wire_search`.
- One search per wording. If a likely typo gave no match, offer the corrected spelling rather than trying variants unasked.

## 2. Read the result

- Group matches under their `category` names with counts, such as "Recorded actions (3)", even when there's only one category; follow the result's `present`. Quote excerpts only as far as needed to show where the text appears.
- `coverage.complete: false`: name the kinds of source that couldn't be searched, and say "no match" there isn't proof of absence.
- No match: say so plainly. Don't look for it outside WIRE (chat or session history, files, other tools).

## 3. Follow up with the right skill

- An interaction match has an `interactionId`: `wire-interaction`, or `wire-diagnostic` if it failed.
- A tool or service match has a `wireView`: `wire-analyze` with the same tool or service.

A table of category, title and link is usually enough; skip charts for search results.

**Hidden activity:** when a result carries `hidden`, hidden activity, saved reports and comparisons weren't searched. Say so, without saying what or how much, and never suggest restoring it.

**Every answer** (details in [answer-patterns.md](../wire-visualize/references/answer-patterns.md)):
- Before querying: if the user's words have readings that give different WIRE answers ("errors", "last week", "slow", "usage"; see the reference) and nothing in the conversation settles it, ask once with `ask_user`, each reading as a prompt.
- Open with the result's `reading.interpretation` in one line.
- End with its `reading.alternatives` and `suggestions` as prompts the user can paste, and only those.
- `responseType: clarification`: ask once with `ask_user`, offering exactly its `options`. `rejection`: say what WIRE can do instead, without calling it an error, and stop there: never rebuild the refused answer from other WIRE results.
