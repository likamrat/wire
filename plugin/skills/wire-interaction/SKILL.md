---
name: wire-interaction
description: WIRE Interaction. Load first for one recorded request or card, including a card open or clicked in the WIRE panel, or Ask the WIRE agent with no problems listed. Covers tools, services, timing, paging, repeated fetches, identifiers and tokens, even when another call failed. For a diagnosis or general review of a card with problems use wire-diagnostic.
---

# WIRE Interaction

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

Include every requested topic in `about` on the first read. Load `wire-visualize` alongside this skill for numbers. One card usually needs only a short table and its `evidenceUrl`.

## 1. Find the interaction

- A message from **Ask the WIRE agent** with an `interactionId` and a `WIRE view: /request?record=…`: read it with `wire_get_interaction` (`interactionId`). It's already open beside the chat; don't open the canvas again.
- "This card", "this", "on the canvas", with nothing named: `wire_current_view` first. Follow its `note` for the focused or sole problem card. If it offers choices, use `ask_user` once with exactly those options (recorded time, problems and tools). Don't request a click or link. Read the chosen `record` with `wire_get_interaction`.
- A date and time ("my 9 AM request"): `wire_current_view` if the panel is open; otherwise ask for a word from the request and use `wire-search`. Don't scan whole periods to find it.

Switch to `wire-diagnostic` for a diagnosis or a general review of a request with failures. For a specific fact, give only the matching evidence and link, even when another call failed. Follow-ups keep the subject unless the user changes it.

## 2. Answer from that one read

`wire_get_interaction` reads one card. See the `reading-an-interaction` reference (`wire_reference`).

- To check activity in the same chat on the request's day, use `about: ["ids", "requestContext"]`. This is a lookup, not a request to post identifiers. Use the returned `requestContext.chatDay` in `wire_query` or say that scope is unavailable. The Copilot session ID is for support, not an Analyze filter.
- For a support note requesting sender, time and identifiers, use `ids` and `requestContext`. Give the recorded sender and prompt time first, then the labeled IDs once. The session identifies the chat containing the recorded request, not necessarily the current conversation. Keep missing IDs specific to their type and call. An unlinked model request is different from a missing Work IQ request ID. Neither means WIRE has no other identifiers.
- For an overview, say which tools and services ran, in what order, how many calls completed and how long they took.
- For a prompt's token breakdown, include `tokens` in `about`, even on a card with failures. Give `tokenLines` and the card link. Keep tool results grouped as shown. When asked about the preceding request, pass `previousOf` and the same `about`, using only the new card's figures. Don't read prompt text or use Trends to fill a gap.
- Use WIRE's labels for times (`recorded`, `started`) in WIRE's time zone. Quote a recorded version without judging its validity.
- For elapsed time from prompt to final response, use only `responseTiming`. A call's duration measures that call alone.
- For a failed call's position in a request, use `timing` and `failure` on the matching card. Keep the prompt-relative start and end in `opening` with the evidence in `failureContext`. The card's short time label doesn't show the precision of the source timestamp. Never infer a failure instant or a missing boundary.
- Keep each `returnedEntries` result under its parent call, including in an overview or explanation. A single entry's status is still not the call's status. Use `callLines` when provided. A completed call can contain errors and a failed call can contain successful entries.
- For an ending, distinguish the overall run from failed calls, chat errors, warnings and unfinished agents. Keep all four checks, including missing or partial records. For a chat-error follow-up, answer that question first using only the errors linked to this request and their own codes and IDs.
- Identify a model or effort reading by the card time and link. An experiment signal alone confirms neither participation nor assignment, for the request or the person. No positive signal doesn't rule an experiment out. WIRE has no experiment name or variant to look up.
- `returnedTextBytes` is the text in chat. When Copilot sent the full result to a file, give `copilotFacts.originalBytes` separately if known. Neither figure is a token count.
- Name the request with its `request` line, as given (a short prompt excerpt, who wrote it, the model, the chat and when). Don't read the full prompt text to describe a request; the calls show what it did. Read it with `wire_get_prompt_text` only when the user asks what they wrote, and say why first.

## 3. Context, only when asked

For one call against its peers, switch to `wire-diagnostic`. For typical duration of the tool over a stated period, use one `wire_query` for that tool. Otherwise stop at the interaction.

**Hidden activity:** when a result carries `hidden`, its counts cover visible activity only. Say so, without saying how much or when, and never suggest restoring it. `interaction_hidden` means the user hid that card: say only that it's hidden, and don't look for it another way.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Don't look up the card elsewhere.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
