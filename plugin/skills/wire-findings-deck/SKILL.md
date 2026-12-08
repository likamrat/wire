---
name: wire-findings-deck
description: WIRE findings deck. Load when the user asks for a deck, slides, a presentation or a shiproom-style summary of their Work IQ findings or WIRE activity, saved as an HTML file they can present or share. Not for a WIRE report draft (wire-reports) or an answer in the chat (wire-analyze).
---

# WIRE findings deck

One tool, `wire_save_findings_deck`, builds the deck from WIRE's own evidence and saves it as one HTML file in the user's Documents\WIRE decks folder. You don't write slides, figures or HTML: WIRE counts and draws everything, so every number on a slide is one WIRE's tools return.

**Your reply is the answer.** Send the user no message before your first WIRE call or between calls. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence: where the deck was saved.

## What the deck holds

The design is fixed (WIRE's report style, light, 16:9). Each slide states a finding as its title, and a slide with nothing to show is left out rather than padded:

1. **Cover:** the period, time zone and how many Work IQ tool calls and interactions it covers.
2. **At a glance:** the success rate against the same number of days just before, the share of interactions with a problem, and how often the user wrote again after one.
3. **The good:** services with 10 or more calls that succeeded at least 90% of the time, with their typical call time.
4. **The bad:** every kind of failure, its calls, the tools it hit and the error WIRE recorded.
5. **When it went wrong:** failed calls per day, and what failed on the days most failures fell on (only when a few days hold at least half of them).
6. **The ugly:** services with 5 or more calls that succeeded less than 80% of the time, the problems behind each, and the problems no later call recovered from.

It has no prompt text, chat names, models or request IDs, so it can be shared. There's no next-steps or methodology slide.

## Steps

1. **Period:** the user's dates as `from`/`to`, or their "last N days" as `days`; without one, the last 30 days. Don't ask about design, slides or format.
2. **Save:** call `wire_save_findings_deck` once. Copilot asks the user to allow writing the file; that's their consent, so don't ask again with `ask_user`.
3. **Reply:** post the result's `answerBlock` as written: the full path, what the slides say, and that nothing was saved in WIRE. Add the result's `unreadChats` line once after it when present, and say the deck covers visible activity only when the result has `hidden`. Nothing else: no figures of your own and no chart.
4. **Nothing saved:** when `saved` is false, give its `reason` as written.

When the user wants different slides or other figures, say the deck's slides are fixed and offer that question as a WIRE answer in the chat instead (for example "Which Work IQ tools failed most last month?"). Never open the file or the WIRE panel unless the user asks.
