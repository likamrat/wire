---
name: wire-findings-deck
description: WIRE findings deck. Load, instead of any general presentation, PowerPoint or slides skill, whenever the user asks for a deck, slides, a presentation or a PowerPoint of their Work IQ findings or WIRE activity, for any period and in a light or dark theme. Saves an HTML deck they can present or share. Not for a WIRE report draft (wire-reports) or an answer in the chat (wire-analyze).
---

# WIRE findings deck

This skill owns every request for a deck, slides, a presentation or a PowerPoint of the user's Work IQ findings: never load a general presentation, PowerPoint or connector skill for it, and never ask the user to connect an Office account. When they asked for PowerPoint or a .pptx, say in one plain line before the answer that WIRE makes an HTML deck that opens in a browser, then save it.

One tool, `wire_save_findings_deck`, builds the deck from WIRE's own evidence and saves it as one HTML file in the user's Documents\WIRE decks folder. You don't write slides, figures, charts or HTML: WIRE counts and draws everything, and the layout is fixed, so the same period and theme always give the same file.

**Your reply is the answer.** Send the user no message before your first WIRE call or between calls. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence: where the deck was saved.

## The period

Pass the period the user named, as they named it. Without one, the last 30 days.

| The user says | Pass |
|---|---|
| "the last N days" | `days` |
| "this week", "this month", "this year" | `from` the period's first day (weeks start on Monday) and `to` today |
| a named month, quarter or year, or two dates | `from` and `to` |
| "since" a date | `from` only (runs to today) |
| "until" or "up to" a date | `to` only (the 30 days ending on it) |

Calendar words are read on the user's local calendar, as the `answer-patterns` reference (`wire_reference`) describes; a date without a year is its most recent occurrence up to today. Work the dates out silently: call the tool with no message before it, and never put your working (today's date, the year you assumed, how you counted) in any message. Only when a phrase has two readings (such as "last week") does the reply name the one you chose, in a few words. Never shorten, widen or swap the period: a period with no recorded activity saves no deck, and the result says so.

## The theme

`theme` is `light` unless the user asks for dark. For both, call the tool twice.

## What the deck holds

Each slide states a finding as its title; a slide with nothing to show is left out.

1. **Cover:** the period.
2. **At a glance:** the success rate against the same number of days just before, the share of interactions with a problem, and how often the user wrote again after one.
3. **The good:** services with many calls that rarely failed, with their typical call time.
4. **The bad:** every kind of failure, its calls, and each recorded code, status or message with where it happened. Many kinds continue on a second slide.
5. **When it went wrong:** failed calls per day, week or month (by the period's length), and what failed in the few periods most failures fell in, when they hold at least half of them.
6. **The ugly:** the services that failed most, the problems behind each, and the problems no retry recovered from (their own slide when there are many).

The deck has no prompt text, chat names, models or request IDs, so it can be shared.

## Steps

1. Call `wire_save_findings_deck` once per theme asked for. Copilot asks the user to allow writing the file; that's their consent, so don't ask again with `ask_user`. Don't ask about design or slides.
2. Post the result's `answerBlock` as written: the full path, what the slides say and that nothing was saved in WIRE, plus its `hidden` line when present. Nothing else: no figures, caveats, tips or chart of your own.
3. When `saved` is false, post its `answerBlock` as written: the reason and the periods to try instead.

The slides are fixed: they hold WIRE's findings, not recommendations, and always cover every tool and service.

- **One service, tool or operation** ("Teams only", "just workiq-ask"): don't save a deck. Answer that part in the same reply instead: call `wire_query` for the same period with the matching filter (`workloads`, `tools` or `endpoints`) and load `wire-analyze` and `wire-visualize` with this skill, then give WIRE's figures and chart for it. After them, say in one line that the deck can't be filtered and always covers every service, and that you can save the full deck if they want it.
- **Recommendations, insights or other figures:** save the deck, and say in one line before the answer that its slides hold WIRE's findings, not recommendations.

Open the file or the WIRE panel only when the user asks.
