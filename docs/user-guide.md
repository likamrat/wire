# Use WIRE

Use WIRE to inspect recorded Work IQ activity, find saved text and prepare
reports from your local GitHub Copilot app and GitHub Copilot CLI history.

Follow [setup](../README.md#getting-started) first. For WSL or a second instance beside
Windows, see [platform setup](development.md#windows-wsl-and-linux).

**Contents**

- [Pages and addresses](#pages-and-addresses)
- [Connect local history](#connect-local-history): [Copilot CLI](#connect-a-copilot-cli)
- [Analyze](#analyze): [charts](#read-the-charts), [prompt authors](#prompt-authors),
  [failed calls](#failed-calls-and-returned-entries), [calls without a result](#calls-without-a-result),
  [filters and dates](#filters-and-dates),
  [services](#services-and-operations), [activity over time](#activity-over-time),
  [token usage](#token-usage), [Guide](#analyze-guide), [homepage layout](#homepage-layout)
- [Inspect an interaction](#inspect-an-interaction): [calls and results](#calls-and-results),
  [tokens](#tokens-and-returned-text), [token numbers](#how-to-read-token-numbers), [prompt sender](#prompt-sender),
  [archived and deleted chats](#archived-and-deleted-chats),
  [reader size](#resize-or-maximize-the-reader), [hide and restore cards](#hide-and-restore-cards)
- [Trends](#trends): [period and activity](#choose-the-period-and-activity),
  [measures](#read-the-measures), [compare two measures](#compare-two-measures),
  [what each chart measures](#what-each-chart-measures), [inspect a change](#inspect-a-change),
  [several charts](#show-several-charts)
- [Compare](#compare)
- [Make a report](#make-a-report)
- [Find saved text](#find-saved-text)
- [Settings](#settings): [search settings](#search-settings), [update WIRE](#update-wire),
  [themes](#themes), [defaults](#wire-defaults)
- [Collection, privacy and account](#collection-privacy-and-account)
- [Help, Feedback and the sidebar](#help-feedback-and-the-sidebar)
- [Documentation](#documentation)

## Pages and addresses

Open the address WIRE prints to start in **Analyze**. Bookmark `/trends`,
`/reports`, `/compare` or `/settings` to start on another page. Settings
categories and [Documentation sections](#documentation) can be bookmarked too.

Dates and filters change the results, not the address. A copied address opens
the page in a fresh tab with its own defaults, not your filtered results. Older
date and filter links still open their original scope with a clean address.

You can copy an ordinary interaction's address or refresh its reader. WIRE
reopens the same record only while it is still in the same local store. The
address doesn't contain its chat or record ID.

Search words, exact calls and source-specific filters stay private. Use
**Back** in the same tab to return to them. They live only in the open page,
never in browser history, so a reload or a copied address doesn't bring them
back. WIRE then says so and shows a broader result only if you choose **Open
this view without the private selection**.

## Connect local history

Choose **Review and connect** to check the source before WIRE reads your history.
If you choose **Not now**, nothing connects. You can start later from Analyze
or **Settings > Sources**.

<img src="images/first-connection.png" alt="Connect your Copilot history, with Review and connect and Not now." width="561">

1. Under **GitHub Copilot app**, check that **Metadata database** (`data.db`)
   and **Chat history folder** (`session-state`) point to the Copilot app you
   want to read. If a suggestion is wrong, choose **Browse** beside it to pick
   the file or folder, or type its full path. Picking a path doesn't connect
   anything.
2. Leave **Token records** on if you want token counts for older chats. WIRE
   reads the counts Copilot already recorded in the file shown there. Reading
   them uses no tokens and costs nothing. Turn it off if you'd rather WIRE
   didn't read that file.
3. Under **Schedule**, set **History to include** (7, 30, 90 or 120 days)
   and **Check frequency**.
   **What approving allows** lists what WIRE will read. When it's right, choose
   **Approve source and start collection**.
4. Choose **View activity**. Analyze shows calls as WIRE saves them. The first
   read can take a few minutes.

<img src="images/sources-new-connection.png" alt="Sources for a new connection. GitHub Copilot app: suggested paths with Browse beside each, Token records on, and Include archived chats and Include deleted chats off. Windows CLI: Not connected, with a Connect button. WSL CLI: Not found on this device. Claude Code and Codex: Coming soon. Below them, the schedule and What approving allows." width="744">

Approval covers this instance and these local files. WIRE doesn't rerun prompts,
make new Work IQ requests or connect to Microsoft 365 Chat or Cowork. Saving
Copilot replies is off by default and has its own control under **Settings >
Privacy & saved data > Recorded replies**.

Token records apply the next time collection reads a changed chat. For chats
already read, [check which totals WIRE can count](collection.md#count-tokens-in-chats-already-read)
before deciding whether to save them. If WIRE can't identify the Copilot
account, the source still connects and token records stay off. To change them
later, see [Token records for a connected source](#token-records-for-a-connected-source).

If something looks wrong:

| What you see | What to do |
| --- | --- |
| A source is missing or a read failed | Read the reason in Settings. If the source settings **were not saved**, correct the paths or restore access before approving again. |
| A change is **unconfirmed** | Check the current connection in Settings. Don't repeat the approval while its result is unknown. |
| Some calls are missing | Open **Collection status**. It shows which history is pending, blocked, missing or only partly checked. Collection can be on before older history has finished. |

Dismissing the welcome lasts for this browser at this WIRE address. Reopening
a configured instance doesn't resume paused collection. A second instance has
its own approval, settings, collection progress and saved reports.

### Connect a Copilot CLI

WIRE can also read the GitHub Copilot CLI on Windows and in WSL. Each one is a
separate source with its own approval. Its chats are never merged with the
app's or the other CLI's.

1. Open **Settings > Sources**. Under **Local sources**, choose **Connect**
   beside a CLI marked **Not connected**, or expand **GitHub Copilot CLI
   (Windows)** or **GitHub Copilot CLI (WSL)**.
2. Check **Chat history folder**. If the heading says **Not found on this
   device**, choose **Browse** or type the folder's full path.
3. Choose **Approve source**. **Approve GitHub Copilot CLI (Windows)?** lists
   what WIRE will read. Choose **Approve**, or **Don't approve** to leave it
   unread.

WIRE reads a WSL CLI only while its distribution is running; it never starts
WSL for you. Until then, the heading says **WSL isn't running**.

A CLI's token counts come from each chat's own records. Chats from older CLI
versions have none, so their token usage shows as unavailable, not zero.
Counting tokens in chats already read covers app chats only.

When WIRE finds a CLI you haven't connected, Analyze shows a one-line notice,
such as **GitHub Copilot CLI (Windows) found.** Choose **Review and connect**
to open **Settings > Sources**, or **Dismiss**.

<a id="read-the-overview"></a>

## Analyze

**Analyze** shows recorded outcomes, activity over time, token usage, tools,
services, available response-model names and prompt authors. The interaction
list follows the same filters.

Open **Filters** to narrow the view by Dates, Tool, Service involved, Outcome or
Prompt author. **More filters** holds the additional choices.

![Analyze shows 20 tool calls over 11 days: 15 completed, 4 failed and 1 had no recorded result. The reading for Tool failed shows 20% (4 of 20 tool calls).](images/analyze.png)

### Read the charts

When Analyze opens, the charts build to the recorded counts. This isn't
collection progress. With reduced motion, the final values appear immediately.

Read the number above a daily column for that day's calls. In the example,
November 23 had three, and November 20 had none. The ring and strip under
**Tool call results** cover all 11 days.

Hover over **Tool failed**, or focus the label with the keyboard. Its reading
shows **4 of 20 tool calls**. The blue segment counts completed calls; the
coral segment counts failures. The striped segment means **No result
recorded**. Even when a segment is tiny, its label gives the exact count.

Select an outcome to inspect its calls, or the total in the ring to list them
all, eight per page. Open a call by its tool or path. Returned entries keep
their own statuses. **Show all matching activity** takes you back to the
interaction list.

In the charts:

- Select a model or author to see its matching interactions.
- Select a segment of a dated bar to see that result for the interval.
- Selecting a zero opens the chart definition instead of a list of records.
- With two or more sources, **By source** beside **Over time** counts each
  source's calls. A chat belongs to one source. Select a bar to see that
  source's calls.

An interaction groups a prompt with its recorded calls. One interaction can
contain several calls, and one call can involve several services, so service
shares can overlap. When you read the numbers:

- Tool completion means the source recorded completion, not that the answer was
  correct.
- Returned API entries, Graph call sites and HTTP recorder captures have their
  own units. Don't add them to tool-call totals.
- In **Response models**, hover or focus a row to read the original model ID.
  WIRE shows the name from your Copilot app account, or the recorded ID if the
  app has no name for it. A missing model ID doesn't mean zero usage.
- Breakdowns show the percentage first, with the count in parentheses. On wide
  tool and model cards, read each pair from left to right, then down.
- Model percentages use all matching interactions, including those without
  model names. An interaction with several recorded models counts under each.

### Download a chart

To put a chart in a slide, document or message, choose the download button
(**Download chart as PNG**) in the chart's header, next to **View trend** or
**View by day** and the collapse arrow. Your browser saves a high-resolution
PNG named after the chart, such as `WIRE-Tool call results.png`.

The image matches what you see: the chart title, the dates and filters in use,
and any switch or day reading you've selected. Buttons, menus, hover tips and
scrollbars are left out. If the chart scrolls sideways, the image shows the
part in view. Check the tool, model and author names it shows before sharing it.

The button appears on charts with data. Collapse a chart and it hides until you
expand it again. Trends and Compare charts have the same button; see
[Trends](#download-a-trends-chart) and [Compare](reporting.md#read-the-changes).

The download saves one chart, not the whole page, a table of values or the
interaction list. To share findings with their supporting calls,
[make a report](reporting.md). If WIRE can't create the image, a message says
why. For a chart too large for a sharp image, narrow the dates or filters and
try again.

### Prompt authors

**Prompt authors** counts each originating interaction once across all matching
pages.

- **Human prompts** came from a person.
- **Agent prompts** came from an agent, or Copilot sent them itself: a
  schedule, automation, autopilot continuation, skill or system message.

Every prompt has one of these two senders. If WIRE couldn't read the sender
from Copilot's record, that's a problem in WIRE, not a third kind of prompt:
the widget counts those prompts below the rows and each card says why.

Calls and follow-ups don't add prompts, and missing prompt text alone doesn't
change the sender.

In the reader, **Source** shows whether a call links directly to the prompt or
is grouped by message order. A skill or system message before a call doesn't
tell you who asked for the work.

### Failed calls and returned entries

Find the prompt in the list and follow its outcome link. The right-hand reader
shows the tools, services and results.

Notes such as **1 tool call failed** and **Reported result issue** point to
different problems. A tool call can complete and still return an error for an
individual item.

On an Analyze card:

- **2 tool calls failed** opens both failed calls. The **Problem** area names
  the affected calls and shows what went wrong. When Work IQ recorded a reason,
  the card quotes it with its code, says what it means (for example, Work IQ
  stopped waiting for a slow service) and what you can do, which is usually to
  ask Copilot again in that chat. If WIRE doesn't recognize the error, it says
  so and keeps Work IQ's words. If Copilot couldn't deliver the call to Work IQ
  at all, for example because the connector's address answered **HTTP 404 Not
  Found**, the card quotes Copilot instead and says Work IQ never ran the call.
  If no reason was saved, the card says so. When an earlier WIRE saved a
  failure without reading its reason, collection reads that call's error again
  from the chat's history after you update, once, and the card then shows it;
  you don't need to do anything. If the chat's history is gone, the card keeps
  saying the reason wasn't saved.
- The **Problem** area also counts how many of the request's tool calls
  completed, for example **Tool calls completed in this request: 25% (1
  of 4)**. Under each failure, it adds what WIRE counted: how long the calls
  ran when several failed the same way, how the other calls to the same tool
  did in that request, and how often that tool failed the same way across
  everything WIRE kept, with dates. For example: "Of the workiq-ask calls WIRE
  kept since Sep 8, 9.3% (5 of 54) timed out, in 3 requests from Nov 9 to
  Dec 3." These are counts, not a diagnosis of the cause. The reader shows the
  same facts.
- **Returned entry 2 · HTTP 400** opens that particular result, not the first
  error or another entry with the same status.

Open the reader for the full retained wording, code and status. Beneath the
reason, **What you can do** gives the next step, and **What this means**
explains the error when the reason doesn't already.

### Calls without a result

**No result recorded** means WIRE saved the call but has no result for it. That
isn't a failure. The card's **Problem** area and the reader say what happened,
why as far as the chat's history shows, and what you can do:

- **The request was stopped before this call finished.** Copilot recorded the
  stop, for example when you stopped the request in the chat. There's no
  result to recover; ask Copilot again in that chat.
- **WIRE couldn't read the result of this call** or **WIRE doesn't have the
  result of this call**, with **Look for this result again**. The chat's
  history has entries over 1 MiB that WIRE skipped or may not have read. CLI
  collection skips them; for an app chat, an earlier WIRE may have collected
  that part without noting whether it read them. Choose **Look for this result
  again** to open **Check chats for missing calls** with that chat and day
  already chosen. **Preview what WIRE finds** lists the results WIRE can
  restore, up to 64 MiB each, and nothing changes until you confirm. A long
  chat's history is read in steps; choose **Read next part** until the preview
  is ready. If the Copilot app keeps saving its chats while WIRE reads the
  list, the dialog says so and offers **Read chats again**; the chat and day
  stay chosen.

  If the check can't restore the result, confirming (or **Record what WIRE
  found** when nothing needs restoring) makes the card say what the check found
  instead of offering it again. A result that didn't match its call names what
  differed, such as a Copilot hook step with a field WIRE doesn't expect,
  followed by the rule's ID in parentheses. An entry WIRE couldn't read says
  why, such as "nested too deeply".
- **WIRE couldn't read the result of this call** or **WIRE couldn't use the
  result of this call**, in an app chat, with no action. An entry is over
  64 MiB, a large entry uses a field WIRE doesn't recognize, or a result didn't
  match its call's recorded start and steps. WIRE can't recover these;
  Copilot's reply in that chat may show what the tool returned.
- **Copilot hasn't saved the result yet** or **WIRE hasn't read the result
  yet.** A later check fills it in if Copilot recorded one. You don't need to
  do anything.
- **Copilot didn't record a result for this call.** WIRE read the whole chat
  and found nothing, so there's nothing more to recover.

To list them all, open **Filters** and choose **No result recorded** under
**Outcome**. Above the cards, WIRE groups the calls by cause, with **Look for
these N results again** only where looking again can help.

When an update lets WIRE read results it couldn't before, collection reads
each chat it collects that still has a call without a result again, once,
whatever the call's date, and fills in the results it can now use. It adds no
other activity from before your collection window. You don't need to run a
check or confirm anything. A chat whose history is over 64 MiB isn't reread
this way.

### Filters and dates

Analyze Filters, Trends, Reports and Compare share the same date choices.

1. Open **Dates** and choose a preset, or choose **Custom dates** to edit below
   the presets.
2. For custom dates, select a start and end on the calendar, or type them.
3. Choose **Apply dates**. **Cancel** keeps the previous range.

In Compare, select a period's date label to edit just that period.

- Custom dates include both days in the time zone chosen under
  **Settings > Regional > Time zone**.
- Today is the latest date you can use. **This week** and **This month** also
  end today.
- Dates filter retained activity. They don't approve older source reads.
- Missing history and records without qualified times stay marked as such. No
  matches means no matching retained evidence, not proof that no activity
  occurred.

Author and Outcome choices remain a draft until **Apply**. **Reset filters**
clears browsing restrictions, not collected activity or report selections.

When two or more GitHub Copilot sources have activity, **Source** appears
beside **Prompt author**. Choose **App**, **CLI (Windows)**, **CLI (WSL)** or
any combination; **All sources** shows them all. The choice applies at once
and combines with your other filters.

**Filters** also shows how much history WIRE has checked. A routine partial
check stays there while results are available. An empty result can explain
what history was checked; an actual read error still appears with the results.

To read one conversation:

1. Open **Filters** and expand **More filters** if needed.
2. Choose **Chat**. In a long list, type part of its title to narrow the
   choices.
3. Choose the row. Escape leaves the selection alone.

A chat is a conversation recorded by the Copilot app or CLI. A WIRE sign-in session
controls access to this local instance. Choosing a chat doesn't switch
accounts, sign out or read new history.

The chat filter isn't kept when you reload the page. WIRE says so and offers
**Open this view without the private selection**; choose it, then pick the chat
again.

### Services and operations

In **Services and operations**:

- **Search endpoint** means the recorded path identifies a search endpoint.
- **Search requested** means the tool requested a search without naming a
  target app.
- **Business app not named** means the recorded path was `/businessapps/me`;
  WIRE can't identify the app.

Each row opens its matching records. A call with several targets can appear in
more than one row.

On an interaction card, an operation or service detail with a right arrow opens
the matching call:

- **API discovery**, for example, opens the call that looked for available
  paths, not a later call that fetched data.
- **Exchange ID conversion** identifies a request to convert item IDs. It
  doesn't identify the mailbox item.
- If several calls match, the link says **first of N calls**.
- Without a matching retained call, the label has no link.

To inspect a path:

1. Choose **Guide > Paths and operations > See exact numbers**.
2. Select the path or batch, then open the matching interaction.
3. In the reader, expand a numbered call to see its target and result.

Read the targets and outcome on the individual call rather than inferring them
from the interaction summary.

### Activity over time

The **Work IQ tool calls over time** chart shows individual calendar days by
default, even with All dates or a long range.

- If the days don't fit across the chart, scroll horizontally. The numbered
  axis starts at zero and fits the days in view. The total above each column
  is the exact count; scrolling doesn't change the filters or totals.
- Long timelines show up to 90 intervals at a time, starting with the latest
  dates. Scroll within that window, or use **Earlier dates**, **Later dates**,
  **First dates** and **Latest dates** to reach the rest.
- The window names its dates. Totals and filters still cover the whole selected
  period, and paging doesn't change which interactions a report includes.
- If an old link points outside the current dated activity, **First dates** or
  **Latest dates** returns to its recorded dates without clearing your filters.

**Guide > Activity over time > See exact numbers** has the window's exact daily
rows and the dated total for the full selected period.

A zero means no qualifying retained calls that day, not proof that no activity
occurred. Undated calls stay outside the timeline.

Existing links that explicitly request weekly or monthly grouping keep that
interval when dates change. Compare's separate Day/Week/Month control doesn't
change Analyze.

### Token usage

**Token usage** labels each day in the chosen range, including
days without a count. Scroll along the date axis on narrow screens or long
ranges; periods over 90 days have earlier and later windows. A column shows a
positive token count; a dot on the baseline marks a measured zero. Hover over
a column to see its date and count. Tap a day or use the arrow keys to inspect
it. On a day without a mark, the reading distinguishes activity without a token
count from no matching activity. WIRE doesn't estimate missing usage.
Click or tap to hold a reading, then select its date to open the evidence in
Trends. Choose **View by day** for the whole period.

For a missing reading, select the date, then the counted action in Trends
(for example, **View 2 calls**) and open the affected call. You can also select
**No verified token count for this prompt** under **Model tokens** on its
Analyze card. When the card adds **See why and what to check**, the reader
offers **Check this chat log**. It
reads only that interaction's approved Copilot app chat and saves nothing. It
isn't offered while the card shows **Response in progress** or **No count yet**. If
the chat log can't establish the total and **Token records** is approved, it
also reads that chat's rows in Copilot's token records file, and nothing else
from that file. Review the total and **View model calls**,
then choose **Save count** if you want to add it. Cancel leaves it blank. A timed-out tool
can still have model usage. If a model call has no count, or the log stops at
a tool request without showing where the interaction ended, WIRE explains why
it can't save a total.

Choose **Most tokens** in **Sort** above the Analyze list to put the largest
total across all model requests first. Interactions without a token count come
last. Each card shows the input Copilot added and its output; see
[How to read token numbers](#how-to-read-token-numbers).
In **Response models**, choose **Token share** to compare each model's share
of the recorded tokens. Select a model to see only the interactions with token
counts for that model. **Interactions** also includes uses without token counts.

In **Interactions** mode, choose a model to show its cards. Open **Filters** to
see or remove that model under **Applied filters**. This narrows the card list;
the chart still shows all models in your date range and other filters.

### Analyze Guide

Under **Analyze**, choose **Results** to inspect activity or **Guide** to read
about recorded outcomes. The underline marks the current section. **Refresh**
and **Filters** apply to Results and stay out of the Guide.

- Pick another topic beside the explanation, or use **Topics** on a narrow
  screen.
- Worked examples illustrate distinctions, such as a completed call returning
  an error for one item. They aren't records from your activity.
- **See exact numbers** shows values in your current scope, with matching
  records where available.
- **Results** or browser Back returns to the same filtered results and reading
  position.

**Settings > Analyze > First Guide topic** chooses whether the Guide opens at
recorded outcomes (the default) or the last topic read in this tab. This
preference doesn't change the charts.

<a id="analyze-homepage-layout"></a>

### Homepage layout

Use the arrow at the right of any Analyze widget, including Interactions, to
collapse or expand it. **Collapse all** and **Expand all** beside Refresh
change all visible widgets at once. Each heading and View trend or View by day link stays
available. Collapsing does not hide individual interactions, change report
selection or filter the data. Your choices stay while you browse in this page;
reloading starts with every widget expanded.

In **Settings > Analyze > Homepage layout**, use the arrows to move a widget or the
**Interactions** list. The preview outlines the section you moved and shows which
breakdowns share a row. The time chart, tool call results, token usage and
Interactions each keep their own row.
Your browser remembers each move. Choose **View Analyze** to open the homepage.
**Restore WIRE Default Layout** returns the sections to their original order.
An older custom layout keeps its order and adds the usage widget at the end.
**Default interaction sort** sets the starting order; sorting above the list
changes this visit only. Neither setting changes your filters or activity.

## Inspect an interaction

The count above the cards follows your filters. **Collection status** shows
the contributing chats, projects and source coverage. An actual coverage
warning stays beside the affected activity.

Select the outcome below a prompt to open the matching calls in the reader on
the right. The link names the calls it opens, such as **Open Call #1 ·
workiq-fetch**. In this example, the first mail fetch timed out and the second call completed.
Under **Problem**, the card says Work IQ reported "Request timed out" (MCP
error -32001), what that means and what you can do. The reader adds the
recorded reason and WIRE's interpretation of the timeout.

![An interaction card with a 747-character prompt, model tokens of 5,980 input and 800 output, and the explained timeout for call 1 under Open Call #1 · workiq-fetch. The reader shows the recorded reason, WIRE's interpretation, what you can do and call 2.](images/interaction.png)

### Calls and results

In the reader, choose **Prompt** to read and copy the retained original.
**Human prompt** or **Agent prompt** describes who sent the prompt, not its app.

Outcome labels open the calls they count:

- **1 tool call failed** opens the failed call. It doesn't mean the whole
  request failed.
- **4 tool calls completed** opens those four calls. Calls your filters exclude
  stay out of that list.
- A completed call can still contain a returned API error. When a tool fails
  and another call returns an issue, use their separate links.

Repeated tools show a count with its unit. Tools, requested targets and
operations are separate; a search or Copilot request doesn't confirm which apps
were used.

Long prompts start with a six-line preview so the recorded activity stays
close.

- Use a heading's chevron to fold its section. **Show full prompt** or
  **Show less** changes the excerpt while the prompt section stays open.
- **Copy prompt** still copies the whole retained prompt.
- Search opens the full prompt rather than hiding a match behind the preview.
- Choose **Prompt**, **Activity**, **Tokens** or **Source** to open that
  section. **Reply** appears when the interaction has a recorded reply.

Each call shows its own outcome, such as **1 tool call completed**, even if one
returned entry reported an error.

- **Call duration** measures the whole call.
- Returned entries stay in order and carry their own statuses and timing.
- If an error message is shortened, **Full diagnostic** opens its saved
  wording.
- Open the call for its exact input. Each card's **Source** and the reader's
  header name where the interaction was recorded, such as **GitHub Copilot
  app** or **GitHub Copilot CLI (WSL)**. **Source details** holds provenance
  and identifiers; for a CLI chat, the chat ID is the one `copilot --resume`
  accepts.

Close or Back returns to the originating results.

**WIRE interpretation** explains a recorded condition or evidence gap,
separately from the source diagnostic. It uses fixed local rules, without AI or
provider calls. It says what the evidence establishes and doesn't suggest fixes
or next steps. A clear source explanation needs no extra interpretation.

Timing:

- **Tool latency** is the recorded call interval.
- **Prompt to final response** measures from the originating message to its
  recorded final response, when that link is available.
- Concurrent calls aren't added into a task duration. Missing timing isn't
  zero.

A file attachment may appear as a label such as `notes.md` rather than its
contents. WIRE keeps the text recorded in Copilot; it does not open the attachment
or add its local path.

Copy controls copy the exact retained original, unmasked. Readers show
Markdown in prompts and replies as formatted text, including tables and links;
Copy still returns the original Markdown. A saved Copilot reply
is the assistant's text, not a tool result. After folding a reply, reopen its
section and choose **Read response** to read it again. Enabling reply saving
does not restore previously omitted replies.

### Tokens and returned text

Alongside **Tools** and **Targets**, **Model tokens** shows one line, for
example `Input 5,980 · Output 800`.

- **Input** is what this prompt brought into the conversation, counted once:
  your message and what Copilot attached to it, Work IQ and other tool
  results, and anything else that came in while Copilot worked. The
  conversation Copilot re-reads or sends again isn't counted; see
  [How to read token numbers](#how-to-read-token-numbers).
- **Input unavailable** means WIRE has no record of the model call before this
  prompt, so it can't tell this prompt's part from what came before. The
  reader says why.
- After you update, prompts that an earlier WIRE counted get their **Input**
  over the next collection checks. You don't need to do anything, and totals
  don't change. A prompt whose earlier call Copilot no longer keeps stays
  without it.
- After you update, prompts WIRE never counted, including ones in very long
  chats or from before your collection window, get their **Input** and
  **Output** from the chat's own history over the next collection checks.
  If the history can't support a count, the reader says why.
- **Output** is everything Copilot wrote, including its working steps and
  sub-agents.

Select **See how these were counted** on the card, or choose **Tokens** in the
reader. The reader lists where the input came from, with an amount for your
message, each Work IQ tool's results and other tools. It then names what isn't
counted, with amounts: setup or conversation sent again, condensing, Copilot's
own replies and re-reads. It splits the output into the final answer and
working steps when the answer's request is known. **How to read token numbers** opens the Help topic. Below,
**Details by token type and model request** opens the full table and each
request.

The card can also show **Response in progress**, **No count yet** or
**No verified token count for this prompt**. Hover or focus the value for its
meaning, and select it for the known reason.

![The card's Model tokens shows Input 5,980 · Output 800. Beside it, the reader's Token usage lists the input by source, what isn't counted, the output split into final answer and working steps, and a link to How to read token numbers.](images/interaction-tokens.png)


**Response in progress** means WIRE saw Copilot writing the response when it
last checked; WIRE checks its token count after the response ends. Finished
tool calls don't end the response. If a later check finds nothing new for it,
the card shows **No count yet**: WIRE hasn't seen the response end. That doesn't
mean Copilot is still running or that a count will appear. Hover over either
label for the time WIRE last saw Copilot writing. Once the response ends, the
card shows the verified count or **No verified token count for this prompt**.
That isn't a measured zero, and some counts stay unverified. The card's link
says **See why**, or **See why and what to check** when the reader has a check
you can run.

To inspect one invocation, open **Call details** for its numbered row:

- **Tool operation tokens** shows what the tool service reported for that call,
  when available.
- **Requesting model call** appears when a recorded model receipt links directly
  to the tool start. Its tokens are already in the interaction total. If the
  same model call started several Work IQ calls, they share that one charge.
- **Returned text** shows the recorded byte count and a rough token estimate.
  A returned entry or a timeout is not a size measurement. A missing size
  stays unavailable, even when the response model's token count is known.

Don't add tool operation tokens or the returned-text estimate to the model total.

**Prompt size** on the card, and the line under the prompt's date in the
reader, counts the characters and UTF-8 bytes of the retained original prompt,
including spaces and Markdown. For example, `東京` is 2 characters (6 bytes).
Attachments, text the host adds and tool results aren't counted, so prompt
size isn't a token count. Copilot doesn't record a token count for the prompt
alone.

- **At least** means only part of the prompt was retained.
- **Not measured** means the original prompt wasn't available.
- **No new message** means work continued without a new prompt.
- **No typed text** means the person sent the message without typing, for
  example a pasted image. The Copilot app saves such a message with only the
  context it added, such as open canvases or a notice. The card says **Sent
  without typed text** and names what the app added. The reader keeps that
  context under **Added by the Copilot app**, collapsed, and there's no prompt
  text to copy. Search and new reports use only the typed text.
- A recorded empty message shows **0 characters**.

Choose **Largest prompt** in **Sort** above the Analyze list to put the largest
measured prompts first. Prompts without a complete measurement come last.

To report on one interaction, choose **Add to report** on its card and add it
to a new draft. Open that draft in Reports to save the same total. Adding more
interactions gives you their combined total and how many had token counts.

### How to read token numbers

Copilot calls the model several times to answer one prompt. It plans, calls a
tool, reads the result and finally writes the answer. Copilot records tokens
for each call, and WIRE adds them up for the prompt.

Each call sends the whole conversation again, so most of its input is text
already there. WIRE counts **Input** as what the prompt brought in: how much
each call grew from the call before it, starting from the last call before
your prompt. It doesn't matter whether Copilot reused its cache.

- **Counted:** your message and what Copilot attached to it, one line per Work
  IQ tool such as **workiq-fetch results**, and **Other tools and context**.
- **Not counted:** the conversation each call re-reads, Copilot's setup and
  earlier conversation sent again when its cache expired, and Copilot's own
  replies read by its next call (they're in **Output**). When Copilot
  condenses a long conversation, the input shrinks and nothing is added, even
  just before your prompt.

A chat's first prompt has no call before it, so its input includes Copilot's
setup, its instructions and tools, sent once. Later prompts don't count the
setup again.

**Output** is everything Copilot wrote, including sub-agents: its working steps
and the **final answer**. WIRE shows the final answer separately only when it
can tell which call wrote it.

For example, a chat already holds 20,000 tokens. You ask it to list the open
questions from a meeting, and Copilot calls the model three times:

| Call | What happens | Call input | Brought in | Output |
| --- | --- | ---: | ---: | ---: |
| Before | The last call before your prompt | 20,000 | | |
| 1 | Your message and what Copilot attaches; asks Work IQ for the notes | 20,600 | 600 | 150 |
| 2 | Its request (150, already in Output) and the 3,000-token result; plans | 23,750 | 3,000 | 200 |
| 3 | Its plan (200, already in Output); writes the answer | 23,950 | 0 | 600 |
| Total | | | 3,600 | 950 |

The card shows `Input 3,600 · Output 950`. If Copilot's cache had expired, call
1 would send all 20,600 tokens again, and the card would still show 3,600.

**Input unavailable** means WIRE has no record of the call before your prompt
and Copilot couldn't reuse its cache, so the first call sent Copilot's setup
and the conversation again and your prompt's part can't be separated. WIRE
reads that call from the chat's log or Copilot's token records on its own,
including for counts saved by an earlier version, so this stays only when
Copilot no longer holds it. The reader gives the amounts.

### Prompt sender

The sender label tells you who asked, not who carried out each call. For each
prompt, the reader's **Source details** says what Copilot recorded about the
sender. When a coordinator or another agent passes on your words, the prompt is
an Agent prompt, because the agent sent it.

If WIRE couldn't read the sender, the card and reader say so as a WIRE problem,
with the reason, separately from the call result. Such a prompt stays in **All
prompts** and in totals, but not under Human or Agent. When an older WIRE rule
saved it and the original chat is still available, WIRE rechecks it
automatically while collection is on, follow-up messages included; you don't
need to do anything. With **Include archived chats** on, that includes chats
you archived in Copilot. A chat you deleted in Copilot can't be read again, so
the card says its sender can't be rechecked. The same applies to a chat WIRE no
longer collects, for example one Copilot no longer links to a workspace; the
card says why. Otherwise WIRE counts it as a defect to fix.

### Archived and deleted chats

By default WIRE leaves out chats you archived or deleted in Copilot, including
activity it collected from them earlier, and also after an update. To include
them, open **Settings** > **Sources** and expand the source:

- **GitHub Copilot app**: turn on **Include archived chats**, **Include deleted
  chats** or both, then save.
- **GitHub Copilot CLI (Windows)** or **(WSL)**: turn on **Include deleted
  chats** and confirm. The CLI has no archive, so there's nothing archived to
  include. A CLI chat counts as deleted once its folder is gone, for example
  after `/session delete`.

- With archived chats included, WIRE reads them like any other chat, so their
  activity, senders and token counts stay current. A card from an archived
  chat shows **Archived chat** next to the sender. The reader shows the same
  tag beside the prompt author, and **Source details** says when the chat was
  archived. The **Chat** filter, **Filtered to chat** and Search results show
  the same label.
- With deleted chats included, WIRE shows what it collected before you deleted
  the chat, labeled **Deleted chat**. It can't read that chat again.
- While either switch is on, **Filters** has a **Chats** choice: **Active**,
  plus **Archived** or **Deleted** for each switch that's on. It narrows every
  chart and total, and carries into Trends and Compare. If you later turn a
  switch off, a view that chose that kind of chat drops the choice instead of
  showing nothing.
- Turning a switch off hides that activity everywhere, including totals,
  Search and new reports, and copies an early WIRE version saved from that
  chat. Nothing is removed, and turning it back on brings it back. Saved
  reports stay as they are. A report draft with hidden activity
  names the switch and can't be prepared until you turn it on; see
  [Keep interactions in a draft](reporting.md#keep-interactions-in-a-draft).

An active chat has no label. See
[Archived and deleted chats](collection.md#archived-and-deleted-chats).

An early WIRE version saved some copies of calls before it read Copilot's chat
history, without a link to the original message, so WIRE can't tell who sent
them. Their card says so, and WIRE keeps them as they were saved. When WIRE
later collected the same calls in another interaction, the card says that too,
and WIRE counts those calls once.

A request from **Optional network diagnostic** in Settings is a Human prompt.
It runs only after you confirm it, and no Copilot prompt started it;
**Source details** says so.

**Analyze > Guide > Recorded prompt authors** lists the reasons across all pages
of the current view under **Why WIRE couldn't read the sender**, with the saved
rule version when available.

### Resize or maximize the reader

Drag the reader's left edge or use its minus and plus buttons to change its
width. On a narrow screen, the reader uses one pane without sizing controls;
**Close interaction** is beside the title.

Choose **Maximize interaction** to give calls, long replies and tables more room
at the same text size. A failure reason stays beside its call. Choose **Call
details** on that row to inspect its evidence.

**Restore reader width** keeps your place. **Close interaction** returns to the
previous view.

![Maximized reader with the full prompt and its size, the timed-out mail fetch with its recorded reason, WIRE's interpretation and what you can do, and Call details on each row.](images/interaction-maximized.png)

### Add to a report

Use **Add to report** on the card or in its reader. Choose a draft to add the
entire interaction without leaving Analyze. Reopen the picker to add it to
another draft or remove it from one.

See [Keep interactions in a draft](reporting.md#keep-interactions-in-a-draft)
to prepare, save or delete that selection.

### Hide and restore cards

On a local Copilot interaction card in Analyze, choose **Hide**. To bring cards
back:

- Right away: choose **Undo hide** above the list.
- Later: open **Hidden cards** and choose **Restore** beside a card.
- All at once: choose **Restore all** below the list.

<img src="images/hidden-cards.png" alt="Hidden cards lists each card by number and the time you hid it, without showing its prompt." width="481">

Cards stay hidden until you restore them. For a shorter time, go to
**Settings > Analyze > Keep hidden cards out of view** and choose **Only in
this tab**. The setting applies the next time you hide a card.

What hiding changes:

- Counts in Analyze, Trends and Compare stay the same.
- The card's prompt and call details stay out of view, including in Search.
- A report draft keeps its selection, but WIRE won't show a preview that could
  reveal the card.
- While any card is hidden in this tab, **all saved reports and comparisons**
  stay closed in WIRE and out of Search. Even a report about other work can
  quote the hidden interaction.
- Files you've saved or shared don't change.

## Trends

Choose **Trends** in the sidebar. **Overview** opens first and shows how many
interactions had a recorded error or failure each day.

Hover or focus a day on the line. A dashed guide lines it up with the date.
In the example, November 22 shows **0 of 2 interactions**: there was activity,
but no recorded error. A cross at zero on today's date means there were no
matching dated calls.

![Trends reading for November 22: two interactions, no failed tool calls and no calls with API errors.](images/trends-overview.png)

**Charts** lists nine measures. **Chart guide** explains their units.

**Token usage** shows how many tokens the metered interactions used.

- Narrow by prompt author or tool to see the whole interactions that match.
- **Usage question** charts Human and Agent prompts, tools in
  interactions with at least 30,000 or 60,000 tokens, or the models that read
  from cache.
- **View daily values** shows daily readings and coverage.
- Tool groups overlap. An interaction that used both fetch and retrieve appears
  in both, but its tokens count once in the period total.

On Analyze, choose **View trend** on a widget to open its measure here:

- With **All dates**, the trend spans the first through last dated calls in the
  current view.
- **Response models** opens interaction counts or measured tokens by model,
  following the switch on the widget.
- From **Tool call results**, WIRE asks before showing **Errors & failures**,
  because that chart counts affected interactions, not call outcomes.
- **Back to Analyze** restores the original widget.

### Choose the period and activity

Open **Dates** for **Last 7 days**, **Last 14 days**, **Last 30 days** or
**Custom dates**. Dates use the display time zone and include both endpoints.
Choosing older dates doesn't collect older history.

With no period selected, Trends starts with the last seven days.

- If that week is empty and older dated calls exist, **Latest activity** shows
  the seven days ending on the most recent matching call.
- An explicit period or Analyze widget never moves automatically. An empty
  period can offer **Show week ending …** without dropping the active filters.
- While a new read is pending, the period control shows the accepted dates.

Reloading the same tab keeps its chart measure and ordinary date choices. The
address can reopen the Charts section, not a chart's settings. Search and
filters for a specific chat, project or tool stay in the open page, so a reload
doesn't bring them back. WIRE says so; choose **Open this view without the
private selection**, then pick them again. If a result opened from another tab
can't be restored, reopen it from that tab. Neither action deletes saved
activity.

Long periods:

- Every civil day is available in **View daily values**.
- Long single-series charts space out date labels to show more of the period.
- If the chart scrolls, the dates in view are shown below it. The index first
  shows the span with the most calls.
- Custom ranges over 90 days page through days without changing full-period
  totals. The table caption names the daily rows shown.
- **Earlier days** and **Later days** change pages. At either end, keyboard
  focus moves to the direction still available.

**Filters** changes the activity included, even while a chart is maximized.
Apply author, tool and service choices together. Cancel leaves the scope alone,
and **Clear filters** restores the unrestricted period. When two or more
GitHub Copilot sources have activity, **Source** above Prompt authors chooses
one source or **All sources**. A source chosen in Analyze carries over. The
series checkboxes only show or hide series; they don't recalculate percentage
denominators.

### Read the measures

Period breakdowns summarize the whole chosen range. A dated point uses that
day's matching population.

Chart controls:

- **Count / Percentage** changes compatible measures. Tool percentages can use
  calls or originating interactions. Duration stays in milliseconds.
- **Columns / Lines** changes the drawing, not the values.
- Select a point for its exact daily reading and matching calls.

#### Compare two measures

**Compare measures** lets you choose two readings for the same dates, or start
from an example on Overview.

For example, compare **Errors & failures · interaction share** with a tool's
**interaction reach**. Both count matching interactions that day, so they can
share one graph.

Measures with different denominators or units use aligned charts instead. Call
share uses a different denominator; call volume and duration use different
units. Aligned charts share a vertical scale when their units and denominators
match.

- **Share within week** marks each week boundary. Its line stops there because
  the next point uses a different denominator. Select a date to see that week's
  selected dates.
- **Remove comparison** drops the second measure. **Collapse chart** keeps your
  choices.
- **Daily values** includes both measures on the current date page.
- The optional correlation describes that page's paired daily values, not
  causation or individual calls.

**Compare periods** is different: it compares this period with the preceding
period of equal length. Review the dates and scope before opening Compare.
Compare keeps the chosen source for both periods, shown as, for example,
**Source: CLI (WSL)**. **Back to Trends** returns to the pair and selected day.

#### Columns, zeros and gaps

Grouped columns sit above the date they belong to, in the legend's colors.
Select a column for its name and exact reading.

- One zero under a date means all **shown** series are zero.
- A dash means the measurement is unavailable.
- If none of the matching interactions has a token count, WIRE shows the
  coverage instead of an empty plot.

**Token usage** starts as a line:

- A measured zero sits on the zero axis.
- A dash marks work with no reading for that day.
- A date without matching calls stays blank.
- Select a measured day to open its contributing calls. On an unmetered day,
  open a call to see why its interaction has no count.
- Later calls from an interaction already counted on an earlier date don't add
  its tokens again. If the interaction has no verified total, its later calls
  still show that the count is unavailable.

**View daily values** includes daily numbers and period totals, including
series hidden in the chart.

#### What each chart measures

| Chart | Measure |
| --- | --- |
| Tool usage | **Interactions %** shows the share of matching interactions that used a tool at least once (its reach). **Calls %** shows the tool's share of matching calls; **Calls** shows the count. Several tools can reach the same interaction. |
| Prompt authors | Matching originating interactions, split into Human prompts and Agent prompts. A prompt whose sender WIRE couldn't read still counts in the total and is named as a WIRE problem, not a third row. |
| Prompt size | Each sender's median prompt size per day, in **kB** or **Characters**. Each original prompt counts once, on its first matching call date in the period. Only complete prompts count toward the median; the coverage line counts partial, unmeasured and no-new-message prompts separately. A prompt whose sender WIRE couldn't read isn't in this chart; the coverage line says how many there are. Prompt size isn't available in **Compare measures**. |
| Tool calls | Matching tool calls per day. **Share within week** uses the matching calls in that calendar week within the selected dates. Point context names that week and denominator; a short rule along the date axis marks partial weeks. |
| Services | Matching calls involving each service, as a share of all matching calls. One call can involve several services, so shares can overlap. Missing service detail and preparation calls remain separate. |
| Errors & failures | Matching interactions with a failed call or recorded application/API error, as a share of all matching interactions. Unknown call outcomes are separate; a tool can complete while its result contains an error. |
| Response models | Each model counts once per matching interaction. An interaction can use several models. Percentages include interactions without a verified model in the denominator. In **View daily values**, select a partial, missing, unverified or conflicting model count to open its matching calls. The interaction reader shows what was recorded. |
| Call duration | Median and 95th percentile of recorded durations, in milliseconds. A blank date has no matching calls; a dash means calls had no recorded duration. **View daily values** shows both the number of calls and how many were timed. |
| Token usage | Each matching interaction contributes its tokens once, on its first matching call date in the period. The coverage count shows how many interactions have a token reading. |

More on specific charts:

- **Prompt authors** counts interactions with activity that day, not every
  message sent in Copilot. One interaction can appear on several days but
  counts once in the whole period.
- On **Prompt size**, select a day and choose its prompt count (for example,
  **View 2 prompts**) to list each prompt with its size. **Open interaction**
  opens it in the reader. In a maximized chart, selecting a sender's point
  makes its caption count only that sender's prompts, such as **Human · kB · 3
  of 3 prompts measured**, the same prompts **View evidence** lists. The date
  breakdown and **View daily values** keep the whole day's count.

  ![Prompt size with November 26 selected: Human, 63 bytes, 2 of 2 prompts measured, and View 2 prompts below the chart.](images/trends-prompt-size.png)
- **Call duration** shows Median and 95th percentile together. Its header
  buttons are shortcuts for the same series checkboxes. Hiding either series
  leaves the timing sample and coverage unchanged.

Missing or partial history, undated calls and unavailable measurements stay
distinct from zero. Collection status covers source-wide read and import
problems, which don't establish which dates are affected. Limits specific to a
chart stay beside its values.

### Inspect a change

Hover or focus a dated mark to read its values. Arrow keys move between dates
and series. Hover a legend entry to emphasize its line without filtering the
activity.

1. Select a point. Selection keeps the chart in place, and there's no need to
   maximize first.
2. Choose the action showing its matching call count. Other series' calls
   aren't added to this list.
3. Open a call to read its result and full parent interaction. That parent can
   contain calls outside the chart selection.

Closing the reader returns focus to the supporting-calls action. Reopening the
list returns to the call you were inspecting.

- Maximizing keeps the selected point.
- Changing the scope retires that return position.
- Hiding the selected series doesn't change its evidence.
- The list's title and Close stay available while it scrolls.

Choose **View daily values** below the chart for the numbers. On a narrow
screen, scroll within the table; keyboard users can focus it and use the arrow
keys. Dates and column headers stay attached to the values.

### Show several charts

To read several charts for the same dates:

1. Choose **Show or hide charts** above the chart.
2. Check the charts to show below it.
3. Choose **Apply**.

Uncheck them all to keep just the current chart. Choosing another measure in
the index starts with that chart alone. Extra charts aren't kept on reload.

For the full-width stack, choose **Show or hide charts > Open all charts**.

- **Back to selected charts** returns to your selection.
- From a maximized chart, **Back to all charts** returns to its row.
- **Collapse all** folds the current stack; **Expand all** opens every chart in
  it. Neither changes your measures, series choices or selected date.

Collapsed widgets show their names and applied dates. Click anywhere on a
collapsed row to open it, or on the open widget's header to close it. The arrow
button does the same with Enter or Space; the other controls keep their own
actions.

![Collapsed Trends rows with their applied date range and sizing controls.](images/trends-collapsed.png)

### Download a Trends chart

**Download chart as PNG** saves the chart as it's set up: the measure, dates,
filters, **Count** or **Percentage**, the series you've left visible and the
selected point's reading. It works like [the Analyze button](#download-a-chart).

- On **Overview**, the button is to the right of **View chart**. **View chart**
  opens the full **Errors & failures** chart in Charts; the button downloads
  the Overview chart where it is.
- In **Charts**, each open chart has the button in its header. It hides while
  the chart is collapsed, has no data or has every series hidden.
- In **Compare measures**, the button beside **Collapse chart** (or **Collapse
  both charts**) saves the plotted measures and the selected day's reading.

When the header runs out of room, the button and the control beside it wrap
below the title together.

Trends shows retained Work IQ patterns. It isn't a census of Copilot prompts,
an answer-quality judgment, a productivity score or evidence of causation. For
a two-period comparison or a saved copy, use [Compare](#compare) or
[Reports](reporting.md).

<a id="compare-periods"></a>

## Compare

Choose **Compare** in the sidebar to compare two periods. To compare two
measures over *one* period, stay in Trends. See [Compare two periods](reporting.md#compare)
for baseline and selected dates, missing values, token usage, prompt size and the calls behind a change.

## Make a report

In **Reports**, choose a report under **New report** to open its preview.
**Token usage** follows **Errors & failures**. Use **Custom report** to change
the setup first, or open a name in **Drafts** and choose **Prepare preview**.
Preparing does not save files. Read the finding and its examples before choosing
**Save report**. Open an existing report by name in **Saved library**.

[Create and read reports](reporting.md) covers scope, text masking, file
inspection, and what happens when you delete a draft or a saved copy.

## Find saved text

Type in the stationary **Search** field. Results appear as you type; there's no
Submit step.

- Matching is literal and ignores case: `POWER` and `owerp` both find
  `PowerPoint`.
- A phrase matches that exact sequence, not scattered words, inferred intent or
  synonyms.

<img src="images/literal-search.png" alt="Search for POWER finds PowerPoint in two prompts and a saved report." width="477">

Choose where to search:

- **Everywhere** searches authorized retained content and navigation
  destinations across pages.
- **Current Analyze scope** narrows to the analytical population and the
  current view's report membership.

Selected interactions and All collected activity report scopes stay separate.
Availability notices name any content Search can't include.

To narrow Everywhere results, open **All types** and turn on one or more
types, such as Replies and Reports. Each choice applies at once. The menu shows
how many matches each type has, and the count reads, for example, "4 of 28
matches". Use **×** beside the type choice to show every type again; your query
and scope stay. Clearing the query keeps your types.

Open a result to inspect its exact verified destination. Back returns to the
matching row while it's still available. If you start a new search while the
reader is closing, WIRE keeps the new query.

Missing, changed or unreadable content isn't silently replaced with a nearby
result. Search runs locally, without AI, providers, new collection or credit
spending. Your query isn't placed in addresses or saved as a persistent Search
index.

<a id="find-a-setting"></a>

## Settings

Open **Settings** at the bottom of the left sidebar. It opens in **General**,
which shows your WIRE version, update status and last successful check.

Below updates, **Current theme** shows your palette name, Light or Dark mode,
and a preview with its colors.

- **Change theme** opens **Themes**.
- **Time zone** opens **Regional**.
- **Back to General** returns to the shortcut with your current choice.

### Search settings

Type in **Search settings**. Matching destinations appear under their
categories. Search includes setting descriptions and keywords: `record` finds
reply saving, token records, deletion, **Missing calls and results** and the
network diagnostic; `city` finds Time zone.

<img src="images/settings-search.png" alt="Settings results for record include saved replies, deletion, Missing calls and results, token records and the network diagnostic." width="248">

Select a result, or use Tab and Enter, to reveal and focus the setting. Its
help and consequences stay beside the control.

- Selecting a result never changes a setting, deletes activity or starts
  collection or a diagnostic.
- Unavailable actions stay findable, with their explanation at the
  destination.
- Clear the field or press Escape to return to the categories. Browser Back
  returns to the query and link you came from.

This search runs on your device over fixed setting information. It's separate
from the main Search field for saved activity and reports, and it doesn't read
private path values.

### Update WIRE

When a new release is available, WIRE shows a notice with its version number.
Choose **Update and restart** in the notice, in its release notes or in
**Settings > General**. WIRE installs the verified release and restarts. When
it's back, **WIRE updated** shows the installed version for about five seconds,
then fades away. While keyboard focus is in it, it stays until you move on;
**X** closes it at once. Your saved activity,
reports and settings don't change.

One click is enough, in any WIRE window. The update installs once, however many
windows, tabs or browser profiles have WIRE open, and you don't need to close
or refresh them. Open windows switch to the new version right away; a window
that was asleep or offline switches when you return to it. A WIRE page left
unused for more than 30 minutes, for example while your computer slept,
reloads itself before it checks for updates, so new releases keep appearing
without a manual refresh. If you chose **Check for updates** at that moment,
the check runs right after the reload. It doesn't reload while a dialog or an
unsaved edit is open; General then says the page's update connection expired.
Reload the page yourself; your unsaved changes are kept. Each window keeps
your unsaved Settings changes and report choices and puts them back after the
restart, so you can save or cancel them there. Signing out or changing
account discards them.

To read what changed first, choose **What's new** in the notice or **What's new
in this update** in General. The notes open in WIRE, with **Update and restart**
beside the version. **Read v… release notes on GitHub** opens that exact
release. After the update, **Installed release notes** in General opens the
installed version's notes.

If WIRE couldn't get the notes, the reader says so and points you to the GitHub
link. WIRE can still verify and install the release. From v0.2.7, WIRE reads
notes from GitHub's public release feed, which isn't affected by GitHub's
hourly limit for apps without a sign-in. If the reader still has no notes, the
running WIRE fetches them again within a few minutes and the open reader fills
in. The specific reason, such as GitHub's rate limit, comes from the launcher
that started WIRE, which an in-app update doesn't replace. Until that launcher
is from v0.2.5 or later, for example on a Start-menu WIRE installed earlier,
the reader gives the general reason "GitHub didn't return them when WIRE
checked."

While WIRE updates, the notice names the current step, such as **Waiting for
the current collection pass**, **Installing WIRE v…** or **Checking the new
version**. The line beneath changes every few seconds, for example to "This can
take a few minutes." or to say that your saved activity, reports and settings
don't change, so you can see WIRE is still working. It never shows a
percentage. The WIRE mark fills a little more at each step, and the steps
beneath it (Prepare, Install, Restart, Reconnect, Check) show where the update
is. Each step stays about five seconds so you can read it, and no step
is skipped, even when WIRE restarts in a second. **WIRE
v… is ready** appears briefly before WIRE returns. If you choose **Update and
restart** while WIRE is still checking for updates, the update starts as soon
as the check confirms the same release.

On [supported installations](development.md#updating-wire), **Automatically
check for updates** in General is on by default. WIRE checks when it opens and
about every five minutes after that. With automatic checks off, choose **Check
for updates** in General instead. **Dismiss** hides the notice; it appears again
the next time WIRE loads while the update is still available.

If an earlier version saved your permission to install automatically, General
says **Automatic installation is on** beneath the switch. WIRE then installs
each verified release once nothing is in progress. Turning automatic checks off
stops both; turning them back on restores only the checks.

An update applies to this WIRE instance. Another instance with its own port and
data isn't changed. An older installation may need a one-time change to its
start command before it checks for updates; see
[When WIRE offers an update](development.md#when-wire-offers-an-update).

#### If an update stops

- **Waiting for…** WIRE finishes what it's doing first, such as a collection
  pass or a report save, then installs on its own. You don't need to do
  anything. If that work is still running after 10 minutes, WIRE stops, names
  it and keeps your current version.
- **Restart not confirmed.** Choose **Check restart status** instead of starting
  the update again.
- **Update not installed.** General shows the reason; the notice shows the
  same message.
- **Reopen WIRE to install or change update settings.** Open WIRE again at its
  usual address.
- **Earliest retry.** GitHub asked WIRE to wait, for example because its rate
  limit for release checks ran out. General shows the time and the **Last
  successful check**. Until then, **Check for updates** doesn't ask GitHub
  again. Other failures show their HTTP status; you can check again whenever
  you like.
- **Previously verified.** WIRE couldn't reach GitHub on a later check. General
  keeps the version and notes from the last verified offer; WIRE checks again
  before installing it.
- If your copy can't check for updates, General links to **Update
  instructions** instead.

### Themes

In **Themes**, choose Light or Dark and one of five color palettes for this
browser. The toolbar switch changes only Light or Dark. Change the time zone
separately in **Regional**.

- Select a palette card to change the screen immediately.
- **Compare Light and Dark** shows the selected palette in both modes.
- **Reset palette** restores Petrol & coral without changing the mode.

If storage is unavailable, the choice applies to this panel only. Changing
appearance doesn't rewrite saved reports or their original time zone.

<img src="images/settings-display.png" alt="Themes with five compact palette previews. Petrol & coral is active in Light mode." width="744">

### WIRE defaults

Under **WIRE defaults**, choose how views open and how new reports and
comparisons start in this browser:

| Category | What you can change |
| --- | --- |
| Analyze | Open on All dates (the initial default) or the last 7, 14 or 30 days, including today. **View Analyze** and the sidebar use this range for a fresh view and keep any dates or filters you chose in an existing view. This filters saved activity. Start the list with **Most recent**, **Most tokens** or **Largest prompt**, choose Guide's opening topic, or [reorder the homepage widgets and Interactions](#homepage-layout). |
| Trends | Choose the trend chart to show on a fresh visit. Changing measures within Charts does not change its address. |
| Reports | Preselect HTML, PDF, Markdown or JSON (at least one), and the last 7, 14 or 30 days including today. These choices start a fresh draft; they do not prepare or save files. |
| Compare | Start with the last 7, 14 or 30 complete days, ending yesterday, versus the preceding period of the same length. A comparison from Trends keeps its chosen dates. |

Defaults don't rewrite a view you return to, an existing draft or a saved
report. If the browser can't save a preference, Settings says the choice
applies only to the current panel.

<a id="keep-collection-and-saved-data-separate"></a>

## Collection, privacy and account

**Settings > Sources** shows collection state, each source WIRE reads with its
optional token records, and the schedule. **Collapse all** / **Expand all**
folds or opens the configurable sources. Claude Code and Codex are marked
**Coming soon** and can't be connected.

Edit anything and **What changes** lists the effect. Its button names what
saving does, such as **Approve token records** or **Save preferences**, and
**Cancel** puts everything back.

To read older history, choose a longer **History to include** under
**Schedule**, up to **120 days**, then **Save preferences**. While collection
is on, its next checks read the older activity; you don't need to choose
**Refresh**. Choosing a shorter window later keeps what WIRE already has.

To read a different Copilot app, choose **Browse** beside **Metadata
database** or **Chat history folder**, or type the full path. **Browse** opens
the file or folder chooser on the computer running WIRE; cancelling it keeps
the current path. If WIRE can't open a chooser there, a message says so and you
can type the path instead. A new path is only a draft until you choose
**Approve and switch source** in **What changes**.

Each approved source's heading shows its state and a switch: **Running**,
**Paused**, **Collection paused** when all collection is paused, or a problem
such as **Folder unavailable**. Turn the switch off to pause only that source,
after you confirm; the others keep collecting. Turning it back on reads
anything new since the pause. Turning off the **Collection** switch still
stops every source. While a confirmed change is saving, that source's heading
shows **Connecting**, **Pausing** or **Resuming** with a spinner and "This may
take a few seconds." The switch moves only once WIRE confirms the change. If
the answer is lost, the heading shows **Change unconfirmed** until you read the
current connection.

A Copilot CLI box confirms each change in a dialog that names the source.
Saving a new **Chat history folder** reads that folder from the beginning;
activity already collected stays. **Remove source** stops reading the CLI and
forgets its approval. Its collected activity stays until you delete it in
**Privacy & saved data**. Once WIRE has activity from a CLI, **View token
counts in Analyze** opens Analyze filtered to that source, where each
interaction shows its counted model tokens.

<a id="token-records-for-a-connected-source"></a>

A connection keeps its saved **Token records** choice; the switch starts on
only for a new source. The **File** row shows which file WIRE reads. It follows
the metadata database's folder, so you can't edit it separately. To change
the choice:

1. Open **Settings > Sources**. Under **GitHub Copilot app**, **Token records**
   shows **On** or **Off**.
2. Turn the switch on or off. **What changes** marks the change **Reads more**
   or **Reads less**.
3. Choose **Approve token records** or **Stop reading token records**.

A source connected before WIRE asked about token records has no saved choice.
**Token records** shows **Off until you approve**, and WIRE doesn't read the
file. Below the file it names, choose **Approve token records** to start
reading it; Settings says **Token records approved.** and the switch shows
**On** from then on. Choose **Keep off** to save Off instead. Both buttons wait
until other Sources edits are saved or cancelled, and saving the schedule
doesn't answer the question. If WIRE can't identify the Copilot account, it
won't approve token records and says so; you can choose **Keep off** and carry
on.

Reading token records uses no tokens and costs nothing. Turning them off keeps
the totals WIRE already counted. Approving them doesn't recount chats WIRE has
already read; use [Count tokens in chats already read](collection.md#count-tokens-in-chats-already-read)
for those. Changing the source's paths turns the switch off until you approve
it again.

- **Refresh** checks approved local history.
- **Read stored activity** only rereads WIRE's retained view.
- Paused collection stays paused after a deliberate local-history check.
- **Collection status** explains missing files, bounded reads and other known
  coverage gaps.

If **Collection cannot check history** appears, open **Collection status** for
the failing operation and reason. Retained activity stays available.

Copilot can update its database while WIRE is checking which chats to read.
If that happens, WIRE reads the chat list again a few times within the same
check. If the app is still saving, Collection status shows **Checking history
again**, Analyze keeps showing saved activity without a warning, and WIRE
checks again automatically when collection is on. While it's paused,
**Refresh** in Analyze checks once without resuming collection. Only if the
app keeps changing its chats for three checks in a row does Analyze show an
error; if it lasts more than a few minutes, close and reopen the Copilot app.

If WIRE detects that the database was replaced, or the chats kept changing
across checks, Analyze shows **Collection cannot check history** instead. Choose **View
collection status** for the reason. The next check resumes from the last
position WIRE saved, reading any history that's still available. **Technical
details** lists the last failed check and when a later check completed. A later
completed check doesn't establish that nothing was missed; Collection status
lists the gaps WIRE knows about.

In Collection status, **HTTP recorder** shows any saved diagnostic. Normal WIRE
launches can't start a new network test, and a saved diagnostic is separate
from Copilot collection status.

Collector updates improve supported reads. They don't automatically repair
older retained activity or rewrite saved reports.

In **Privacy & saved data**:

- **Review deletion** previews the activity you choose before you confirm
  deletion.
- **Missing calls and results > Choose chats** opens **Check chats for missing
  calls**. Choose chats and dates, then **Preview what WIRE finds**. Nothing
  changes until you confirm the save. With **Also add results Copilot saved
  later for calls WIRE already has**, the preview can also fill in a saved
  call's result or mark it as stopped when Copilot recorded the stop. It can't
  restore deleted calls or prompts in a normal installation.

When two or more sources have activity, both actions show **Sources** with
**All sources** and one tick per source. Untick a source to leave its
activity out. In **Check chats for missing calls**, each chat ends with its
source, such as **· CLI (WSL)**.

Neither Reset filters nor Refresh performs these actions. Saved reports and
external downloads can keep copies after activity is deleted.

If a change's result is uncertain, use its offered status or result check
rather than repeating the action. The [collection and recovery reference](collection.md)
explains each operation's effects and limits.

Open **Account** at the bottom of the navigation (inside the navigation drawer
on small screens).

**Account > Sign out of this instance** stops collection and hides saved
private activity in every tab of that WIRE instance, without deleting it. It
doesn't sign out of GitHub, the Copilot app or another independent WIRE
instance.

WIRE reads the GitHub name and avatar from the approved Copilot app source: the
recorded workspace's linked account, otherwise the app's GitHub default. This
display profile doesn't control access to history. A neutral icon means the
profile is unavailable, not that collection needs a different GitHub CLI login.

## Help, Feedback and the sidebar

Open **? (Help)** at the bottom of the sidebar for help with reports, missing
activity, counts, token numbers, tool results or a stopped update. Select a topic to read its
answer. Back and Forward revisit topics and earlier pages. Chart definitions
and examples stay in the Analyze and Trends guides.

Use **Feedback** beside Help to report a WIRE bug or suggest a feature:

1. Enter a title and, optionally, a description.
2. Choose **Open on GitHub**. GitHub opens WIRE's new issue form with those
   fields filled in.
3. Review the issue on GitHub and submit it there.

The issue is public only after you submit it.

To resize the sidebar, drag its right edge, or focus the divider and use the
left and right arrow keys. WIRE remembers your width in this browser.
Double-click the edge or press Enter on it to restore the default.

## Documentation

Select **Documentation** at the bottom of the sidebar, just above your account,
to read these guides inside WIRE.

Use **All guides** on the left to open another guide. **On this page** on the
right jumps to a section in the current guide and marks where you're reading.
Select either panel's heading to close it and give the article more room.
Select its icon to reopen it. You can close both without leaving your place.

![The Architecture guide between All guides and On this page. Installed version is beside Documentation above both panels.](images/documentation-guide-tree.png)

In a narrow window the two controls sit above the article. Open the list you
need, then select a guide or section. You can bookmark a section, share its
address or use Back and Forward to return to it.

To inspect a screenshot or diagram, choose **Enlarge image** on it. **Actual
size** lets you scroll through its details; **Fit image** shows the whole
picture. Use the **Close image** (X) button or press Escape to return to the
same image in the guide. **Previous** and **Next** at the foot of a guide name
the guides they open.

**Installed version** shows the guides and images that came with the running
build. To preview a pushed branch in an official Git-backed installation:

1. Open **Installed version** beside **Documentation** and choose the branch.
2. Open a guide. Every page and image in this tab now comes from that commit.
3. To return, open the branch name and choose **Installed version**.

Previewing a branch doesn't run its code or change which updates WIRE offers.
A docs-only release uses the same update preference. Images hosted on
other sites appear as links instead of loading in WIRE.

If you're editing guides in your own clone or fork, see
[Preview documentation changes](development.md#preview-documentation-changes).
