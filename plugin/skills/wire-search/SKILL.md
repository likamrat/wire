---
name: wire-search
description: WIRE Search. Load first, before any other wire_ tool and before searching chat or session history, when the user asks where they've seen, got or had a quoted word, phrase, error message or name ("where have I seen "…"?", "find "…"", "which requests mentioned …"), even without saying WIRE or Work IQ. WIRE's Search covers their recorded Work IQ requests, replies, error messages, tools, services, reports and WIRE settings. Also to find a request by words they remember from it.
---

# WIRE Search

WIRE's own Search: literal, case-insensitive text on this computer. No AI, no synonyms, no "related" results. See the `search-rules` reference (`wire_reference`).

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Search for the user's words

- Search for the exact words the user gave, not a paraphrase. For something conceptual ("anything about budgets"), say Search is literal and ask which words to look for.
- Matches can quote the user's own text, so Copilot asks permission, and its prompt shows the words searched: call `wire_search` without a message of your own first.
- One search per wording. If a likely typo gave no match, offer the corrected spelling rather than trying variants unasked.

## 2. Read the result

- Group matches under their `category` names with counts, such as "Recorded actions (3)", even when there's only one category; follow the result's `present`. Quote each match's `quote` as given, whole: it already ends on a whole word, with "…" where WIRE's text was cut; never cut it shorter.
- Reply with the answer itself: the result's `found` line, as written, then the matches as the result's `present` lists them, each with its time and link. No line about searching first.
- Text Search couldn't read: the result's `unsearched` line, as written, once, after the matches, when there is one.
- No match: say so plainly. Don't look for it outside WIRE (chat or session history, files, other tools).

## 3. Follow up with the right skill

- An interaction match has an `interactionId`: `wire-interaction`, or `wire-diagnostic` if it failed.
- A tool or service match has a `wireView`: `wire-analyze` with the same tool or service.

A table of category, title and link is usually enough; skip charts for search results.

**Hidden activity:** when a result carries `hidden`, hidden activity, saved reports and comparisons weren't searched. Say so, without saying what or how much, and never suggest restoring it.
