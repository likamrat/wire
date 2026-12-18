---
name: wire-search
description: WIRE Search answers "where have I seen <text>?" for the user's recorded Work IQ activity, where that text is kept; Copilot's chat or session history isn't. Load it first, as the first step, before any other wire_ tool and before searching chat or session history (session_store_sql), files or Microsoft 365, when the user asks where they've seen, got or had a quoted word, phrase, error message or name ("where have I seen "…"?", "find "…"", "which requests mentioned …"), even without saying WIRE or Work IQ, and send no message before WIRE's answer (no note on what you'll search, where you'll look or what another search found). WIRE's Search covers their recorded Work IQ requests, replies, error messages, tools, services, reports and WIRE settings. Also to find a request by words they remember from it. Not for where a setting, feature or file is in Windows or another app ("where did I see the setting to change…"), since that isn't text in their Work IQ activity, so answer it without WIRE.
---

# WIRE Search

Report matches as matches, not actions. Never rank dates or chats from a partial list. If something couldn't be searched, qualify a negative result in both the answer and closing. Keep any truncation marks in quoted text.

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

A question about where a setting or feature is in Windows or another app isn't about Work IQ activity: don't search. Answer it directly in a line or two, with no line about WIRE or its Search.

WIRE's own Search: literal, case-insensitive text on this computer. No AI, no synonyms, no "related" results. See the `search-rules` reference (`wire_reference`).

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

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

A table of category, title and link is usually enough; skip charts for search results.

**Hidden activity:** when a result carries `hidden`, hidden activity, saved reports and comparisons weren't searched. Say so, without saying what or how much, and never suggest restoring it.
