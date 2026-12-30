---
name: wire-interaction
description: WIRE Interaction. Load first, before any wire_ tool, for facts about one recorded request, card or interaction, even when a failure only identifies it. Covers what it did, Work IQ tools and services, timing, tokens, paging and repeated fetches, including open or clicked WIRE panel cards. Also for general reviews of problem-free cards, including Ask the WIRE agent without listed calls. Use wire-diagnostic for failure details, diagnosis, general problem reviews or Ask messages listing problems.
---

# WIRE Interaction

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

Answer about one recorded request. A failure can identify it without being the question.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Find the interaction

- **Ask the WIRE agent** requests a general review. Read its `interactionId` once with `wire_get_interaction`. Use `wire-diagnostic` for all listed problems together. With none listed, describe the interaction. Don't reopen the canvas.
- "This card", "this", "on the canvas" with nothing named: use `wire_current_view` first. Take the focused card or the single problem card it identifies. If it offers choices, ask with `ask_user` before reading. Pass the selected `record` to `wire_get_interaction`.
- A request by its time ("my 9 AM request"), whatever the panel shows: `wire_get_interaction` with `at`. One match is the request. If it gives choices, ask with `ask_user`, then use its `next`.

Use `wire-diagnostic` for failure details, diagnosis or general problem reviews. Stay here if a failure only identifies the request. Pass only requested `about` topics. Give the fact, matching evidence and link, not a diagnosis. Keep `failureContext` whole once. Follow-ups keep the subject unless the user changes it.

## 2. Answer from that one read

For field meanings see `reading-an-interaction` (`wire_reference`).

- Use `about: ["ids", "requestContext"]` for either purpose:
  - Activity in that chat on the request's day: pass `requestContext.chatDay` unchanged to `wire_query` or say the scope is unavailable. Don't post identifiers for this lookup or filter by Copilot session ID.
  - Support note requesting sender, time and IDs: give the recorded sender and prompt time first, then the IDs exactly as labeled, once. The Copilot session ID identifies the recorded chat, not necessarily this one. Keep gaps specific to the call and ID type. An unlinked model request differs from a missing Work IQ request ID. Neither rules out other IDs.
- For an overview, say which tools and services ran, in what order, how many calls completed and how long they took.
- Include `tokens` in `about` for a token breakdown even if a call failed. Give `tokenLines` with groups intact and the card link. Never fill gaps from prompt text or Trends. For the preceding request, pass `previousOf` with the same `about` and use only that card's figures.
- Keep WIRE's time labels (`recorded`, `started`) and time zone. Each duration belongs to its call. Use only `responseTiming` for prompt to final response.
- For a failed call's position in a request, use `timing` and `failure` on the matching card. Keep the prompt-relative start and end in `opening` with the evidence in `failureContext`. The card's short time label doesn't show the precision of the source timestamp. Never infer a failure instant or a missing boundary.
- Keep each `returnedEntries` result under its parent call, including in an overview or explanation. A single entry's status is still not the call's status. Use `callLines` when provided. A completed call can contain errors and a failed call can contain successful entries.
- For an ending, distinguish the overall run from failed calls, chat errors, warnings and unfinished agents. Keep all four checks, including missing or partial records. For a chat-error follow-up, answer that question first using only the errors linked to this request and their own codes and IDs.
- Identify a model or effort reading by the card time and link. An experiment signal alone confirms neither participation nor assignment, for the request or the person. No positive signal doesn't rule an experiment out. WIRE has no experiment name or variant to look up.
- Give chat text size (`returnedTextBytes`) separately from a saved result's `copilotFacts.originalBytes` when known. Neither measures tokens.
- Preserve any supplied `request` line once as given (excerpt, author, model, chat and time). Describe the request from its calls. Only if asked what the user wrote, say why first and use `wire_get_prompt_text` with permission.

## 3. Context, only when asked

If the user asks whether something was typical ("was that slow?"), make **one** `wire_query` for the same tool over a stated period and compare. Otherwise stop at the interaction.

Present with `wire-visualize`. A short table of calls is usually enough; the interaction's `evidenceUrl` is its WIRE view.

**Hidden activity:** when a result carries `hidden`, its counts cover visible activity only. Say so, without saying how much or when, and never suggest restoring it. `interaction_hidden` means the user hid that card: say only that it's hidden, and don't look for it another way.
