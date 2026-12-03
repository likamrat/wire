# Which chart for which WIRE question

| The user wants… | Data from | Chart | Encodings |
|---|---|---|---|
| Activity or failures over time | `wire_query` with `bucket`, or `wire_trends` daily values | Stacked Bar Chart (succeeded/failed) or Line Chart (one rate) | x = date, y = calls, color = result |
| Which tools, services or operations dominate | `wire_query` with `groupBy` | Bar Chart, sorted descending | x = label, y = calls |
| Where failures concentrate | `wire_query` with `groupBy` and outcomes | Stacked Bar Chart | x = label, y = calls, color = result |
| Share of a whole (≤ 6 parts) | `wire_query` groups' `sharePercent` | Pie Chart with `innerRadius` (donut) | size = calls, color = label |
| Period A vs period B | `wire_compare_periods` | Slope Chart for rates, Grouped Bar Chart for counts | x = period, y = value, color or group = label |
| How a mix changed over time (tools, services, authors) | `wire_trends` daily values | Area Chart (stacked) | x = date, y = percent or calls, color = label |
| Latency | groups' `medianMs` and `p95Ms` | Grouped Bar Chart | x = label, y = [medianMs, p95Ms] |
| One interaction | — | No chart. Open the reader instead. | — |

When a period has more than 60 days, use the weekly or monthly `bucket` rather than daily points.

Keep at most 8 categories. Put the rest in one "Other" row and say so.
