---
name: wire-visualize
description: WIRE Visualize. Use when presenting WIRE numbers to the user, or when they ask to see, show, chart or plot Work IQ activity, trends, failures or comparisons.
---

# WIRE Visualize

How every WIRE answer is presented, whichever skill found the numbers. It adds no WIRE reads of its own.

Every WIRE answer has these parts, in this order (wording in [answer-patterns.md](references/answer-patterns.md)):

1. **How WIRE read the question:** the result's `reading`, in one line, when it has one.
2. **Highlights:** 2–4 bullets with WIRE's numbers, the period and the time zone.
3. **One visual** that makes the main point easier to see (below).
4. **Explanation, evidence links and limits:** what WIRE can't show.
5. **Next:** the `reading` alternatives and the `suggestions`, as prompts the user can paste.

## Choose the visual for the place you're running

| You have the `open_canvas` tool (GitHub Copilot app) | You don't (Copilot CLI) |
|---|---|
| Draw an inline chart with a fenced `chart` block (format in [chart-format.md](references/chart-format.md)). | Draw a compact Markdown table: at most 8 rows, aligned numbers. |
| Then open the matching WIRE view beside the chat: `open_canvas` with canvasId `wire` and input `{ "view": "<wireView>" }`. | Then give the matching `wireUrl` as a link. |

Open the canvas only when the user asked to see something or the view adds what chat can't show, such as the evidence for one interaction. Open it once per answer, never in a loop.

Pick the chart from the shape of WIRE's data: a trend, a comparison, a ranking, a share, two dimensions, a distribution or exact values. [chart-recipes.md](references/chart-recipes.md) maps each shape to one of the app's chart types (bar, grouped and stacked bar, line, area, scatter, pie and donut, histogram, heatmap, boxplot, bullet, waterfall, lollipop, bump, slope, calendar heatmap, table). Skip the chart when one sentence is clearer.

## Rules for the numbers

- Plot only values a WIRE tool returned. Never interpolate missing days or estimate partial ones; mark today as incomplete when `complete` is false.
- Follow the repo's display convention for shares: percentage first, then the count in parentheses, for example `12.7% (69)`.
- Name the unit WIRE used (`countUnit`, such as "Work IQ tool calls" or "interactions"). Never mix units in one chart.
- One chart per answer unless the user asked for several.
- While some activity is hidden, label charts "visible activity" and never plot or annotate anything about hidden activity.
