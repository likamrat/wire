---
name: wire-findings-deck
description: WIRE findings deck. Load, instead of any general presentation, PowerPoint or slides skill, whenever the user asks for a deck, slides, a presentation or a PowerPoint of their Work IQ findings or WIRE activity, for any period and in a light or dark theme. Saves an HTML deck they can present or share. Not for a WIRE report draft (wire-reports) or an answer in the chat (wire-analyze).
---

# WIRE findings deck

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

This skill owns every request for a deck, slides, a presentation or a PowerPoint of the user's Work IQ findings: never load a general presentation, PowerPoint or connector skill for it, and never ask the user to connect an Office account. When they asked for PowerPoint or a .pptx, say in one plain line before the answer that WIRE makes an HTML deck that opens in a browser, then save it.

One tool, `wire_save_findings_deck`, builds the deck from WIRE's own evidence and saves it as one HTML file in the user's Documents\WIRE decks folder. You don't write slides, figures, charts or HTML: WIRE counts and draws everything, and the layout is fixed, so the same period and theme always give the same file.

**Your reply is the answer.** Send the user no message before your first WIRE call or between calls. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence: the deck's period and the full path it was saved to, as the reply gives them (never the slide count or a finding the reply doesn't state). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply.

## The period

Pass the period the user named, as they named it, and let WIRE work out the dates. Without one, the last 30 days.

| The user says | Pass |
|---|---|
| this or last week, month, quarter or year | `period`, the words as said (for example `"last month"`) |
| "the last N days", "the past year" | `days` (365 for a year) |
| a named month or two dates | `from` and `to` |
| "since" a date | `from` only (runs to today) |
| "until" or "up to" a date | `to` only (the 30 days ending on it) |

A date without a year is its most recent occurrence up to today. Your first output is the tool call itself: no message before it, and no working (today's date, the year, how you counted) in any message. "Last week" has two readings (the previous calendar week, or the last 7 days); pass `period: "last week"` and say in a few words that it's the previous calendar week. Never shorten, widen or swap the period: a period with no recorded activity saves no deck, and the result says so.
## The theme

`theme` is `light` unless the user asks for dark. For multiple copies, save each requested theme once and open its own returned `canvasInput` before moving to the next. Give every saved path in one reply. Don't repeat a save to open a file.

## What the deck holds

Each slide states a finding as its title; a slide with nothing to show is left out.

1. **Cover:** the period.
2. **At a glance:** the success rate against the same number of days just before, the share of interactions with a problem, and how often the user wrote again after one.
3. **The good:** services with many calls that rarely failed, with their typical call time.
4. **The bad:** every kind of failure, its calls, and each recorded code, HTTP status or MCP error with the error message WIRE recorded, in full, and where it happened. Many kinds, or long messages, continue on the next slide; the other slides name an error by its code or status and point here for its full message.
5. **When it went wrong:** failed calls per day, week or month (by the period's length), and what failed in the few periods most failures fell in, when they hold at least half of them. When the period runs to today, today's bar is drawn open and marked as not over yet.
6. **The ugly:** the services that failed most, the problems behind each, and the problems no later call completed for, each saying whether its tool and operation were called again (their own slide when there are many). The deck never says a call was retried: WIRE records later calls, not why they were made.
7. **What you can do** (only with `nextSteps`): WIRE's own step for each kind of failure, once per step, most failed calls first, each with its share of the failed calls, the kinds it covers and its calls with no later completed call (never called again, or called again with none completed, as WIRE recorded it). No step of your own is added.

The deck has no prompt text, chat names, models or request IDs, so it can be shared.

## Steps

1. Call `wire_save_findings_deck` once per theme asked for, with `nextSteps: true` when the user asked for recommendations, insights, next steps or what to do. Copilot asks the user to allow writing the file; that's their consent, so don't ask again with `ask_user`. Don't ask about design or slides.
2. When `open_canvas` is one of your tools (the Copilot app), open the saved deck beside the chat before you reply: `open_canvas` with canvasId `wire`, instanceId `wire-deck` and the result's `canvasInput`, with no text in that response. Without `open_canvas` (the Copilot CLI), skip this: the saved path is the answer.
3. Post the result's `answerBlock` as written, as the start of your reply: it already says the deck was saved, for which period and theme, the full path, what the slides say and that nothing was saved in WIRE. Add its `hidden` line when present, and nothing else: no line of your own before it ("I saved…", "I opened…", the period again), and no figures, caveats, tips or chart. The save is confirmed once.
4. When `saved` is false, post its `answerBlock` as written: the reason and the periods to try instead.

The slides are fixed and always cover every tool and service; the What you can do slide is added only with `nextSteps`.

- **One service, tool or operation** ("Teams only", "just workiq-ask"): don't save a deck. Call `wire_query` for the same period with the matching filter (`workloads`, `tools` or `endpoints`), loading `wire-analyze` and `wire-visualize` with this skill. Your reply's first line says no deck was saved, before anything else: "No deck saved: a findings deck always covers every Work IQ service, so it can't be limited to <what they named>." Then WIRE's answer for that filter, whole, with its chart, and nothing more: don't offer or save a deck of every service, a broader file than they asked for. A full deck is saved only when they ask for one in a later message of their own.
- **Recommendations, insights or what to do:** save the deck with `nextSteps: true`; its What you can do slide holds WIRE's own steps, so add no line saying the deck has no recommendations. Only when the result's `nextSteps` is false (no call failed, so there's no step to give) does its `answerBlock` say so; post it as written.
- **Other figures** the deck doesn't hold: save the deck, and say in one line before the answer which of them it doesn't show.

Open the file only when the user asks; the WIRE panel only for a deck just saved (step 2) or when the user asks.
