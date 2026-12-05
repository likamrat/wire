# Inline chart format (GitHub Copilot app)

Write one fenced block with the language `chart` containing one JSON object. The app replaces it with an interactive chart.

```chart
{
  "data": { "values": [
    { "day": "2026-12-01", "result": "Failed", "calls": 15 },
    { "day": "2026-12-01", "result": "Succeeded", "calls": 33 },
    { "day": "2026-12-02", "result": "Failed", "calls": 4 },
    { "day": "2026-12-02", "result": "Succeeded", "calls": 29 }
  ] },
  "semantic_types": { "day": "Date", "result": "Status", "calls": "Count" },
  "chart_spec": {
    "chartType": "Stacked Bar Chart",
    "title": "Failures spiked on December 1",
    "subtitle": "Work IQ tool calls per day, America/Los_Angeles",
    "encodings": { "x": "day", "y": "calls", "color": "result" }
  }
}
```

- `data.values`: inline rows only, at most 2,000. Never a URL.
- `chartType`: one of Bar Chart, Grouped Bar Chart (second category on `group`), Stacked Bar Chart (second category on `color`), Line Chart, Area Chart, Scatter Plot, Pie Chart (value on `size`, category on `color`; set `chart_spec.chartProperties.innerRadius` for a donut), Histogram (`x` only), Heatmap, Boxplot, Bullet Chart (`goal` is the target), Waterfall Chart, Lollipop Chart, Bump Chart, Slope Chart, Calendar Heatmap (`x` is the date, `color` the value), Table (`encodings: {}`).
- `encodings` map channels to field names. A `y` array plots several measures as series.
- `semantic_types`: use the most specific of Date, DateTime, Year, Quarter, Month, YearMonth, Amount, Price, Quantity, Count, Percentage, PercentageChange, Profit, Rank, Score, Region, Category, Name, Status.
- `title` states the finding in words. `subtitle` names the measure, unit and time zone.
- Don't set a theme. Don't repeat the rows as a table.
