---
name: wire-interaction
description: WIRE Interaction. Load first, before any other wire_ tool, when the user asks about one recorded request, card or interaction that has no problem, such as what it did, which Work IQ tools and services it used, how long its calls took or its tokens ("analyze this card", "what did this card do", "tell me about my 9 AM request"), including a card open or clicked in the WIRE panel. A message from WIRE's Ask the WIRE agent control that lists no failed calls ("Analyze this WIRE card") belongs here. For a card with failed calls, use wire-diagnostic.
---

# WIRE Interaction

One recorded interaction, end to end, as WIRE's reader shows it: the request, its Work IQ calls, their outcomes and timing.

## 1. Find the interaction

- A message from **Ask the WIRE agent** with an `interactionId` and a `WIRE view: /request?record=…`: read it with `wire_get_interaction` (`interactionId`). It's already open beside the chat; don't open the canvas again.
- "This card", "this", "on the canvas", with nothing named: `wire_current_view`, then `wire_get_interaction` (`record`) for the card it names.
- A date and time ("my 9 AM request"): `wire_current_view` if the panel is open; otherwise ask for a word from the request and use `wire-search`. Don't scan whole periods to find it.

If the interaction has failed calls (`failureFacts` isn't `null`), switch to `wire-diagnostic`.

## 2. Answer from that one read

`wire_get_interaction` already returns everything the reader shows: `recorded`, every call with its tool, service, operation, outcome, `started` time and duration, and whether prompt text exists. See [reading-an-interaction.md](references/reading-an-interaction.md).

- Say what the interaction did: which tools and services, in what order, how many calls completed, how long they took.
- Use WIRE's labels for times (`recorded`, `started`) in WIRE's time zone.
- Don't read prompt text to describe a request; the calls show what it did. Read it with `wire_get_prompt_text` only when the user asks what they wrote, and say why first.

## 3. Context, only when asked

If the user asks whether something was typical ("was that slow?"), make **one** `wire_query` for the same tool over a stated period and compare. Otherwise stop at the interaction.

Present with `wire-visualize`. A short table of calls is usually enough; the interaction's `evidenceUrl` is its WIRE view.

**Hidden activity:** when a result carries `hidden`, its counts cover visible activity only. Say so, without saying how much or when, and never suggest restoring it. `interaction_hidden` means the user hid that card: say only that it's hidden, and don't look for it another way.

**Every answer** (details in [answer-patterns.md](../wire-visualize/references/answer-patterns.md)):
- Before querying: if the user's words have readings that give different WIRE answers ("errors", "last week", "slow", "usage"; see the reference) and nothing in the conversation settles it, ask once with `ask_user`, each reading as a prompt.
- Open with the result's `reading.interpretation` in one line.
- End with its `reading.alternatives` and `suggestions` as prompts the user can paste, and only those.
- `responseType: clarification`: ask once with `ask_user`, offering exactly its `options`. `rejection`: say what WIRE can do instead, without calling it an error, and stop there: never rebuild the refused answer from other WIRE results.
