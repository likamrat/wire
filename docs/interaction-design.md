# Interaction design

Use this reference when changing a screen's controls, reading order or return
behavior. [Product design](design.md) owns shared typography, surfaces, targets
and motion. Every problem, limitation and next-step message follows
[Problem messages](design.md#problem-messages): what happened to this item, why,
and which control the person can use next. For user instructions, use [Use WIRE](user-guide.md) or
[Create and read reports](reporting.md).

| Surface | Behavior |
| --- | --- |
| [Navigation](#navigation-and-return) | Accepted destinations, loading and return state |
| [Analyze](#analyze-and-filters) | Filters, scope and chart reading |
| [Trends](#trends) | Chart-first daily patterns, sizing and exact supporting evidence |
| [Interaction reader](#interaction-cards-and-reading) | Cards, call results, disclosures, Copy and selection |
| [Search](#search) | Typed results, excerpts and exact Open |
| [Reports](#reports) | Choices, prepared copies, saving and saved reading |
| [Compare](#compare) | Accepted ranges, refinements and chart actions |
| [Settings](#settings-collection-and-consequential-actions) | Setting search, account presentation and consequential actions |

**Contents**

- [Navigation and return](#navigation-and-return)
- [Analyze and filters](#analyze-and-filters)
- [Trends](#trends)
- [Interaction cards and reading](#interaction-cards-and-reading)
- [Search](#search)
- [Reports](#reports)
- [Compare](#compare)
- [Settings, collection and consequential actions](#settings-collection-and-consequential-actions)

## Navigation and return

### Titles and dates

Reports, Trends and Compare use one page-title scale, icon alignment and gap
before their section links. A page title names the destination.

- Put the applied dates with what they govern: the Analyze results, Trends chart
  control, report outline or each side of Compare. Don't repeat a date or time
  zone beside the page title.
- Keep civil dates in their selected calendar. Preserve the time and offset for
  instant boundaries.
- A saved report's period isn't its preparation time, and an unknown period stays
  unknown.

### Logo and navigation controls

The WIRE logo stays a link to Analyze, with **Work IQ Request Explorer** help on
hover or keyboard focus, including the compact mark and narrow drawer.

- Escape dismisses open help before the drawer, without taking focus.
- Activating the link dismisses its help.
- Hover-only help also closes when neither the target nor the tooltip is under
  the pointer, even if the layout moved.
- The separate panel control beside the desktop logo keeps its **Collapse
  navigation** / **Expand navigation** names and expanded state.
- Narrow navigation keeps its existing Open/Close controls and the same mounted
  brand and links.

### Return and focus

Keep existing route, reading-position and focus owners. A return restores the
actual origin only while its authority and reading intent stay current.

- Activating Close from the keyboard during reader entry keeps the origin's place
  through the reversal. Scrolling the results cancels that compensation.
- Later user input wins over delayed navigation, reads and motion callbacks.
- Collapsing or expanding the left rail keeps the section being read in place
  while wider or narrower content above it reflows.
- Scrolling during a left rail glide sets the new page position. Toggling the
  rail back must not undo that scroll as the workspace changes width.
- Pointer presses must not trigger older scroll restoration that moves the
  targeted control before release.
- Activity's Next and Previous controls stay at the same viewport position
  when the new page height permits. At either end, focus stays on the enabled
  direction.
- When filtering changes a long result list to an empty one, keep the workspace
  aligned. The viewport scrollbar and the Filters count must not move
  neighbouring controls; the Refresh action keeps its space when its label
  changes to Retry.
- Private Search state never becomes a copied public URL or a broader fallback.

### Destinations

- Documentation opens from the bottom of the sidebar. Its guide tree selects the
  article; the outline selects a section. At narrow widths, both fold above
  the article. Back reopens the originating list and restores its focused link.
- Open a guide image in a WIRE dialog over the same section. Close or Escape
  returns focus to its image control without moving the guide. A thumbnail
  that also links to a guide keeps that destination separate from enlargement.
  Previous and Next name the adjacent guide. Like **View trend**, their
  unadorned labels and arrows stay still; hover, press and keyboard focus
  paint the compact inner face, not the full click target.
- Peer destinations have no fabricated Analyze / Reports breadcrumb. Subordinate
  reading keeps one return to its actual origin.
- Entering Compare opens it rather than toggling it off. Analyze and Compare keep
  independent accepted scopes.
- When a destination needs a new stored read, select it and show its loading
  state immediately. Don't present the old charts as its accepted population.
- Failed reads restore the accepted origin; later navigation wins over held
  reads.

Keep a local choice at the control that owns it. Choosing dates, arranging
charts or adjusting report options doesn't start a new task. Preserve the
accepted reading and its scroll position until the user applies a change. Exact
evidence, preparation and irreversible decisions keep their own surfaces.

The [runtime-access contract](runtime-access.md#client-publication-and-withdrawal)
defines when pending reads and return state lose permission to publish.

## Analyze and filters

Lead with the person's own requests: the figures above the list summarize the
accepted slice, then the interactions, then the activity patterns.

### Figures above the list

Four figures sit between the result commands and the list, in one surface split
by its own edge: **Interactions** (Human and Agent prompts), **Tool calls**
(recorded outcomes before the outcome filter, with their strip), **Why calls
failed** and **Tokens**. They reflow from four columns to two to one with the
workspace width, never sideways.

- Each count row is one link that applies its existing filter (`authors`,
  `result` or `failure`); choosing the active row removes it. The row keeps
  keyboard focus, shows a check while applied and adds the ordinary chip.
- Counts are the widgets' own accepted readings, with the percentage first and
  the count in parentheses. The figures add no new measure.
- **Why calls failed** lists each tool once: one row with the tool, its share
  of failed calls and a thin bar. The heading shows the failed-call total, the
  denominator of every share in the figure. A row's disclosure opens a quick
  view in place (a short ease-out, instant with reduced motion) and nothing else
  shows until then.
  - Tools the same calls used without a failure follow the failed tools as
    empty rows (**0% (0)**, no bar paint, nothing to open), most used first, so
    a tool that never failed stays visible instead of disappearing.
  - The quick view lists the tool's reasons, the card's own failure kinds
    (**Throttled**, **Access refused**, **Service error**), each on its own line
    with every code or status its calls recorded beneath it in secondary text
    and code type. When some calls recorded none, the line says how many did
    (**PolicyUnavailable on 2 of 5 calls**). Text wraps; nothing is cut.
  - Reasons are shares of all failed calls, labelled **Share of all N failed
    calls**, so a tool's reasons add up to its own share. Choosing a reason
    applies the `failure` filter; its tool stays open.
  - A call's recorded code or status names its kind; when the call itself has
    none, the error its returned entries answered with does. A reason that's
    missing says why: **Error text withheld as sensitive**, **Error text not
    kept**, **Error WIRE couldn't read**, **No reason recorded**, or **Source
    gave no reason** only when the source sent none. Grouping never infers a cause the reader doesn't state.
  - While a tool is open, one quiet line says when chats behind these failures
    weren't fully read, so the counts may be low.
  - Three tools show at first, plus the tool of a chosen reason; **Show N more
    tools** lists every tool, most failed calls first.
- Each figure draws its shares the way **Tool calls** does: a split bar under
  the heading for **Interactions** (who asked) and **Tokens** (read from cache,
  new input, output, as shares of all recorded tokens), with matching colour
  cues on the rows.
- A figure's own actions (**Show N more tools**, **Show most tokens
  first**) and the chart's **Show all** are outlined, link-coloured buttons with
  an icon for what they do, a hover fill and the shared focus ring.
- Rows in all four figures share one 48px rhythm, and each head reserves the
  band where the Tool calls strip paints, so first rows, row centres and
  amounts line up across the columns.
- **Tokens** shows the Token usage widget's verified totals and **Show most
  tokens first**, the same choice as the list's Sort.
- The figures stay while the reader is open over Analyze, and the Results and
  Guide strip keeps its place, so the list behind the reader doesn't move.
- In the list, the most recent order files rows under their day's heading and
  each row keeps only its time of day; other sorts keep the full date on rows.

### Go to top or bottom

On Analyze's home, a small round arrow follows the direction of scrolling:
**Go to bottom** while someone scrolls down, **Go to top** while they scroll up.

- It sits centred on the workspace column's lower or upper edge, over a soft
  fade of the content behind it, so it never covers the reader, navigation or
  notices. On narrow screens it steps aside while a notice is showing.
- It's hidden at the very top or bottom and when the page doesn't scroll.
  It never takes focus. While shown it's in the tab order with its action as
  its name; while hidden it's inert.
- It fades in with a short rise and out in place, in the notice's timing.
  Activating it scrolls smoothly; under reduced motion the page moves at once
  and the control only fades. A keyboard user continues from the page title
  (top) or the last control on the page (bottom).
- Guide, Compare and other pages don't show it.

### Tool call results

For comparable tool calls, the ring centers the total and unit. Beside it, a
square-ended strip shows the same shares, with the exact percentage and count
beneath each outcome label.

- Pointing at a ring slice or strip segment identifies the same outcome in both
  charts and its label, and shows the count and percentage.
- Clicking either mark opens the label's evidence. The label is the single
  keyboard stop for that outcome.
- Back and Forward revisit pages of the chart's exact results. Going back to
  the chart restores focus to the control that opened the results.
- An outcome with no matching calls isn't shown. Every outcome with calls gets
  its own labelled reading, ring slice and strip segment. Outcome definitions
  stay in help and **Filters > Outcome**.
- A total of up to seven digits shrinks to fit the ring's hole on one line,
  with the reader's own thousands separators. Longer totals move to a label
  under the ring.
- Small layouts keep the strip and stack the labelled readings below the ring.
- Don't combine separate populations into one strip.

### Chart action feedback

**Download chart as PNG** saves the visible plot, labels, scope and selected
reading. Keep the icon in the chart header and leave controls, scrollbars, hover tips and
underlying interaction records out of the image.

- Hover tints the control, press deepens the tint, and keyboard focus outlines
  it.
- Keep this feedback on the outcome, tool, model or author label, not its whole
  column. Services highlights the row that opens the service.
- Chart actions don't underline their text in any state.
- Model, tool and service widgets use content-sized layout, not equal-height
  filler or hidden rows for symmetry.

### Homepage order

The time chart, tool results, token usage, four breakdowns and Interactions can
each move in **Settings > Analyze**. The default puts Interactions first, then
the charts and breakdowns. A stored copy of an earlier default follows the new
one; a chosen order stays as chosen.

- Follow the chosen order in both the painted layout and keyboard navigation.
- In a custom layout, wide screens keep each breakdown in the left or right
  column shown in the preview. Narrow screens stack them in the same order.
- The time chart, tool results, token usage and Interactions each occupy a full
  row, even after reordering.
- In the Settings editor, pairing or separating charts changes the miniature
  without moving the surrounding controls or scrolling the page.
- Focus follows the section's arrow, switching direction when it reaches an end.

The entrance build presents accepted numbers only, not acquisition progress.
Reduced motion and assistive technology get the final values without counting
through them.

### Prompt authors

Prompt authors is a compact breakdown of canonical originating interactions
across the complete accepted slice, before paging.

- Human prompts and Agent prompts use the shared author vocabulary and screen
  colors. Only a row with matching interactions appears, as in every share
  widget; its definition stays in Help and Filters. Prompts whose sender WIRE couldn't read stay in the total and appear
  under the rows as one WIRE problem message with their count, never as a row.
- The chart's accessible description names the total matching interactions, not
  calls, without repeating it on a separate visible line.
- Exact counts and provenance definitions live in Guide.
- A row opens its matching interactions.
  The row label, bar and count share one link and one keyboard stop.

### Filters panel

Filters opens one panel with the existing controls, applied chips and a separate
View group.

- On desktop the workspace stays interactive. Outside dismissal doesn't submit a
  draft.
- Narrow screens keep the focused sheet.
- Fields and labels wrap. Accepting a restriction must not move focus.

Both Trends measure selectors and long project, chat, tool, category, service,
path and time-zone selectors find words anywhere in their option labels.

- Keep the finder inside the open picker. Opening on touch doesn't focus a text
  field until tapped.
- Typing never changes an accepted choice, removes a check, performs a new read
  or sends a query to Search. A miss is recoverable in place.
- Compact lists keep their ordinary prefix and repeated-letter navigation.

The closed Filters control names how many restrictions the displayed results
actually use. Drafts and display choices don't count. Name non-default grouping
in the chart title. In Trends, distinguish a subset of drawn series or compared
measures from a change to the measured population.

| Control or action | Effect |
| --- | --- |
| Dates | Governs the complete analytical slice; no second widget date picker |
| Over time, By category, By path or operation | Regroup that same slice |
| Outcome/Author | Draft until Apply; Cancel/Escape/outside dismissal preserves accepted selection |
| Applied chip | Settled removal action |
| Inline cancellation | Only a first pending restriction without an applied chip |
| Reset filters | Stays beside restrictions; preserves report selection, data and preferences. Opening Analyze at All dates does not by itself enable Reset. |

The count, scope caption, charts, rows and current-view report membership use
one accepted population.

- By default Analyze, Trends, Compare and the plugin count all activity,
  including activity already collected from chats WIRE no longer collects, so
  the same dates give the same totals everywhere. Collection narrows to chats
  WIRE still collects or no longer collects only as an explicit, named filter.

- Pending or failed ordinary reads keep its prior scope rather than relabel it
  with requested filters.
- Partial or unbound analytical Search withholds measures instead of inventing
  zeros.
- Access withdrawal clears private results rather than keeping stale content
  visible.

### Dates and time zones

Historical date inputs share one calendar.

- Today is selectable in the display time zone. Later dates can't be selected or
  applied by typing. This week and This month stop at today.
- Recovery previews and confirmations stay separate from date selection.
- Calendar presets and custom dates use the selected IANA zone. Custom dates are
  inclusive civil days; buckets are clipped to that scope.
- A compact range that crosses a year, such as a filter chip or a Trends week,
  names both years. A same-year range omits the year.
- Don't repeat inclusivity or the configured zone under a valid date range. Show
  the zone when it explains a cutoff, fallback or consequential operation.
- Name a zone by its city, such as **Los Angeles time**, or **UTC**. Fixed-offset
  `Etc/` zones keep their ID, and abbreviations such as PST aren't used.
  Screens and chats show the name only. Report files and Settings > Regional's
  zone list add the exact ID: **Los Angeles time (America/Los_Angeles)**.
  `timeZoneName` in `lib/time.mjs` is the one source of this wording.
- Undated records stay explicit. Missing history can't be assigned to the current
  filtered slice from source-wide diagnostics.

Analyze keeps the note about the last history check in Filters. If a date range
has no matching activity, show the coverage note beside the empty result as
well. A date range extending past the last check isn't a source failure.

### Time chart windows

Analyze's time chart defaults to individual calendar days, including All dates
and long ranges; it does not silently combine them into weeks or months.
Every day between the first and last qualifying dated records remains reachable.
The shared producer materializes at most 90 intervals per window before
serialization. Earlier/Later and First/Latest navigate calendar windows,
not evidence filters. Window dates are visibly separate from full-period counts,
coverage and report membership. Exact data uses the same window and names its
full selected-period dated total. Scope changes reset the window; ordinary
navigation/reader return retains it. Retired controls and late reads cannot
publish after a later intent or authority withdrawal.
Window retirement compares canonical analytical filters, layer, interval and
route-owned refinements, rather than maintaining a second list of filter flags.
An out-of-range presentation anchor keeps First/Latest recovery even for a
single dated record. Explicit window controls remain available after recovery
to preserve keyboard focus and Back; genuinely empty or undated populations
do not acquire invented date controls.
Local scrolling keeps all labels readable within the current window.
Daily call columns share one zero-based count axis for the visible dates.
Keep that axis in place while scrolling, without changing the selected period
or adding a separate scale mode.

Each Analyze widget, including Interactions, has one trailing collapse button.
The Results toolbar offers **Collapse all** when any visible widget is open,
or **Expand all** when all visible widgets are folded. Neither changes the scope.
Keep the heading and contextual navigation available; remove the body from
layout and keyboard navigation without discarding its day, scroll or selection
state. Collapse is page-local, survives in-page navigation and resets on reload,
not a new saved preference. Reflow follows natural card heights with the same
16px gutters in ordinary and reordered layouts. At the page end, allow the
browser to clamp scrolling rather than retaining blank space.

Empty days mean no qualifying retained records, not proof of no activity.
Explicit weekly/monthly links retain their grouping and exact interval drilldown,
including after changing Dates. Date ranges select membership, not chart granularity.
Compare keeps its separate Day/Week/Month choice; Trends keeps daily points even
when showing a share within a week.
Compare retains its existing complete-series bound of 400 intervals per side:
larger comparisons refuse explicitly before expansion instead of publishing an
unlabelled partial comparison. Choosing Week/Month is always explicit.
Row-only catalog, report membership, assessment-row and Search-corpus work uses
the canonical filtered selection without materializing calendar bins.

Prepare chat-name and reference lookups once for the current render, including
the full source roster. Keep every option, exact name and shortest
distinguishing ID suffix. Reuse that lookup only within the render; don't keep
private catalogs across source updates or access withdrawal.

### Chart guide

Under the Analyze title, the shared icon-and-label section strip offers
**Results** and **Guide**. Keep Refresh and Filters with the accepted Results
scope, not in the section strip or on a chart. The commands can wrap when text
is enlarged, but changing the applied filter count must not move either button.

- Open the Topic reader directly on recorded outcomes. A preference under
  Settings > Analyze can resume the last topic read in this tab.
- Show a compact topic rail beside the reading pane, or a Topics chooser when
  space is limited.
- Keep the section strip above the reader. Use the existing navigation hover and
  focus treatment, without an underline.

Return:

- Results and browser Back keep filters, focus and reading position.
- When Back restores a chart filtered by Search, focus returns to the original
  link only after its matching records are ready, and only if the reader hasn't
  moved on.

Content:

- Label worked examples as illustrations and keep them distinct from the
  accepted view's values.
- Exact numbers, not the glossary, own the breakdown. Definitions and table
  counts use the same accepted facts.
- A row finder filters only table labels, not analytical membership or totals.
- Overflow stays local, keyboard and touch accessible, and truthful. Don't shrink
  type or hide data.

Use the shared [chart encodings](design.md#chart-reading) for those facts.

## Trends

Trends is a peer destination. Overview opens with the daily Errors & failures
count. Charts lists Errors & failures first and keeps all eight measure names
visible, including on narrow screens. Chart guide is an in-page destination.

### Entry and navigation

- A contextual Analyze entry opens Charts on the corresponding measure with
  supported scope. Related rather than equivalent views name the difference
  before switching. Return restores the widget and its reading context.
- Forward arrows on chart, comparison, table and supporting-call actions open a
  reading; the back arrow returns from it. In-place choices and disclosures don't
  use these navigation arrows.
- Changing measure, chart type, series or unit isn't a new population read.
- The current measure and selected unit or chart type stay identifiable while
  hovered or pressed.
- Comparison choices and legend entries focus as labelled rows. Keep their
  checkbox and text inside the same hit target.

### Comparing measures and several charts

Compare measures opens a free choice of two daily readings. Examples preselect a
pair but don't limit the available combinations. Distinguish selecting the
second measure, hiding a chart and changing the population.

- In the optional **All charts** workspace the charts occupy full-width rows with
  sizing controls. Short author and service labels stay whole rather than being
  squeezed.
- **Show or hide charts** opens at its own toolbar control. Select the extra
  charts to show below the current measure; Cancel leaves that choice alone.
- Opening a different measure from the index starts with just that chart.
- **Back to selected charts** restores the selection after visiting All charts.
- Adding a comparison keeps the existing chart mounted.

### Layout

- Empty Today doesn't discard useful earlier data or turn the screen into
  unavailable rows. Unknown and incomplete evidence stays explicit.
- Use the full workspace in both orientations without scaling text.
- Narrow layouts wrap the legend; the plot scrolls horizontally.
- Keep **View chart** or **Collapse chart** beside the download button at the
  right of the heading. When space is tight, wrap the actions together below the title.
- **Dates > Custom dates** expands the existing calendar at the same trigger.
  Filters likewise opens at its own toolbar control.
- With a chart already on screen, read feedback sits with that chart rather than
  pushing the measure index down.
- The author legend and exact-value tooltip use the same Human, Agent and
  unverified presentation as the interaction reader. The chart doesn't infer who
  wrote a prompt.

### Accepted range

The period control (or the title in All charts) names the accepted range.

- Presets and Apply update the charts together. Drafts, Cancel, pending reads and
  failed reads keep the accepted range.
- Today stays a current-day label, not a claim of full-day coverage.
- Delayed reads show the requested range separately, without relabeling accepted
  facts. Success, failure, superseding intent, departure and withdrawal clear it.

### Selection and maximize

In the index, hover or focus previews a mark. Click, tap or Enter pins its
reading and exposes the matching calls.

- **View daily values** includes hidden series and the full period, not only the
  drawn window.
- **Columns / Lines** keeps exact selection and denominators.
- Put the measured population beside the chart title. Keep model-history
  qualifications in the exact values table. A known model still counts when other
  responses or the end of the interaction can't be verified.
- In All charts, selection updates the selected-day and subject row.
- Maximize uses the same chart and controls, adding the selected-date breakdown
  and View numbers. Back to all charts restores the activating control and
  reading position.
- Filters and dates stay available while maximized.
- Don't introduce a generic chart builder or a new analytics layer.

Collapsing:

- **Collapse all / Expand all** affects only the current stack: selected charts in
  the index, or all eight in All charts. Expand all opens every chart in that
  stack, including individually collapsed rows.
- The pair reader uses **Collapse both charts / Expand both charts** for two
  aligned plots, and a single disclosure for one graph.
- These controls preserve measure, series choices and date reading.

The lower selected-date values keep a local date, measure and population caption,
so their scope stays visible after the upper chart context scrolls away. This
caption shares that qualified context and doesn't repeat its action buttons.

Only the explicit maximize and restore controls change chart size.

- Clicking, tapping or pressing Enter or Space on a data mark selects it in
  place, without hiding other widgets, moving the page or changing horizontal
  reading position.
- A restrained selected-mark outline stays after hover closes.
- Maximizing later keeps that exact selected date and series for View evidence.

### Supporting calls

The supporting-call sheet has one scrolling body, with its title and Close
outside that body.

- Selecting a chart point keeps its tooltip clear of the **View calls** action
  for that reading.
- Opening a call scrubs the list, but keeps its exact identity and position
  within the authorized scope.
- The existing contextual reader returns to the stable View evidence control.
  Reopening the sheet restores the inspected call.
- Scope changes, departure and authority loss retire the return state and links.
  Never keep withdrawn private nodes for restoration.

### Measure controls and tables

- Measure controls use the same header position for every widget, not just Tools.
- Counts, percentages and timing keep their distinct units. These controls don't
  redefine the underlying evidence.
- Omit redundant subheaders and the repeated "tool calls" caption beneath the
  Tool calls total.
- Duration shortcuts and legend checkboxes share one series-visibility state.
- Weekly shares name the actual calendar week and its selected-date denominator.
  Partial-week rules and week boundaries distinguish denominator changes without
  changing daily membership or the calculation.
- Exact tables keep every column in a keyboard-scrollable region with intrinsic
  column sizing and semantic headers.
- In narrow daily-value sheets, long headings wrap beside the pinned date column
  so a focused count keeps its full heading readable.

### Collapsed rows

Collapsed rows contain the title, applied date range and sizing controls, not
metric totals or explanatory labels.

- Clicking anywhere on the collapsed row expands it. Clicking an expanded
  header's non-control area collapses it.
- Measure, sizing, series and evidence controls keep their own actions.
- The named expand/collapse button provides the same action by keyboard and
  exposes its expanded state and content relationship.

### Periods and daily marks

Keep the 7/14/30/custom date family.

- Bare entry (or a measure-only link) first checks the current seven days. Only
  when that week is empty can it open seven days ending at the latest retained
  matching call.
- Explicit dates, including an empty period, don't widen.
- Keep applied periods and filters in the view, not its address. Choosing a chart
  measure or replacing a filter doesn't create a Back step. Don't serialize
  private filter values or an activity-derived date.
- Date filtering never approves collection.

Every civil day stays separate in the selected IANA zone.

- A compact index plot may thin tick labels, never observations or daily table
  rows.
- Use month and day for past dates, Today for the current day and an exact date
  in hover.
- Measured label widths set minimum day spacing at a stable screen font size.
  Maximization never magnifies SVG text.
- All charts opens at the latest dates. A clipped index plot opens at the busiest
  span that fits and identifies its visible dates.
- Encoding and size changes preserve the user's reading position.
- Gap days keep labels without invented bars.
- Long ranges still page at 90 days after establishing complete membership,
  without a new range limit. A period opens on its latest page; when that page
  has no activity, it opens on the page with the latest activity instead.
  Earlier days and Later days then go where the reader asks.

### What the chart says

Use prominent period counts, appropriate percentages with supporting counts and
one measure label.

- Avoid repeated source captions, explanatory subtitles and prose narrating values
  already drawn.
- Keep necessary coverage qualifications. Definitions belong in Chart guide.
- Differences in shares are percentage points.
- Source-wide saved-chat read and import issues belong in Collection status, not
  in a generic Trends toolbar warning: their affected dates aren't established.
  Keep the retained coverage metadata without implying a complete selected
  period.
- Chart-specific missing models, timing, outcomes and service details stay
  visible, as do calls excluded because they have no start date.
- Selected-date bars use the same measure and zero-based scale as the chart:
  reach isn't call share, and count views use the count axis rather than percent
  widths. Hiding series doesn't rescale that axis.

### Stability during changes

Population filters need Apply; Cancel preserves the accepted scope. Series
visibility doesn't change membership, rates or exact-data tables.

- Keep controls mounted, plot geometry and scroll anchors stable, and reserve the
  selected-date area's established height during same-view changes.
- No refocus or page jump after toggling a series.
- Daily marks have deliberate spacing. Scroll the plot rather than shrinking
  labels, smoothing values or combining days.
- Measure selectors reserve their longest option's intrinsic width.
- Responsive layout updates settle the selected-date geometry before the next
  interaction. Unchanged parent renders don't remount a chart or dismiss its
  hover value.

During sidebar motion, width changes update only mounted chart geometry.

- Reuse formatted labels, values and exact point membership. Don't recreate all
  chart SVGs on every frame.
- Keep hit targets and selected outlines aligned with their marks, preserve
  horizontal reading, and retire stale hover during reflow.
- Reversing the sidebar must not turn a transient scroll clamp into a new reading
  position. Deliberate wheel, touch or keyboard scrolling still takes precedence.

Chart type scales with text size, and long recorded names wrap without truncation
in legends, selected values and hover cards.

### Hover and keyboard

Hover and focus belong to a bar segment or nearby line sample, not a full-column
invisible target.

- Use one compact, hoverable, dismissible card.
- Use plain solid lines and bars, with stable labeled colors.
- A hovered legend or sample can emphasize its series. It doesn't select or
  filter evidence.
- Blank space can't activate another mark.
- Escape, departure, scrolling, view changes and access withdrawal retire hover
  content.
- Keyboard arrows inspect dates and series. Enter and touch or click select the
  exact dated series for evidence.

Hover cards by measure:

- Tool reach pairs interactions with call counts.
- Service and model cards preserve overlap.
- Errors separate tool failures and result signals.
- Timing names available samples.

### Evidence for a selected mark

The selected subject and current measure stay visible above the date breakdown.

- View evidence uses that mark's exact supporting call identities, not the union
  of other shown series.
- On Prompt size, selecting an author shows how many of that author's original
  prompts were measured. The date breakdown and daily table keep the whole-day count.
- Hiding its series keeps this selection and labels it hidden. Changing measures
  keeps the series and date under the newly named measure.
- Before a mark is selected, the scope is explicitly the shown series for the
  day.
- The evidence dialog separates matching calls from the full interaction opened
  in the existing reader. Wider parent context doesn't expand the chart measure.
- Leaving or returning keeps only currently authorized state. Late responses
  can't republish withdrawn data.

## Interaction cards and reading

### Cards

On Analyze each interaction is one glance row: time, author and source; the
prompt's first two lines; the outcome badge with **Ask the WIRE agent** under
it inside GitHub Copilot; and a **Hide this interaction** icon. The row is one
link to the reader, so a fine pointer tints the whole row and keyboard focus
rings it. Ask and Hide sit above that link with their own focus and hover cues.

- Tab reaches the row, then Ask, then Hide, then the next row.
- The prompt excerpt is selectable text: a plain click opens the reader,
  dragging selects. Choose **Prompt** in the reader for the full retained text
  and Copy.
- On a row with failures the reader opens on its failed calls, with **Show full
  activity**. A single failure opens the whole interaction on that call, or on
  its failing returned entry when one explains it. Other rows open the whole
  interaction; reopening one in the same view returns to where you left it.
- **Hide this interaction** takes the row out of the list; the rows below close
  up and the **Hidden** tab briefly lights up. Focus moves to the Hide of the row
  that takes its place (or the **Hidden** tab when none is left) and the reading
  position doesn't change.
- The shared [notice](design.md#notices) then says **Moved to the Hidden tab**
  with **Undo** for six seconds, and X (**Dismiss**) closes only the notice. Hides
  made while it shows join it (**Moved 2
  interactions to the Hidden tab**) and Undo restores them all, back in their
  places, focusing the first. Ctrl+Z does the same outside
  text fields. Undo also clears the WIRE agent's hidden list, which reads the
  same saved choice. Once it leaves, the **Hidden** tab's Restore is the way back.
- While anything is hidden, a **Hidden (N)** tab sits with **Results** and
  **Guide**. It lists every hidden interaction, from any date, as the same glance
  row without its prompt, with Restore in Hide's place. **Restore all** is a quiet
  link on the heading line, above the Restore column. Restoring one leaves **Back
  in Results · Go to it** and moves focus to the next Restore. **Results** returns
  to the same reading position; restoring the last one closes the tab and does
  the same.
- **Ask the WIRE agent** sends references only: on a row with failures, the
  interaction, its record reference and every failed call's number, tool and
  call ID; on a clean row, the interaction and its record reference with no
  calls, asking the agent to analyze it. The control then reads **Sent to your
  chat**; a failure to send stays visible under it with its reason.
- The result, calls, tokens, prompt size, interaction details and **Add to
  report** are in the reader.

Quotes, URLs and paragraphs share the same visual bound. Do not truncate the source,
Copy, Search or report text. In the report picker, ordinary prompt text remains
whole; a single explicitly marked quotation between two ordinary passages may
fold in place. Missing text has an availability label, not a
title inferred from the arguments.

Message text that uses Markdown shows its words on rows, titles and labels,
not its syntax: emphasis and link markup drop away, and a table contributes its
header names. Readers render the same text with the shared message formatter.

#### Identity and duplicate calls

The origin and date identify the request. The identity key describes the matching
records, not the current account: exact tools, recorded targets, operations and
applicable gaps. The reader keeps complete-parent ordinals.

When a legacy interaction and full history refer to the same recorded call:

- keep the legacy prompt for context;
- show the call's input, timing and returned entries from the canonical owner
  together;
- count identical copies of the same call in that interaction once;
- if copies with the same identity disagree, leave the call details unavailable
  instead of choosing one by order.

#### Outcome links

On an Analyze row the outcome badge is a status, not a link; the row opens the
reader. Close, Escape or Back returns focus to the row. In the report picker
and the reader, the outcome and its trailing arrow form one link, and the
arrow's tip also appears on keyboard focus.

- The failed-call count opens the matching failure or set of failures, not the
  first member of a plural count.
- A completed or failed count keeps opening the same calls after a collection
  cycle saves newer activity, while each call is still in the interaction with
  that outcome. If one changed, the reader names its tool and new state, for
  example **1 workiq-fetch call is now recorded as failed**, and points back to
  the row.
- Under each call, a returned-entry link opens that entry in its parent call,
  even when siblings have the same status.
- Unavailable reasons are text, not actions. Report selection is separate.

Keep the native links, text selection, focus return and disclosure controls
independent. Opening the reader doesn't alter report membership.

Back from an interaction opened in **Change activity selection** returns to the chooser
at its previous scroll position and focuses the same action, provided that
report, membership and action are still current.

### Call results

Failure presentation keeps three boundaries:

- Each call owns its reasons and stable full-interaction ordinal. Matching prose
  does not merge different calls. Reader explanations name the recorded tool and
  normalized requested paths when available; these are not proof of downstream
  API execution or a mapping between batch targets and returned entries.
- Equivalent complete returned diagnostics within one call may share a reason
  only if all original entry identities remain. Missing/redacted/ambiguous facts
  cannot qualify that grouping.
- Readers show all supported reasons under their call, without a
  first-N cap, "one more reason" disclosure or extra failure page. Keep the
  distinguishing middle of a retained diagnostic, not just its beginning and end.

A retained code doesn't hide a privacy, size or format gap in the rest of the
diagnostic. Source-absent details and details WIRE didn't retain stay distinct.
If Work IQ reports only its generic retrieval `InternalError`, the reader names
the code and says the saved error doesn't identify the cause. The expanded
call keeps the provider's exact message. A completion WIRE couldn't decode
is a different case: don't attribute a provider code or cause to it.
If a failed call also returned a specific error, label it **Result error** in
the reader. Keep a distinct invocation reason beside it; a generic failure marker
alone doesn't need to precede a more useful result. The reader keeps both.
The reader explains completed calls through their recorded completion evidence,
without claiming the answer was correct or the overall task succeeded.

When Copilot sent a call's full result to a file, **Returned text** and the
token timeline keep two sizes apart: the text the call put in the chat (or
"Not measured in the chat") and Copilot's recorded original size of the file's
result. The call's **Result** line says **Large** only when the recorded size
exceeds the recorded limit. Otherwise it says **Saved to a file** with the
size if known, including zero. The file's size never takes the
chat text's place or its token estimate, and the row never reads "Size
unavailable" for such a call.

A call WIRE saved without a completion isn't a failure. The call reader (and the
report picker card's Problem block) say what happened, why as far as the evidence goes, and
what the person can do, using Copilot's recorded stop or the chat's read
counters from the last collection. When Copilot recorded that the request was
stopped before the tool finished, the message says so, with the recorded reason
and time. The chat's read counters don't identify which entry held a result.
Don't offer **Check chats for missing calls** as a way to fill in a result.
It can add a missing call, not change one already listed. If a new completion
arrives for an open call, collection can still record it.

#### WIRE interpretation

When a terse error needs context, the same **WIRE interpretation** appears beside
its recorded reason in the reader, and travels in newly prepared reports.

- It explains the supported mechanism and remaining unknowns without replacing
  the code, status or full diagnostic.
- Opening exact evidence keeps that interpretation visible.
- A clear source explanation needs no duplicate glossary paragraph.
- WIRE interpretations don't generate next checks, troubleshooting or
  remediation advice, or messages for product teams.
- Timeout explanations don't infer a downstream cause.

Exact input and provenance disclosure is a separate action. Partial-response
coverage is separate from failure reasons and matching-call counts.

### Reader disclosures

The reader's order follows the user's question:

1. **Prompt**: what was requested.
2. **Result**: how the request went. WIRE's completion sentence (the WIRE
   agent reads the same words), how the run ended and who ended it, Copilot's
   own errors, warnings and unfinished sub-agents, each failed call with its
   recorded reason, then Copilot's reply or why none was kept.
3. **Calls**: one row per recorded call, in order, with its outcome and time;
   each call's targets, facts and details sit under it.
4. **Tokens** for the interaction's model requests.
5. **Interaction details**: where it ran, the model and effort the prompt used
   (from its first main-chat model request, never the chat's starting setting),
   the starting effort, Work IQ setup, history and skill facts, the session ID
   and the record's identifiers.

One row at the top jumps to each part (Prompt, Result, Calls, Tokens, Details);
Calls carries the failed count in parentheses, **Calls (3 failed)**. The
actions sit beside them as their own group: **Collapse all** / **Expand all**,
**Add to report** and **Hide**. Each part is one surface with its heading
inside. Each folds independently. Jumping to a folded part opens it and
focuses its heading. Opening a failed call from Result shows **Back to Result**,
which returns to the same line with focus on the link that was used.
Reopening a reply or linked context doesn't read the retained reply text;
**Read response** does that.

Each Work IQ call's model request ID is read for the open interaction only,
through the signed-in IDs route, and shown with that call. Calls without one
are named once in Interaction details with the reason. The IDs never enter the
snapshot, Search, reports or exports.

While **Save what each Work IQ call was for** is on (the default), a call shows
**What Copilot said it was for** with its other identity fields, in Copilot's
words. With that setting off, or for calls read before it started, the line is
absent rather than marked missing.

A quiet date and time line beneath the selected prompt matches its row's
recorded time and display zone. Any first-action fallback stays explicitly
labeled.

#### Long prompts

Selected prompts over six rendered lines start with those six lines visible. This
keeps a useful exact excerpt above the recorded activity without a nested scroll
area. Short prompts need no excerpt control.

- **Show full prompt** and **Show less** change the excerpt without folding the
  prompt section. Focus stays on the same control.
- Copy is a separate header action.
- Width and font changes recheck actual overflow.
- The choice belongs to that interaction's in-memory reading state, never its
  stored evidence.
- Search opens the full selected prompt so the preview can't hide matching text.
- Authorship, exact Copy and report text are unchanged.

#### Call arguments and returned entries

- Build exact call arguments only while their disclosure is open; clear them when
  it closes.
- Returned entries keep their own path, status and identity, never a sibling's
  input or inferred parent cause.
- When a batch entry has no returned path, keep its help icon beside the last
  word of the explanation. Moving focus to the icon must not hide the parent call
  or shift the entry.
- Linked context stays in its existing separate disclosure. It can't transfer
  intent or outcomes between interactions.

The call reader places **Call duration** beside the ordinal and tool name.
Use one unit (milliseconds below a second, seconds otherwise). A time inside an
explanation sentence (a failure, stop, timeout or later call) reads in seconds:
tenths below 10 seconds, "under 0.1 seconds" below 50 ms and whole seconds
above, so a quick call never reads as 0 seconds. Entry duration
belongs to its own result. Keep returned entries in recorded order, including
when one is selected. Where every retained entry lacks its own path or duration,
state the common gap once. Keep the specific problem with the entry that reported
it; **Full diagnostic** opens the original when the preview is shorter.
Do not sum concurrent calls or infer a missing end timestamp. Model provenance remains
interaction-scoped. An automatic continuation with no new message is distinct
from an unavailable prompt, and its author remains independently qualified.

### Copy and selection

Prompt and response Copy use the exact authorized original, not the excerpt,
metadata or report copy.

- Its icon and accessible name identify the subject and unmasked text.
- Pending and success feedback replace the existing glyph without a new line or
  layout shift.
- Failure stays explicit with manual-copy guidance.
- No Clipboard read is required.

For local Copilot interactions in Analyze, **Add to report** in the reader's actions opens
the named-draft picker.

- In the reader strip, its hover follows the icon and label like Source, not the
  remaining row width. Only a clipped label needs a tooltip.
- Search and Remove stay in that picker.
- Reading doesn't select or save.
- Other reader entry points keep their contextual report footer. Broader scopes
  don't silently switch to Selected.

### Reader size

The draggable reader width belongs only to interaction reading. Its size controls
preserve the current visible text anchor and mounted disclosure and focus
owners. Prepared Reports has its own Maximize/Restore; saved inspection doesn't inherit it. Narrow modal
focus stays independent of the navigation drawer.

On desktop, leave a small gap below the app toolbar. The title and controls
stay above the scrolling text. In the narrow reader, keep **Close interaction**
beside the title, with the token count on the next row.

In the maximized reader:

- The prompt uses the full width, with Copy at its right edge.
- Give reply paragraphs more room without increasing the type size. Markdown
  tables fill the reply column and scroll within it if they're too wide.
- Lead each Work IQ call with the recorded operation and outcome. Keep the
  ordinal, exact tool name, duration and **Call details** control secondary.
- Show a recorded reason directly under its call, and distinguish WIRE's
  interpretation from that reason.
- The Copilot reply stays in Result, above the calls.

## Search

Use one stationary rounded capsule with results as the user types. There's no
Submit or expanded Search mode.

- Scope and type choices stay together beneath it, with the match count on the
  same row. That row stays in view while results scroll.
- The type choice (closed label **All types**, one type's name, or "2 types")
  is a multiple choice: each toggle applies at once and the menu stays
  open. No chosen type means all types. Per-type counts come only from an
  all-types read of the same query and corpus state; otherwise none are shown.
- A filled type choice adds **×** (Clear result types), which keeps the query and
  scope and returns focus to the type choice. Clear keeps the chosen types. Current
  Analyze scope fixes types to interactions and calls.
- When chosen types have no matches but others do, say so with that count
  rather than "No matches".
- Clear belongs to the field. Escape or outside dismissal doesn't silently clear
  the query.

### Result order

Results group the complete authorized population by type before selecting a
20-item page. Categories follow their first ranked match and keep server order
within each category. This changes presentation order, not membership or
receipts.

### What a result shows

- Original titles and actual matching excerpts or source labels identify each
  hit. Omit equivalent unmatched captions, never a matched field or distinct
  record.
- Missing fields create no blank slots.
- Body-only matches must show the matching body, not an unrelated opening
  paragraph.
- Match ranges come from the server and use inert text nodes, preserving original
  graphemes and full visible matches.
- Message prose reads as WIRE shows it: the emphasis and code markers Search
  matches through are not shown, and the highlight stays on the visible words.
- Title, excerpt and source wrap independently; no clamp hides the actual match.
- Use original ranges and a single boundary ellipsis where text is omitted.
- Formats provide disambiguation, not invented metadata.

Category, service and outcome cues and original text keep separate roles.
Each category is one labelled group with its whole-population count. Rows end
in a muted arrow that tints on hover and focus, like Reports directional rows.
Keyboard focus is inset; the match keeps its own fill under hover and press.
No result or command label is underlined.
Whole-row Open and category and paging controls use the existing behavior.
Partial coverage, no match, failure and unavailable content stay distinct. The
[matching and lifecycle contract](live-search.md) defines query behavior and
result authority.

## Reports

In the finding-first reader, section icons precede their labels and destination
arrows follow them. Open a matching interaction or call with that arrow; use
a section's disclosure to expand content in place. Returned status lines are
evidence, not another level of navigation. These cues are applied in WIRE,
not written into an existing saved report.

### Landing and saved list

Reports opens with New report on the left and named Drafts above up to three
recent reports on the right. Opening a draft selects its retained interactions
without preparing or saving. When more reports are saved, the heading shows how many are visible, for example
“Recent reports (3 of 9).” At narrow widths the recent list follows creation. Saved library holds
the full inventory. Preparing opens the working copy in a right-side drawer;
opening a saved name reads the verified copy in the main workspace. Back names
the origin, such as **Back to Reports** or **Back to saved reports**.

New report lists All activity, Errors & failures, Token usage, Completed calls,
Human prompts and Agent prompts. Each opens its preview in one action with the
current choices. Token usage leads with recorded contributor concentration,
author grouping and coverage, followed by the existing token/cache breakdown and
linked per-interaction table. Its versioned frozen overview also leads when a
new saved report opens; legacy readings and population rules stay unchanged.
Unsupported source scopes retain their restrictions.
Custom report is the last row, labeled Set up. It opens the existing fields;
changing Show there does not prepare or save. Compare keeps its own destination.
The report period is visible, defaults to
Last 7 days, and offers 14/30/custom choices. Custom dates opens its calendar
in the same anchored panel. File, text and inclusion choices stay anchored to
their controls. A fresh report ignores old Analyze restrictions.
Report text is visible before the choices and defaults to Mask detected details.
Changing it updates the draft without preparing or saving. The same control moves
into the preview's Settings panel; its choice reaches the initial preparation unchanged.
Selected and Current are available before preparation through Activity, after
preparation through inclusion controls, and through their contextual entries.
Keep the list and drafts content-sized. Wrapped values may grow their controls;
single-line Show, Dates and Usage question fields share label baselines and
painted heights. Preset, draft and saved-report links use hover/press paint and
visible keyboard focus, never text underlines.

Recent entries show their names and compact saved periods. Date ranges share
month/year only where accurate; longer ranges wrap instead of losing endpoints.
Overview and Saved library are the two Reports section links. Both keep their
icons: the same four-square Overview mark used in Trends, and stacked files for
the library. The underline marks the current section.
Prepared reports, saved readers and comparisons keep their contextual Back action instead.
Library rows align Report, Report text and Actions. The name and its leading document
icon open in-app reading. Preparation time is a secondary line under the name,
not part of a generated title. Known saved periods appear there separately.
A single list note identifies missing period metadata instead of repeating
"Not recorded" in a mostly empty column. It does not infer a period from preparation time.
Files, Inspect details and Delete stay together as visible, labeled row actions.
A padded title target owns its hover and keyboard-focus background. Keep the
text-treatment icon and its explanation in their own column. This secondary,
regular-weight text stays visible and readable without hovering; it makes no
anonymization guarantee, and missing metadata is not inferred.
Delete uses a quiet text treatment; its confirmation retains the destructive action.
The header menu preserves bulk deletion with its existing confirmation.
Inspection alone does not read, download or delete a file.
The outline explains its selected focus. Saved-report paging follows the rows
in visual and keyboard order. Privacy and file actions keep their separate
meaning. Rows share column widths; narrow layouts stack identity/dates, text
treatment and actions without shortening their contents.

### Returning to an unfinished report

Distinguish named drafts from prepared previews. A named draft keeps a
selection of interactions across restarts. Its picker belongs to **Add to
report** in the reader. Deleting it requires a named confirmation;
never imply that this deletes the activity or an already saved report. A
lost response calls for reading the draft list, not sending Delete again.

Back restores saved search, order, paging, scroll and activating control.
It preserves the authorized unfinished copy. The preparation action becomes
Resume preview when the selected focus can reopen it.
An unresolved Save remains visible and uses its original recovery owner.

### Preparation and reading

Prepare preview freezes the report and shows pending feedback until it is ready.
A compact header keeps the name, Maximize/Restore and Save together. The
preview shows the period, scope, text treatment and formats without opening Settings.
The sticky section links pair horizontal labels with WIRE icons. Settings comes
last, after Coverage when present. The marked link follows the section at the
top of the reading. At the end of the report, where a short last section can't
reach the top, it marks the section you jumped to, or else the last one in view.
Hover and press tint one compact face around a
link's icon, label and any arrow, in the screen palette, as in Analyze. Pattern
and call links tint only their arrow. Settings opens a right-hand panel beside wide
previews and a modal drawer in narrow previews. Close, Escape and browser Back
return to the opener. Opening Settings or maximizing does not re-prepare the report.
The name updates the document heading without remounting its input. Optional
changes regenerate files; Save stays unavailable while the preview is stale.
Name and Save share a row; secondary preparation choices stay compact while the
privacy state remains visible. Author choices apply only on Apply, and their
custom popup belongs to the containing inclusion popover.
The report surface and border complement the current screen theme without
changing frozen output. Example notes and copy edits stay beside their evidence.
Report view uses a contained reading pane with persistent section links,
collapsible sections and individual interaction disclosures. All evidence stays
reachable; a pattern link opens its exact interaction. Keep only scope and dates
at the top. Older layouts' companion charts belong inside their section's
disclosure, not below a closed marker. Keep other metadata under Report details
in Coverage. Recorded failure/success/partial words retain their semantic colors.

Use explicit nearby help icons only for meaningful limits: mixed errors,
completed calls versus task success, masking and file formats. Card hover and
the period control do not open help. Labels and focus outlines have sufficient
shared spacing at enlarged text sizes. Keep Asta Sans, official Lucide geometry
and the existing navigation owners.

### Formats

Formats chooses output files. Viewing chooses Report or an actual format preview,
with PDF pages, a JSON tree or HTML/Markdown Preview/Source. Returning from a file
to the same authorized HTML report keeps its open sections and reading position.
JSON-only saves can render a readable page from their verified frozen snapshot.
File modes use one compact segmented icon control, with a distinct selected
surface and named Preview/Tree/Source actions on hover and keyboard focus.
Report, file and optional Report text views share the reading space. Text
inspection shows the included copy first; Local original switches to its retained
source without adding that source to exports. Editing replaces the displayed copy
with its editor, rather than showing the same long text twice.
Content regeneration retains the selected file/mode and the inspected copy.
Content-only example edits also retain the expanded interaction, editor and
nearby reading/focus anchor. Disclosure changes do not restore excluded content.

Transient menus, selects and Search dismiss when focus enters an embedded
document, including an opaque saved file. The shell observes frame focus, not
document contents. Modal and consent dialogs retain their own close rules.
Report date presets close their chooser when accepted; Cancel leaves custom
dates unchanged. Leaving the workspace closes its remaining option panels.

### Privacy and Save

Mask detected details and HTML are defaults. The compact Report text control
uses blue with an eye-off icon for masking, gray with a crossed-message icon for
omitted prompts/replies, and the existing red warning cue for Keep chat details.
Color always has a label and icon; masking is not a safety certification.
One short line states the effect or limit. Keep Hide specific words in the open
report's optional text controls, not on the creation screen.
Privacy changes preserve included-copy edits and omissions. Turning off linked
context retires excluded context copies; it cannot reintroduce them later.
An unfinished report resumed after a privacy change rebuilds its copies against
its frozen activity. Pending updates keep Save unavailable.
Errors & failures visibly includes
retained masked error details. Notes are authored context, never recorded facts.
Keep chat details invokes one warning at Save, with equal-sized Hide details
and save / Save with chat details actions. Go back has a small arrow and safe
initial focus. Hide-and-save must regenerate real masked bytes before writing.
New saves do not claim a human text review.

### Saved reading

Saved reading uses actual files, a clear title/format toolbar and one Download
action. The [frozen-file contract](report-contract.md#frozen-files-and-saved-reading)
defines verification and safe format viewers.
Long titles and enlarged text can extend the page; the document keeps its
reading area while the header scrolls above it.
Departure/withdrawal retires text, pixels, workers and pending reads.
Prepared measurement privileges do not transfer to saved HTML.
Report reading selects the approved WIRE wordmark variant for its own theme,
including older implicit themes and single-variant headers. This presentation
change is limited to the known WIRE header; original file views and downloads
retain their saved artwork.

The [reporting guide](reporting.md) explains the user workflow; for
membership, frozen facts and privacy, use the [report contract](report-contract.md).
Screen paint changes do not restyle saved documents.

<a id="compare-periods"></a>

## Compare

Compare has one destination.

- The period presets, activity selection and filters are local controls below the
  page title.
- The chart-view switch belongs to the reading, with the accepted baseline and
  selected dates. Presets aren't tabs.
- Highlight the active chart view without outlining the whole group.

### Baseline and Selected

The baseline is the period to compare against; the selected period is the one
under review.

For a retained Work IQ tool-call comparison, **Call results** and **What changed**
follow the same Baseline and Selected columns.

- The editable dates are in one header. Use those role names rather than renaming
  a side "Previous week" or repeating its range in findings, bars and tables.
- Timeline buckets keep their own dates.
- Baseline and Selected show the calls and distinct originating interactions for
  each period.
- The affected share includes an interaction once when a matching call failed or
  had a recorded application/API error.
- An empty denominator is unavailable, not 0%.

### Inspecting values

- Either date opens the shared calendar on that side.
- Choose a measure name for both exact values, or a side's value for its exact
  contributing calls. An error within a completed call doesn't relabel that call
  as failed.
- On the change-table view, the call-count action opens the selected period
  first, or the baseline when only it has calls.
- An empty side has one dated row and no empty bar.
- Mention errors returned in results on the period row that contains them,
  counting each call once. When timeouts or call-level errors add to them, give
  the count of recorded errors of any kind too. Missing result details don't
  turn a completed call into a failure.
- If outcome filtering removed all calls, show its pre-outcome reference count.
  Don't interpret no dated matches as a coverage finding.

### Row layout

In **What changed** and **Call results**, read the measure or outcome on the left,
then compare the two equal-width periods.

- Center each period heading, value and supporting count on the same axis,
  whether the value is clickable or plain text.
- When space is tight, put the row label above the pair and the change below it.
  Keep the periods side by side.

### Periods

Fresh entry opens Outcomes for all eligible retained activity, without importing
Analyze filters.

- Seven complete civil days ending yesterday are compared with the preceding
  seven. 14- and 30-day choices follow the same rule.
- Custom dates uses the shared calendar beside the trigger, with independent
  inclusive ranges and cancellation that keeps the accepted pair.
- Opening a period's own date label edits only that side. The Custom dates action
  can edit both before applying once.

### Activity and refinements

Use the compact five-choice activity menu. Keep Outcomes, Timeline, By tool and
Timing together with the reading; keep the scope controls in the workspace.

- Optional refinement keeps every supported selector and combination, with local
  option finding and immediate selection.
- Additional restrictions appear once beside the accepted dates. Pending reads
  must not relabel old facts.
- Author choices keep an existing completion or error focus. The menu names the
  combination (for example, Completed calls + Human prompts) rather than hiding
  it under Custom activity.
- All activity clears the menu-owned author, outcome and focus choices without
  clearing independent refinements.

### Actions and exact values

One action row below the reading owns the call count, View numbers and Create
report.

- Chart switching and mark inspection don't change the pair.
- Exact values qualify their unit, period, denominator and missing evidence.
- Timings keep call latency and full-interaction clocks separate.
- The comparison-origin report return is Back to comparison, including the
  accepted scope and reading position.
- Outcomes and By tool name their common zero-based count scale separately from
  percentage-first labels.
- A/B outcome values stay adjacent, including narrow layouts.
- Exact-call inspection recomputes interaction and service coverage from the
  selected rows. Opening their complete parent doesn't expand that table.

## Settings, collection and consequential actions

### First connection

A fresh Copilot-only instance offers a short welcome after access, source status
and retained activity are known. Initial focus goes to the welcome heading.
If the person has already started pressing, typing or scrolling before then, the
welcome stays closed for that visit so it doesn't take their focus; the **Not
connected** prompt offers the same action.
Tabbing to an action outlines the visible button, not its larger hit area.

The welcome is headed **Welcome to WIRE** and lists numbered steps, each with
its action on the same row:

1. **Connect your Copilot history**, or **Connect your Copilot app and CLI
   history** when WIRE found a Copilot CLI: **Review and connect** opens
   **Settings > Sources** with the suggested sources ready to check. It doesn't
   approve them.
2. **Add the WIRE agent to GitHub Copilot**, shown only on an installed WIRE
   whose agent isn't added yet: **Add** turns into **Adding**, then **Added**
   with a check, in place. If it's added on Windows but not in a WSL
   distribution, the row instead says where it failed and why, with a warning
   mark and **Try again in WSL (Ubuntu)**. Adding the agent never approves or
   changes a source.

With one step, the welcome shows no step numbers.

- **Not now**, Close and Escape dismiss the welcome and leave one **Not
  connected** prompt in Analyze. Closing the welcome is final.
- Remember dismissal as a browser-local preference, not source permission.
- While the welcome is open, the agent notice waits.

The first step fits one line at ordinary desktop width and wraps naturally
with narrow or enlarged text. Keep returning users, retained activity, Pause and
explicit sign-out out of the welcome path. A missing profile doesn't block setup.

Sources shows the suggested paths, token records and the schedule as one
editable draft. **What approving allows** names what WIRE will read before
**Approve source and start collection**.

- Cancel returns to the originating Analyze entry. Ordinary Settings entry keeps
  its existing return behavior.
- An uncertain approval stays in Settings for read-current recovery.

While waiting:

- Place brief waiting guidance beside first approval and while the initial read
  is pending.
- Show available activity without waiting for older history to finish.
- Use actual source status for pending, missing, unreadable and empty history.
  Don't replace those distinctions with zero charts or filter-reset advice.
- Settings stays the configuration owner, with an explicit **View activity**
  action after confirmed first approval.

### Categories and setting search

#### General

Settings opens in **General**. One card shows the running package version, the
update result and the time of the last successful check when known.

- **Check for updates** sits beside the result. The single **Automatically check
  for updates** switch below it controls background checks, not permission to
  install. If an earlier version saved explicit permission to install, the switch
  explains that automatic installation is on. Turning it off stops both;
  turning it back on enables checks only. Waiting for edits to finish must leave
  Save and Cancel available.
- When an update is available, **Update and restart** replaces Check and matches
  the action in the update notice at the lower right.
- The offer and **WIRE updated** use the shared [notice](design.md#notices):
  they rise in at the lower right without moving the page or taking focus, and
  X (**Dismiss**) hides only the notice. The offer stays until you update or
  dismiss it; it has **Update and restart** and **What's new**.
- **WIRE updated** is one line with **What's new**, which opens the installed
  version's notes in full; the notice doesn't carry the notes. It leaves by
  itself eight seconds after it appears (sixteen when it also says unsaved edits
  are back), counted only while the tab is visible and nobody is using it: a
  moving pointer over it or focus inside it holds it, and at least three seconds
  remain after they move on. A background check never cuts it short. With reduced
  motion it still fades, without movement.
- While WIRE is still checking, the offer for the same release stays in place
  and keeps focus; only the check's answer can change or withdraw it. Choosing
  Update then starts the update once the check confirms the same release.
- **What's new** links are navigation actions. Use the same arrows, hover tint
  and keyboard focus as other directional links.
- **Release notes** is a pill matching **Check for updates** (or **Update and
  restart**), beneath it at the same width. It opens the installed version's
  notes whenever WIRE knows the installed release. After an update it reads
  **What's new in v…** with the success tint until those notes are opened once.
- The reader puts **Update and restart** beside the offered version. It keeps
  the release notes when available and has one link to the exact release on
  GitHub. The notes are the text GitHub publishes now, refreshed every 30
  minutes, so later edits reach the reader; until GitHub answers, or if it
  can't, the text WIRE already has stays. When WIRE has no notes, a problem message names the version, GitHub's
  recorded reason (such as its rate limit) and points to that link instead of
  leaving the body blank. Back returns focus to the link that opened the
  reader. A direct reader address links to General.
- Restart progress names its actual stage in one line, such as **Waiting for
  the current collection pass**, **Installing WIRE v…**, **Restarting WIRE**,
  **Reconnecting to WIRE** or **Checking the new version**. One short line
  beneath changes every few seconds: what happens next, that saved data doesn't
  change and that unsaved changes are kept. It never claims a percentage or a
  stage WIRE hasn't confirmed, and only stage changes are announced. A long
  stage adds that it's still running. Reduced motion keeps the changing text
  without the fade. Background checks don't change the notice while they run.
- The WIRE mark sits above the stage in a visible outline (the control-border
  color, at least 3:1 on every palette). It fills a little more at each stage
  while a light travels around the outline; reduced motion keeps the fill
  without the travelling light. A quiet list beneath names the five steps:
  Prepare, Install, Restart, Reconnect and Check, each sized to its name with
  the same space between neighbours. The current step's tint doesn't change
  its width or weight, so the row never shifts as the update moves on. Narrow
  screens wrap the steps three over two, centered.
- Each step stays on screen for about five seconds, even when WIRE has
  already moved on, so they advance at one steady, readable pace. Two
  messages in one step, such as **Reconnecting to WIRE** and **Opening WIRE**,
  share its time, each for at least 2.5 seconds. Steps never jump: a restart
  that finishes between two reads still shows **Restarting WIRE** before the
  next stage. After the new version is confirmed, **WIRE v… is ready** also
  shows for about five seconds before the page returns. If the restart can't
  be confirmed, show the reason and recovery action in full.
- After the restarted page verifies the build, show the confirmed version on
  the usual notice surface. Only the small circled check uses the success
  color. Keep Dismiss accessible.

Below updates, show the current theme with a miniature WIRE screen, its name and
mode, and swatches drawn from the active screen palette.

- The preview and **Change theme** share one link to Themes. The effective time
  zone links to Regional.
- The whole shortcut stays clickable, but hover and press tint only the
  destination label and chevron. Center them together beside the current value
  and keep keyboard focus visible around the link.
- Each row opens its existing category without changing anything. Back restores
  the activating row and its current value.
- Direct category and search entries don't gain a false General return.
- General doesn't repeat the category directory.

#### Category pages

Each category opens with its title and a short sentence explaining what changes
there.

- Read the sentence, field labels, help and control values together: state scope
  once, name the choice in its label, and reserve help for a constraint or
  consequence.
- Let necessary text wrap at narrow widths and larger text sizes.
- Place decision help between the relevant setting label and its controls.
- Keep current values, warnings and unavailable states beside their controls.
- Keep one focused pane. On narrow screens the same categories collapse into a
  chooser.

The other categories are Sources, Themes, Regional, and Privacy & saved data.

**Sources** owns collection state, each source's files and optional reads, and
the shared schedule. Opening it never approves anything. Old Collection and
Source access links open it.

- Collection state comes first, on one line with Pause and **Collection
  status**, followed by the one-time check.
- Each source has its own block: provider mark, approval summary, file paths,
  then optional reads such as token records with what they read. The schedule
  follows the sources because it applies to all of them.
- Each editable path has **Browse** after its field, named for the field it
  fills. The host's chooser fills only the draft; Cancel keeps the typed value
  and focus returns to Browse. The token-records **File** is disclosure, not an
  editable path.
- Put the cost of reading token records next to the switch, before the file
  details. Lead with “Reading token records uses no tokens and costs nothing.”
  Use an informational tint, not a warning or an indication that access is on.
- A source's name collapses or expands its block. One button on the **Local
  sources** heading reads **Collapse all** or **Expand all** for the current
  state. A collapsed source keeps its summary and any unsaved edit, marked
  **Changed**.
- Keep short status, labels and help on one line at desktop width; let them wrap
  only when the column is too narrow.
- Settings search expands the source that holds its result.
- Search finds fixed setting metadata and navigates. It never clicks an action or
  reads private path values.

#### WIRE defaults

**WIRE defaults** groups the four destinations with starting preferences in this
browser: Analyze, Trends, Reports and Compare. The first group starts at General
without a heading.

- Name each default in its visible control label or group legend so its purpose
  is clear even without the navigation.
- The category intro names the default behavior being changed, even on direct
  entry.
- Apply a default only to a fresh entry. An explicit link, a return position, a
  selected period or a resumed draft keeps its own context.
- Report format defaults select files, not a disclosure policy or permission to
  save.

#### Sidebar footer

The sidebar footer pairs the account avatar and name with Help, Feedback and
Settings icons. The icons have accessible names and on-demand tooltips.

- Help opens the standalone WIRE Help reader. Topic links open a direct answer
  followed by steps or a worked example. Like other top-level destinations, Help
  uses browser history and sidebar navigation, not a parent-workspace link.
- Feedback asks for a required title and optional description for a WIRE bug or
  feature suggestion, not a rating of a recorded interaction. **Open on GitHub**
  prefills the same two fields on the new issue form; posting is a separate
  action on GitHub. Give **Cancel** and **Open on GitHub** equal-sized buttons
  aligned with the fields. Center the shared GitHub mark beside the **Open on
  GitHub** label. Stack the buttons when they need more room.
- The account menu shows the complete bound identity even if the name is
  clipped.
- Keep static explanations of counts and recorded tool outcomes in Help. Coverage
  warnings belong with the affected activity and link to Collection status.

#### Account menu

Clicking the sidebar account opens one menu, modeled on the GitHub Copilot app's
account menu: one icon and one short label per row, in groups separated by a
rule.

1. The Copilot app profile: avatar, display name and `@handle`.
2. **Sources** and **Collection**. Collection shows WIRE's own collection word
   from Settings › Sources (Running, Paused, Not connected, Connection issue,
   Checking connection) with a small dot in the matching status color. Its
   accessible name is "Collection status: <word>", so color is never alone.
3. **Theme ›** opens Light, Dark and the palettes, applied at once.
   **Privacy & saved data** and **Settings** follow.
4. **What's new** appears only when WIRE knows the installed release, and adds
   "Update available" when an update is offered. **Help** follows.
5. **Sign out**, in the danger color. It asks once in one line, "Sign out?
   Nothing is deleted.", with Cancel and Sign out. Signed out, the row reads
   **Sign in to WIRE** and runs at once.

Rows open WIRE's existing destinations in place; none leaves WIRE, so none shows
an external arrow. Time zone, page defaults, Feedback and Documentation stay
where they are.

Keyboard and motion:

- Enter or Space opens the menu on its first row (Sign in, when signed out).
  Arrows move between rows, Right and Left open and close Theme, and Escape steps
  back one level before returning focus to the account.
- The menu opens from the account with the shared menu motion (see
  [Motion, focus and text](design.md#motion-focus-and-text)). Theme slides out
  from its row. With reduced motion, both only fade.

#### Setting search

While a Settings query is present, replace the category list with grouped
destinations.

- Show each category once, followed by indented setting names.
- Keep description and keyword matches even when the name has no matching word.
  Full help and consequences stay at the destination.
- An unavailable action gets a short status, but its result stays a link to the
  setting and explanation.

Appearance:

- Use a flat, compact field face inside a full input target, scoped to Settings.
  Keep the global retained-content Search field unchanged.
- Results use regular Asta Sans, plain Lucide category icons and no filled cards.
- Give category and result rows a quiet whole-row hover and a distinct pressed
  fill.
- The location mark persists independently of the pointer; keyboard focus
  outlines the target.
- Reserve underlines for links within prose or evidence.

Keyboard and return:

- Tab and Enter reach the existing control.
- Clear or Escape restores the category list.
- Back restores the query and activating link, including after visiting
  Collection status.

Settings categories use a compact neutral selection mark, not a second filled
selection tile.

### Account and profile

The supported source is local GitHub Copilot app history. Settings should expose
only supported connections.

Account keeps the local WIRE sign-in and sign-out action. Sign-out applies to
this instance only: collection stops and saved activity is hidden, not deleted,
and GitHub and Copilot sign-ins are unchanged. The menu's one-line confirm says
the part people worry about: nothing is deleted.

The profile inherits the approved Copilot app source's recorded account and
cached avatar. It's display context, not authentication or ownership of
history.

- Don't replace it with a CLI account or a manually chosen username.
- Missing, ambiguous or unsupported profile data keeps the neutral fallback.
- The sidebar shows the display name and avatar without a second handle line.
  Keep the handle in the opened account menu; use it as the sidebar fallback only
  when the source has no display name.
- Renew a still-current profile before its deadline without clearing or
  remounting the avatar. Failed reads, expired identity and access withdrawal
  still clear it.

The [collection contract](collection.md#account-profile) defines the profile's
source mapping and qualified reads.

#### Sidebar motion and resizing

The account avatar keeps the same internal horizontal alignment throughout
sidebar motion. Its image and name stay mounted. Fade and clip the copy with the
moving footer rather than switching its grid to a centered alignment before the
rail has moved. Reversals start at the painted position.

The expanded desktop rail resizes from its right edge.

- Use a single short grip for hover, keyboard focus and drag, not a full-height
  focus rectangle.
- The header and workspace track the rail live. Release saves the width, and
  Escape cancels the drag.
- A smaller viewport limits the rail without replacing the chosen width.
- The mobile drawer doesn't inherit a desktop width.

### Saving preferences

| Settings change | Commit boundary |
| --- | --- |
| Schedule only | Save preferences |
| Changed source paths | Approve and switch source |
| Token records, same paths | Approve token records (on) or Stop reading token records (off) |
| Token records with no saved choice | Approve token records or Keep off, below the named file; no switch and no What changes step |
| Unconfirmed token save in Sources | Check result reads the original outcome without counting again |
| Cancel in Sources | Discard the draft |
| Display preference | Apply immediately, separately from permission |
| Recorded replies | Its own draft and confirmation |
| Work IQ call descriptions | Its own draft and confirmation, separate from Recorded replies |

Sources keeps paths, token records and the schedule in one draft.

- **What changes** appears only when the draft differs. It lists each effect,
  with before and after values, and its button names the commit.
- A change that lets WIRE read more uses `--disclosure-risk` ink, a shield icon
  and the words **Reads more** on the panel, item and button. Reading less or
  changing the schedule stays neutral.
- Pause and Refresh wait until the draft is saved or cancelled. Cancel
  returns focus to the first changed control.

### Refresh and consequential actions

Refresh sits in Analyze and the connection and status task, using one dispatcher
and its real pending state.

- Read stored activity is a different, clearly named effect.
- Completion and coverage stay separate. A no-change receipt doesn't prove
  complete history.
- The check's heading and action hold their line when a result appears: a
  one-line result centres on it, and a longer one starts there and grows down.
- Don't promise that retry recreates a missing file or removes a read limit.

In dialogs for deletion, missing calls and earlier token saves, keep the
question and actions visible. Only the body scrolls.

- Preview and actual confirmation are different stages. Cancel receives safe
  initial focus.
- Destructive paint belongs only to deletion, not a read-only result check or
  recollection.
- Unknown results keep the original recovery identity and can't be dismissed into
  a new mutation.

The [collection contract](collection.md#operations-and-permissions) defines the
permissions and retained effects behind these controls. Check changed journeys
with the shared [screen-change criteria](design.md#check-a-screen-change).
