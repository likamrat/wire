# Create and read reports

A report preserves selected interactions and their recorded Work IQ calls.
Use it to show which operation failed, how often it failed and what the
tool reported. You can also [ask the WIRE agent for suggested test cases](user-guide.md#suggest-work-iq-eval-cases).
A completed call doesn't tell you whether the answer was correct.

**Contents**

- [Open a report](#open-a-report)
- [Read the findings](#read-the-findings)
- [Read and adjust](#read-and-adjust)
- [Save and reopen](#save-and-reopen)
- [Compare](#compare)
- [Remove a saved copy](#remove-a-saved-copy)

Contributors changing report behavior should also read the
[membership and frozen-output contract](report-contract.md).

## Open a report

To find out which calls failed, open **Reports**. Under **New report**, check
the dates, activity source and text choice, then select **Errors & failures**.
Read the finding and open an example in the preview. WIRE writes no report
files to your device until you choose **Save report**.

![Report choices with Custom report last, alongside named drafts and recent reports.](images/report-choices.png)

For a different starting point:

- **Custom report** lets you set **Show**, **Dates**, **Usage question**,
  **Activity source** and **Formats** before choosing **Prepare preview**.
- **Drafts** opens a [named selection](#keep-interactions-in-a-draft).
- A recent report opens its saved copy. Use **Saved library** to find older reports.

In the preview, you can still change the dates, included activity, text and
formats. If new activity arrives, a note says the preview still uses the
original selection.

- **Mask detected details** is the default for both the readable report and
  its files. You can also leave out prompts and replies, or keep chat details.
- [Check the text](#report-text-and-privacy) before saving. If you keep chat
  details, Save asks you to confirm the named formats.

<a id="what-show-includes"></a>

### Report choices

The configured dates, file formats and text choice apply unless you change them.
Only **Custom report** opens setup rather than preparing immediately.

| Report | Includes |
| --- | --- |
| All activity | Recorded prompts, Work IQ calls and results. Interactions whose sender WIRE couldn't read stay included. |
| Errors & failures | Interactions with any recorded failed call or explicit application/API error, including mixed results. |
| Token usage | The largest recorded token contributors, author breakdown and measurement coverage, followed by token/cache counts and linked interactions. Other report sections remain available. |
| Completed calls | Interactions with at least one recorded call, all calls completed and no recorded errors. This does not establish task success. |
| Human prompts | Interactions whose originating prompt is recorded as user-authored. |
| Agent prompts | Interactions whose originating prompt is recorded as agent-authored. |

If a returned status and its diagnostic disagree, both remain visible. Recorded
error evidence on either side qualifies for **Errors & failures**; a disagreement
without an error does not. The tool's recorded completion stays unchanged.

### Dates and activity

New reports start with **Last 7 days** (including today in the display time
zone) and HTML, unless you chose a different period or formats in **Settings >
Reports**. You can change either in the draft.

- **Last 14 days**, **Last 30 days** and **Custom dates** are also available.
- **Custom dates** opens the calendar. **Cancel** keeps your previous dates.
- Undated activity isn't assigned to a dated period.
- Opening a saved report or resuming a draft doesn't apply new defaults to it.

A fresh report is independent of Analyze and Trends filters. After
[inspecting a dated Trends point](user-guide.md#inspect-a-change), choose the
report's period and activity explicitly. To narrow an open report, choose
**Settings > Change what's included > Change activity selection**:

| Scope | Includes |
| --- | --- |
| Selected interactions | The interactions you picked, even on other pages or outside your current filters. |
| Current Analyze view | Every matching interaction across all pages, including its other reportable calls, not just the ones that match a chart. |
| All collected activity | All activity WIRE can include, regardless of Analyze dates, filters, Search or page. WIRE doesn't collect more history or include whole chats. |

- From the outline, open **Activity source**, choose what to include and select
  **Use activity** to return without preparing.
- From an open report, use **Show report** to update it.
- The activity picker keeps its actions visible while its contents scroll
  together, without a second scroll area inside the interaction list.
- **Close** leaves your selection intact. It doesn't save a report.

Failure summaries keep the recorded tool name. Open an interaction to read its
exact calls and returned results.

### Keep interactions in a draft

1. In Analyze, open the interaction and choose **Add to report** in the reader.
2. Pick a draft by name, using **Search drafts** if needed. For a new draft,
   choose **New draft**, enter a name, then choose **Create draft and add**.
3. Check the draft name on **Add to report**. To continue in Reports, choose **Open
   draft** in the confirmation. Nothing is prepared or saved, and unfinished
   work in another tab stays there.

<img src="images/report-draft.png" alt="Report drafts with Launch follow-up entered as the draft name, ready for Create draft and add." width="336">

To remove an interaction from one draft, reopen the picker and choose that
draft's **Remove** row. Other drafts and the recorded interaction are unchanged.

In **Reports**, choose the name in **Drafts**, then **Prepare preview**.
The narrow layout also has a **Drafts** shortcut beside **New report**.
A draft remembers your picks after a reload. Adding an interaction doesn't
copy the chat, write a report file or change an existing preview or saved report.

If a draft holds interactions from chats you archived or deleted in Copilot
while **Include archived chats** or **Include deleted chats** is off for that
source, the draft names that switch and **Prepare preview** stays unavailable.
The draft keeps those interactions. Turn the switch on in
[Settings](user-guide.md#archived-and-deleted-chats) to prepare it.

To delete a draft, open its name in **Drafts**, choose **Delete draft**,
check the name and confirm. An interaction that belonged only to that
draft shows **Add to report** again in the reader. Other drafts, the activity
and saved files stay intact. If the response is lost, WIRE checks the draft
list. If it can't read the list either, reload Reports to see whether the
draft is still there before taking another action.

**Back to Reports** returns to the choices and saved list. It keeps an unfinished
copy in memory. Use **Resume preview** with the same focus and unchanged dates to
return to that copy, including its name and notes. Preparing another focus replaces the
unfinished copy. Reports entered from Analyze keep their contextual return.

**Selected interactions** initially includes your picks across all dates.
Changing report dates does not remove those picks. If you start from
**Current Analyze view**, changing the report dates replaces only the date
restriction. WIRE keeps the other applicable filters and any Search selection
you still have access to. Analyze itself doesn't change.

Reports keep the sender information available when you prepared them.
Preparing a new report doesn't make WIRE reread old chats to identify
missing senders.

Look for the reason after "WIRE couldn't identify who sent this prompt."
For example, Copilot may have recorded that it
delivered the message without saying who wrote it. In other cases, WIRE
couldn't read the sender details. To check the original message, open the
[interaction in Analyze](user-guide.md#prompt-sender) and choose **Prompt**.
For a linked message, look for the warning beside that message.

## Read the findings

In a focused report, the preview, Brief and saved document show the finding,
how many interactions it covers and one example call.

- Compare the labeled pattern rows by **interactions**, not calls. An
  interaction can match several rows, so the bars don't add up to a total.
  If WIRE couldn't identify the sender, the pattern shows how many
  interactions that affects instead of assigning them to Human or Agent.
- Choose a pattern to see its interactions, or open the example call directly.
- In **Full report**, expand a section to read it in place.

A tool's completion, a tool-reported status and the status of one returned
entry answer different questions. For example, a completed batch can have HTTP
200 on one entry and 403 on another. Check which call or entry each quoted
error describes.

In **Saved library**, open a report by name. Supported focused reports open in
**Brief** with the leading pattern, how many interactions it covers and a saved error
message when available. Other patterns name their operation, such as
**workiq-fetch / /me/messages · Call failed**, and patterns that are the same
appear once.

1. Choose the matching interactions.
2. Choose a Work IQ call to read its completion and returned API entries.
3. **Back** returns to the same row.

**Prompt size**, when present, shows the saved size table. **Coverage** holds
counts, timing and preparation details.

Choose **Viewing > Full report** to read the whole report, or choose a file
format to inspect the saved file. If **Viewing** is already open when
verification finishes, file choices stay in place, and **Full report** appears
the next time you open the menu. If the report lacks the saved links between
patterns and interactions that Brief needs, it opens in its original reader.
Brief doesn't change saved files or fill gaps from current activity.

The full report starts with the included activity, separate call and returned-entry
outcomes, and timing coverage. The patterns and individual interactions come
after.

- Read interaction, tool-call and returned-API counts separately.
- Then read the tool and service patterns, failures and timings.
- A completed tool call doesn't establish a correct answer.
- A returned API error doesn't automatically explain its parent call's outcome.
- Service associations can overlap.

**Partial completion** means the retained call explicitly has a partial tool
outcome. It doesn't say which part completed. It isn't inferred from mixed API
statuses, HTTP 206 (Partial Content), missing timing or partially retained
response text. Open the call to see what WIRE recorded and what's missing.

Check which calls each timing figure covers and when its clock starts and
stops. A missing duration or result isn't zero. Examples link prompt copies
to recorded calls when available. They can't tell you what the writer intended.

**Tool results** lists every call included in the report, including calls with
no retained diagnostic. **WIRE interpretation** explains supported conditions
and evidence limits beside those results. It's separate from original error
text and report-author notes, and it doesn't recommend next steps.

## Read and adjust

Check the line below the report name for the dates, included activity,
text choice and formats. On a narrow screen, these can wrap onto separate
lines. In this example, 4 of 12 interactions contained a recorded error. Only
those 4 interactions can contribute prompt or error text. The other 8
count toward the total of 12 without adding text to the report.

![An Errors & failures preview: 4 of 12 interactions had recorded errors, with its patterns, a link to one failed call's details, text masking and Save report.](images/report-preview.png)

- Use the section links to jump to patterns, interactions, timing, prompt
  size, token breakdown or coverage. The marked link follows where you're
  reading, including a short last section such as Prompt size.
- Open a section or interaction to read its full evidence.
- **Expand sections** opens everything. Collapsing changes only the view, not
  the report's contents.
- The reader keeps its navigation visible while you scroll. **Settings**, the last
  link, opens dates, activity, privacy and file choices on the right. **Close**,
  **Esc** or browser Back returns to reading. **Maximize** gives the report more
  room; **Restore** returns to the previous size.
- **Coverage** holds the preparation and time-zone metadata.

**Prompt size** gives each author's median and 95th percentile prompt size,
with how many prompts were measured. Each interaction also shows its
**Original prompt size**. Sizes describe the original prompt when the report
was prepared, not the masked or edited copy. Partial or missing prompts and
continuations without a new message stay out of the median. The line below
the table counts prompts excluded because WIRE couldn't identify the sender.

![A report's Prompt size section: Human prompts have a 61-byte median and a 747-byte 95th percentile, 3 of 3 measured. Agent prompts have a 60-byte median, 1 of 1 measured.](images/report-prompt-size.png)

![An expanded report interaction with its prompt, original prompt size and recorded calls below the section navigation.](images/report-expanded.png)

Changing choices in **Custom report** does not prepare a report until you select **Prepare preview**.
Reopening an unfinished report keeps the activity you previewed.

### Usage and tokens

Choose **Token usage** under **New report** to start with the recorded token
overview, in the preview and the saved output.

- The leading finding compares up to three of the largest recorded counts
  with the total measured tokens. The author breakdown uses the same
  interactions. **WIRE couldn't read the sender** counts prompts separately
  when Copilot didn't record a sender or WIRE couldn't read the sender details.
- **View ranked interactions** opens the exact included records, including
  ones without a verified count. A recorded zero isn't missing usage, and
  nothing estimates unrecorded tokens or billed spend.
- Report totals add input and output across model requests. Each request's
  input includes the conversation, instructions and tool results it re-read,
  just as it does in Analyze's period total. To see how much one prompt
  added to the conversation, open the interaction and look for
  [Tokens > Input added](user-guide.md#how-to-read-token-numbers).
- Token tables name each model as Analyze does, such as **GPT-6.1 Sol**. A
  model WIRE has no name for shows its recorded ID or **Other model**.
- A JSON-only token overview needs a WIRE reader that supports it. To read the
  full result with older software, include HTML or PDF in **Formats** and open
  that file.

In **Custom report**, **Usage question** compares Human and Agent prompts,
finds tools used in high-usage interactions, or compares model mix and cache
reuse. **All interaction usage** returns to the ordinary breakdown.

- A prompt whose sender WIRE couldn't read stays in its own group.
- In an interaction report, the author, tool and minimum token count narrow
  the included interactions, including their prompt copies.
- A report started from Compare keeps both periods; the usage question breaks
  them down without replacing their evidence.
- **View in Trends** opens the same question, dates, author and tool. Trends
  measures interactions with matching dated tool calls. Its **Preview this
  report** carries that selection back into Reports and leaves an unrelated
  unfinished report alone.

Token and cache counts start on. To see each interaction beside the total,
choose **Settings > Change what's included > Include per-interaction table**. The saved
report keeps the same counts as the preview.

### Failed calls

If a call in the report failed, **Failed calls** comes near the top of every
file. For each call it shows what was recorded: the tool, operation, outcome,
status, error code, reason, start time with its time zone and request ID. Each
returned entry keeps its own details.

- If a detail is missing, the report says whether it wasn't recorded, WIRE
  didn't save it, WIRE withheld it or you left it out.
- WIRE calls a request ID Work IQ's only when Work IQ's own error gave it for the
  call. For any other ID, it says what it can't tell.
- With error messages off, the other details stay. A line under the report's
  name says how many failed calls that affects. **Add masked error messages**
  updates the preview; it doesn't save.
- Anything you changed or left out is marked where it appears.

A call that completed but returned an error isn't a failed call. Its entries,
statuses and codes stay under **Tool results**.

In a period comparison, each period lists its own failed calls.

### Notes and copies

Changing a report's dates, activity or people clears its notes. WIRE says so
while a report has any.

Every included interaction stays accessible. To annotate one:

1. Open it, then choose **Add a note or edit this example**.
2. Explain what you expected, change the prompt copy or omit it.
3. Select **Update note** or **Update prompt copy** to apply the edit.

The interaction stays open so you can check the changed copy where you were
reading. Notes are the report author's context; they don't change recorded
outcomes or metrics.

Each **Update** button applies only its own change, and **Save report** includes
only changes you've applied. If the preview updates while you're editing, your
text stays in its box, marked **This change isn't applied yet.**

WIRE drops a change you haven't applied if you hide the interaction its message
belongs to, turn off that text, or change the report's dates, activity or
people. A line under the report's name tells you, so you can check the text
before you save. Moving to another copy in **Report text**, starting a new
report or reloading the page also drops it, without that line.

![An interaction's optional note and editable prompt copy, with separate update controls.](images/report-example.png)

In **Settings > Change what's included**, you can change services, outcomes
and linked context. Use **Authors in report** to choose Human or Agent
prompts. **Apply** uses your choices; **Cancel** keeps
the previous ones. When more than one Copilot history has activity, use
**Chat history** to choose the app or a CLI. The default is **All chat histories**.

An included interaction can hold later messages from someone else. When you
choose Human or Agent prompts, the report includes a later message's text only
if WIRE can confirm that its sender matches your choice. If the sender details
conflict, the report leaves the text out and shows a line such as **Message 1
excluded by report author choice**.

If a selected interaction is left out, the picker tells you why. For
example, **Excluded by prompt author** means the prompt doesn't match your
author filter. WIRE checks the author first, so an interaction excluded by
both filters counts only once. Your picks stay selected if you broaden the
filters again.

Choose **Viewing > Report text** to check the wording before saving:

- It shows one **Report copy** at a time, with its interaction and recorded
  author.
- **Local original** shows the text WIRE kept on this device. Viewing it
  doesn't add it to the report.
- **Edit or omit this report copy**, then **Update report copy**, changes only
  that report copy. The original stays unchanged.
- Check your notes and included error messages separately in **Report in WIRE**
  or a file preview. They can still appear when you leave out prompts and replies.

![Report text showing one included copy, its author and a separate Local original choice.](images/report-text.png)

### Report text and privacy

Change the name in the preview header. Open **Settings** to change **Report
text** or the files to save. The current choices are visible beneath the name.

The text control shows its state with a label and icon, plus color:

- blue for masking;
- gray when prompts and replies are left out;
- red with a warning icon when chat details are kept.

Masking can miss names or sensitive wording. To hide a name WIRE missed:

1. In the preview, open **Settings**, then **Report text**.
2. Expand **Hide specific words**.
3. Enter one name or phrase per line.

Adding `Avery Chen`, for example, hides that text everywhere in the report's
files, including notes, error messages and codes. In a path, WIRE hides the
whole part that contains it. Matching ignores case; other spellings stay. This
optional step doesn't change original chats.

Some names stay in two files. If your word is part of a tool, service or model
name, a status, or the report's own dates or time zone, WIRE writes
**[left out]** in the HTML, PDF and Markdown files. The JSON file, if you save
one, and the manifest file keep it, because WIRE counts by it and checks the
saved report with it. Before you save, a line under the report's name says
which files still have it, so you can choose not to share them.

![Report text choices and the optional Hide specific words field with Avery Chen entered.](images/report-privacy.png)

| Choice | Effect |
| --- | --- |
| Leave out prompts and replies | Omits originating request, follow-up, tool-question and linked reply text. Prompt lengths are still shown, without the words. Notes and selected error messages remain, with detected personal details hidden. |
| Mask detected details | Uses retained wording with local masking. This is the default; WIRE may miss names or sensitive context. |
| Keep chat details | Retains recorded wording in the report and saved files. Detected credentials are still removed. |
| Include linked requests and replies | Adds available, authorized context up to one linked request before and after each included interaction. It is not the whole chat or a reply-saving permission. |
| Include error messages from the calls | Adds already-retained error details, always masked. Only Errors & failures reports start with it on. It does not add raw response bodies or unrelated source descriptions. |

Masking, edits and omissions still control the diagnostic copies. A fixed WIRE
interpretation can remain when you leave out error-message text. It doesn't
restore the omitted wording or read prompts, replies or arguments.

Extra masking terms, edits and omissions affect report copies only. WIRE
still labels missing or incomplete text. Editing can't recover it.

What you leave out stays out until you put it back or start a new report:

- Your choice follows the recorded message, not its place in the list. It holds
  when messages are added or move, and when you change the dates, authors,
  focus, report text or report type. It also covers other copies of the same
  message.
- Your latest choice for a message wins everywhere it appears.
- If WIRE can't tell which message you left out, it leaves out every one it
  could be, which can be all of that chat's messages. A line under the report's
  name says so. From there, check the first one or put them all back.
- Your own wording stays too. If the activity behind it changes and WIRE has to
  drop it, WIRE leaves that text out and tells you, instead of putting the
  recorded wording back.

To put a message back:

1. Choose **Viewing > Report text** and go to its copy.
2. Expand **Edit or omit this report copy**.
3. Clear **Omit this prompt from the report**. For some copies, it's called
   **Omit this copy from the report**.
4. Choose **Update report copy**.

### Messages from hidden interactions

An interaction keeps a copy of the next message in its chat. If you've
[hidden](user-guide.md#hide-and-restore-interactions) the interaction that
message belongs to, reports leave it out of the preview, **Report text** and
every file.

- In WIRE, a line under the report's name says **Some messages were left out
  because their interactions are hidden in Analyze.** If a message has no
  recorded ID, WIRE may not be able to tell whose it is. It leaves out one that
  could be hidden, and the line says so.
- Files say only **Message not included in this report.** They don't mention
  that you hid anything.
- Hiding or restoring an interaction after you prepare a report updates the
  preview, or updates it when you choose **Resume preview**. Your notes and
  other edits stay, including ones you haven't applied. WIRE drops wording you
  wrote for a message that's now hidden. If it can't tell whose message you were
  editing, it also drops a change you haven't applied.
- After you restore an interaction, its message can return to the preview with
  its recorded wording. If WIRE dropped an edit you'd applied to that message,
  the message stays out until you put it back.
- Hiding doesn't change a file once you've chosen **Save report** and WIRE has
  started saving it. WIRE clears the preview from the page and keeps showing
  what happened to the save.
- A report that would include the hidden interaction itself, or link to it,
  stays unavailable until you restore it.

### Formats and viewing

**Formats** lets you select HTML, PDF, Markdown and JSON in any combination.
PDF needs the [optional local browser setup](development.md#pdf-and-browser-tools);
the other formats don't. With JSON and no HTML, a note under **Formats** says an
earlier WIRE version might not open the report
([what to do](#if-an-earlier-wire-cant-open-a-report)).

**Viewing** changes only what you're reading:

- **Report in WIRE** is the readable page.
- Choose a file to see it in its own pane. To check individual copies of
  prompts and replies, switch back to **Viewing > Report text**.
- PDF has page controls, JSON has a field tree, and HTML and Markdown offer
  Preview and Source. Hover or focus a viewer icon to see **Preview**, **Tree**
  or **Source**.
- PDF pages keep their fixed layout. Use zoom when **Fit width** makes text too
  small.
- **Manifest file** lists the activity covered, your text choices and the
  hashes that identify the exact files. WIRE saves it with those files.

Switching views doesn't prepare new activity or download anything.

Changing the name, text, notes or formats updates the files in the preview
without changing which interactions they cover. Save is unavailable until
the update finishes.

- Your selected file and Preview or Source mode stay selected during these
  updates, and after you change the report period or call filters.
- Removing that file from **Formats** returns to **Report in WIRE**.
- Detected personal details in report names are hidden in every text mode.

![The actual HTML file in a full reading pane, with Preview and Source controls.](images/report-file-preview.png)

<a id="approve-save-and-reopen"></a>

## Save and reopen

Use **Save report**. The default masked report saves without another step.

If you chose **Keep chat details**, a warning names the prompts, replies, notes
and sensitive information that may be included:

| Choice | Effect |
| --- | --- |
| Mask detected details and save | Saves a new copy with masking. If anything else in the report changed, WIRE shows it to you first and saves nothing. Masking can miss names and sensitive wording. |
| Save with chat details | Confirms this particular local save with chat details kept. |
| Go back | Writes nothing. |

If WIRE reconnects while the warning is open, it closes without saving. Prepare
a fresh preview before confirming.

<img src="images/report-save-warning.png" alt="The save warning lets you mask details, keep original chat wording, or go back." width="513">

The save receipt records your choice to save locally, not a claim that you
reviewed every copy. Older reports keep the review confirmation recorded when
they were saved.

### Open a saved report

Choose **Open saved report** to read it inside WIRE. To find it later, open
**Reports** and select its name beside the document icon. No download is
needed, and supported JSON-only reports also open as readable pages using their
verified saved facts.

On a saved row:

- **Files** opens a specific saved format.
- **Report text** shows which text option you chose, if the report recorded it.
- **Inspect details** shows other information saved with the report.

In the reader, use **Viewing** to return from a file preview, or **Download**
to retrieve that file's original bytes.

Dates on a saved report:

- **Prepared** is when the report was created.
- **Report period** is its saved date selection. **All retained dates** means no
  date restriction.
- Older saved-list entries may not include a period, even when dates appear
  inside the report. WIRE doesn't replace a missing period with the preparation
  time or current filters.

![A saved Brief with its finding, matching interactions, and one failed call's details below a link to that call.](images/saved-report.png)

Older unverified reports keep their warning before **View report**. Missing,
altered or unsupported saved content stays unavailable; WIRE doesn't rebuild it
from current activity or silently open another format.

### What a saved report keeps

Saved reports keep the recorded facts, text choices, dates and time zone. Later
collection, browsing filters or screen-theme changes don't rewrite them.

- **Report** selects a readable WIRE logo for the report's background.
  Original file views and downloads keep their saved artwork, even if an older
  logo has poor contrast.
- When WIRE displays a report from saved JSON, it uses the saved facts to
  explain why a sender was unknown. The wording can differ from the original.
  If you saved HTML, WIRE opens that copy first. Markdown-only and PDF-only
  reports also keep their original wording. Opening a report never rewrites
  the saved files.
- Saved reports need a compatible WIRE reader; an older version may refuse to
  open them. With JSON and no HTML, WIRE says so when you choose formats.
  Add HTML to keep a copy any browser can open.

#### If an earlier WIRE can't open a report

After going back to an earlier WIRE version, Report view can show **This saved
JSON cannot be shown as a report. Its original files are unchanged.** Nothing
was lost or rewritten:

- In **Viewing**, choose **Structured data (JSON)** to inspect the saved file,
  or **Download** to keep a copy of the original.
- Update WIRE again. The report then opens as saved, with the same files.

Don't edit or re-save the file to make an older version accept it.

### Find a saved report

In **Saved library**, search for a report name, its displayed period, a start
or end date (such as `2026-11-07`), a file format or its text treatment. This
searches saved metadata. Use global Search to find text inside supported files.

**Back to saved reports** restores the library's search, order, page and
reading position. Page controls are below the saved rows: use Previous and
Next, or enter a page and choose **Go to page**. Enter submits the same page
choice; an out-of-range number doesn't change the page.

If your report doesn't appear, check what WIRE says about the save:

- **No confirmation.** Don't save again. Choose **Check save status** beside
  the warning to check the original receipt. Look for the copy in **Saved
  library**. Even if the library is empty and the receipt is missing, the
  files may already exist. Check the status again later.
- **Save not sent.** If WIRE explicitly says **No report was saved**, read
  the current activity and prepare a new preview.
- **Saved, but not yet visible.** WIRE tries to open the report for a few
  seconds. If it still can't show it, choose **Check save status** again
  in a moment. This checks for the saved copy without saving again.
- **This saved report is no longer available.** WIRE confirmed the save,
  but the copy is no longer in the library. Its downloads are gone. Choose
  **Start a new report** if you need another copy.

Review files before sharing them outside WIRE. Local saving isn't permission to
publish, and pattern masking can't recognize every confidential detail.

## Compare

Open **Compare** in the sidebar.

- **Selected** is the period under review.
- **Baseline** is the period to compare it with.

By default, Selected covers the last seven complete days, ending yesterday, and
Baseline covers the seven days before that. A fresh comparison uses all
eligible retained activity. Change its starting period in **Settings >
Compare**.

![Compare shows 0 of 4 calls failed in Baseline and 4 of 16 in Selected. Under the Selected bar, 3 calls returned errors in their results and 4 had a recorded error of any kind. Under What changed, the measure names open both periods. The affected share rose by 33.3 percentage points, with 4 more affected interactions.](images/compare-periods.png)

In this example, no baseline calls failed and 4 of 16 selected calls did: 0%
versus 25%, a rise of 25 percentage points. Read each share against its own
period's calls. **What changed** counts interactions instead: 4 of 12 selected
interactions had an error or failure, up from 0 of 4. The share rose by
33.3 percentage points. The count rose by 4 interactions.

The line under the Selected bar describes the same four failed calls. Three
returned an error in their results, and the fourth timed out. Don't add these
counts to the failed calls.

### Choose the periods

- **Last 14 days** and **Last 30 days** use the same complete-day rule.
- **Custom dates** changes both ranges. Select the date in one column to change
  only that period.
- Both dates count. **Cancel** keeps the previous comparison.
- The periods can overlap or have different lengths.

For GitHub Copilot calls, Analyze, Compare and Trends use the recorded call
start in the display time zone. If the start is missing or has no time zone,
the call stays in **All dates** but doesn't belong to either period. A zero in
a period isn't proof that history collection was complete.

### Choose the activity

The compact activity choice offers All activity, Errors & failures, Completed
calls, Human prompts and Agent prompts.

- Choosing Human prompts or Agent prompts keeps an existing error or completion
  focus, and the menu names the combined choice. All activity clears those
  menu choices.
- **Filters** narrows the comparison by tool, service, author, outcome,
  project, chat or other available evidence. With more than one Copilot
  history, **Chat history** applies your choice to both periods.
- **Use Analyze view** imports Analyze's non-date filters and authorized Search
  selection. It replaces only the dates.

### Read the changes

Switch **Outcomes**, **Timeline**, **By tool** or **Timing** inside the chart.
Switching views keeps both periods and their filters.

- Hover or focus a mark for its exact values. Select it to inspect supporting
  records.
- In **What changed**, select a measure's name, such as **Failed tool calls**,
  to see both periods' dates and exact values. In the **Calls** column,
  choose the period you want to inspect.
- The call-count action opens Selected first, or Baseline when only it has
  calls.
- **View numbers** shows the values for the current chart.
- Selecting a mark narrows both the exact rows and their interaction and service
  captions.
- **Download chart as PNG**, to the right of the view switch, saves the
  **Outcomes**, **Timeline** or **By tool** chart with both periods' dates and
  the comparison's activity scope. **Timing** and **Token usage** have no
  download. See [Download a chart](user-guide.md#download-a-chart) for what the
  image includes.

Outcomes and By tool use a shared **Call count** scale, not percentage-scaled
bars. Percentage-first values use each period's own denominator. Check the
dated counts before interpreting a change:

- A period with calls and no recorded failures can have a 0% failure share.
- A period with no eligible calls has no rate.
- Missing timing is unavailable, not zero milliseconds.
- A call can finish and still return an error in its result, such as one item
  that was refused. The line under the bar counts every call with an error in
  its result, whether the call completed or failed. **A recorded error of any
  kind** also counts timeouts. In **Outcomes**, **View numbers** lists both
  counts for each period.

### Token usage

**Token usage** appears below the outcome readings when either period has
interactions that can carry a token count. It counts whole interactions with
matching records.

For each period it shows **Metered tokens**, **Interactions with token counts**
(for example, 3 of 4) and **Input read from cache**, then **Tokens by model**. A
period without a measured count shows **Not recorded**, not zero, and has no
change value.

**Usage question** regroups the same periods by prompt author, by tools in
interactions with at least 30,000 or 60,000 tokens, or by model and cache
reuse. An interaction can appear under several tools; its tokens aren't
multiplied.

### Prompt size

**Prompt size** follows Token usage when either period has prompts. For Human
and Agent prompts, it shows each period's median size of complete original
prompts in bytes, how many were measured, and the change in bytes.

- **No human prompts** or **No agent prompts** means that period has no
  prompts from that sender. There's nothing to measure, and the change shows
  a dash.
- **Not measured (0 of 3 measured)** means there were three prompts, but WIRE
  couldn't measure any of them in full. The change is **Not comparable**.

The line below the table counts prompts excluded from each period because WIRE
couldn't identify the sender. See the
[interaction in Analyze](user-guide.md#prompt-sender) for the saved reason.

![Compare's Prompt size, Baseline to Selected. Human: 46 bytes (3 of 3 measured) to 61 bytes (7 of 7), up 15 bytes. Agent: 38 bytes (1 of 1) to 47 bytes (4 of 4), up 9 bytes. WIRE excluded 0 prompts in Baseline and 1 in Selected because it couldn't identify the sender. See the cards in Analyze for details.](images/compare-prompt-size.png)

### Report on a comparison

**Create report** opens a preview with both periods and the calls you compared.
You can choose formats, mask text, add notes and save a local copy.
Changing which chat text to include updates the preview, not the calls in either
period. **Back to comparison** restores its dates, choices and reading position
while access remains valid.

If WIRE recorded new activity after Compare showed the comparison, **Create
report** says so: go back to the comparison to see the current numbers, then
create the report again. If the report has too many recorded details for WIRE's
privacy check, use a shorter period, fewer interactions or a filter.

To read an existing report, open **Reports > Saved library** and choose its
name. Older comparisons between saved reports stay readable there, even if a
source report is later deleted. Compare works on retained activity periods; it
doesn't compare two saved report files.

## Remove a saved copy

Open **Saved library** and choose **Delete report** or **Delete saved
comparison** on its row. Confirming removes that copy and its files from
WIRE. It leaves the original activity and your downloads alone.

**Saved-report options > Delete all saved reports** previews every saved
report, including those on other pages or outside your search. Saved
comparisons remain.

If a file deletion is interrupted, choose **Check deletion result**. The
original receipt can show that cleanup is still pending. Repeating Delete would
start a different operation.

**Settings > Privacy & saved data > Review deletion** targets
[collected activity](collection.md#deletion), not report files, downloads or the
original chat. An interrupted activity deletion has its own **Check deletion
result** in that workflow.
