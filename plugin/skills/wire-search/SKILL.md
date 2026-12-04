---
name: wire-search
description: Use when the user wants to find where a word, phrase, name, error text or tool appears in their recorded Work IQ activity, replies, reports or WIRE settings.
---

# Search WIRE for text

`wire_search` runs WIRE's own Search: literal, case-insensitive text on this computer. No AI, no synonyms, no "related" results. Search for the words the user gave, not a paraphrase. If they ask for something conceptual ("anything about budgets"), say Search is literal and ask which words to look for, or try their exact words.

Matches can quote the user's own text, so the tool asks for permission. Say what you'll search for before calling it.

## Read the result

- `total: 0` with `coverage.complete: true` means WIRE has no such text. Say so plainly. Don't look for it outside WIRE (chat or session history, files, other tools); offer `wire_find_failures` by date or tool, or `wire_current_view` if the user means a card they can see.
- `state` other than `complete`/`partial` (for example `stale`) means Search was still updating; search again once before reporting no match.
- `total` counts every match WIRE found; `matches` holds the first ones. Group them by `category` when you summarize.
- `coverage.complete: false` means some sources couldn't be searched, for example replies WIRE isn't allowed to read. Say which kinds were missed and that a "no match" there isn't proof of absence.
- Quote excerpts only as far as needed to show where the text appears.

## Follow up

- An interaction match has an `interactionId`. To explain it, use `wire_get_interaction`. For a failure, continue with `wire-debug-failure`.
- A tool or service match has a `wireView`: the Analyze page filtered to it. To go further, use `wire-analyze` with the same tool or service.
- Show results with the `wire-visualize` skill. A table of category, title and link is usually enough; skip charts for search results.
