---
name: wire-interaction
description: WIRE Interaction. Load first, before any other wire_ tool, when the user asks about one recorded request, card or interaction that has no problem, such as what it did, which Work IQ tools and services it used, how long its calls took or its tokens, or whether its calls paged through results or fetched the same thing again ("analyze this card", "what did this card do", "tell me about my 9 AM request"), including a card open or clicked in the WIRE panel. A message from WIRE's Ask the WIRE agent control that lists no failed calls ("Analyze this WIRE card") belongs here. For a card with failed calls, use wire-diagnostic.
---

# WIRE Interaction

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

One recorded interaction, end to end, as WIRE's reader shows it: the request, its Work IQ calls, their outcomes and timing.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Find the interaction

- A message from **Ask the WIRE agent** with an `interactionId` and a `WIRE view: /request?record=…`: read it with `wire_get_interaction` (`interactionId`). It's already open beside the chat; don't open the canvas again.
- "This card", "this", "on the canvas", with nothing named: `wire_current_view`, then `wire_get_interaction` (`record`) for the card it names.
- A date and time ("my 9 AM request"): `wire_current_view` if the panel is open; otherwise ask for a word from the request and use `wire-search`. Don't scan whole periods to find it.

Switch to `wire-diagnostic` for a diagnosis or a general review of a request with failures. For a specific fact, give only the matching evidence and link, even when another call failed. Follow-ups keep the subject unless the user changes it.

## 2. Answer from that one read

`wire_get_interaction` reads one card. See the `reading-an-interaction` reference (`wire_reference`).

- To check activity in the same chat on the request's day, use `about: ["ids", "requestContext"]`. This is a lookup, not a request to post identifiers. Use the returned `requestContext.chatDay` in `wire_query` or say that scope is unavailable. The Copilot session ID is for support, not an Analyze filter.
- For a support note requesting sender, time and identifiers, use `ids` and `requestContext`. Give the recorded sender and prompt time first, then the labeled IDs once. The session identifies the chat containing the recorded request, not necessarily the current conversation. Keep missing IDs specific to their type and call. An unlinked model request is different from a missing Work IQ request ID. Neither means WIRE has no other identifiers.
- For an overview, say which tools and services ran, in what order, how many calls completed and how long they took.
- For a prompt's token breakdown, include `tokens` in `about`, even on a card with failures. Give `tokenLines` and the card link. Keep tool results grouped as shown. When asked about the preceding request, pass `previousOf` and the same `about`, using only the new card's figures. Don't read prompt text or use Trends to fill a gap.
- Use WIRE's labels for times (`recorded`, `started`) in WIRE's time zone.
- For elapsed time from prompt to final response, use only `responseTiming`. A call's duration measures that call alone.
- For a failed call's position in a request, use `timing` and `failure` on the matching card. Keep the prompt-relative start and end in `opening` with the evidence in `failureContext`. The card's short time label doesn't show the precision of the source timestamp. Never infer a failure instant or a missing boundary.
- Keep each `returnedEntries` result under its parent call, including in an overview or explanation. A single entry's status is still not the call's status. Use `callLines` when provided. A completed call can contain errors and a failed call can contain successful entries.
- For an ending, distinguish the overall run from failed calls, chat errors, warnings and unfinished agents. Keep all four checks, including missing or partial records. For a chat-error follow-up, answer that question first using only the errors linked to this request and their own codes and IDs.
- Identify a model or effort reading by the card time and link. An experiment signal alone confirms neither participation nor assignment, for the request or the person. No positive signal doesn't rule an experiment out. WIRE has no experiment name or variant to look up.
- `returnedTextBytes` is the text in chat. When Copilot sent the full result to a file, give `copilotFacts.originalBytes` separately if known. Neither figure is a token count.
- Name the request with its `request` line, as given (a short prompt excerpt, who wrote it, the model, the chat and when). Don't read the full prompt text to describe a request; the calls show what it did. Read it with `wire_get_prompt_text` only when the user asks what they wrote, and say why first.

## 3. Context, only when asked

If the user asks whether something was typical ("was that slow?"), make **one** `wire_query` for the same tool over a stated period and compare. Otherwise stop at the interaction.

Present with `wire-visualize`. A short table of calls is usually enough; the interaction's `evidenceUrl` is its WIRE view.

**Hidden activity:** when a result carries `hidden`, its counts cover visible activity only. Say so, without saying how much or when, and never suggest restoring it. `interaction_hidden` means the user hid that card: say only that it's hidden, and don't look for it another way.
