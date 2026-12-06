# Inline chart format (GitHub Copilot app)

Write one fenced block with the language `chart` containing one JSON object. The app draws it with flint-chart on Vega-Lite.

```chart
{
  "data": { "values": [
    { "service": "Calendar", "result": "Succeeded", "calls": 26 },
    { "service": "Multiple workloads", "result": "Succeeded", "calls": 5 },
    { "service": "Unknown", "result": "Succeeded", "calls": 2 },
    { "service": "Unknown", "result": "Failed", "calls": 1 }
  ] },
  "semantic_types": {
    "service": "Category",
    "result": { "semanticType": "Status", "sortOrder": ["Succeeded", "Failed", "No result", "Partial", "Transport"],
      "colors": { "Succeeded": "#1a7f37", "Failed": "#cf222e", "No result": "#6e7781", "Partial": "#9a6700", "Transport": "#8250df" } },
    "calls": "Count"
  },
  "field_display_names": { "service": "Service", "calls": "Work IQ tool calls", "result": "Result" },
  "chart_spec": {
    "chartType": "Stacked Bar Chart",
    "title": "Calendar led: 76.5% (26 of 34) of Work IQ tool calls",
    "subtitle": "Work IQ tool calls by service, Nov 23–29, Los Angeles time",
    "encodings": {
      "y": { "field": "service", "sortBy": "[\"Calendar\",\"Multiple workloads\",\"Unknown\"]" },
      "x": { "field": "calls" },
      "color": { "field": "result" }
    },
    "chartProperties": { "showValueLabels": true }
  }
}
```

- `data.values`: inline rows only, at most 2,000. Never a URL. Keep field names short; they don't show.
- `chartType`: one of Bar Chart, Grouped Bar Chart (second category on `group`), Stacked Bar Chart (second category on `color`), Line Chart, Area Chart, Scatter Plot, Pie Chart (value on `size`, category on `color`; set `chart_spec.chartProperties.innerRadius` for a donut), Histogram (`x` only), Heatmap, Boxplot, Bullet Chart (`goal` is the target), Waterfall Chart, Lollipop Chart, Bump Chart, Slope Chart, Calendar Heatmap (`x` is the date, `color` the value), Table (`encodings: {}`).
- `encodings` map channels to fields, as a name or `{ "field", "sortBy", "sortOrder", "title" }`. A `y` array plots several measures as series.
- **Ranking:** order bars on the category encoding with `sortBy`, never by row order: a JSON-encoded list of the categories keeps that exact order (the leader first, Other last); `"sortBy": "x"` with `"sortOrder": "descending"` ranks by the values.
- **Long labels:** put the category on `y` and the values on `x` (horizontal bars), so no label is cut off.
- **Words, not field names:** `field_display_names` (top level, beside `chart_spec`) names each field for its axis and legend; an encoding's `title` overrides one channel, `null` hides it.
- **Fixed colours:** a field whose values have a meaning declares `colors` (and `sortOrder`) in `semantic_types`, as `result` does above. Outcomes always use those colours; each keeps at least 3:1 contrast on the light and the dark background.
- **Numbers on bars:** `chartProperties.showValueLabels: true` on bar charts with up to 10 bars.
- `semantic_types`: use the most specific of Date, DateTime, Year, Quarter, Month, YearMonth, Amount, Price, Quantity, Count, Percentage, PercentageChange, Profit, Rank, Score, Region, Category, Name, Status.
- `title` states the finding, percentage first. `subtitle` names the measure, unit, period and time zone as WIRE's screens name it ("Los Angeles time"), never an abbreviation.
- Don't set a theme. Don't repeat the rows as a table.
