---
name: wire-visualize
description: WIRE Visualize. Load it in the same step as any other WIRE skill whose answer has numbers, counts, rates or a chart (analyze, trends, compare, failures, reports, eval cases). It explains how to present the figures and chart every measured breakdown. Also when the user asks to see, show, chart or plot Work IQ activity, trends, failures or comparisons.
---

# WIRE Visualize

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

Set `asked` or `about` on the first lookup. Follow `answer`, `reading`, `say` and `present` without extra activity reads. The reader can't see tool output. Keep `parts`, `otherParts`, ready blocks, quotes, times and links intact in the reply. Use the `answer-rules` reference (`wire_reference`) if the shared rules are absent and that tool is available.

**Structured handoff:** Follow the report or eval schema. Keep its evidence and charts. Omit `nextBlock`. Put any supplied `updateNote` once, intact, before a draft or save offer. End at the final JSON fence. An ambiguous yes grants no permission.

## Ordinary measured answers

Post `answerBlock` intact when supplied, except for the CLI chart conversion below. Include any remaining requested facts and required blocks once. For ambiguity see the `answer-patterns` reference (`wire_reference`). Use this order:

1. **Finding and scope together:** answer the current question on the first line with the dates, time zone and any other reading. Use the supplied opening once, without a separate scope line.
2. **Highlights:** Give two to four bullets comparing the same measure across groups. One problem's share isn't a group's total.
3. **A chart** for measured results, as specified below.
4. **Explanation and evidence links:** Give relevant limits once. Keep the supplied `unreadChats` or `coverageLine` with its scope and counts. Explain Unknown with its `description` and `nextStep`. Omit other definitions unless asked. Don't quote instructions to you.
5. **Next:** the result's `nextBlock` as written, with no lead-in of your own.
6. **Update note:** keep any `updateNote` with its command block last, once per conversation. Never append a block already included. Route update requests and responses to `wire-collection`.

## Chart measured results

Give one chart per answer with a measured breakdown unless the user requests several. Skip charts for a lone value or category, an empty or unavailable measure, one interaction or a Search list. Use the requested dimension, never a substitute.

- **In the Copilot app:** paste the supplied `chartBlock` (or `shareBlock` for a share of the whole) as written. Otherwise draw the result's `chart` exactly as it says.
- **Source coverage:** always include the supplied breakdown chart. A dated limitation is not a measured result. If WIRE can't establish membership or explicitly reports no visible calls, keep that finding and any unread-chat warning without a chart. Missing membership is not zero.
- **No `chart` for another measured breakdown:** pick one from the shape of the data with the `chart-recipes` reference (`wire_reference`).
- **Where to draw it:** in the reply, never the summary. In the Copilot app use the `chart-format` reference (`wire_reference`): one fenced `chart` block with `data.values`, `semantic_types` and `chart_spec`.
- **In the CLI:** replace the chart with Markdown tables of at most 8 data rows each. Continue until every supplied row appears, in order. Never drop groups or create an Other row.
- **Check the chart:** the title, data, unit, period and scope must agree. Mention only a chart in the reply. Don't narrate your checks.
- **The WIRE view is a link.** Draw the chart in the chat, then link the matching view (`wireUrl`). Open the WIRE panel (`open_canvas`, canvasId `wire`, input `{ "view": "<wireView>" }`) only when the user asks to open or see it in WIRE, once. The panel is never "the chart".

## Check every chart you build yourself

- **Time runs left to right, oldest first.** Keep each bucket. Zero calls means a count of zero, not a rate of zero. Don't fill missing measurements.
- **Label time by the days it covers.** Use the `label` WIRE's tools give each bucket, unchanged. A week cut off by the period, or one that runs through today, says "(partial)" or "(so far)"; never label it by a Monday outside the period.
- **Counts, durations and rates start at zero and go up.** Never reverse an axis. Rates are percentages on 0–100 (semantic type `Percentage`). Only a Bump Chart's rank axis puts 1 at the top.
- **Rankings put the largest first**, then descending, with Other last.
- **Stack only parts of the same bar:** the outcomes of the same calls. Groups that can overlap (services, operations, models) go side by side, never stacked, and never in a donut.
- **A donut only for nonoverlapping parts of one whole**, at most 6 slices. Use WIRE's slices. Keep a supplied Other last and name its members. Never combine groups yourself.
- **Series over time keep every member:** a split by tool, service or outcome shows every series the result gave, including one with 0 in every bucket, and the answer says which had none.
- **One unit per chart.** The subtitle names the unit (`countUnit`, such as "Work IQ tool calls" or "interactions"), the period and the time zone.
- **The title states the finding about what the chart draws** (a chart of days speaks about the days, not the tool behind them), percentage first (`66.7% (4 of 6) of failures were HTTP 404s on one day`) or without counts (`HTTP 404s dominated the period`); never `4 of 6 …`, `one of three …` or a list of bare counts.
- Keep `say.phrases` intact in prose, tables and titles, including the base: `25% (3 of 12 interactions)`. Omit optional breakdowns without a measured base, not required evidence.

## Rules for the numbers

- Plot only values a WIRE tool returned. Never interpolate missing days or estimate partial ones; mark a day whose `complete` is false as incomplete.
- **What the numbers show:** Counts, durations and trends don't explain why a tool is slower, busier or fails more. For a recorded error's meaning, use `wire-diagnostic`. Don't infer causes from the numbers.
- Keep WIRE's labels, local time names and durations in seconds or minutes. If figures disagree, give both with their scopes. Don't infer a cause from an app or account notice.
- **Each figure once, and only the measure asked:** the text states every group's figure the chart shows (the result's ready lines: `groupLines`, `seriesLines`, `timeLines`), so nothing is only in the chart; no table repeats them unless the user asked for one. Answer the measure asked: times for a timing question, shares for a share question, never a success or failure rate the user didn't ask for.
- For frequency after failures, keep the two overlapping shares together. Give the first matching call's outcome separately in words, using only known first outcomes. For one incident, state the outcome in words unless rates or a chart were requested. In a requested breakdown, keep the aggregate chart and larger groups' measures, but describe single failures without percentage triples.
- While some activity is hidden, label charts "visible activity" and never plot or annotate anything about hidden activity.

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Never chart guessed figures.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
