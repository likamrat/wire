# Use WIRE

Use WIRE to inspect recorded Work IQ activity, find saved text and prepare
reports from your local GitHub Copilot app and GitHub Copilot CLI history.

Follow [setup](../README.md#getting-started) first. For WSL or a second instance beside
Windows, see [platform setup](development.md#windows-wsl-and-linux).

**Contents**

- [Pages and addresses](#pages-and-addresses)
- [Connect local history](#connect-local-history)
- [Analyze](#analyze)
- [Inspect an interaction](#inspect-an-interaction)
- [Trends](#trends)
- [Compare](#compare)
- [Make a report](#make-a-report)
- [Find saved text](#find-saved-text)
- [Settings](#settings)
- [Collection, privacy and account](#collection-privacy-and-account)
- [Help, Feedback and the sidebar](#help-feedback-and-the-sidebar)
- [Documentation](#documentation)

## Pages and addresses

Open the address WIRE prints to start in **Analyze**. To start elsewhere,
bookmark `/trends`, `/reports`, `/compare`, `/settings`, a Settings category or
a [Documentation](#documentation) section.

- A copied page address usually opens the page with its defaults. A link
  that includes dates or filters, such as a dated link from the WIRE agent,
  opens that selection.
- An interaction link opens the same record after a restart, update or
  change to collection settings. You must be signed in to the same WIRE.
  The address contains neither the chat ID nor the record ID. Deleting
  any activity invalidates interaction links. If you see **This link was
  made before a WIRE update**, open the interaction from Analyze instead.
  **This interaction is unavailable** can mean it was deleted or the link
  came from a different WIRE instance. Check that you're in the right
  instance, then look for the interaction in Analyze.
- Search words, exact calls and chat or source filters stay only in the open
  page. **Back** in the same tab returns to them; a reload or a copied address
  doesn't. WIRE then offers **Open this view without the private selection**.

## Connect local history

The first time you open WIRE, **Welcome to WIRE** offers two steps:

- **Connect your Copilot history**, or **Connect your Copilot app and CLI
  history** when WIRE found a Copilot CLI: choose **Review and connect** to
  check the sources before WIRE reads anything.
- **Add the WIRE agent to GitHub Copilot**: choose **Add**. See
  [Add the WIRE agent to GitHub Copilot](copilot-plugin.md#add-the-wire-agent-from-wire).

**Not now** connects nothing; you can start later from Analyze or **Settings >
Sources**.

<img src="images/first-connection.png" alt="Welcome to WIRE, with two steps: 1 Connect your Copilot app and CLI history, with Review and connect, and 2 Add the WIRE agent to GitHub Copilot, with Add. Not now is below." width="561">

1. Under **GitHub Copilot app**, check that **Metadata database** (`data.db`)
   and **Chat history folder** (`session-state`) point to the right Copilot
   app. To change one, choose **Browse** or type its full path.
2. Leave **Token records** on to include counts for new activity. Reading
   Copilot's counts uses no tokens and costs nothing.
3. If WIRE found a Copilot CLI, it's listed below the app with **Connects when
   you approve** on, so one approval connects both. Turn it off to leave that
   CLI out; you can connect it later.
4. Under **Schedule**, set **History to include** (7, 30, 90 or 120 days) and
   **Check frequency**.
5. Read **What approving allows**, then choose **Approve sources and start
   collection** (or **Approve source and start collection** when only the app
   is included).
6. Choose **View activity**. The first read can take a few minutes.

<img src="images/sources-new-connection.png" alt="Sources for a new connection. The Copilot app and Windows CLI are selected. Token records is on for new activity only. Archived and deleted chats are off. What approving allows lists the paths and the schedule: the last 30 days, checked every 5 seconds." width="744">

Approval covers this instance and these local files. WIRE doesn't rerun
prompts, make Work IQ requests or connect to Microsoft 365 Chat or Cowork.
Saving Copilot replies is off by default; turn it on under **Settings >
Privacy & saved data > Save Copilot replies locally**.

If WIRE can't identify the Copilot account, the source connects with token
records off ([change them later](#token-records-for-a-connected-source)).

| What you see | What to do |
| --- | --- |
| A source is missing or a read failed | Read the reason in Settings. If the source settings **were not saved**, correct the paths or restore access before approving again. |
| A change is **unconfirmed** | Check the current connection in Settings. Don't repeat the approval while its result is unknown. |
| Some calls are missing | Open **Collection status**. Check for pending, blocked, missing or partly read chats. The total across sources doesn't identify which history WIRE read. |

Each instance has its own approval, settings, collection progress and saved
reports. Dismissing the welcome lasts for this browser and address, and
reopening WIRE doesn't resume paused collection.

### Connect a Copilot CLI

WIRE reads the GitHub Copilot CLI on Windows and in WSL as separate sources,
each with its own approval. Their chats are never merged with the app's. A CLI
WIRE found at first connection connects with the app unless you turned it off;
to connect one later:

1. In **Settings > Sources**, choose **Connect** beside a CLI marked **Not
   connected**.
2. Check **Chat history folder**. If it says **Not found on this device**,
   choose **Browse** or type the folder's full path.
3. Choose **Approve source**, then **Approve**.

- WIRE reads a WSL CLI only while its distribution is running, and never
  starts WSL. Until then the heading says **WSL isn't running**.
- A CLI's token counts come from each chat's own records. Chats from older CLI
  versions have none, so their usage shows as unavailable, not zero.
- When WIRE finds a CLI you haven't connected, Analyze offers **Review and
  connect**.

<a id="read-the-overview"></a>

## Analyze

**Analyze** opens on your latest interactions. Four figures above them sum up
the selected dates. Use them to filter or sort the list. Below the list
are activity over time, recorded outcomes, token usage, tools, services,
response models and prompt authors. **Filters** narrows all of them.

![Analyze's four figures: 16 interactions, 62.5% (10) from Human prompts, 31.3% (5) from Agent prompts and one unknown sender. Of 20 tool calls, 75% (15) completed, 20% (4) failed and 5% (1) had no recorded result. In Why calls failed, workiq-fetch accounts for all 4 failures. Its open row shows 25% (1) each for Not found (ErrorItemNotFound), Throttled (TooManyRequests), Timed out and Service unavailable (HTTP 503, ServiceUnavailable). The workiq-get_schema row shows 0% (0) with no arrow to open it. Of 1.01M tokens, 74.8% (752.3K) came from cache, 23.3% (234.75K) were new input and 1.9% (18.95K) were output. Show most tokens first appears below.](images/analyze-figures.png)

### Start from the figures

| Figure | What its rows do |
| --- | --- |
| **Interactions** | **Human prompts** or **Agent prompts** shows only the interactions that person or agent asked. |
| **Tool calls** | **Tool completed** or **Tool failed** shows the interactions with calls of that outcome. |
| **Why calls failed** | The number beside the title is how many calls failed. Each row shows one tool's share of those failures. Open a tool with failures to see the reasons and recorded codes, such as **Service error** and **InternalServerError**. Choose a reason to see the interactions behind it. Tools you used without a failure appear last at **0% (0)**. Those rows don't open. **Show N more tools** lists every tool. |
| **Tokens** | The verified token total, split into input read from cache, new input and output, each as a share of all tokens, and how many interactions WIRE could measure. **Show most tokens first** sorts the list by tokens. |

Each reason's share uses all failed calls, so a tool's reasons add up to its
share. If a reason is missing, look for **Error text not kept** or **No reason
recorded**. **Source gave no reason** means the source sent an error without
any text. If WIRE could read some chats only in part, it warns that the counts
may be low.

Choose a filter row again or remove its chip to clear that filter. Combine
**Agent prompts** with **Tool failed** to see agent interactions that had a
failed call. With **Tool failed** chosen, the tools chart below becomes
**Failed Work IQ tool calls** and still lists tools that were used without a
failure, at **0% (0)**. In the list, interactions are grouped under their day, newest
first, and each row shows its time.

On a long page, a round arrow appears as you scroll: **Go to bottom** while you
scroll down and **Go to top** while you scroll up.

### Read the charts

The charts build to their counts when Analyze opens; this isn't collection
progress.

![Analyze shows 20 tool calls over 11 days: 15 completed, 4 failed and 1 had no recorded result. Nov 20 has a zero at the baseline. The reading for Tool failed shows 20% (4 of 20 tool calls).](images/analyze.png)

- The number above a daily column is that day's calls. In the example,
  November 23 had three and November 20 had none.
- In **Tool call results**, hover or focus an outcome to read it, such as
  **4 of 20 tool calls**. Blue is completed, coral is failed and striped is
  **No result recorded**. Only outcomes with calls are listed.
- Select an outcome to list its calls, or the ring's total to list them all.
  **Show all matching activity** returns to the interactions.
- Select a model, an author or a segment of a dated bar to see its matching
  interactions.
- To compare calls recorded in the Copilot app and each Copilot CLI, open
  **Filters** and choose **By chat history** under **View**. The choice appears
  when more than one history has activity. The **Chat history** chart gives
  each history's calls and its share of all matching calls. Select a history
  to see its interactions. **Chat history unknown** counts calls WIRE can't
  place in a history. You can't select that row, and choosing a history in
  the **Chat history** filter leaves its calls out. **Over time** brings back
  the daily chart.

When you read the numbers:

- An interaction groups a prompt with its calls. One call can involve several
  services, so service shares can overlap.
- A completed call means the source recorded completion, not that the answer
  was correct.
- Returned API entries, Graph call sites and HTTP recorder captures have their
  own units. Don't add them to tool-call totals.
- Breakdowns show the percentage first, then the count, and list only rows
  with matching interactions.
- In **Response models**, hover a row for the original model ID. Percentages
  include interactions without a model name, and an interaction with several
  models counts under each. A missing model ID doesn't mean zero usage.
- To see one model's Work IQ tool calls, choose **Filters > More filters >
  Response model**. A call counts under the model that answered its
  interaction. If an interaction recorded several models, the call counts under
  the model that answered its turn; WIRE doesn't guess for calls it can't
  place, so they match no model.
- Analyze counts all the activity WIRE has kept, including activity from chats
  it no longer collects, so its totals match Trends, Compare and Reports. To
  count only chats WIRE still collects, choose **Filters > More filters >
  Collection > Chats WIRE still collects**. A **Not counted** line then gives
  what that leaves out, and **Show them** counts everything again.

### Download a chart

Choose **Download chart as PNG** in a chart's header to save a high-resolution
image, such as `WIRE-Tool call results.png`. It shows the title, dates, filters
and any switch or reading you selected, without buttons or hover tips. If the
chart scrolls sideways, only the part in view is saved. Check the names it
shows before you share it.

The button appears on charts with data and hides while a chart is collapsed.
Trends and Compare charts have it too. To share findings with their calls,
[make a report](reporting.md). For a chart too large for a sharp image, narrow
the dates or filters.

### Prompt authors

**Prompt authors** counts each originating interaction once. **Human prompts**
came from a person. **Agent prompts** came from an agent or from Copilot
itself: a schedule, automation, autopilot continuation, skill or system
message. Calls and follow-ups don't add prompts.

Sometimes Copilot recorded only that it delivered a message, without saying
who wrote it. In other cases WIRE couldn't read the sender details. WIRE
tracks these gaps as problems, not a third kind of sender. The widget
counts those prompts below the rows; see
[Prompt sender](#prompt-sender).

### Failed calls and returned entries

A failed tool call and an error in a returned entry are different problems: a
call can complete and still return an error for one item. Select an interaction
to open it in the reader; one with failed calls opens on those calls. In the
reader, **Returned entry 2 · HTTP 400** opens that exact result.

For a request with failed calls, the reader shows:

- How many of the request's tool calls completed, for example **Tool calls
  completed in this request: 25% (1 of 4)**.
- For each failure, the reason Work IQ recorded, with its code, what it means
  and what you can do. If the call kept no message of its own, the reader
  says so and names where the words came from, such as a detail or the result.
- Whether asking again is safe:
  - After a lookup, such as opening a file or searching: **Ask Copilot to
    repeat only this lookup, not the whole request.** Repeating the whole
    request repeats everything in it.
  - After a call that can send, create, change or delete something, or one WIRE
    doesn't recognize: **Before asking again, check whether anything was already
    sent or changed. If you can't tell, don't repeat the request.** A failed or
    timed-out call can still have done its work.
  - If the error mentions contacting support: **Follow what the error in Call
    details says about contacting support.** The step also gives the reference
    to send and a caution about asking again.

  A failed lookup that returned entries can show their errors without **What
  you can do**. To get a next step, open the interaction in the WIRE panel and
  ask "Why did this fail, and what should I do next?"

  WIRE sees only the supported Work IQ calls it recorded. The same request may
  have done other work.
- What WIRE counted about that failure: how long the calls ran when several
  failed the same way, how the request's other calls to that tool did, and how
  often that tool failed the same way across everything WIRE kept. For example:
  "Of the workiq-ask calls WIRE kept since Sep 8, 9.3% (5 of 54) timed out, in
  3 requests from Nov 9 to Dec 3." These are counts, not a diagnosis.
- For a service error, the next step names Work IQ's request ID, or the time
  the call started when it recorded none. If the error says when to contact
  support, follow that. Otherwise, contact Work IQ support if the error keeps
  happening. See
  [Contact Work IQ support](copilot-plugin.md#contact-work-iq-support) for
  where to find it and what else to send.
- Up to three more counted lines, each only when WIRE has the fact:
  - **Later in this chat**: whether a later call to the same tool and operation
    completed. WIRE compares start times, even if another call finished
    sooner, and gives that call's own finish or says it doesn't know it. For
    example: "100% (3 of 3) of the later workiq-fetch calls to
    /chats/{id}/messages completed. Of the later matching calls that completed,
    the earliest start was Nov 10, 2026, 11:51:00 AM, Los Angeles time, about 4
    minutes after the failed call started. That earliest call finished Nov 10,
    2026, 11:51:03 AM, Los Angeles time."
    For a group of failures, WIRE measures from the first failed call's
    start: "50% (1 of 2) of the calls in this request's failure group started
    after another call in the group had failed. One later workiq-ask call
    outside this group completed. It started Nov 10, 2026, 11:03:00 AM, Los
    Angeles time, about 3 minutes after the first failed call in this group
    started. That later call finished Nov 10, 2026, 11:03:30 AM, Los Angeles
    time." The first sentence compares recorded times. It doesn't mean that
    Copilot tried the same thing again. WIRE leaves it out if no call started
    after a failure, or if it can't use one of the start or end times.
    If WIRE doesn't know how a later call ended, the line says that WIRE didn't
    record it as completed, not that it failed. If WIRE could check every later
    call it kept, and none that started after the last failure completed, the
    line says so. If the line says there was no later call, WIRE kept none.
    There may be calls it didn't read.

    **First match** compares each failed call with the first later call to
    that operation, even if it also failed. In a group, two failures can
    share a first match. The times above it describe the earliest start
    among matches that completed. The reader leaves out **Later in this
    chat** while any interaction is hidden.
  - **Arguments**: how the failed call's argument and field names compare with
    the completed calls to the same operation that WIRE kept. Values are never
    compared. For example: "None of the 10 completed workiq-fetch calls to
    /chats/{id}/messages WIRE kept since Sep 8 asked for attachments in
    $select; these did."
  - **Timing**, for a timeout: how many calls of the same tool ran longer and
    still completed. Only calls with a recorded duration can be compared.
    WIRE doesn't record the deadline itself.
- Times in these explanations read to a tenth below 10 seconds, such as
  **0.4 seconds**, and the quickest calls read **under 0.1 seconds**.

If WIRE doesn't recognize an error, it keeps Work IQ's words. It counts that
error as repeated only when another call to the same tool recorded the same
details, apart from the request ID. If Copilot couldn't deliver the call to
Work IQ, the reader quotes Copilot instead.
A transport error such as **HTTP 404 Not Found** doesn't tell you which
component responded, why, or whether the requested item exists. A 404
from an item lookup means the service couldn't find the item or path.
If only one returned entry has a 404, it applies to that entry alone.
If no reason was saved, the reader says why, such as
**Error text withheld as sensitive**. It shows the wording, code and status
WIRE kept.

<a id="look-for-a-missing-result-again"></a>

### Calls without a result

**No result recorded** means WIRE saved the call but not its result. It isn't a
failure. The reader says which case applies:

| Message | What it means |
| --- | --- |
| **The request was stopped before this call finished.** | Copilot recorded the stop. WIRE has no result to recover, and can't tell whether the call did anything first. Follow the step shown before asking again. |
| **Copilot hasn't saved the result yet** or **WIRE hasn't read the result yet** | The result may arrive in a later check. |
| **Copilot didn't record a result for this call.** | WIRE read the whole chat; there's nothing to recover. |
| **WIRE couldn't read**, **doesn't have** or **couldn't use the result of this call** | The entry may be too large or may not match its call. Copilot's reply in that chat may show what the tool returned. See [Large results](collection.md#large-results). |

To list them all, choose **No result recorded** under **Filters > Outcome**.
WIRE groups them by cause.

### Filters and dates

Analyze, Trends, Reports and Compare share the same date choices.

1. Open **Dates** and choose a preset, or **Custom dates**.
2. For custom dates, select or type a start and end.
3. Choose **Apply dates**.

- Custom dates include both days, in your **Settings > Regional > Time zone**.
  Today is the latest date.
- Dates filter retained activity; they don't read older history. No matches
  means no retained evidence, not proof that nothing happened.
- In Compare, select a period's date label to edit just that period.

Other filters:

- **Prompt author** and **Outcome** apply when you choose **Apply**. **Reset
  filters** clears browsing restrictions only.
- **Chat history** lets you choose the GitHub Copilot app, the GitHub
  Copilot CLI on Windows or in WSL, or a combination. **Chat history unknown**
  stays in the unfiltered results but doesn't count toward a named history.
- To read one conversation, choose **More filters > Chat** and pick it; type to
  narrow a long list. Choosing a chat doesn't switch accounts or read new
  history, and it isn't kept on reload.
- **Filters** also says how much history WIRE has checked. A read error
  appears with the results.

### Services and operations

In **Services and operations**, each row opens its matching records. A call
with several targets can appear in more than one row. Some labels name less
than they seem:

- **Asked Copilot**: a question handed to Copilot. Copilot picks its own
  sources and doesn't report them, so there's no single service. Open the call
  to read the question.
- **More than one service**: one call reached several services. The Guide
  names each combination, such as Mail and Calendar.
- **Unidentified service**: WIRE can't name the service. The Guide says why
  for each call and what you can do.
- **Search endpoint**: the recorded path is a search endpoint.
- **Search requested**: the tool asked for a search without naming an app.
- **Business app not named**: the path was `/businessapps/me`.
- **Exchange ID conversion**: a request to convert item IDs. It doesn't
  identify the mailbox item.
- **API discovery**: the call that looked for available paths, not a later
  fetch.

To inspect a path, choose **Guide > Paths and operations
> See exact numbers**, select it, open the interaction and expand the call.
Read targets and outcomes on the call itself.

### Activity over time

**Work IQ tool calls over time** shows calendar days, even for long ranges. A
chosen period runs from its first day to its last, such as Nov 1 through
Nov 30, even when its first or last days had no calls. **All dates** starts on
the first day with calls.

- When the days don't fit, scroll the chart. Long timelines show 90 days at a
  time; **Earlier dates**, **Later dates**, **First dates** and **Latest
  dates** reach the rest. Totals and filters cover the whole period.
- A zero means no matching retained calls that day. Undated calls stay outside
  the timeline.
- **Guide > Activity over time > See exact numbers** lists the daily values.

### Token usage

In the **Tokens** figure, **0** is a measured total. **No verified token
totals** means there are matching interactions but WIRE couldn't verify a
count for any of them. **No matching interactions** means the selection is empty.

**Token usage** labels each day in the range. A column is a token count, a dot
on the baseline is a measured zero, and the reading on an empty day says
whether there was activity without a count. WIRE doesn't estimate missing
usage. The chart opens on the latest day with a count; a 90-day page with no
counts says so and names the page that has them.

- Hover, tap or use the arrow keys to read a day. Select its date to open the
  evidence in Trends; **View by day** shows the whole period.
- **Most tokens** in **Sort** puts the largest totals first; interactions without a count come last.
- In **Response models**, **Token share** compares models by recorded tokens.
  Selecting a model filters the interactions; the chart keeps showing every model.

#### Check a missing count

Open the interaction and choose **Tokens**. **Token usage** tells you when
WIRE last saw Copilot writing the response or why it couldn’t verify a count.
If you see **Input unavailable**, use the **?** next to it to see what’s missing.

If a count you saved is still unconfirmed, choose **Check saved count** under
**Tokens** in that interaction, or **Check result** in **Settings > Sources**
if you started there. Both check the original save without counting again.

### Analyze Guide

**Guide** beside **Results** explains recorded outcomes. Pick a topic, or
**Topics** on a narrow screen. **See exact numbers** shows values for your
current view; worked examples aren't your records. **Results** or Back returns
to the same results. **Settings > Analyze > First Guide topic** chooses where
Guide opens.

<a id="analyze-homepage-layout"></a>

### Homepage layout

- Use a widget's arrow, or **Collapse all** and **Expand all**, to fold
  widgets. Folding doesn't filter anything, and reloading expands them all.
- In **Settings > Analyze > Homepage layout**, use the arrows to move widgets
  and the **Interactions** list. Interactions comes first by default. The time
  chart, tool call results, token usage and Interactions keep their own rows.
  **Restore WIRE Default Layout** resets the order.
- **Default interaction sort** sets the starting order. **Sort** above the
  list changes only this visit.

## Inspect an interaction

Each interaction in Analyze is one row: when it was asked, whether a person or
an agent asked (**Human prompt** or **Agent prompt**), where (for example
**GitHub Copilot app**), the start of the prompt and its outcome, such as **1 of
2 tool calls failed**. Select the row to open it in the reader; a row with
failed calls opens on them. In this example the Mail call timed out and the
Files call completed. **Result** names the failed call with its recorded
reason. Choose **Calls** to compare them.

![Analyze beside two workiq-fetch calls. Mail timed out after 30 seconds. WIRE has durations for 17 of the 18 other workiq-fetch calls. Files completed in 240 milliseconds and returned one entry.](images/interaction.png)

To check whether WIRE could read your chats, choose **Details > View
collection status**. This opens [Collection status](#collection-status)
at the top, with the latest checks and any gaps in chat history. Opening
it doesn't start a check or change your settings. Use your browser's
**Back** button to return to the link at the same place in the reader.

### Ask the WIRE agent

Inside GitHub Copilot, each row has **Ask the WIRE agent** under its outcome.
On a row with failed calls it asks the WIRE agent about all of them at once; on
other rows it asks the agent to analyze the interaction. The answer appears in
your Copilot chat, and the button then reads **Sent to your chat**. WIRE in a
browser doesn't show it. For other questions to ask the agent, see
[Skills](copilot-plugin.md#skills).

### Calls and results

Use the top row to jump to **Prompt**, **Result**, **Calls**, **Tokens**
or **Details**. The reader opens the section you choose.
**Calls** shows how many failed, such as **Calls (3 failed)**. **Collapse all**
folds every part and **Expand all** opens them again; **Add to report** and
**Hide** sit beside them. Close or Back returns to your results.

- **Result** says how the request went and how it ended, lists Copilot's own
  errors, then names each failed call with its recorded reason, then shows
  Copilot's reply when it was saved. Choose a failed call to open it in
  **Calls**; **Back to Result** returns to the same place.
- In **Calls**, compare **Call and target**, **Tool outcome**, **Time** and
  **Returned** across rows. Both calls in this example used `workiq-fetch`, but only
  the Files call has a saved entry.
- Open a call to see its details. Select **1 entry** on the Files row to
  see the path and status it returned. You can keep the entry open while
  you expand or collapse the call. Entries with errors are already visible.
- **1 tool call failed** opens the failed call; it doesn't mean the whole
  request failed. **4 tool calls completed** opens those calls within your
  filters.
- A returned entry's status and time belong to that item. The Files entry
  shows **HTTP 200** and **Entry duration: Not recorded**. The 240 ms is
  the call's duration. An **HTTP 403** on one item wouldn't make a completed
  tool call a failure.
  A successful entry doesn't tell you whether Copilot's answer was correct.
  **Full diagnostic** opens a shortened error in full.
- Tools, requested targets and operations are separate. A search or Copilot
  request doesn't show which apps were used.
- **What Copilot said it was for** on a call is Copilot's one-line description
  of the call, in its own words. It appears while
  [Save what each Work IQ call was for](#privacy--saved-data) is on, which it
  is by default, for calls recorded after WIRE began saving them.
- In **Details**, **This request** shows the model, timing and skills for
  this prompt. **Chat settings and history** names the chat, where Copilot
  recorded it and its **Session ID**. For a CLI chat, use that ID with
  `copilot --resume`. Open **Record identifiers** for the other IDs.
- **Work IQ settings at the time** matches each call's recorded start
  time to the app or CLI's **Plugin** and **MCP server** settings.
  Two calls from the same prompt can have different settings. **Server setting** and
  **Address** don't prove that Copilot reached the server or tell you
  which server handled a call. If no check covered that time, WIRE says
  why instead of substituting today's settings. **Not on this device**
  means a GitHub-managed connection has no local address to show.
- **WIRE interpretation** explains a recorded condition or gap with fixed
  local rules, without AI. It doesn't suggest fixes.
- **Time** is how long the call ran. **Prompt to final response** measures
  how long you waited for the reply. Calls can overlap, so don't add their
  durations to estimate that wait. A missing time isn't zero.

Prompts and replies show Markdown formatted. Long prompts start as a short
preview; **Show full prompt** expands it. Copy controls copy the exact
original, unmasked. An attachment appears as its label, such as `notes.md`;
WIRE doesn't open it. A saved reply is Copilot's text, not a tool result, and
turning on reply saving doesn't restore replies already omitted.

### What Copilot recorded about a call

Copilot keeps a few facts of its own about each call and chat. The reader shows
them beside WIRE's reading, never in its place.

- **Result saved to a file:** if the full result exceeded the recorded
  limit, the call's **Result** line reads, for example,
  **Large (32 KB) · Copilot saved the full result to a file**.
  If the size was at or below the limit, or either value is missing,
  **Saved to a file** shows the size when known, including **0 bytes**.
  In those cases, Copilot doesn't say why it saved the file. Check
  **Why the AI got a file** in **Call details** for the limit.
  **Returned text** measures the text left in the chat separately.
- **How full the chat was:** for example **19.1% (38,211 of 200,000 tokens)
  when this call finished**.
- **Copilot's failure record:** for a failed call, Copilot's own failure type
  and the step it failed at, such as **Server error (server_error), during the
  call (invoke)**. The failure's kind line adds it too: **WIRE calls this
  Service error · Copilot recorded a server error during the call**. The kind
  is WIRE's name for the failure, not words from Work IQ.
- **Model and effort:** under **This request**, look for **First model
  request**. It shows the model and effort when known. If WIRE can't
  identify that request, **First request effort** explains the gap.
  **Model requests** can show changes or gaps across the prompt's model
  calls. **Starting effort** under **Chat settings and history** is the
  setting the chat began with. It can differ from what this prompt used.
- **Effort used:** **Call details** shows, for each call, the effort Copilot
  recorded on the model request that made it, with that request's model, such
  as **Medium effort, recorded on the model request that made this call
  (Claude Opus 5.6)**. When there's none, it says why: **Not recorded**, **Not
  kept**, **Not linked** (WIRE can't tie the call to one model request) or
  **Conflicting**. WIRE never fills it in from the starting effort.
  A call can show its effort before WIRE has a token total for the whole
  interaction.
- **Model request ID:** **Call details** shows the ID of the model request
  that made the call. When it can't, it says why, such as **Not shown:
  Copilot's records don't tie this call to one model request**.
- **Experiment signal:** in **Call details**, **Signal present** means
  Copilot recorded a signal for the model request behind this call. It
  doesn't name an experiment or tell you whether you were assigned to one
  or took part. **No positive experiment signal reported** can mean the
  service sent no signal. It doesn't rule out an experiment. **Not available**
  means WIRE has no record of the signal for this call. To see how many calls
  had a signal over a period, [ask the WIRE agent](copilot-plugin.md#ask-the-wire-agent).

A missing fact is never zero:

- **Not recorded**: Copilot didn't record it.
- **Not kept**: WIRE didn’t save that detail, for example because it saved
  the call before it began keeping that information.

The WIRE agent uses the same sentences in its answers.

### How a request ran

**Result** in the reader starts with how the request ended and who ended it,
as Copilot recorded them.

- **How it ended**: for example **Finished: Copilot sent its final reply**,
  **Stopped: you stopped it in the chat**, **Timed out**, **Stopped by a Copilot
  limit** or **Copilot crashed**, with Copilot's error type and code when it
  recorded them.
- **Ended by** names only who Copilot's record names: **You**, **Copilot**,
  **The model service**, **An MCP server** or **A remote command**. When the
  record doesn't say, it reads **Not recorded**. WIRE doesn't guess from
  timing.

When Copilot recorded no end, the ending is WIRE's reading and says so:
**Interrupted** (Copilot restarted the chat), **No end recorded** (the next
request started first) or **No end recorded yet**.

Below that, **Result** lists **Copilot errors**, with the request IDs Copilot's
servers use, **Copilot warnings** and **Sub-agents that didn't finish**, when
there were any.

**Interaction details** lists what else Copilot recorded while the request ran:

- **History trimmed**: when Copilot summarized or cut older messages to fit,
  why, and the tokens before and after.
- **Model switches**: which model it switched from and to, and who switched it.
- **Skills loaded**: each skill Copilot recorded loading for this request,
  with its time, where it came from and what triggered it, such as
  **wire-analyze (plugin wire, Copilot chose it)**. A sub-agent's load names
  the sub-agent.
- **Loaded earlier in this chat**: skills the main agent loaded in earlier
  requests, which stay in the chat's context. The row appears only when WIRE
  holds some, so a missing row doesn't mean none were loaded.

Loading a skill doesn't prove Copilot used it. The list excludes skills
that were only installed and guides read another way, such as when the WIRE
agent reads its guide after a skill fails to load. Copilot records the load
for the request, not for a particular call.

**None recorded** means WIRE read the whole request. **None seen; part of this
run wasn't read** means there could have been some. The same holds for a list
of skills that ends **part of this request wasn't read, so there may be more**,
or earlier loads that end **WIRE didn't read this chat from its start, so
there may be others**.

For a whole period, ask the WIRE agent "How often did Copilot trim the chat
history or switch models?" Both shares count only requests WIRE read in full.
The share with a trim also leaves out requests where WIRE can't tell whether
Copilot finished summarizing the history, so the two shares can have different
totals.

On a call's row, **Agent** names the sub-agent that made the call. **Call
details** names the agent for every call, and for a failed or stopped call
**Ended by**, such as **The Work IQ server** for a server error or **The
network** for a connection failure.

**Not kept** means WIRE didn’t save those details. For example, if WIRE
didn’t keep skill loads when it read the request, it can’t tell you whether
Copilot loaded a skill.

### Next page or fetched again

When a later call in a request goes to an operation an earlier call already
asked for, its row adds **Follows**: a link to the earlier call, then one of:

- **Next page**: the earlier result pointed to another page, and this call
  asked for one after the earlier call finished. WIRE doesn't keep the link,
  so it can't tell if Copilot followed that exact link.
- **Fetched again**: the same request or page again, or the same operation
  with different details. For a repeated request or page, **Follows** links
  to the most recent match.
- **Can't tell**: the earlier call's page information or finish time was
  missing, the result didn't point to another page, or the calls overlapped.

WIRE compares what the calls asked for, not what came back. **Fetched again**
doesn't mean Copilot got the same data twice.

A second line can say that an earlier result went to a file or that Copilot
trimmed the chat history between the linked call's end and this call's start.
A trim while the linked call was still running isn't counted as between them,
and when that call's finish time is missing WIRE says it can't place the trim.
None of these tells you why Copilot asked again.

**Next page** in **Call details** says whether that call's own result pointed
to another page. **Next page unknown** means WIRE couldn't read it, for example
because the result went to a file. It doesn't mean there was none.

For a whole period, ask the WIRE agent "How often did Copilot page through
results or fetch again?" The answer can sort the repeated calls into:

- **Paging indicated**: the calls marked **Next page** in WIRE.
- **Matching request details**: **Fetched again** calls that repeated a
  request or page.
- **Different request details**: **Fetched again** calls to the same
  operation with other details, such as another filter.
- **Can't tell**: the same as in WIRE.

### Tokens and returned text

Choose **Tokens** in the reader. In this example the prompt added 5,980
tokens to the conversation and Copilot wrote 800.

- **Input added** groups **Prompt and attached context**, results WIRE can
  link to Work IQ tools and **Other tools and context**. At the start of a
  chat the first group also includes Copilot's setup.
- **Output** includes sub-agent writing. WIRE separates **Final answer**
  and **Working steps** only when it can identify the model request that
  wrote the final answer.
- **Input unavailable** means WIRE can't separate this prompt's part. Hover over
  or tab to the **?** beside it to see why.

**How WIRE counted input** explains what WIRE left out. Open **Details by
token type and model request** for the full counts, including what Copilot
read again. The period total in Analyze includes those repeated reads for
all matching interactions with a verified count.

In the WIRE panel of the Copilot chat you're asking in, leave the interaction
open and ask the
[WIRE agent](copilot-plugin.md#ask-the-wire-agent) for its token breakdown.
WIRE open in another chat or in a browser doesn't count.
Look for **Input added** and **Copilot output** in the answer. Ask about
the preceding request in the same chat to see its own counts.

<img src="images/interaction-tokens.png" alt="Input added: 5,980 tokens, including 5,200 for the prompt and attached context and 780 for other tools and context. WIRE couldn't measure the Work IQ results separately. Output: 800 tokens, including 680 for the final answer and 120 for working steps." width="523">

A [missing count](#check-a-missing-count) doesn’t mean the prompt used zero
tokens.

**Call details** on a call row adds three figures. Don't add them to the model
total:

- **Tool operation tokens**: what the tool service reported for that call.
- **Requesting model call**: the model call that started the tool, already in
  the total. Calls it started together share one charge.
- **Returned text**: how much text the call put in the chat, in bytes, with a
  rough token estimate. When Copilot sent the full result to a file, it adds
  the full result's size as Copilot recorded it, such as **869 bytes (~217
  tokens) in the chat; the full result (634 KB) went to a file**. If WIRE has no
  size for the chat part, that half reads **Not measured in the chat**.

**Prompt size** counts the characters and UTF-8 bytes of the original prompt,
including spaces and Markdown; `東京` is 2 characters (6 bytes). It isn't a
token count. **At least** means only part was retained, **Not measured** that
the original wasn't available, **No new message** that work continued without
one, and **No typed text** that the message was sent without typing, such as a
pasted image. **Largest prompt** in **Sort** puts the largest first.

To report on token totals, choose **Add to report** in the reader; see
[Keep interactions in a draft](reporting.md#keep-interactions-in-a-draft).

### How to read token numbers

Copilot calls the model several times for one prompt: it plans, calls a tool,
reads the result and writes the answer. Each call sends the whole conversation
again, so WIRE counts **Input added** as how much each call grew from the one before
it, starting from the last call before your prompt.

- **Counted:** your message and attachments, Work IQ results such as
  **workiq-fetch results**, and **Other tools and context**. If one model
  request started several Work IQ tools, their results can share a line.
  The number applies to the group once. WIRE can't divide it among the
  tools or reconstruct the returned text from the count.
- **Not counted:** earlier conversation and setup sent again, and Copilot's
  own replies read by the next model request. Those replies count as **Output**.
  If a model request has less input than the previous one, WIRE adds nothing
  for that step. It names a history trim if Copilot recorded one between the
  two requests. Otherwise the smaller count alone can't tell you why the
  input shrank. WIRE skips comparisons when an input count is missing.

A chat's first prompt includes Copilot's setup once. WIRE shows the final
answer separately only when it can tell which call wrote it.

For example, a chat already holds 20,000 tokens and you ask for the open
questions from a meeting:

| Call | What happens | Call input | Brought in | Output |
| --- | --- | ---: | ---: | ---: |
| Before | The last call before your prompt | 20,000 | | |
| 1 | Your message and what Copilot attaches; asks Work IQ for the notes | 20,600 | 600 | 150 |
| 2 | Its request (150, already in Output) and the 3,000-token result; plans | 23,750 | 3,000 | 200 |
| 3 | Its plan (200, already in Output); writes the answer | 23,950 | 0 | 600 |
| Total | | | 3,600 | 950 |

The reader shows an input of 3,600 and an output of 950, even if the cache
expired and call 1 sent all 20,600 tokens again. If WIRE can't separate the
new input from the earlier conversation, it shows **Input unavailable**.
The **?** explains why. WIRE can still show the recorded output. See
[The call before a prompt](collection.md#the-call-before-a-prompt).

### Prompt sender

The sender tells you who asked, not who carried out each call. When a
coordinator or another agent passes on your words, it's an Agent prompt.
**Details > What was recorded** explains how calls link to the prompt.
**Message in this request** means
the record links that message to the request. **Next saved message** came
later in the chat. It isn't necessarily a follow-up or a retry.

If the sender is unknown, open the interaction in **Analyze** and choose
**Prompt**. The warning beside the original message gives the saved reason
when available. For a linked message, read the warning beside that message.
The prompt stays in
**All prompts** and totals, but not under Human or Agent. **Refresh** doesn't
recheck old messages to identify a missing sender. **Analyze > Guide >
Recorded prompt authors** lists the reasons. See
[Prompt authorship](collection.md#prompt-authorship).

A request from **Optional network diagnostic** in Settings is a Human prompt
that you confirmed; no Copilot prompt started it.

### Archived and deleted chats

WIRE leaves out chats you archived or deleted in Copilot unless you include
them. Open **Settings > Sources** and expand the source:

- **GitHub Copilot app**: turn on **Include archived chats**, **Include deleted
  chats** or both, then save.
- **GitHub Copilot CLI (Windows)** or **(WSL)**: turn on **Include deleted
  chats** and confirm. A CLI chat counts as deleted once its folder is gone,
  for example after `/session delete`.

Archived chats are read like any other and labeled **Archived chat**. Deleted
chats show what WIRE collected before, labeled **Deleted chat**. While either
switch is on, **Filters > Chats** chooses **Active**, **Archived** or
**Deleted**, across Analyze, Trends and Compare.

Turning a switch off hides that activity everywhere, including Search and new
reports, without deleting it. Saved reports don't change. A draft with hidden
activity can't be prepared until you turn the switch back on. See
[Archived and deleted chats](collection.md#archived-and-deleted-chats).

### Resize or maximize the reader

Drag the reader's left edge or use its minus and plus buttons to resize it.
Choose **Maximize interaction** for more room. In this view, select
**Call details** beside the duration to expand a call. **Restore reader
width** takes you back to the narrower view without losing your place.
On a narrow screen the reader fills the window.

![Maximized reader showing the full prompt and the failed Mail call. Result lists the timeout but says the request's ending wasn't kept. Call details is beside the 30-second duration.](images/interaction-maximized.png)

### Add to a report

Open the interaction and choose **Add to report** in the reader, then pick a draft. Open
the picker again to add it to another draft or remove it. See
[Keep interactions in a draft](reporting.md#keep-interactions-in-a-draft).

### Hide and restore interactions

Choose **Hide this interaction**, the crossed-out eye at the end of a row. The
row leaves the list and a notice at the lower right says it moved to the
**Hidden** tab. To bring it straight back, choose **Undo** there within a few
seconds, or press Ctrl+Z. The notice stays while you point
at it or tab to it.

Everything you've hidden is in the **Hidden** tab, next to **Results** and
**Guide** at the top of Analyze. Each interaction shows when it was asked, who
asked and how its calls went, but not its prompt. Choose the eye at the end of a
row to restore it, or **Restore all**. **Go to it** takes you to an interaction
you just restored, and **Results** takes you back to where you were.

<img src="images/hidden-cards.png" alt="The Hidden tab lists each hidden interaction by when it was asked, who asked and its outcome, with a Restore eye, and without its prompt." width="640">

- Interactions stay hidden until you restore them. To hide them only in this
  tab, choose **Settings > Analyze > Keep hidden interactions out of view >
  Only in this tab**. It applies to interactions you hide after that.
- Counts in Analyze, Trends and Compare don't change. The prompt stays out of
  view, including in Search. Search can still list a tool or service that
  only a hidden interaction used.
- While any interaction is hidden in a tab, saved reports and comparisons stay
  closed there and out of Search, because they could quote it. Drafts keep
  their selection, and files you've saved don't change.
- New reports leave out messages from interactions you've hidden, even when
  another interaction kept a copy.
  [What you'll see](reporting.md#messages-from-hidden-interactions).
- If you hide an interaction in the WIRE panel in GitHub Copilot, the
  WIRE agent leaves it out of its failure list across chats. Check the
  visible call count before comparing the answer with Analyze. While anything
  is hidden there, ask for breakdowns by tool or service. One by model,
  operation or service category can fail or list tools instead. Hiding an
  interaction in a browser tab affects only that browser.

## Trends

Choose **Trends** in the sidebar. **Overview** shows how many interactions had
a recorded error or failure each day. Hover or focus a day to read it: in the
example, November 22 shows **0 of 2 interactions**, so there was activity but
no error.

![Trends reading for November 22: two interactions, no failed tool calls and no calls with API errors.](images/trends-overview.png)

**Charts** lists nine measures, explained in **Chart guide** and
[What each chart measures](#what-each-chart-measures).

From Analyze, **View trend** on a widget opens its measure here, and **Back to
Analyze** returns. From **Tool call results**, WIRE asks first, because
**Errors & failures** counts interactions, not calls.

### Choose the period and activity

Open **Dates** for **Last 7 days**, **Last 14 days**, **Last 30 days** or
**Custom dates**. Trends starts with the last seven days; if they're empty,
**Latest activity** shows the week ending on the latest matching call, and a
line under the chart names the empty dates and the dates shown instead.

- Long periods page through 90 days at a time with **Earlier days** and
  **Later days**, opening on the latest page, or on the page with the latest
  activity if the latest page has none; totals cover the whole period.
- Use **Filters** to choose authors, tools, services, a response model or
  **Chat history** when several histories are available. A history or model
  chosen in Analyze carries over. A model counts Work IQ tool calls the same
  way as in Analyze.
- Series checkboxes show or hide series without changing percentages.
- A reload keeps the measure and dates, but not private chat or tool filters.
- If new activity arrives while Trends loads your dates, it loads them again.
  If it still can't, it names the dates and the failed call, says what the
  chart still shows, and offers **Read stored activity**.

### Read the measures

Period breakdowns cover the whole range; a dated point covers that day.

- **Count / Percentage** switches compatible measures. Tool percentages can
  use calls or interactions.
- **Columns / Lines** changes the drawing, not the values.
- **View daily values** shows each day's numbers and period totals, including
  hidden series.
- A dash means a measurement is unavailable. A blank date has no matching
  calls. Missing history and undated calls stay distinct from zero.
- If WIRE couldn't fully read some of the chats behind the numbers, a line under
  the chart says how many and that the counts may be low. **See which chats and
  why** opens Collection status.
- For an even number of values, the median is the average of the two middle
  values, rounded. Compare and saved reports keep the lower middle value, so
  their readings don't change.

**Token usage** shows how many tokens the counted interactions used. Each
interaction counts once, on its first matching date, even when several tools
reach it. **Usage question** charts Human and Agent prompts, tools in
interactions of at least 30,000 or 60,000 tokens, or models that read from
cache.

#### Compare two measures

**Compare measures** plots two readings for the same dates, for example
**Errors & failures · interaction share** with a tool's **interaction reach**.
Measures with different units or denominators get aligned charts instead.
**Remove comparison** drops the second measure. A correlation, when shown,
describes the paired daily values, not causation.

**Compare periods** is different: it opens [Compare](#compare) with this period
and the one before it, keeping the chat history filter. **Back to Trends** returns.

#### What each chart measures

| Chart | Measure |
| --- | --- |
| Tool usage | **Interactions %**: share of interactions that used the tool. **Calls %** and **Calls**: its share and count of calls. Tools can overlap. |
| Prompt authors | Interactions split into Human and Agent prompts, each counted once per period. A prompt whose sender WIRE couldn't read counts in the total only. |
| Prompt size | Each sender's median prompt size per day, in **kB** or **Characters**, from complete prompts. The coverage line counts the rest. |
| Tool calls | Calls per day. **Share within week** divides by that week's calls. |
| Services | Each service's share of calls. Shares can overlap. |
| Errors & failures | Share of interactions with a failed call or a recorded API error. Unknown outcomes are separate. |
| Response models | Each model counts once per interaction. Percentages include interactions without a verified model. |
| Call duration | Median and 95th percentile. The chart reads in seconds once any value reaches a second, otherwise in milliseconds; selecting a day shows the exact milliseconds. A dash means calls had no recorded duration. |
| Token usage | Each interaction's tokens, once, on its first matching date. The coverage count shows how many have a count. |

On **Prompt size**, select a day and choose its count, such as **View 2
prompts**, to list each prompt with its size.

![Prompt size with November 26 selected: Human, 405 bytes, 2 of 2 prompts measured, and View 2 prompts below the chart.](images/trends-prompt-size.png)

### Inspect a change

1. Select a point. Arrow keys move between dates and series.
2. Choose the action with its call count, such as **View 2 calls**.
3. Open a call to read its result and the whole interaction, which can include
   calls outside the selection.

Closing the reader returns to that list.

### Show several charts

1. Choose **Show or hide charts** above the chart.
2. Check the charts to add, then choose **Apply**.

**Open all charts** stacks every chart; **Back to selected charts** returns.
**Collapse all** and **Expand all** fold the stack without changing your
choices. Extra charts aren't kept on reload.

![Collapsed Trends rows with their applied date range and sizing controls.](images/trends-collapsed.png)

### Download a Trends chart

**Download chart as PNG** saves the chart as it's set up, like [the Analyze
button](#download-a-chart). On **Overview** it's beside **View chart**; in
**Charts** and **Compare measures**, it's in the chart's header.

Trends shows retained Work IQ patterns. It isn't a count of every Copilot
prompt, a quality judgment or evidence of causation.

<a id="compare-periods"></a>

## Compare

Choose **Compare** in the sidebar to compare two periods. To compare two
measures over *one* period, stay in Trends. See [Compare two periods](reporting.md#compare)
for baseline and selected dates, missing values, token usage, prompt size and the calls behind a change.

In **What changed**, select a measure's name to see both periods' values
and the calls behind them. A change in percentage points describes the
share. The line below it shows how many more or fewer interactions were affected.

**Response models** in Compare puts the models side by side for each period:
the share of their Work IQ tool calls that succeeded, such as **84.6% (11 of 13
Work IQ tool calls)**, their interactions and typical call time. Small counts
are shown as they are; read the count before the percentage. Calls in an
interaction that used several models, where WIRE can't tell which model made
the call, are listed as **Several models**. Select a rate to see its calls.
A report made with a model filter names the selected model.

## Make a report

In **Reports**, choose a report under **New report** to open its preview, or
**Custom report** to change the setup first. To report on chosen interactions,
open a draft under **Drafts** and choose **Prepare preview**. Preparing doesn't
save files; read the finding, then choose **Save report**. Saved reports are in
**Saved library**.

See [Create and read reports](reporting.md) to choose which interactions
to include, mask text and manage saved files.

### Suggest Work IQ eval cases

The WIRE agent in GitHub Copilot can turn recurring failures into suggested
Work IQ eval cases: general test scenarios another eval system can run. Each
case describes the kind of request, never your own words.

1. Ask the WIRE agent, for example: "Which of last month's failures would make
   good eval cases?"
2. Check the dates and how many calls had a problem. Read the cases in
   order of evidence strength, not by case number or severity. Follow each
   case's links to the recorded errors. Check what happened next for that
   case: a message from you and a repeat of the same tool and operation are
   separate events. Each case has a prompt template with placeholders,
   the expected behavior, pass criteria and the recorded error, word for
   word. A JSON block in the
   [`wire.eval-cases` format](../plugin/skills/wire-evals/references/eval-case-format.md)
   follows for eval tools to read.
3. In the same chat, say "Save these cases to a file" or choose yes when
   the agent asks whether to save them. A message relayed from another
   chat doesn't count as permission. If Copilot asks to write the file,
   review the request.
   The Markdown file goes in **Documents > WIRE eval cases**, with the
   cases as JSON at the end.

Ask for failures to see failed calls, including errors marked **Not delivered**.
Problems also include partial results, connection failures without a response,
empty reads and calls with no recorded result.

An empty read completed and returned no items. If no result was recorded,
WIRE can't tell what came back. You can ask for both counts in one question.
To look at the empty reads, choose the answer's **View all calls checked**
link. It opens Analyze with every call WIRE checked, including successful
ones. If you asked only about failures, the link reads **View the underlying
failed calls** and leaves out successful reads, even empty ones.

Severity percentages count the suggested cases, not calls. **High: 50% (2 of
4 cases)** means two of the four suggestions are rated high. It doesn't
mean half your calls failed.

For each pattern, WIRE counts each request once by prompt author, even if
several calls failed. If the records disagree about who wrote the prompt,
the author stays unknown.

When you ask what happened after a failure, say whether to count failed
calls or requests. If two calls in one request failed and only one ran
again, that's 50% (1 of 2) of the failed calls but 100% (1 of 1) of the
affected requests.

For each failed call, WIRE looks for later calls to the same tool and
operation in the same chat. Only visible calls count. If your dates are in
the past, WIRE also looks after them through today, because a call tried
again days later still counts. The reply then says how many repeats came
after your dates and how far WIRE read. The failures themselves come only
from the dates you asked about. Both chart bars use all the failed calls
you asked about. One shows the share with a later match. The other shows
the share with a later match that completed. Don't add the two shares.

The first match can fail even if a later one completes. Its completion
rate uses only first matches with a known outcome. Missing chat or operation
details, tied or missing start times and unrecorded outcomes can leave gaps.
The chart counts only confirmed matches. If WIRE can't verify any matches
or their outcomes, you may see an explanation instead of a chart.

The same operation can use a different path. For example, two calls can
ask for messages from different chats. For the first match, WIRE compares
the recorded paths without their query strings. It can't compare a missing
path, a template or a batch with several different paths.

WIRE also checks whether that match started before, at or after the failed
call's recorded end. Calls can overlap. If the end is missing, WIRE doesn't
calculate it from the duration. If it can't identify one first match, it
leaves both comparisons unknown.

Even the same path doesn't prove the calls concerned the same item or
that anyone intended to retry. A completed call can still return an error
for one item. It doesn't tell you whether the request succeeded.

Ask the WIRE agent when failed calls ran again. The gap runs from the
failed call's start to the start of the first confirmed match. Check that
match's outcome. If it failed or its outcome is unknown, look for the
earliest start among the matches WIRE can verify as completed. Another
call may have finished sooner.

Use run labels only within one answer. If two lines say **run B**, they
refer to the same recorded call. Matching times alone don't prove that.

The list shows up to 10 failed calls. This limit doesn't affect the
totals. To narrow the list, ask about one tool or one day.

For each suggested case, you can ask how often you wrote again and how
often a later matching call completed. **Both** counts each original
request once when WIRE can confirm both events. A separate request in
the same chat isn't a follow-up within the original request. The same
request can appear in several cases, so don't add their counts.

If you ask for **only** cases where you wrote again, every request in a pattern
must have a message from you after the problem in that same request.
That message alone doesn't mean the answer was wrong.
You can still see matching requests even if no whole pattern qualifies
for a case. Before saving that selection, WIRE checks that each case
has a matching pattern.

The same check applies if you ask for cases about one tool, service or kind of
problem. If a case doesn't match a pattern from that selection, WIRE saves
nothing. The problem counts at the start of the saved file cover only that
selection and say so, for example **workiq-ask only**.

See [Use WIRE in GitHub Copilot](copilot-plugin.md).

## Find saved text

Type in **Search**. Results appear as you type.

- Matching is literal and ignores case: `POWER` and `owerp` both find
  `PowerPoint`. A phrase matches that exact sequence.
- Text matches as WIRE shows it: `incident record evaluator` finds a prompt
  saved as `**incident record** evaluator`. Searching for `**` still finds the
  marks.

<img src="images/literal-search.png" alt="Search for POWER finds PowerPoint in two prompts and a saved report." width="477">

- **Everywhere** searches saved activity, reports and pages. **Current Analyze
  scope** searches the current view.
- **All types** narrows results to types such as Replies or Reports; **×**
  shows every type again.
- Back from a result returns to its row.

Search runs on this device without AI or new collection. WIRE doesn't save
your search words or put them in the address. If a notice says some items
couldn't be searched, **No matches** applies only to the items WIRE could read.

<a id="find-a-setting"></a>

## Settings

Open **Settings** at the bottom of the left sidebar. **General** shows your
WIRE version, update status and current theme, with shortcuts to **Themes**
and **Regional**.

### Search settings

Type in **Search settings** to find a setting by its name, description or
keywords: `record` finds reply saving, token records and deletion; `city`
finds Time zone.

<img src="images/settings-search.png" alt="Search settings for record. Missing calls explains that collection is paused or history isn't ready. Token records appears under Sources." width="248">

Selecting a result reveals the setting without changing anything. Escape
clears the search. It's separate from the main Search and doesn't read your
private paths.

### Update WIRE

When a release is available, a notice at the lower right shows its version.

1. To read what changed, choose **What's new** in the notice or **What's new
   in this update** in General.
2. Choose **Update and restart** in the notice, the notes or **Settings >
   General**.
3. WIRE installs the verified release and restarts. **WIRE updated** then
   shows the new version and **What's new** on one line at the lower right. It
   stays while you point at it or tab to it, and leaves a few seconds after. In
   General, the pill under **Check for updates** reads **What's new in v…**
   until you open it, then **Release notes**.

Your saved activity, reports and settings don't change. One click updates
every open WIRE window, and each window puts back your unsaved Settings
changes and report choices. Signing out discards them.

While it updates, the screen names the current step and moves through
**Prepare**, **Install**, **Restart**, **Reconnect** and **Check**, each for
about five seconds, then shows **WIRE v… is ready**.

- **Automatically check for updates** is on by default on [supported
  installations](development.md#updating-wire); otherwise choose **Check for
  updates**. **Dismiss** hides the notice until WIRE next loads.
- The notes match the release on GitHub, including edits made after it was
  published. If WIRE couldn't get them, the reader links to GitHub. WIRE can
  still install the release.
- A page left unused for over 30 minutes reloads before it checks, unless a
  dialog or unsaved edit is open; General then asks you to reload.
- If an earlier version saved permission to install automatically, General
  says **Automatic installation is on**. Turning checks off stops both.
- An update applies only to this instance. An older installation may need a
  [one-time change](development.md#updating-wire) first.

#### If an update stops

- **Waiting for…** WIRE finishes a collection pass or report save first, then
  installs. After 10 minutes it stops, names the work and keeps your version.
- **Restart not confirmed.** Choose **Check restart status**; don't start the
  update again.
- **Update not installed.** General shows the reason.
- **Reopen WIRE at the same address.** This page couldn't confirm the
  restarted WIRE. Open WIRE again at its usual address, or choose **Check
  restart status**.
- **Earliest retry.** GitHub asked WIRE to wait. **Check for updates** waits
  until the time shown.
- **Previously verified.** WIRE couldn't reach GitHub; it keeps the last
  verified offer and checks again before installing.
- If your copy can't check for updates, General links to **Update
  instructions**.

### Themes

In **Themes**, choose Light or Dark and one of eight palettes for this browser,
including GitHub Primer, Copilot violet and Architecture ink. **Compare Light
and Dark** previews both modes, and **Reset palette** restores Petrol & coral.
Themes don't change saved reports.

<img src="images/settings-display.png" alt="Themes with eight compact palette previews, from Petrol & coral to GitHub Primer, Copilot violet and Architecture ink. GitHub Primer is active in Light mode." width="744">

### WIRE defaults

Under **WIRE defaults**, choose how views open and how new reports and
comparisons start in this browser:

| Category | What you can change |
| --- | --- |
| Analyze | Open on All dates or the last 7, 14 or 30 days. Start the list with **Most recent**, **Most tokens** or **Largest prompt**, choose Guide's opening topic, or [reorder the homepage](#homepage-layout). |
| Trends | **Default trend chart** sets the chart for a fresh visit. A link that names a chart opens that chart. A link with just the dates doesn't specify a chart. |
| Reports | Preselected formats (at least one) and the last 7, 14 or 30 days. |
| Compare | The last 7, 14 or 30 complete days, ending yesterday, versus the period before. |

Defaults apply to fresh views and drafts, not ones already open or saved.

<img src="images/trends-default.png" alt="Settings > Trends with Errors & failures selected as the default trend chart. Direct links open their own chart." width="744">

<a id="keep-collection-and-saved-data-separate"></a>

## Collection, privacy and account

Open **Settings > Sources** to choose which Copilot app and CLI histories
WIRE reads and how often it checks them. **Chat history** in a filter only
changes which saved activity you see.
Edit anything and **What changes** lists the effect before you save; **Cancel**
puts everything back. You can't connect Claude Code or Codex here.

- **Read older history**: choose a longer **History to include**, up to 120
  days, then **Save preferences**. A shorter window keeps what WIRE has.
- **Read a different Copilot app**: choose **Browse** beside **Metadata
  database** or **Chat history folder**, or type the path, then **Approve and
  switch source**. Cancelling **Browse** keeps the current path.
- **Pause one source**: turn off its switch and confirm. Turning it back on
  reads what's new. The **Collection** switch pauses every source.
- **Change a CLI's folder**: saving a new **Chat history folder** reads it from
  the beginning. **Remove source** forgets the approval but keeps its activity.
  **View token counts in Analyze** opens Analyze filtered to that CLI.

If a change's result is lost, the source says **Change unconfirmed**. Check its
status instead of repeating the change.

After WIRE's first check, each source shows **Work IQ plugin**: the plugin and
version its Copilot settings name, each **MCP server** it declares, and
**Recorded since** the check that first saw them. A server shows its name,
connection type, address and whether Copilot's MCP settings turn it on or off,
which is separate from the plugin's own on or off. That's a setting, not proof
the server was reached. WIRE leaves out private parts of an address and
may omit the whole address. If a check fails or skips that app or CLI,
WIRE leaves a gap, even if the next check finds the same settings.
**Last check** appears when WIRE couldn't read the settings.

<a id="token-records-for-a-connected-source"></a>

To change **Token records** for the Copilot app:

1. Open **Settings > Sources**. Under **GitHub Copilot app**, **Token records**
   shows **On**, **Off** or **Off until you approve**.
2. Turn the switch on or off, or choose **Approve token records** or **Keep
   off**.
3. Confirm **Approve token records** or **Stop reading token records**.

Turning them off keeps totals already counted. Approving token records
doesn't recount chats already read.
They stay on when you switch between Copilot app projects that use different
GitHub accounts, and when you sign out and back in with the same account.
Signing in with a different account, or changing the source's paths, turns
them off until you approve again.

### Collection status

Open **Settings > Sources > Collection status**. **Collection paused** means
automatic checks are off. **History not checked** means WIRE doesn't have a
check to report yet. You can still see previously collected activity.

![Collection paused with Resume in Settings and About Refresh open. Chat history says History not checked.](images/collection-status.png)

WIRE can add a result to an open call when Copilot records it later. It
can also pick up a token count that arrives late or a follow-up message
linked to the same request. Updating WIRE or choosing **Refresh** doesn't
make it go back through old chats to fill in missing details.

- **Refresh** checks approved local history once without resuming automatic
  checks. **About Refresh** explains what it reads. To restart automatic
  checks, choose **Resume in Settings**. **Read stored activity** only rereads
  what WIRE already saved.
- **Last checked** is the most recent completed check, whether it ran on
  schedule or you chose **Refresh**. WIRE keeps the counts from your last
  completed **Refresh** separately, so they can be older. To see their date,
  [ask the WIRE agent](copilot-plugin.md#ask-the-wire-agent) how many chats
  it read in full.
- A failed attempt has its own time. If one was recorded, open **Technical
  details** and look for **Last failed collection check**. **Next completed
  check** there means collection carried on afterward. It doesn't mean WIRE
  read every chat.
- **Collecting on schedule** means automatic checks are on. Look under
  **Chat history** for missing files and chats WIRE could read only in part.
  The counts from your last **Refresh** cover chats that were eligible at the
  time, across all sources. Today's list can contain different chats.
  Subtracting the counts won't tell you how many chats WIRE missed. A source
  can be available even if WIRE didn't read it during that check.
- **Collection cannot check history** means a check failed; open **Collection
  status** for the reason. Your saved activity stays available, and the next
  check resumes where WIRE stopped.
- **Checking history again** means the Copilot app was saving while WIRE read
  its chats, for example while an agent is still writing a chat. WIRE retries
  on its own and is still collecting. If no check completes for several
  minutes, it shows **Collection cannot check history** with what to do.
- **HTTP recorder** shows a saved network diagnostic, if any. It's separate
  from collection.

See [Refresh and uncertain outcomes](collection.md#refresh-and-uncertain-outcomes).

### Privacy & saved data

- **Save Copilot replies locally** is off by default. To save replies, turn it
  on and confirm **Turn on response saving**. **Turn off and delete responses**
  removes saved replies from your activity. Saved reports can still contain them.
- **Review deletion** previews the activity you choose before you delete it.
  Saved reports and downloads can keep copies.
- **Missing calls > Choose chats** opens **Check chats for missing
  calls**. Use it when a call is missing entirely. Choose chats and dates,
  then **Preview what WIRE finds**. Only confirmation adds the missing calls.
  This can't supply a result for a call already listed or restore deleted
  calls or prompts. If you don't see confirmation after saving, choose
  **Check recollection result** instead of saving again.
- If you connected more than one app or CLI, use **Sources** to leave one
  out of a deletion or a check for missing calls.
- **Save what each Work IQ call was for** is on by default. When Copilot
  records a one-line description of a Work IQ call, WIRE keeps it with the
  call in WIRE's local data on the computer running WIRE, and shows it in that
  call's details and to the WIRE agent. It starts when WIRE first collects
  from an approved Copilot source; calls from before that, and calls Copilot
  didn't describe, have none. It's what Copilot said the call was for, not the
  call's result or the model's private reasoning. Detected credentials are
  left out, and descriptions aren't added to Search, reports or exports.
  **Turn off and delete descriptions** deletes every saved description; your
  calls and saved reports stay. Off stays off across restarts and updates, and
  turning it back on saves from that moment only. While no Copilot source is
  connected, it reads **Not saving right now**. Deleting activity also deletes
  its calls' descriptions.

See [What WIRE saves and where](collection.md#what-wire-saves-and-where),
[Deletion](collection.md#deletion) and
[Explicit recollection](collection.md#explicit-recollection).

### Account

Choose your name at the bottom of the sidebar to open the account menu. It
starts with your Copilot app profile: name and @handle.

<img src="images/account-menu.png" alt="The account menu above Morgan Rivera at the bottom of the sidebar: the profile, then Sources, Collection with Paused beside it, Theme, Privacy & saved data, Settings, What's new, Help and Sign out." width="314">

- **Sources** opens **Settings > Sources**. **Collection** opens Collection
  status and shows its state, such as **Running**, **Paused** or **Not
  connected**.
- **Theme** switches between Light and Dark and between palettes straight away.
- **Privacy & saved data** and **Settings** open those pages.
- **What's new** opens the release notes for the version you're running. When
  an update is offered, it says **Update available** and opens that update's
  notes instead. It appears only when WIRE knows its installed version.
- **Help** opens Help.
- **Sign out** asks once: "Sign out? Nothing is deleted." It stops collection
  and hides saved activity in every tab of this WIRE. It doesn't sign you out
  of GitHub or the Copilot app. Signed out, the row reads **Sign in to WIRE**.

Arrow keys move through the menu, Right and Left open and close **Theme**, and
Escape closes it.

The name and avatar come from the Copilot app source's GitHub account. They
stay when you move between workspaces in the Copilot app and change only when
the account does. A neutral icon means the profile isn't available; it doesn't
affect collection.

## Help, Feedback and the sidebar

**? (Help)** at the bottom of the sidebar answers common questions about
reports, missing activity, counts, token numbers, tool results and stopped
updates. Chart definitions are in the Analyze and Trends guides.

To report a bug or suggest a feature:

1. Choose **Feedback** and enter a title and, optionally, a description.
2. Choose **Open on GitHub**. WIRE fills in a new issue form.
3. Review the issue and submit it on GitHub. It's public only after you
   submit.

Drag the sidebar's right edge, or use the arrow keys on it, to resize it.
WIRE remembers the width; double-click the edge to restore the default.

## Documentation

Select **Documentation** at the bottom of the sidebar to read these guides in
WIRE. **All guides** opens another guide and **On this page** jumps within one;
select a panel's heading to close it.

![The Architecture guide between All guides and On this page. Installed version is beside Documentation above both panels.](images/documentation-guide-tree.png)

- **Enlarge image** opens a screenshot at **Actual size** or **Fit image**;
  Escape returns.
- You can bookmark or share a section's address.

**Installed version** shows the guides that came with the running build. To
preview a pushed branch in an official Git-backed installation:

1. Open **Installed version** beside **Documentation** and choose the branch.
2. Open a guide. Pages and images in this tab come from that commit.
3. To return, open the branch name and choose **Installed version**.

Previewing doesn't run the branch's code or change updates. Images hosted on
other sites appear as links. To preview your own
edits, see [Preview documentation changes](development.md#preview-documentation-changes).
