# Which chart for which WIRE question

Choose by the shape of what WIRE returned, not by what's available. When a tool result carries `chart`, that's the chart: draw it as given. Skip the chart only when the answer is a single number or a single category (a chart would be one bar); give it in the text, with no word about the chart. A chart's title or subtitle names any filter it covers (a tool, service, author or period). The chart follows the dimension the question asks about: when a result offers a ready block for it (`modelBlock`, `shareBlock`), paste that one instead of `chartBlock`. A period question about paging or fetching again, how requests ended or who ended them, chat-history trims or model switches, which agent made the calls, or calls tried again after a problem already gets its `chartBlock` on that dimension; when WIRE didn't keep that dimension for the period, the result has no chart, and nothing is drawn in its place.

## By the shape of the data

| Shape | The user wants… | Chart | Encodings | WIRE data |
|---|---|---|---|---|
| **Trend** | one measure over time | Line Chart | x = date, y = value | `wire_trends` daily, or `wire_query` `bucket` |
| Trend | several series over time (by tool, service, outcome) | Line Chart (≤ 5 series) or Area Chart (a mix that adds up) | x = date, y = value, color = series | `wire_trends` `splitBy` |
| Trend | counts per day split into parts | Stacked Bar Chart | x = date, y = calls, color = result | `wire_trends` `splitBy: "outcome"` |
| Trend | activity across many weeks, by day | Calendar Heatmap | x = date, color = calls | `wire_trends` daily over 60+ days |
| Trend | how a ranking changed (which tool led each week) | Bump Chart | x = week, y = rank, color = label | `wire_trends` `splitBy`, `bucket: "week"` |
| **Comparison** | two sides, several measures | Grouped Bar Chart | x = measure, y = value, group = side | `wire_compare`, `wire_compare_periods` |
| Comparison | two sides, one rate per item | Slope Chart | x = side, y = rate, color = label | `wire_compare` top groups |
| Comparison | a value against a target or another side | Bullet Chart | x = label, y = value, goal = target | `wire_compare` |
| Comparison | what made a total go up or down | Waterfall Chart | x = label, y = change | `wire_compare` group differences |
| **Ranking** | which tools, services or operations dominate | Bar Chart, sorted descending | x = label, y = calls | `wire_query` `groupBy` |
| Ranking | many items, a light visual | Lollipop Chart | x = label, y = value | `wire_query` `groupBy` |
| **Share** | parts of one whole (≤ 6 parts) | Pie Chart with `innerRadius` (donut) | size = calls, color = label | `wire_query` groups |
| Share | where failures concentrate | Stacked Bar Chart | x = label, y = calls, color = result | `wire_query` `groupBy` + outcome |
| **Two dimensions** | one measure across two categories (services × outcome, tool × day) | Heatmap | x = one, y = other, color = value | `wire_trends` `splitBy`, `wire_query` |
| **Distribution** | how values spread (durations) | Boxplot (per group) or Histogram (one set) | x = label, y = seconds | groups' `medianMs`/`p95Ms` ÷ 1,000, call durations |
| Distribution | two measures per item (calls vs failure rate) | Scatter Plot | x = one measure, y = the other | `wire_query` groups |
| **Exact values** | the user asked for the numbers, or more than 8 rows | Table, instead of a chart, never both | `encodings: {}` | any |
| **One interaction** | what one card did | No chart: a short call table, then open the reader | None | `wire_get_interaction` |

## Rules

- Check every chart against "Check every chart before you send it" in the wire-visualize skill: time left to right, buckets labelled by the days they cover, axes from zero, largest first, stack only parts of one bar, one unit.
- At most 8 categories or series. Put the rest in one "Other" row, last, and say so; a single leftover keeps its own name.
- Rank category bars with the category encoding's `sortBy`, label fields with `field_display_names`, colour outcomes with their fixed `colors`, and print values on up to 10 bars (`showValueLabels`); see chart-format.md.
- Long periods: a split trend picks its own bucket (weeks past a month, months past half a year), so leave `bucket` out; for daily rhythm over a long period, a Calendar Heatmap.
- Percent and counts: plot one; give the other in the title or bullets.
- In the Copilot CLI there's no chart block: use a Markdown table of at most 8 rows.
