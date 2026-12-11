# Product design

WIRE helps a person recognize a recorded request, inspect what happened and
choose evidence for a report. Design around those reading and decision tasks,
not around the implementation's status objects.

This reference covers shared screen design. For a particular screen's controls,
states and return behavior, use [Interaction design](interaction-design.md).
Evidence definitions and frozen-file requirements remain in the
[report contract](report-contract.md).

**Contents**

- [Find a screen's behavior](#find-a-screens-behavior)
- [One coherent workspace](#one-coherent-workspace)
- [Reading hierarchy](#reading-hierarchy)
- [Chart reading](#chart-reading)
- [Motion, focus and text](#motion-focus-and-text)
- [Check a screen change](#check-a-screen-change)

## Find a screen's behavior

| Screen or task | Reference |
| --- | --- |
| Navigation and return state | [Destinations, loading and Back](interaction-design.md#navigation-and-return) |
| <a id="analyze-and-filters"></a>Analyze and filters | [Accepted scope and chart reading](interaction-design.md#analyze-and-filters) |
| Trends | [Daily measures, comparisons and supporting calls](interaction-design.md#trends) |
| <a id="interaction-cards-and-reading"></a>Interaction cards and reading | [Cards, results, disclosures and Copy](interaction-design.md#interaction-cards-and-reading) |
| <a id="search"></a>Search | [Typed results and exact Open](interaction-design.md#search) |
| <a id="reports"></a>Reports | [Preparation, saving and saved reading](interaction-design.md#reports) |
| <a id="compare-periods"></a>Compare | [Ranges and chart actions](interaction-design.md#compare) |
| <a id="settings-collection-and-consequential-actions"></a>Settings, collection and consequential actions | [Setting search, account and confirmation behavior](interaction-design.md#settings-collection-and-consequential-actions) |

## One coherent workspace

When changing a control, compare it with a shipped WIRE control that does the
same job. Use the same icon role, label treatment and interaction states unless
the action has a different meaning. Review both in their full screens at rest,
on hover, when selected and with keyboard focus; a component preview alone
cannot show whether it fits its surroundings.

Keep choices that only change the current view beside the content they affect.
For example, open period presets at the date control and let Custom dates expand
there, with the current chart still in view. Cancelling must leave the applied
range and reading position intact. Reserve a separate workspace or blocking
dialog for a distinct task or a decision that must be resolved before
continuing.

### Dates

Reports, Trends, Compare and Analyze Filters use the same Dates control.

- Show the applied range on the closed button.
- Keep the presets visible when Custom dates expands.
- Inside Analyze Filters, expand in place rather than opening another panel.
- Reuse the same labeled fields and calendar when choosing dates for **Delete
  collected activity** or **Missing calls and results**. Embed the editor in the
  operation itself. Choosing dates doesn't preview, delete or reread anything.
- Single-day recovery shows **Day** instead of a second, unused field.
- Settings defaults choose a rolling duration; saved report dates describe a
  frozen report. Neither is a date picker.

Routine controls, tooltips and chart captions inherit the Regional time zone
without repeating it. Show the zone when choosing it, explaining a fallback or
mismatch, or reviewing exact operation bounds or saved report metadata.

| Surface | Reading and navigation role |
| --- | --- |
| Sliding left sidebar | Analyze, Trends, Reports and Compare as peer destinations; Documentation above the account, Help, Feedback and Settings controls |
| Expanded, collapsed and narrow navigation | Same nodes and destinations; Settings works without a profile |
| Analyze | Charts and one interaction list; report selection stays independent of browsing |
| Trends | Eight visible measure names beside one daily chart; optional aligned charts share the accepted period |
| Right contextual surface | Interaction reader and prepared report preview; Close or Back returns to the original task |
| Main workspace | Report setup, saved library and verified saved reading |

Opening the contextual surface reduces the main column's actual width.
It does not scale content or mount a second reader; narrow/enlarged layouts
use the same native modal.

## Reading hierarchy

| Element | Visual treatment |
| --- | --- |
| Screen type | Bundled Asta Sans and shared screen roles |
| Failure reasons and action guidance | Regular body type (`--type-body`) with 1.5 line height. Keep reasons distinct from timestamp captions; do not shrink an action's consequences into fine print. |
| Settings task headings | Peer tasks use the same strong reading-size heading (`--type-reading`), whether the control is a button or a gallery. |
| Documentation navigation | Group titles use strong section type above the guide links. Indent the current guide's section links; the selection mark shows where the reader is, not a new group. |
| Metadata label/value | Same regular weight and size; use placement and neutral label contrast for hierarchy |
| Interaction reader | One scale: prose 16/26 for the prompt and Copilot's reply; body 14/21 for every label, value, time, count and explanation; section headings and the headings that name each of several replies (**Response 1**, **Earlier linked response**) 16/24 semibold. Regular and semibold only; semibold marks a name or a lead-in, never a second size. Controls keep the shared control role. Cards use the same prose and body roles. |
| Prompt | Regular, not bold italic |
| Exact code and API path | Deliberate monospace |
| Icon | [React Icons](https://react-icons.github.io/react-icons/), Lucide family, official 24-unit viewBox |

Keep the label with its value, the explanation with its evidence and the action
with its task. Missing optional facts need no empty row. Missing or conflicting
evidence that limits a conclusion must stay explicit. Don't repeat the same fact
in a badge, paragraph, warning and disclosure.

### Notices

Undo after Hide, the update offer and **WIRE updated** are one toast
(`.wire-toast` in [`web/ux-styles.mjs`](../web/ux-styles.mjs), timing in
[`web/toast.mjs`](../web/toast.mjs)).

- They stack at the lower right (24px in, 12px on narrow screens, where they
  span the width). A notice never takes focus; Tab reaches it from the top of
  the page.
- A 1px border in the control color (`--toast-edge`) keeps at least 3:1
  against the notice, the card under it and the page in every palette, Light and
  Dark, so it never blends into the row behind it. A layered shadow lifts it
  further; in Dark the surface itself is also lighter than the cards, with a lit
  top edge. Text and actions keep 4.5:1 on it.
- All three fade in and out over the same 280ms: in with an 8px rise, out in
  place. Reduced motion keeps the fade (a change of opacity moves nothing) and
  drops the rise; it deliberately outranks the page-wide reduced-motion reset.
- While list rows slide after Hide or Undo, the notices stay a live layer above
  them. Undo starts its fade only once its row is back, so the fade is seen
  rather than finishing while the list redraws.
- Text wraps beside its actions and never runs under them. One-line notices
  (Undo, **WIRE updated**) keep the action and Dismiss on the same line; a
  notice with a sentence (the offer) puts Dismiss beside its heading and its
  actions on their own line.
- A timed notice counts only while the tab is visible and nobody is using it.
  A moving pointer over it or focus inside it holds it; when they leave, at
  least three seconds remain. A notice that appears under a resting pointer
  isn't held until the pointer moves.

The Analyze home's **Go to top** and **Go to bottom** arrow uses the same
floating surface (`--toast-paper`, `--toast-edge`, `--toast-shadow`) on a 36px
round face inside a 44px target, with an 18px Lucide arrow. The page ground
fades in behind it over 72px so the content edge recedes rather than being cut.
It fades in over 220ms with a 6px rise and out over 320ms; reduced motion keeps
the fade and drops the rise and the smooth scroll. See
[Go to top or bottom](interaction-design.md#go-to-top-or-bottom).

### Problem messages

Every problem, limitation, missing-evidence or next-step message answers three
questions in plain words, in this order:

1. **What happened to this item.** Name the call, prompt, chat, report or
   setting the way WIRE shows it (`Call #4 · workiq-fetch`, a chat title, a
   date), with its count when there are several.
2. **Why, as far as the evidence goes.** State the recorded reason and keep its
   code or status. If WIRE can't tell, say so and list only the possibilities
   the evidence leaves open. Missing evidence is not a failure.
3. **What the person can do next.** Name the control and the screen, what it
   acts on and what they'll see afterwards. Prefer a control scoped to this item
   over directions to find a feature. If nothing in WIRE can change it, say so.

Write it for someone who doesn't know how WIRE stores data: no internal names
(`receipt`, `recollection`, `snapshot`), no bare "Try again" or "Read again"
without its object, and no "unavailable" without a reason or next step. Keep it
to two or three short sentences; the full diagnostic text stays in the reader.

Build block messages with `ux.problemMessage({ what, why, next, action, tone })`
from [`web/ux.mjs`](../web/ux.mjs). It shares the reader's problem edge,
inset and body type. `tone` is an outcome role (`failure`, `returned`,
`warning`, `unknown` or `neutral`), never a new color. The optional `action` is
an ordinary WIRE button or link whose words say what it does, for example
**Look for these 3 results again**. Status lines and disabled-control reasons
follow the same three questions in one or two sentences.

An arrow, chevron or icon may only accompany words that say what activating it
does (**View calls**, **Open call #4**). A status chip, measure or tool name
followed by an arrow is not a label: add the action words or remove the arrow.
Icon-only controls keep a visible tooltip and an accessible name that says the
action, and the same target size and focus as their peers.

### Interaction cards

An Analyze card is a glance row: it says in seconds who asked what, when, where
and how the calls went. Everything else is one click away in the reader.

| Column | Contents |
| --- | --- |
| When, who and source | Time and date, then the Human or Agent prompt label with its icon, then the source with its icon (for example **GitHub Copilot app**). Each item stays on one line. |
| Prompt | The prompt's first two lines, clamped with an ellipsis. |
| Outcome | The recorded outcome badge. Inside GitHub Copilot, **Ask the WIRE agent** sits under it at the same width. |
| Hide | One icon-only **Hide this interaction** utility. |

Hidden interactions live in the **Hidden** tab beside Results and Guide, shown only
while something is hidden. Its rows are glance rows on the same grid, without the
prompt; the **Restore** eye takes Hide's place, so every column lines up with Results.

Author and date:

- Every prompt has one of two senders, Human or Agent, with a high-contrast
  label and icon. A prompt whose sender WIRE couldn't read shows a WIRE problem
  message above the prompt instead, never a third sender.
- The prompt stays selectable text. A plain click on the row opens the reader;
  dragging selects.

Outcome:

- The badge is the shipped `ux.cardOutcome` status: blue with a circled check
  for recorded tool completion, coral with a circled cross for failed calls.
  Neither is a verdict on the prompt or the task. When every failure is on the
  card it reads **3 of 11 tool calls failed**.
- The badge isn't a second link. The row opens the reader, and on a card with
  failures it opens on the failed calls first.
- Reasons, codes, counted facts and next steps are in the reader's call
  results, never on the row.

Ask the WIRE agent:

- Inside GitHub Copilot every row with a record reference offers **Ask the WIRE
  agent**, visible at rest. On a row with failures it asks about all of them in
  one answer; on a clean row it asks the agent to analyze the interaction. The
  tooltip and accessible name say which.
- It keeps its shipped accent treatment, wire-mark glyph and the badge's round
  face (`--radius-pill`), height, inset and glyph slot, so the two read as one
  stacked pair with their glyphs on one axis.
- After sending, the control reads **Sent to your chat**; only a failure adds a
  visible line under it. Browser WIRE never shows the control.

Sources:

- Every row names its source, even when only the Copilot app supplies
  activity: the source is how someone recognizes where the request came from.
- Omit the source picker when only one source supplies activity, and name the
  app when someone is choosing which history WIRE can read.
- Keep provenance in saved reports.

Layout:

- Rows share one grid: the columns line up from row to row and every row is the
  same height for the same prompt length.
- Keep time, author and source quieter than the prompt; the badge is the only
  strong colour.
- The whole row is one link to the reader, like a search result row, and tints
  on hover. Keyboard focus rings the whole row. Ask and Hide sit above it with
  their own focus and hover.
- In a narrow list, such as beside the reader or in the Copilot panel, time,
  author and source become one line above the prompt and the outcome pair keeps
  its column.

In the reader:

- Group tool names separately from requested targets, operation and missing
  attribution. Keep the glyph beside its label.
- Align field labels with their first value and list targets vertically, one
  icon and name per line. The outcome belongs to the call, not to its targets.
- **Token usage** leads with Input and Output, for example 6,100 and 800 tokens. Input is what
  the prompt brought into the conversation, measured as each main-chat call's
  growth over the call before it; never show re-reads, setup sent again or the
  conversation total as the headline. A chat's first prompt includes Copilot's
  setup, sent once. Only when WIRE has no record of the call before the prompt
  and the cache wasn't reused does it show `Input unavailable`. The label stays
  that short: a ? beside it (hover or keyboard focus) says why, and the lines
  below give the amounts. No text runs past the reader's edge; long values wrap
  in their column. The reader links to the Help topic **How to read token
  numbers** (`/help?topic=tokens`).
- Use the same text scale for labels, targets and operations.
- Name the recorded operation (for example **Reply-all draft**); its exact API
  path stays in the call reader.

The report picker's activity cards keep their fuller layout, with the Problem
area and facts, because choosing evidence for a report needs them.

### Tool names

In the Tools summary, show exact names as plain text without icons, badges or
bullets. These are list items, not filters or reader links.

- Keep a repeat count inside its tool's label, as in `workiq-retrieve (2 calls)`;
  a single call reads `workiq-fetch`.
- Wrap labels as units where they fit, and let long names break rather than
  truncate.
- On a returned result layer the unit is results, not calls.

Tool names and counts also use plain text in chart legends, filters, reader
headings and comparison tables. Keep the glyph for an operation such as **Asked
Copilot**, not for the tool identifier `workiq-ask`. Search keeps its
result-category icon; a link or disclosure keeps its navigation cue.

### Surfaces and color

Use one restrained screen hierarchy throughout the application.

- Routine Analyze charts have separate quiet surfaces with each heading inside
  its group.
- Use a visible tone boundary and restrained edge in both themes. Keep chart
  heights content-sized and avoid nested card frames around individual rows.
- Individual interactions stay distinct, and contextual readers and open menus
  carry the stronger surface.
- Resting panels have no drop shadow. Notices (Undo after Hide, the update
  offer and **WIRE updated**) share one toast: see
  [Notices](#notices).
- Navigation uses neutral selection without an outlined card or redundant
  Workspace caption.
- Settings follows the shared page and section type scale.

#### React Analyze layout

The heading and controls, figures, list heading, interaction list and chart
group use the same workspace edges as the sidebars resize. The figures are one
quiet surface divided by its own edge, like the widgets below; see
[Figures above the list](interaction-design.md#figures-above-the-list).

- Keep Sort and the fold control together at the trailing edge of
  the list heading. When they wrap below the count, keep Sort beside the fold
  control and leave the full row available for the applied restrictions.
- The charts and the list each have one rounded surface. A single divider
  separates adjacent rows, without individual card borders or shadows.
- Each interaction is one glance row (see [interaction cards](#interaction-cards)).
  Failures, returned issues and their evidence are in the reader the row opens;
  routine rows need no four-state ledger.

The time chart, tool call results and usage each span the workspace in their
own row. Keep the daily call plot compact. Its labeled, linear axis starts
at zero and fits the dates in view; counts and outcome segments share it.

Give Analyze's activity and token charts the same card surface, heading inset,
column width and space between the baseline and its dates. Activity stacks
recorded outcomes and labels each total above its column. Token usage uses
one quantity color and a labeled token scale, with a baseline dot for a
measured zero and no mark for unavailable metering. Token usage opens on its
latest measured day. A 90-day page with no measured day says so in plain words,
names the dates and points to the page that has token counts, instead of
drawing an empty plot on the period's scale. Its reading and the
activity chart's tooltip share the floating surface, regular type and quiet
edge: exact date first, then the recorded count. Keep the pointer and date
axis clear; outcome colors still describe recorded completion or failure.

Label dates and counts on the time chart; the selected date range
belongs above the widgets. The four supporting breakdowns use paired,
content-sized columns, becoming a single column when needed.

Within a wide Work IQ tool calls or Response models card, four or more entries
read across in pairs: name, percentage and count together, bar underneath.
Narrow cards and shorter lists use one entry per row. Prompt authors always
uses one list. Services and operations keeps its service icons and bar layout.

#### Widget insets

Keep a balanced exterior inset above the first painted heading or control and
below the last painted row, track or axis label, including both model readings.

- Account for header hit areas, font leading and plot-frame whitespace rather
  than equating CSS padding alone.
- Use the established Services card as a peer. Don't stretch short cards or
  change plot scales to manufacture symmetry.
- In Response models, keep the measure switch in the heading, apart from the
  model rows. Give it its own line when the card is too narrow for the actions.
- The same rule applies to Trends' overview, chart and comparison-introduction
  cards.
- Settings forms, contextual dialogs and frozen report output keep their own
  spacing contracts.

#### Headings and the call reader

Screen headings use sentence case, including **Work IQ**. Keep branding, genuine
acronyms and recorded identifiers unchanged.

In the interaction reader, each call leads with its ordinal, tool and outcome.
Its returned entries form a subordinate group with aligned facts. Call service,
result service and their separate duration evidence keep their own meanings.

#### Outcome colors

Outcome words and icons accompany color.

- Card, reader, Analyze, Compare and Trends tool outcomes use a calm blue for
  recorded completion and a softened coral for failure. No result is a hatched
  neutral. Partial states keep a separate gold warning role, and missing evidence
  stays neutral.
- Every palette derives these from its own blue and failure hues in
  [`web/outcome-paint.mjs`](../web/outcome-paint.mjs): a deeper text shade for
  labels and a lighter mark shade for rings, strips and bars. Token counts and
  breakdown bars use one quiet quantity ink.
- Completion doesn't establish answer quality.
- Service colors identify services, not health.
- Agent and user authorship use their own roles, not service or quality colors.
- Forced colors keep explicit words, shapes and system focus.

Carry the role with the fact, not the page:

| Fact | Role |
| --- | --- |
| Recorded **tool completion** / **tool failure** | Text: `--tool-positive` / `--tool-negative`. Marks: `--tool-positive-mark` / `--tool-negative-mark` |
| Token counts and breakdown bars | `--outcome-quantity` |
| A **returned API issue** | `--screen-returned-issue`, even when its parent call completed |
| Partial or unconfirmed | `--warning` |
| Unknown | `--unknown` |
| Interactions with *either* kind of problem | A neutral chart ink, not a failure verdict |

Service and author colors identify the subject. Selected, pending and disabled
controls use interaction roles rather than success or failure colors.

#### Disclosure colors

- **Keep chat details** uses `--disclosure-risk` (red).
- **Mask detected details** uses `--disclosure-masked` (blue).
- Omitted text is neutral.

Use the same ink for the label, icon and action edge through the choice, preview
and confirmation. Tint a disclosure action with 7% risk ink mixed into its own
paper. A modal scrim dims only the background; never compensate by brightening
the underlying warning. A destructive commit has its own filled danger action.
These are screen roles, not new inks for saved documents.

#### Palettes and tokens

Current palette, material roles, font scale and geometry live in
[`web/tokens.mjs`](../web/tokens.mjs) and the existing component styles.

- Light screens use quiet cool-neutral surfaces. Dark uses separately designed
  petrol-neutral surfaces.
- Controls, selection and focus stay neutral rather than borrowing outcome
  colors.
- Dark service inks keep their identity hues with added lightness for contrast
  on selected surfaces.

Use tonal layers: give navigation its own rail, the workspace a ground, and
widgets and readers distinct reading surfaces.

- Charts need a track or plot well that stays legible inside the widget.
  Tool-name labels must not disappear when their enclosing row is selected.
- Test an outcome's text **on its fill**, and its fill and edge **against the
  actual card or reader**. A passing text ratio doesn't mean a layer is
  visible.
- Each palette's blue and coral still mean tool completion and failure; keep
  the check, cross and count.

Petrol & coral stays the default and the fallback. Settings > Themes separately
chooses Linen & graphite, Blueprint, Field notes, Midnight, GitHub Primer,
Copilot violet or Architecture ink in either Light or Dark.

- GitHub Primer follows github.com: gray page, white cards, a green primary
  action and Primer's blue links. Copilot violet uses lavender surfaces with a
  violet primary action. Architecture ink takes the graphite, navy, magenta and
  purple of WIRE's architecture diagrams.

- The screen palette catalog (`web/screen-palettes.mjs`) maps materials, control
  states, widget marks, series, services and authors to CSS roles.
- Names, result glyphs and count geometry aren't color-derived.
- The same roles paint compact, unbranded material samples without reading a
  user's activity.
- Screen-only `screenTokens` and `screenFontStack` stay separate from
  report-facing tokens, typography and frozen output.

### Icons and controls

Use the role map in `web/icon-roles.mjs` for navigation, actions, authors,
outcomes and services. A role identifies what the icon means, not its color or
file name. React controls and the static SVG adapter use the same React Icons
components and expose `data-icon-role` on the SVG.

- Keep icons decorative beside text. Give an icon-only control an accessible
  name on the control itself.
- Screen icons use a 1.5-unit stroke on Lucide's 24-unit grid, with round caps
  and joins. That gives a 16px cue a 1px line and a 24px heading a 1.5px line.
- Set weight in `iconProps`, not in page styles. Don't thin a glyph by fading
  it, shrinking its target or changing its weight when selected.
- Keep compact author and outcome cues at least 16px beside their text.

#### What a glyph means

- A circled check identifies a recorded success. A bare check at the trailing
  edge of an option marks the selected value, even if that value is a failure.
- Keep the leading glyph and its ink when hovering or selecting the row.
- Compare's mixed **Errors & failures** starting point uses an attention
  triangle, not a failed-call cross.
- Human and Agent prompt glyphs keep their author inks. A service glyph keeps
  its service ink even in Search, outside the chart legend.
- Navigation and ordinary actions inherit their control's ink; they aren't
  extra data categories.

Screen operation roles live in `web/operation-icons.mjs`. A recorded tool name
identifies the tool, not a service, a result or proof that a referenced API was
called.

- API discovery, schema lookup, agent discovery, retrieval and Copilot
  assistance use different glyphs.
- A named Graph action or function uses its own glyph only on a matching
  recorded action/function call.
- A schema argument, code reference, returned status or unknown name doesn't
  acquire an execution glyph.
- The role coverage test follows the analytics allowlists.

This rule is for screen glyphs, not all SVGs. WIRE and provider marks, profile
imagery, chart geometry and the versioned artwork embedded in reports keep their
own paint. Native form controls keep their platform affordances.

#### Glyph and target sizes

Decorative glyphs fit their text line without acquiring control-sized
whitespace. Keep official Lucide's 24-unit viewBox.

| Role | Painted size |
| --- | --- |
| Navigation glyphs at the default text size | 18px |
| Reader utilities and chart labels | 18px |
| Compact cues | 16px |
| Other established utility roles | 20px |

- The header's simple 20px panel-left glyph sits beside the brand and keeps its
  changing accessible expand/collapse name and state. Its 44px target stays
  beside the compact mark without widening the collapsed rail or reserving an
  empty navigation row.
- Interactive targets stay usable independently of their smaller painted face.
- The footer's three utilities use 32px-wide, 44px-high targets in a horizontal
  row on fine-pointer devices without touch. Touch and the stacked rail keep
  44px squares.
- Preserve focus indications, wrapping labels and the width available for the
  account name.

#### Evidence links and openers

- An Analyze row opens the reader as one link; it has no trailing arrows.
- On report-picker activity cards and in the reader, a trailing arrow opens
  supporting evidence. A completed count opens all the calls it counts,
  preserving any filter and original call numbers. A failure opens its recorded
  call; a returned issue opens its own entry.
- Hover and press tint only the arrow; keyboard focus outlines the link.
- Use the shared tooltip on an outcome link, anchored to its arrow.
  Noninteractive outcome labels have no arrow.
- Prompt openers keep the passage itself unpainted and selectable. Their eye cue
  signals reading; hover and press change the cue, not the text. Don't put a
  tooltip over the passage.
- Call disclosures similarly emphasize the chevron.

#### Choice fields

- Align the leading icon to the *first line* of the value. Use the same glyph
  slot and text gap in the popup and closed field.
- The trailing chevron belongs at the field edge, not next to the last word.
  Reserve one centered 16px Lucide chevron, an 8px gap and a 12px trailing
  inset.
- Choice fields use the screen field radius.
- A native picker keeps its native input, keyboard and touch behavior. Replace
  only its painted arrow; never show both.
- An open listbox points up; a dialog opener is still a button.

#### Page headings

The main Analyze, Trends, Reports and Compare headings use their existing
navigation glyph, at 24px with a 10px text gap. Keep the heading and focus node
mounted and update its text separately. These icons are decorative, not extra
controls. Settings, contextual readers and saved report headings don't acquire
one.

#### Button treatment

Choose the button treatment by what happens **here**, not by its label or HTML
tag.

| Treatment | Use |
| --- | --- |
| Filled | The main next step (for example **Prepare preview**). Fill doesn't mean a file was saved. |
| Outline | A secondary command such as **Choose chats**. |
| Cautionary outline | **Review deletion**. Reserve the filled destructive treatment for the final deletion. |
| Quiet link with a trailing arrow | A shortcut to another workspace. |

Green on an eligible update means an update is available, not that it has run.
Tabs, switches, icon-only utilities and chart marks keep their own interaction
patterns.

Use the shared `.primary` role for a filled CTA, including in studies using WIRE
styles.

- Its label and inset `::before` face need the same role. Changing only the text
  color can leave white lettering on the ordinary paper face.
- Check contrast against the **paint under the letters** in rest, hover, press,
  focus and pending states, including ancestor opacity.
- Keep normal-size button text at 4.5:1 or higher. When disabled, mute the
  boundary, not the legibility.

#### Text actions and hover paint

Ordinary text actions share an 8px corner, 12px side padding and an 8px
icon-to-label gap.

- At default text size a 32px face sits inside a 44px target. Let the target
  grow with wrapped or enlarged text.
- Keep widths content-sized and preserve geometry when focus, hover, press or
  pending paint changes.
- Hover and press tint the existing face, not the transparent space around it.
- For a directional row, keep its arrow visible and tint its surface or ink on
  hover and press. Don't underline or embolden the label. Keyboard focus keeps an
  outline.
- The underline below an active section marks location. An underline inside
  prose or evidence identifies a link even without hovering.

Keep hover paint close to its subject. Section links highlight just the icon and
label; sidebar utilities highlight a small face around their glyph, not the full
target. A navigation or search result row can highlight its whole surface when
activating anywhere on that row opens the same item.

#### Switches

Use the same 44×26px track and round, sliding thumb for a binary setting.

- Keep its target at least 44px high. On and off are visible in position and
  theme-aware contrast.
- In the header and Settings, the theme switch leaves 10px between its 16px sun
  and moon. Its 20px disc centers on the selected icon, with 4px of space inside
  the track border.
- Disabled inputs keep their state, with a dashed boundary. Pending copy stays
  with the setting.
- A list option, radio, disclosure or section link isn't a switch.
- Settings > Sources lists every source in one frame with shared dividers, not a card each. Where the pane has room, **Schedule** is one row of labelled choices.
- In Settings > Sources, each approved source's heading ends with its switch and one state word: Running, Paused, Collection paused, or the problem that stops it. The switch shows that source's own choice, so pausing all collection leaves it on. An unapproved source shows Not connected and a Connect button instead. A change in flight replaces the state word with the shared update spinner and Connecting, Pausing or Resuming, plus "This may take a few seconds." under it; the switch waits for WIRE's answer.

A reply-saving draft previews the requested choice:

1. From submission until confirmation, the switch shows the last confirmed
   setting. An unknown outcome isn't a rejection.
2. After Save, the switch shows the confirmed choice but stays disabled until
   WIRE rereads the source and its reply-saving settings.

#### Toolbars, fields and choice rows

- Toolbar buttons, selects and numeric fields use a compact painted face inside
  their full target. Keep text and icon baselines aligned, and let targets grow
  with enlarged text.
- Number fields size to their page digits rather than taking a wide fixed slot.
- A direct page jump keeps its native validation, Enter behavior and visible Go
  to page action. PDF paging keeps its existing commit behavior.
- Checkboxes and switches use the setting-state color, not outcome colors.
- On painted choice rows, leave the same 12px inside the leading and trailing
  edges as in filter menus. Dense chart legends use the smaller 8px inset and
  keep their value tracks separate.
- Align a leading radio or checkbox with the **first line of the label**, not
  the middle of its explanation.
- The label owns the full target. Enlarging the target shouldn't stretch the
  glyph.
- Keep hover, pressed, selected and keyboard focus distinct. A smaller painted
  control isn't permission to remove its focus ring or hit area.

#### Control panels

Compare a new control panel with the **Trends > Dates > Custom dates** editor and
the **Reports → Formats** menu.

- A field label belongs above its input, clear of the painted focus ring.
- A checkbox label belongs beside its box within one clickable row.
- Align peer field edges, give groups more room than a label and its value, and
  align Apply/Cancel to the panel's trailing inset.
- Reflow fields when text grows rather than shrinking labels or widening every
  panel.
- Check keyboard focus on each field in the *open workspace*, not only in a
  crop.

### Brand assets

The screen and README use the selected Magenta Human Path symbol and custom
WIRE path lettering in the self-contained `wire-lockup` SVGs.

- There's no expanded-name tagline in the artwork; the README explains Work IQ
  Request Explorer in surrounding text.
- The application keeps Asta Sans for ordinary UI.
- Hover or keyboard focus on the existing logo-home link shows **Work IQ Request
  Explorer** through the shared tooltip owner. This brand description stays
  separate from the neighboring navigation control's help.

`assets/wire-brand.json` is the current vector artwork and palette source.
Regenerate current lockups and compact icons with
`node scripts/build-brand-lockups.mjs`.

The README, Architecture and plugin guide diagrams come from
`scripts/build-doc-diagrams.mjs`. Edit the script, not the SVGs, and run it to
regenerate them.

- The full and compact assets share symbol coordinates so the sidebar glide stays
  registered.
- The favicon supports the system color scheme; the inline compact mark follows
  WIRE's chosen theme.
- Contours use deliberate lines and curves, not pixel-by-pixel raster traces.
- Inspect at README size and enlarged scale as well as in the compact sidebar.

The older `wire-wordmark` and `wire-report-brand-v1` SVGs are immutable
historical report inputs.

- New reports declare `presentation.brandVersion: 2` for the clean-contour Human
  Path artwork.
- Version 1 keeps the original Human Path rendering; unversioned snapshots keep
  the older wordmarks.
- Don't apply current branding globally to historical report snapshots.

## Chart reading

| Measure | Encoding |
| --- | --- |
| Amount | Linear from zero, without perspective, minimum slices or inflated tiny bars |
| Zero | No data paint |
| Overlapping service associations | Bars, not a 100% composition |
| Exclusive recorded outcomes | May use a ring |
| Tiny mark | Exact counts and accessible table links remain usable |

### Hover and readings

Every chart mark, legend row, value and bar uses one reading on the shared
floating surface: the name first, then the share with its count of the true
denominator, then what the row means.

- Keep reading text at 4.5:1 contrast or higher. Where the floating surface
  matches the chart or dialog, its one-pixel edge provides at least 3:1 contrast.
- Reading a mark keeps its exact geometry. Other marks in the same chart recede;
  never add a stroke, brightness change, scale or plate.
- A reading never covers the figures it explains or a neighbouring control. Rows
  with a bar read above the bar.
- The ring's total is part of the ring: a circular target in the hole with an
  ink change and a hairline circle, never a tile behind the figures.
- Paper gaps separate ring slices and stacked segments without widening them.
- Trends lines mark only where a run ends or stands alone; the day being read
  gains its point and a dashed guide.
- Readings fade in briefly; reduced motion shows them at once.

[Analyze Guide](interaction-design.md#chart-guide) connects values to definitions
and exact evidence. Trends has its own [Chart guide](interaction-design.md#trends).

### Trends layout

Trends places a visible measure index beside the working chart.

- At narrow widths the names wrap above the chart, not into a chooser.
- Errors & failures comes first. A fresh sidebar entry starts on Overview with
  Errors & failures.
- The section row pairs each icon with a label; an underline identifies the
  current section.
- Keep the dated population beside the measure name. An incomplete service name
  is a limit on that count, not a general warning below every chart. Put the
  counting details in View daily values.

### Marks and series

Named legend controls change what is drawn without changing the population.

- Columns use a zero baseline. Center each day's bars together above its date,
  in legend order. A service with no bar must not leave a hole between its
  neighbors.
- Keep numeric labels on their bars, with names in the legend and exact reading.
- Straight lines use the same observations; a missing measurement breaks the
  line.
- Chart type, unit, population and selection are independent.
- Select a value to reach its exact calls without maximizing.

### Workspace toolbar

Keep workspace commands at the right content edge on Analyze, Trends and
Compare. Keep accepted scope on the left where it adds information; don't repeat
it just to fill the row.

- Filters uses the same outlined button.
- Keep Guide with navigation and display choices by the measure title.
- The plot shares the chart card's surface, not a second palette-colored
  rectangle.
- An empty period uses a compact dated explanation and optional jump to real
  activity.
- Dates opens the 7/14/30/custom choices. Never substitute a pending date or
  filter for the last accepted facts.
- Compare measures uses one accepted scope for both series. Overlay only
  matching units and denominator bases; otherwise align dates on separate
  scales.
- **Show or hide charts** belongs in the workspace toolbar. Its checkboxes add
  separate charts below the selected measure; **Open all charts** opens the
  full-width stack with sizing controls.

### Axes, labels and collapsed widgets

The same chart owner serves overview and maximized reading.

- Daily ticks use month and day, except Today. The compact index may show fewer
  tick labels while keeping the full set of dated marks. Hover supplies the exact
  date.
- Measure label widths at the screen's 14px axis role, and scroll locally instead
  of thinning dates, shrinking text or scaling an old SVG.
- Isolated observations may use a small dot. Never connect across an unknown
  day.
- A value label reads over the gridlines: an outline in the plot's own surface
  color knocks the line out behind its digits, so the line never cuts a number.
- Duration charts use one unit for the axis and labels, as the call reader does:
  milliseconds while every value is below a second, seconds otherwise. Exact
  readings keep the recorded milliseconds.
- Author rows stay aligned. Keep "Search and retrieval" whole, moving its value
  and bar below when needed.
- Avoid explanatory subheaders: titles, named measure controls and units carry
  the meaning. Consequential uncertainty stays visible.
- Use "Tool calls" for the daily-call widget.
- Collapsed widgets show their title, applied range and sizing controls, never
  metric figures or explanatory labels. Keep row heights consistent.
- Center sizing glyphs in separate targets of at least 44px, with an 8px gap.
  Don't offset the glyph independently of its hover or focus surface.

### Count and share rows

Count/share widget rows show the percentage first, then the count in
parentheses. Use the complete qualifying population, never the visible rows or
largest bar.

- Response models use all matching interactions, including missing model names.
  Models and services can overlap.
- Model rows use the selected Copilot app account's catalog name for the exact
  recorded ID. When no name is available, show the ID once. A missing ID stays
  distinct. Names never merge rows. The recorded ID appears on hover and
  keyboard focus; filters, saved reports and attribution keep it unchanged.
- Live period outcomes keep their pre-outcome-filter denominator and comparison
  precision.
- Time-bucket totals, standalone totals, durations, unavailable or incompatible
  shares, exact-data columns and frozen report presentation keep their own
  meaning.

## Motion, focus and text

The left rail, narrow drawer, Filters, Chart guide and right contextual surface
share a reversible 320ms glide.

- This navigation policy runs under either browser motion preference and has no
  separate user setting.
- Other controls and reader folding keep their own reduced-motion behavior.
- Don't change operating-system preferences.

Menus open from their control, and controls answer a press. One set of
`--motion-*` tokens in `web/tokens.mjs` times all screen motion on one ease-out
curve, `cubic-bezier(.16,1,.3,1)`. Only opacity and transform move, so motion
never shifts the layout. The shared rules live in `web/motion-styles.mjs`.

| Motion | Treatment |
| --- | --- |
| Menus | Dropdowns, Trends **Filters** and **Charts**, the saved-report **Files** menu, **Add to report**, the Documentation picker, **Feedback** and the account menu fade in over 260ms and grow from 95% over 280ms. They grow from a point just past the trigger's edge, which reads as a short 8px drop from it; a menu placed above its trigger grows upward. They fade out over 140ms, but stop taking input the moment they close, so the next key, click or scroll goes to the page at once; under reduced motion they close at once. The account menu keeps its own short close. The account menu's **Theme** slides out from its row over 200ms. |
| Press | A press tints the control's existing face in 100ms and eases off over 200ms. The control's size and position never change (see [Text actions and hover paint](#text-actions-and-hover-paint)). |
| Lists | Interaction cards and **Saved library** rows fade in with a 12px rise, 50ms apart, the first eight only. They enter on first view, another page or a changed filter. Rows already shown never replay: not after a refresh, an Undo after Hide or a return to the same list. Search results stay instant because they change as you type. |
| Hover and paint | Color, border and shadow changes take 200ms on the same curve. |

- Selected navigation and open selects may have a faint top sheen. Don't apply it
  to data marks, resting panels or frozen reports.
- Reduced motion: menus only fade in, over 120ms, and like the notices this
  outranks the page-wide reset. Lists appear at once. Other added movement is
  removed.
- Focus rings never animate.
- Don't animate an exit at the expense of immediate private-content clearance.

Docked motion changes actual main-column geometry on the same clock, including
reversal. Anchor compensation yields to new input. Replacement keeps the current
owner rather than replaying entrance; authority loss clears private content
immediately instead of keeping an exit animation.

| Interaction state | Treatment |
| --- | --- |
| Hover, persistent selection/current page, keyboard focus | Visually distinct meanings |
| Tooltip | One dismissible, hoverable owner on the floating surface; no obscured action |
| Activation | Dismiss old help without stealing focus |
| Long text | Labels/values wrap; code may scroll locally |

Never shorten source content to satisfy a layout assertion or shrink typography
and targets to make a screenshot fit.

## Check a screen change

Use the normal renderer and invented data. Follow the affected task through
Back/Close and any failure or unavailable state. Check focus, scrolling and
layout during transitions, plus both themes and a narrow or enlarged-text view.

Activity-reader, report-sidebar, Search, period-comparison, navigation, Settings
and withdrawal browser suites cover these paths. For report-output changes,
also inspect the saved files using the [report contract](report-contract.md).
