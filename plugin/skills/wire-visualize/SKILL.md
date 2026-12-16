---
name: wire-visualize
description: WIRE Visualize. Load it in the same step as any other WIRE skill whose answer has numbers, counts, rates or a chart (analyze, trends, compare, failures, reports, eval cases). It explains how to present the figures and chart every measured breakdown. Also when the user asks to see, show, chart or plot Work IQ activity, trends, failures or comparisons.
---

# WIRE Visualize

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

How every WIRE answer is presented, whichever skill found the numbers. It adds no WIRE reads of its own.

Present measured results in this order (wording in the `answer-patterns` reference (`wire_reference`)). When a result hands you a ready answer, your reply is that answer, whole and as written, every line, figure, link and recorded text, the note on chats not fully read with its counts, and the next prompts, whichever agent you are.

1. **Finding and scope together:** answer the current question on the first line with the dates, time zone and any other reading. Use the supplied opening once, without a separate scope line.
2. **Highlights:** 2–4 bullets with WIRE's numbers, the period and the time zone. A comparison word ("most", "fewest", "best", "led", "largest") only restates a WIRE figure of the same measure for every group compared, true of all of them; otherwise leave the sentence out. One kind of problem's share is never a group's total.
3. **A chart** for measured results, as specified below.
4. **Explanation and evidence links:** a limit only when it changes how the answer reads or what to do. A result's instructions to you (`present`, `chart`, `answer`, how groups may overlap) and its group descriptions aren't part of the answer: describe a group only when it's a fallback such as Unknown or the user asks what it means.
5. **Next:** the result's `nextBlock` as written, with no lead-in of your own.
6. **Update note:** the result's `updateNote`, when it has one, whole and as written with its command block, at the end, once in the conversation. When the user's next message asks to update or is a short yes to the note's offer, call `wire_update` and follow its `next` when it has one (it asks them before anything changes); otherwise reply with its `answer`, whole and as written, with its command block, and nothing of your own. A no, an unclear reply or a request for the steps is never a yes: give the note's steps, with no `wire_update` call.

## Chart measured results

Every answer built on WIRE's counts (activity, failures across a period, trends, comparisons) includes one chart. Bullets alone, a link or the WIRE canvas alone is not an answer. The only exceptions: the answer is a single number or a single category (a chart would be one bar), the result is empty, or it's about one interaction or a search result; then the answer says nothing about a chart, never why one isn't drawn. Each caveat (that WIRE didn't record why, that counts may be low) is said once.

- **A result with `chartBlock` (or `shareBlock` for a share of the whole):** paste it as written; it already follows every rule below. Otherwise, **a result with `chart`:** draw that chart exactly as it says.
- **Source coverage:** always include the supplied breakdown chart. A dated limitation is not a measured result. If WIRE can't establish membership or explicitly reports no visible calls, keep that finding and any unread-chat warning without a chart. Missing membership is not zero.
- **No `chart` for another measured breakdown:** pick one from the shape of the data with the `chart-recipes` reference (`wire_reference`).
- **Where to draw it:** in your reply message, the one with the answer, before you end the turn. Never only in a completion summary (`task_complete` in autopilot): that summary is exactly one sentence, the answer's takeaway (the result's `closingSentence` when it has one), with nothing after it, and doesn't replace the reply. In a chat that draws fenced `chart` blocks (the GitHub Copilot app), write one block in exactly the format in the `chart-format` reference (`wire_reference`): `data.values`, `semantic_types` and `chart_spec`. No other chart format (no Vega-Lite, no `type`/`series` objects). In a chat that can't (the Copilot CLI), write a Markdown table of the same rows, at most 8.
- **Claim only what you drew:** "the chart above", "I included a chart" or "with a donut" only when that block is in your reply. Check before you finish; if it's missing, draw it. Describe the chart actually drawn (bars are bars; a stacked bar adds its parts), only when that helps read it. These rules are how you build the answer, not part of it: never tell the user which ones you followed or what you avoided ("I didn't add tools together", "every series is kept").
- **The WIRE view is a link.** Draw the chart in the chat, then link the matching view (`wireUrl`). Open the WIRE panel (`open_canvas`, canvasId `wire`, input `{ "view": "<wireView>" }`) only when the user asks to open or see it in WIRE, once. The panel is never "the chart".

