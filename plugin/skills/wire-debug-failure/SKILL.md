---
name: wire-debug-failure
description: Use this skill first, before wire_current_view or any other wire_ tool, when the user asks to analyze, explain or look into an issue, problem or error they see on the canvas, in the WIRE panel or on a card, such as "analyze the issue I'm seeing on the canvas" or "what's wrong here", even without saying "WIRE" or "failed". Also for any failed, slow, timed-out, refused, denied, missing or partial Work IQ or Copilot tool call, request or chat, why it happened and how to fix it.
---

# Investigate a Work IQ problem

WIRE is a static reader of recorded activity. It counts and quotes what was recorded; it doesn't reason about why. You do. Start from WIRE's facts, then go further than WIRE can.

## 1. Find what the user is looking at

- "This", "here", "on the canvas", "on the card", with nothing named: call `wire_current_view` first. If it names a request page, read that interaction.
- A request from WIRE's **Ask the WIRE agent** control ("Analyze all N problems on this WIRE card: …") lists every problem call on that card, each as Call #n · tool · toolCallId, with the card's record reference. Read that interaction once with `wire_get_interaction` and answer **all** the listed calls together: what they share, what differs, and which matter most. Don't stop at the first one. The interaction is already open beside the chat.
- A named interaction (an `interactionId`, or a `/request?record=…` link): `wire_get_interaction`.
- If WIRE can't say which page is open, ask for the card's date and time, then find it with `wire_find_failures`. Don't ask for a link. Don't guess between candidates; show the top few and ask.
- Nothing specific ("what's been failing?"): `wire_find_failures` for the period meant (default: the last 7 days) and start from its `groups`.

## 2. Start from WIRE's facts

Read [wire-facts.md](references/wire-facts.md). For a request with failed calls, WIRE has already counted:

- how many of the request's tool calls completed;
- each failed operation's recorded reason: message (verbatim), code, HTTP status, MCP error;
- how the same tool did in this request;
- how often the same kind of failure recurs across all the calls WIRE kept, with dates;
- where the evidence stops.

These are the same facts the user sees on the card and in the calls reader. Restate them first, in the same numbers. **Never contradict a recorded fact silently.** If your own reading differs (another period, another grouping, newer data), say what you counted and why it differs.

## 3. Then investigate freely

WIRE's facts are a starting point, not a boundary. Don't stop at what the card says, and don't let it decide your conclusion. Use every WIRE tool and your own reasoning:

- **Compare like with like** with `wire_compare_call`. If the same operation usually succeeds, the operation works and the difference is the item, access, input, size or timing.
- **Look for patterns**: clustering in time (`wire_find_failures` with a narrow `from`/`to`, or `wire-trends` with the `problems` measure), several tools failing together, the same request retried, failures growing.
- **Read the request** when the cause may be in its wording or scope (`wire_get_prompt_text`; say why first). Compare the arguments of failed and successful calls of the same tool: date ranges, item counts, capabilities requested.
- **Check what happened next** in the chat if you can see it: did a retry, a narrower request or another tool get the answer?
- Use [failure-reasons.md](references/failure-reasons.md) for what each recorded reason usually means.

## 4. Answer

1. **What WIRE recorded**: the counted facts, in plain words, with the call numbers, the tool and when. Give times as WIRE's `recorded` and `started` labels, in WIRE's time zone (the card's clock), never converted to UTC.
2. **What it likely means**: your interpretation, clearly labelled ("Likely…", "My read…"), with the evidence behind it. Give alternatives when the evidence fits more than one.
3. **What to do next**: one to three concrete steps, tied to the evidence.
4. **What the evidence can't tell**: for example, WIRE records the Work IQ call, not the Microsoft Graph traffic behind it. "WIRE doesn't record why" is a valid finding; then say what would.

If you found something countable that WIRE didn't show, such as a time cluster, a shared argument or a recovery later in the chat, say so plainly. It helps improve WIRE.

## Evidence and prompt text

Each call has an `evidenceUrl`. Its `/request?record=…` part is the `view` for the WIRE canvas. Present with the `wire-visualize` skill. Count and share figures: percentage first, then the count in parentheses.

Prompt text is the user's own words. Use `wire_get_prompt_text` only when the problem depends on the request wording, after saying why.
