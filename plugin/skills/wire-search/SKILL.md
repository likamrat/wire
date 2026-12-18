---
name: wire-search
description: WIRE Search answers "where have I seen <text>?" for the user's recorded Work IQ activity, where that text is kept; Copilot's chat or session history isn't. Load it first, as the first step, before any other wire_ tool and before searching chat or session history (session_store_sql), files or Microsoft 365, when the user asks where they've seen, got or had a quoted word, phrase, error message or name ("where have I seen "…"?", "find "…"", "which requests mentioned …"), even without saying WIRE or Work IQ, and send no message before WIRE's answer (no note on what you'll search, where you'll look or what another search found). WIRE's Search covers their recorded Work IQ requests, replies, error messages, tools, services, reports and WIRE settings. Also to find a request by words they remember from it. Not for where a setting, feature or file is in Windows or another app ("where did I see the setting to change…"), since that isn't text in their Work IQ activity, so answer it without WIRE.
---

# WIRE Search

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

Report matches as matches, not actions. Never rank dates or chats from a partial list. If something couldn't be searched, qualify a negative result in both the answer and closing. Keep any truncation marks in quoted text.

A question about where a setting or feature is in Windows or another app isn't about Work IQ activity: don't search. Answer it directly in a line or two, with no line about WIRE or its Search.

WIRE's own Search: literal, case-insensitive text on this computer. No AI, no synonyms, no "related" results. See the `search-rules` reference (`wire_reference`).

## 1. Search for the user's words

- Search for the exact words the user gave, not a paraphrase. For something conceptual ("anything about budgets"), say Search is literal and ask which words to look for.
- Matches can quote the user's own text, so Copilot asks permission, and its prompt shows the words searched: call `wire_search` without a message of your own first.
- One search per wording. If a likely typo gave no match, offer the corrected spelling rather than trying variants unasked.

## 2. Read the result

- Write the result's `sections` in order: each `heading` as written, even when there's only one, then each of its `lines` whole, exactly as given; follow the result's `present`. Keep the date, time, quote and link intact. WIRE usually shortens text between words, but a single long word can be cut. Keep "…" where WIRE placed it.
- Reply with the answer itself: the result's `found` line, as written, then the sections. No line about searching first.
- Keep the sender on each line, including in a handoff. Only a "you sent" label identifies the person's message. A match in Copilot's reply, an agent message or a source label doesn't show the person said it. A partial list cannot establish who sent the other matches.
- Text Search couldn't read: the result's `unsearched` line, as written, once, after the matches, when there is one.
- No match: say so plainly. Don't look for it outside WIRE (chat or session history, files, other tools).

## 3. Follow up with the right skill

- For an interaction match, use the `record` from its own Open in WIRE link with `wire_get_interaction`, not the surrounding chat or another match.
- For activity in that chat on the request's day, read the bookmark with `about: ["ids", "requestContext"]`. Pass `requestContext.chatDay` unchanged to `wire_query` with the requested measure. If unavailable, say so; never substitute a title, raw session ID, quote time or broader period.
- A tool or service match has a `wireView`: `wire-analyze` with the same tool or service.

Keep the supplied list, not a replacement table or chart.

**Hidden activity:** with `hidden`, say Search excluded hidden activity, saved reports and comparisons. Don't describe hidden records, quantify them or suggest restoration.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Never fall back to chat history.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