## Check every chart you build yourself

- **Time runs left to right, oldest first.** Sort rows by date ascending. Keep one position for every day or week in the period, empty ones at 0, so the timeline isn't squeezed.
- **Label time by the days it covers.** Use the `label` WIRE's tools give each bucket, unchanged. A week cut off by the period, or one that runs through today, says "(partial)" or "(so far)"; never label it by a Monday outside the period.
- **Counts, durations and rates start at zero and go up.** Never reverse an axis. Rates are percentages on 0–100 (semantic type `Percentage`). Only a Bump Chart's rank axis puts 1 at the top.
- **Rankings put the largest first**, then descending, with Other last.
- **Stack only parts of the same bar:** the outcomes of the same calls. Groups that can overlap (services, operations, models) go side by side, never stacked, and never in a donut.
- **A donut only for parts of one whole that can't overlap**, at most 6 slices. The smallest parts share one Other slice, last (only when it combines two or more; a single small part keeps its name), and the answer names the tools in it; when the result's `chart` lists the slices, use exactly those.
- **Series over time keep every member:** a split by tool, service or outcome shows every series the result gave, including one with 0 in every bucket, and the answer says which had none.
- **One unit per chart.** The subtitle names the unit (`countUnit`, such as "Work IQ tool calls" or "interactions"), the period and the time zone.
- **The title states the finding about what the chart draws** (a chart of days speaks about the days, not the tool behind them), percentage first (`66.7% (4 of 6) of failures were HTTP 404s on one day`) or without counts (`HTTP 404s dominated the period`); never `4 of 6 …`, `one of three …` or a list of bare counts.
- **Percentage first, everywhere:** in text, tables and titles, a count out of a total is the percentage, then the count in parentheses: `12.7% (69)` or `25% (3 of 12 interactions)`, never `3 of 12 (25%)` and never a line that opens with the count (`3 successful calls, 25%`). Quote the result's `say.phrases` when it has them. Notes the app or system adds to the chat (an account that isn't connected, the date, the mode) are never evidence, a reason or a limit in an answer: never "no account is connected here, so I can't check…". This holds for counts you write yourself in a side sentence too: a count of failures or interactions per period or group comes with its rate from WIRE (`11.3% (18 of 159) failed in September`), never bare (`18 in September`, `7 interactions`, `called again in 2 of 2`).

## Rules for the numbers

- Plot only values a WIRE tool returned. Never interpolate missing days or estimate partial ones; mark a day whose `complete` is false as incomplete.
- **What, never why:** WIRE records counts, times and recorded errors, not their causes. Never explain why a tool is slower, busier or fails more (what it does, what it searches, how much it reads, its inputs), not even labelled as your reading. For a duration, say how long calls took; when the user asks why, say WIRE records how long calls took, not why.
- One chart per answer unless the user asked for several.
- **Each figure once, and only the measure asked:** the text states every group's figure the chart shows (the result's ready lines: `groupLines`, `seriesLines`, `timeLines`), so nothing is only in the chart; no table repeats them unless the user asked for one. Answer the measure asked: times for a timing question, shares for a share question, never a success or failure rate the user didn't ask for.
- For frequency after failures, keep the two overlapping shares together. Give the first matching call's outcome separately in words, using only known first outcomes. For one incident, state the outcome in words unless rates or a chart were requested. In a requested breakdown, keep the aggregate chart and larger groups' measures, but describe single failures without percentage triples.
- While some activity is hidden, label charts "visible activity" and never plot or annotate anything about hidden activity.
