# Use WIRE in GitHub Copilot

In the GitHub Copilot app, open **WIRE** beside your chat to inspect a
recorded request. In the app or the Copilot command-line interface (CLI),
ask the **WIRE** agent about your Work IQ activity. It reads the same local
WIRE instance you use in the browser. The answer becomes part of your
Copilot chat.

**Contents**

- [Architecture](#architecture)
- [Install](#install)
- [Open WIRE in Copilot](#open-wire-in-copilot)
- [Ask the WIRE agent](#ask-the-wire-agent)
- [Skills](#skills)
- [What it asks first](#what-it-asks-first)
- [Remove WIRE](#remove-wire)

<a id="how-the-plugin-fits"></a>

## Architecture

The WIRE agent picks a skill for your question, and WIRE tools read your WIRE
instance on this computer over local HTTP. In the Copilot app, the panel
shows WIRE's pages beside your chat. Allowing a tool to write files doesn't
tell the agent to save anything. For example, you decide whether to
[save suggested eval cases](user-guide.md#suggest-work-iq-eval-cases).

<a href="images/wire-plugin-dark.svg#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-plugin-narrow-dark.svg">
    <img src="images/wire-plugin-dark.svg" alt="In the Copilot app or CLI, the WIRE agent uses skills and tools to read your WIRE instance over local HTTP. The app also shows WIRE beside the chat. Copilot may ask permission to read full prompts, show Search matches, edit drafts or save files." width="982">
  </picture>
</a>
<a href="images/wire-plugin.svg#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-plugin-narrow.svg">
    <img src="images/wire-plugin.svg" alt="In the Copilot app or CLI, the WIRE agent uses skills and tools to read your WIRE instance over local HTTP. The app also shows WIRE beside the chat. Copilot may ask permission to read full prompts, show Search matches, edit drafts or save files." width="982">
  </picture>
</a>

## Install

<a id="install-and-turn-on"></a>

Copilot needs Git to add a plugin marketplace. Check that it's installed:

```sh
git --version
```

If that fails, install Git from <https://git-scm.com/downloads>, then open a
new terminal or restart the Copilot app so it can find Git.

1. In a terminal, add the WIRE marketplace:

   ```sh
   copilot plugin marketplace add likamrat/wire
   ```

2. Install WIRE for Copilot:

   ```sh
   copilot plugin install wire@wire
   ```

3. If you use WIRE in the Copilot CLI, turn on its experimental features, which
   WIRE's tools need:

   ```sh
   copilot config experimental on
   ```

The Copilot app doesn't need that setting. If **WIRE** isn't in the app's Canvas
picker, reload extensions. In the CLI, start a new session and allow
**Launch extension "plugin:wire:wire"** when Copilot asks.

### Add the WIRE agent from WIRE

WIRE offers to add its agent to GitHub Copilot until it's added:

- Where: the notice at the lower right, the line at the top of Analyze, step 2
  of **Welcome to WIRE**, or **Settings > General**.
- **Add** adds it on Windows and in any running Windows Subsystem for Linux
  (WSL) distribution that has its own Copilot CLI. WIRE doesn't start WSL to
  check.
- The button reads **Adding**, then **Added**. Once setup succeeds everywhere,
  the notice and the line in Analyze disappear. Hover over the notice or move
  keyboard focus to it for more reading time. **Settings > General** keeps
  the list of installations and the next step.
- If Add fails, WIRE shows the command that failed, Copilot's reason and the
  commands to run yourself.
- If Add works on Windows but not in a WSL distribution, the notice says so in
  one line, for example "Added on Windows. Not added in WSL (Ubuntu): Node.js
  wasn't found." Its button, **Try again in WSL (Ubuntu)**, adds the agent only
  where it's missing.
- Then open a new chat in GitHub Copilot and choose **WIRE**.

### Ask your coding agent to install it

Paste this prompt into a chat in the GitHub Copilot CLI or the Copilot app. The
agent installs the plugin from the WIRE marketplace, or updates it if it's
already there, turns on the CLI's experimental features and checks the result.
It installs nothing else. If Git is missing, it stops and tells you where to
get it.

```text
Install the WIRE plugin for GitHub Copilot on this computer, then check it.

Rules:
- Work one step at a time and check each result.
- Run only the commands these steps name. Don't run other checks, call GitHub
  or use any token.
- If a check fails or anything is unclear, stop. Tell me what failed and what I can do.
- Don't install any other software. Don't use sudo or administrator rights.
- Don't uninstall, delete or change anything these steps don't name.

Step 1. Run copilot --version. If the GitHub Copilot CLI is missing, stop and point me to
https://docs.github.com/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli

Step 2. Run git --version. Copilot needs Git to install plugins. If Git is missing,
stop and tell me to install it from https://git-scm.com/downloads, then restart
Copilot and paste this prompt again.

Step 3. Run copilot plugin list.
- If wire@wire is listed, run copilot plugin update wire@wire and go to Step 5.
  "Already up to date" counts as success.
- If wire is listed in any other form, stop and tell me exactly what you see.

Step 4. Run:
  copilot plugin marketplace add likamrat/wire
  copilot plugin install wire@wire

Step 5. Run copilot config experimental on. WIRE's tools need it in the Copilot CLI.

Step 6. Run copilot plugin list again. Check that wire@wire is listed and note its version.

Step 7. Reply with the wire@wire version from Step 6, or what failed.
```

In WSL, run the prompt in the WSL CLI too.

#### After it finishes

1. In the Copilot app, choose **WIRE** in the Canvas picker to open WIRE beside
   your chat, or **WIRE** in the agent picker to ask about your Work IQ activity.
2. On Windows or WSL, opening WIRE starts setup if needed.
3. If **WIRE** isn't in the Canvas picker, reload extensions in the Copilot app.
4. In the CLI, start a new session and allow **Launch extension
   "plugin:wire:wire"** when Copilot asks.

### Update the plugin

To update, ask the WIRE agent (below) or run:

```
copilot plugin update wire@wire
```

In the Copilot app, **wire** is listed under **Customize > Installed**.
Updating the plugin changes the WIRE agent and skills, not WIRE itself.
Keep both up to date: advice about asking again after a failure needs a
current WIRE and a current plugin. With an older plugin, check whether
anything was sent or changed before you follow a suggestion to ask again.

- **If the agent offers a plugin update**, reply "update it" or "yes" as your
  next message to accept. Saying no, asking for instructions or asking
  another question doesn't start the update.
- **To update it yourself**, ask the agent how. It gives the terminal steps
  for the installation it found and doesn't start an update.
- **To request an update**, say "Update the WIRE agent." The agent compares
  your installed plugin with the published version. If a newer version
  is available, choose **Yes, update** or **No**. If the version check fails,
  you can still choose to run Copilot's update. An explicit request to
  update without asking again skips the question.
- An automatic check can reuse a result for up to a day. Older WIRE
  installations may not report which plugin they need. If you see no
  notice, you can still ask the agent to check for an update.
- **After a confirmed update**, start a new session with the WIRE agent.
  An open chat keeps the agent and skills it started with. If the update
  fails or the version doesn't change, check the agent's message before
  trying the command it gives you.
- **To update WIRE itself**, go to [Settings > General](user-guide.md#update-wire)
  and choose **Check for updates**. Opening the panel doesn't check for a
  release. Choose **Update and restart** if WIRE offers one.

In WSL, install the plugin in the WSL CLI too. It uses the WIRE instance
running on Windows.

#### A local copy can't update

If the plugin was installed from a folder, updating can't reach it. The WIRE
panel says so above WIRE, and the agent says so when you ask it to update. To
switch to the WIRE marketplace, run these in a terminal (PowerShell or WSL),
then reload extensions in the Copilot app:

```sh
copilot plugin marketplace add likamrat/wire
```

```sh
copilot plugin install wire@wire
```

```sh
copilot plugin enable wire@wire
```

```sh
copilot plugin uninstall wire@
```

The last command ends in `wire@` on purpose: it removes only the local copy
and keeps `wire@wire`.

## Open WIRE in Copilot

Choose **WIRE** in the app's Canvas picker. The panel opens Analyze and can
start a stopped copy that Copilot set up. The agent can also start it when
you ask a question that needs WIRE.

- WIRE doesn't start at Windows sign-in. After a restart, open the panel
  when you need it. If WIRE stopped unexpectedly, it checks that your data
  is safe to reopen before it starts.
- If setup can run `WIRE.exe`, it tries to add shortcuts under **WIRE** in
  the Windows Start menu. **Start WIRE** starts it in the background.
  **Open WIRE** only opens its address in your browser. If the shortcuts
  are missing or Windows blocked `WIRE.exe`, use the Copilot panel.
- If Copilot starts WIRE with the original launcher after an update, the
  panel can open before the shortcut check finishes. You can keep using
  WIRE if this warning appears above it: "The Stop WIRE shortcut in Windows
  might not stop the WIRE instance you’re using. Before uninstalling WIRE,
  check that it has stopped." See [Remove WIRE](#remove-wire).
- If WIRE won't start, the panel or the answer says why in one line, with the
  next step: **Try again** in the panel, or ask again in the chat. If another
  program is using WIRE's port, it says so in about 15 seconds.

<img src="images/copilot-panel.png" alt="Analyze in the WIRE panel: 16 interactions and 20 Work IQ tool calls. Why calls failed shows four failures for workiq-fetch and none for workiq-get_schema." width="480">

### The first time

On Windows or WSL, opening WIRE or asking the WIRE agent starts setup if
needed. The panel shows **Prepare**, **Download**, **Install**, **Start**
and **Open**, including any downloads such as Node.js or Git.

- WIRE runs on Windows. To run it in WSL instead, choose **Use Windows Subsystem
  for Linux (WSL) instead**. That's for people who work mainly in the Copilot
  CLI inside WSL.
- **Cancel** stops setup. Choose **Set up WIRE** to start again.
- If setup stops, the panel says why in one line. Choose **Try again**.
- In the CLI, the agent asks where WIRE should run, then shows each step in the
  chat.

When WIRE opens, [connect your history](user-guide.md#connect-local-history).

<!-- macos-support:start -->
On macOS the panel can't set up or start WIRE. Install and start it with the
[install prompt](development.md#install-with-a-coding-agent) first.
<!-- macos-support:end -->

## Ask the WIRE agent

- **Pick the agent.** In the Copilot app, choose **WIRE** in the agent picker.
  In the CLI, run `/agent` and choose **WIRE**.
- **Without selecting an agent.** Start a chat with a question about your
  recorded Work IQ activity or ask where you've seen a phrase in quotes.
  Copilot can use WIRE to answer. If you want to ask WIRE directly, select
  **WIRE** in the agent picker.
- **Ask about a row.** In the WIRE panel, choose **Ask the WIRE agent** under a
  row's outcome. On a row with failed calls, it asks about all of them.

  <img src="images/copilot-ask-agent.png" alt="Two Analyze rows in the WIRE panel, each with Ask the WIRE agent under its outcome: one where 1 of 2 tool calls failed and one where 1 tool call completed." width="560">
- **Say "this".** The agent reads what the WIRE panel in this chat shows: the row you have open,
  or the cards on the page as soon as the panel opens, even before you scroll.
  WIRE open in another chat or in a browser doesn't count.
- **Ask by time.** You can say when a request happened instead of opening it:
  "What did my 9:04 AM request on March 3 do?" It works whether or not a call
  failed. "9 AM" covers the whole hour, and a time without a date means today.
  If several requests match, the agent asks which one you mean. If none does,
  it says so.

To check one prompt, open its interaction in the WIRE panel and ask the
WIRE agent: "How many tokens did this prompt add, how much came from tool
results, and how much did Copilot write?" Check the time and the link back
to the interaction to make sure you're reading about the right prompt.

- **Input added** measures how much the main conversation grew. **Prompt
  and attached context** includes Copilot's setup at the start of a chat.
  **Other tools and context** covers growth WIRE couldn't link to a Work IQ
  tool. **Re-read from cache** and **Re-sent context** don't count as new input.
- Ask for **gross input** to include cache reads. If one model request
  started several tool calls, count its tokens once. They're already in
  the model total. The agent gives a tool's own token count only when WIRE
  can verify it, without dividing the model count among the tools.
- For a period, ask "How did last month's tokens split between input,
  output and cache?" Input has three parts: **Re-read from cache** is
  earlier context the model read again, **Written to cache** was stored for
  later requests to reuse, and **Not cached** is the rest. Together they make
  up all the input, including repeated reads, so don't compare the total with
  **Input added** for one prompt. If Copilot didn't record the parts for
  every counted interaction, WIRE doesn't split the total.
- Work IQ tools can share one result count. If you see **Linked tool results
  together**, the lines below break down that subtotal. Don't add it again.
  These are counts, not the returned text, file sizes or charges per call.
  A tool can return results even when WIRE can't measure its share separately.
- **Copilot output** includes working steps and sub-agent writing. WIRE can
  show it even when it can't measure added input or separate the **Final
  answer** from working steps. If the records are incomplete or conflict,
  WIRE may have no verified count. Older versions may lack the input breakdown.

Ask "And the preceding one?" for the previous visible request with Work IQ
calls across chats. Say "in this chat" to stay in the same chat. The agent
uses only that request's counts. See [How to read token numbers](user-guide.md#how-to-read-token-numbers).

With the interaction open, you can also ask:

- "Who sent this prompt and when? Give me the session and request IDs."
  Look for the recorded sender and prompt time for that interaction.
  To report a failed call, see [Contact Work IQ support](#contact-work-iq-support)
  for the ID to send.
- "What was the prompt size and when was it recorded?" WIRE measures
  characters and bytes. For a partial prompt, the figures are minimums.
  The card may show the first timed call or when WIRE saved the
  interaction instead of the prompt time. You can also ask about the chat's
  state, whether it had a project (without its path) and which calls WIRE
  could link to the prompt.
- "How long did I wait for a reply?" **Prompt to final response** measures
  that interval in milliseconds. Ask for each tool call's response time to
  see its own duration. Don't add those durations to estimate your wait.
  The interval alone can't tell you whether WIRE saved the reply or when
  Copilot sent it.
- "How long before the failed call started, and how long did it run?"
  The wait starts at the linked prompt. The duration starts at the call.
  Without a direct link and precise timestamps, WIRE can't verify the wait.
- "When did each call end?" An end time and a reference to a completion
  record are separate facts. Neither tells you whether execution succeeded
  or what outcome the tool reported.
- "How many bytes did each call put in the chat?" **Returned text** counts
  bytes, not tokens. If Copilot saved the full result to a file, check its
  size separately. **0 bytes** in the chat is a measurement, not a missing
  value. The largest file and the most text in chat can come from different
  calls. Even for one call, subtracting the sizes can't tell you how much
  text was omitted.
- "What did each returned entry report?" Each entry stays with its call
  and has its own service, operation, HTTP status and duration when recorded.
  One call can return several entries, so check whether a number counts calls
  or entries. A completed call can include an error. Check the affected
  entry for its error code and message or the reason WIRE left the message
  out. If the diagnostic and the entry report different codes or statuses,
  check the label beside each one. If identifying details are hidden in a
  returned error, the record doesn't say who hid them.

One call can ask for several paths, so it has no single operation. Ask "Which
paths did this call ask for?" The answer can list up to five, with a count for
any path requested more than once. It counts the rest, and any targets
without a usable path.

Ask how many entries the tool supplied and how many WIRE kept. If an entry
has no path, WIRE can use the call's only target, but it can't match batch
items by position. Requested targets and search sources don't prove which
apps ran. If WIRE saved no entries, that alone doesn't prove the result
was empty. A missing measurement isn't zero.

When recorded, the agent can explain limits on result content and the
source description. A source description is separate from Copilot's note
about why it made the call.

For a period, check the dates beside the finding. The figures include
recorded activity from chats WIRE no longer collects. Ask for chats WIRE
still collects to narrow the results.

- **Weekly trends.** Ask for call counts, failed calls, success rate or
  failure rate by tool, service, operation or chat history. Each rate uses
  that group's calls that week. A week without calls has no rate.
  For the overall success or failure rate, ask for a weekly breakdown
  of up to 366 days per period, counting both dates. Longer periods use
  calendar months. Counts and breakdowns by group use calendar months after
  182 days. Check the interval on each chart. A Trends link with just the
  dates doesn't specify the breakdown.
- **Weekly call counts.** Ask "How many calls did I make each week, by tool?"
  A week without calls stays on the chart at zero. The busiest week's
  share uses all calls in the period. Each tool's share within a week uses
  only that week's calls. For example, a week with 40 of the period's 100
  calls has 40% of them. If 30 of those 40 used one tool, its share that week
  is 75%.
- **Daily counts and rates.** Ask "Was the busiest day also the least
  successful?" Check which dates tie. A day's share of calls uses all calls
  in the period. Its success rate uses just that day's calls. Ask for a
  count chart to include days without calls. A rate chart skips those days.
- **Paging.** Ask how often results pointed to another page. WIRE separates
  results with and without a next-page link from calls where it couldn't
  read the page information or had no result to check. The unreadable count
  already includes results WIRE couldn't check because Copilot saved them
  to files. Older calls with no saved page information fall outside this
  breakdown. An unclassified call doesn't mean there was no next page.
  Ask how often Copilot fetched again to see repeated calls with **matching
  request details** apart from those with **different request details**.
  Matching details don't mean the same data came back.
  See [Next page or fetched again](user-guide.md#next-page-or-fetched-again).
- **Results saved to files.** Ask "Which tools had results saved to a file?"
  The breakdown by tool counts results, not bytes. A tool with the most
  saved results may not have the largest ones. Sizes cover only the saved
  results with a recorded size, so check how many that is. A saved result
  still counts if its size is missing. If the answer says **at least**,
  Copilot supplied no file details for some calls, and more results may have
  gone to files.
- **History trims and model switches.** Ask how often Copilot trimmed the
  chat history or switched models. The two shares can use different totals.
  See [How a request ran](user-guide.md#how-a-request-ran).
- **Dates.** Check both dates, especially across January 1. "This year"
  runs from January 1 through today. "Last year" means the full previous
  calendar year. For a shorter comparison, ask for "the same dates last
  year." Compare rates when the periods differ in length.
  For "last week" or "last month", check whether the dates cover the
  previous calendar week or month, or the last 7 or 30 days. If this week
  or month has little activity, the last 7 days may appear separately for context.
- **Nothing found.** Check what the answer looked for. "WIRE recorded no
  workiq-ask calls on Jan 8" covers one tool. Other tools may have calls
  that day, so ask again without naming a tool. "In the chats it has read"
  means WIRE couldn't read some chats in full, and calls in them could be
  missing. "Visible" means the answer leaves out interactions you've hidden.
  If you don't name a period and recent days have too little to answer from,
  WIRE can read the last 30 days instead and says so. "Confirmed zero" for the
  recent days isn't the same as none. Check how many calls WIRE says it can't
  tell for.
- **Failures.** In **Where they failed**, a tool's share is its portion of
  all failed calls. Its failure rate is the portion of its own calls that
  failed. A busy tool can account for most failures even with a low failure rate.
  A tool that was used but never failed stays listed as an empty row, such as
  **workiq-ask 0% (0 of 4): none of its 6 calls failed**.
  By itself, **0 of 3 calls failed** doesn't mean all three succeeded. Some may
  have returned partial results or have no recorded result. Look for how they
  went, such as **all 3 succeeded**. With no calls, there's no failure rate.
- **Short and full failure lists.** A short list, such as the answer to "Where
  do my failures come from?", can give each recorded error
  once. The failures it covers follow, each with its tool, day and link. If
  you ask which services were behind them, the list can name those too. In a
  full list, each failure leads with its operation, status, recorded reason
  (or why the text is missing) and link, then how the other calls went.
  Ask for the details of each failure to get the full list.
  Different errors stay separate even if they share a status.
  When a failed call has no error text of its own, the answer gives what its
  returned entries recorded and says the error is theirs. **See entries in
  WIRE** means the error is on the call's card: open the call to read it.
  Words kept in a detail of the error or in the call's result are quoted as
  theirs, not as the call's own message.
- **Compare one failed call.** Ask "Which other calls had this error message?"
  WIRE counts every other visible failed call with the same message, even
  when it lists only a few examples. Ask how many started before or after
  this call and which other tools reported the message earlier. Three
  earlier calls to one other tool count as three calls and one tool.
  Tied starts and missing start times have separate counts.
  WIRE compares the calls' own messages across tools. If it kept only part
  of an error or hid identifying details, it counts matches on the visible
  words separately from matches on the full message.
  A missing message doesn't count as a match or a difference. Two calls can
  share an HTTP status, code, signal or failure category and still say
  different things. Errors on returned entries stay separate. Even identical
  messages don't prove a common cause. If WIRE can't compare the errors, the
  agent can still show how other calls to the same tool and operation went.
- **One request.** "Why did this fail?" also says when a later matching call that
  completed started, and how the request ended, or that WIRE can't tell. If a
  request failed in many ways, the last line says how many reasons aren't
  listed and links to the card.
- **Asking again.** WIRE distinguishes a lookup from a call that might
  already have sent or changed something. Even if the failed call was a
  lookup, the request may include other actions. Ask the agent what to do
  next. Its advice is separate from the recorded error. See
  [Failed calls and returned entries](user-guide.md#failed-calls-and-returned-entries).
- **One service or chat.** Ask "Break down my Teams calls by tool." For one
  chat, open an interaction from it in the WIRE panel and ask "Break down
  the calls in this chat that day by tool." Shares then use only that
  service's or chat's calls. Check that the answer names the service or says
  **selected chat only**.
- **When a call failed.** Failure charts use the date each call started.
  In the list, **asked** is the prompt time. **Started** and **ended**
  refer to the tool call, when recorded. None of these times tells you
  exactly when the error occurred.
  A full list gives the prompt excerpt, author, model, effort, chat and link
  once per request when available. Two calls can start in the same second.
  Use the operation and Work IQ request ID to tell them apart.
- **Copilot version.** Ask which version Copilot recorded when the chat
  started. Version totals count chats whose setup WIRE kept. To check
  a particular failure, look for the version listed with it. The
  version installed today can't fill a gap in an older chat.
- **Experiment signals.** Ask "How many calls had an experiment signal?"
  The share uses calls whose Copilot details WIRE kept. Calls without those
  details are counted separately. A call with no positive signal can still
  have been part of an experiment. See
  [What Copilot recorded about a call](user-guide.md#what-copilot-recorded-about-a-call).
- **Prompt size.** The agent compares complete character counts. An automatic
  continuation has no new message. A prompt WIRE couldn't measure in full
  also stays out of the median. Neither counts as a zero-character message.
  If no prompt was fully measured, there's no median or size ranking.
  Ask "Did requests with longer prompts have failed calls more often?" to
  compare prompts above the median length with those at or below it. For each
  group, you get the share of requests with a failed call. A higher
  share doesn't mean the length caused the failures.
- **Effort.** Ask about a prompt's first model request and any changes
  that followed, or which model and effort were linked to each tool call.
  The model that wrote the reply may differ from the one that requested
  the tool. Neither the reply model nor the chat's starting effort fills a
  missing link. If an answer gives only the starting effort, check
  **Effort used** in the call's details. Counts by effort cover model
  requests and can be partial.
- **Is WIRE collecting?** If it isn't checking on schedule, look for one of
  these in the answer:
  - "no Copilot history source is connected yet": choose **Review and
    connect** in the WIRE panel.
  - "Collecting only when you choose Refresh in WIRE": automatic checks are
    off. Collection status calls this **Collection paused**. **Refresh**
    still checks once.
  - "All approved history sources are paused": each source is switched off, so
    **Refresh** doesn't read them either. Turn one back on in **Settings >
    Sources**.
- **Chat histories.** Ask "Which Copilot histories did WIRE find, and which are
  approved?" **Detected, not approved** means WIRE found the history but you
  haven't let WIRE read it. **Approved, paused** means that source is
  switched off. **Approved and available** means WIRE can read it, not that
  it has read every chat.
- **Chats read in full.** Ask "How many chats did WIRE read in full?" The
  count comes from your last completed **Refresh** and combines sources. It
  doesn't tell you which sources WIRE read. WIRE can check every eligible
  chat and still read some only in part. Compare the date of that check with
  the current gaps in [Collection status](user-guide.md#collection-status).
- **Work IQ settings.** The plugin and each server have separate switches
  in Copilot. Ask which were on for the app or CLI, or which plugin version
  and address WIRE recorded for a request. The agent matches each call's
  start time to settings checks for the app or CLI that recorded the chat.
  If settings changed, look for calls grouped by the settings they shared.
  A missing start time or a gap between checks leaves that call unmatched.
  The prompt time can't fill the gap. Checking settings doesn't contact
  the server. A configured address doesn't show whether Copilot reached it
  or which server handled a call. Check the call's outcome in its interaction.
  See [Calls and results](user-guide.md#calls-and-results).
- **Search.** The agent gives the number of matches, even if it lists
  only the first few. Each line says where the text appears. **Prompt you
  sent** and **Follow-up you sent** are your words. **From an agent** and
  **Copilot reply** aren't. **(sender unverified)** means WIRE can't tell who
  wrote the message. The time is the interaction's, not necessarily the
  quoted message's. "…" marks a shortened quote. Choose **Open in WIRE** to
  read the rest. If some items couldn't be searched, the count covers only
  the items WIRE could read. "No matches" can also mean the search didn't
  run, so try the same words in **Search** in WIRE before you rely on it.
  For an interaction match, ask "How many Work IQ calls failed in that
  chat on the day of that prompt?" WIRE uses the match's **Open in WIRE**
  link to check the original chat and the prompt's date in WIRE's time zone.
  Only calls that started in that chat that day count. A session ID alone
  can't verify the chat, and the card time can't replace a missing prompt time.
- **Comparisons.** Ask for the success or failure rate in each period.
  Both use all calls in that period, including partial and unknown outcomes.
  Don't subtract one rate from 100% to get the other. With no calls on one
  side, compare counts only. There's no rate or percentage-point change.
  WIRE subtracts the rates before rounding them, so the change can differ
  slightly from the percentages shown. For example, 33.3% (5 of 15) and
  66.7% (10 of 15) are 33.3 percentage points apart, not 33.4.
  If both sides have measured rates but either has fewer than 5 calls,
  the difference describes those calls, not which side is more reliable.
  A higher success rate doesn't mean more calls succeeded. If you made fewer
  calls, the number that succeeded can fall while the rate rises.
  The answer names any filters it used, such as **Mail, Human prompts only**.
  If the two sides use different filters, each is named by its own, and WIRE
  doesn't rank which tool changed most. If you've hidden interactions, the
  comparison covers visible calls only and says so.
- **Timing.** The **Slowest 5%** cutoff is the 95th percentile of the recorded
  durations. If the answer shows **faster**, **equal** and **slower**,
  those shares use only the timed calls in each group. WIRE compares
  durations before rounding. For example, if 18 of 20 calls were faster
  than the cutoff and two took exactly that long, none was slower. The answer
  then calls the cutoff **the longest measured**. A long answer can leave out
  that label or the whole breakdown. If the breakdown is missing, don't
  assume 5% took longer.
  With one timed call, both the median and the cutoff equal its duration.
  With none, neither is available.
- **Cost.** WIRE doesn't record prices, so a cost question gets the period's
  tokens.
- **Next questions.** Check the dates and filters before comparing a
  follow-up with the first answer.

If WIRE's tools aren't loaded in a chat, the agent says how to turn them on
instead of answering from chat history.

If a WIRE tool stops because WIRE is busy or slow, check which one it was.
Copilot's tool details name it, such as "Change a WIRE report draft
(wire_edit_report_draft) didn't finish."

- **It was reading activity.** Nothing changed. Wait a minute, then ask again.
  If WIRE turned the request away, first close WIRE tabs and panels you
  aren't using.
- **It was changing a report draft.** [Check the draft](#check-an-unconfirmed-draft-edit)
  before you ask again.
- **It was saving a deck or eval cases.** Look in `Documents\WIRE decks` or
  `Documents\WIRE eval cases` first. The file may already be there.

With **WIRE** selected, ask "What can you do?" for the full menu and
four questions under **Try asking**. A question may name a tool you used
in the last 30 days. General examples don't mean you had no calls.
WIRE also uses them when it can't read your activity or some of it is hidden.

To get help choosing, ask "What can you do, and should I use a report
or a deck?" Look for the advice first, then one or two examples.
WIRE can explain the options without reading your activity or running
the examples.

- **Who saves a report or a deck?** You review the preview in **Reports**
  and choose **Save report** yourself. With your approval, the agent can
  add selected interactions to a draft or save an HTML deck summarizing
  a period.
- **How do I report one request to the Work IQ product team?** Ask for an
  issue about it. WIRE prepares text or JSON without your prompt or the
  chat's name, and you can ask it to leave more out. Quoted errors can
  still hold names, so check it before you share it. WIRE files nothing.
- **What happens to details I leave out of an issue?** They stay out of
  every issue in that chat. To use one, copy it from WIRE yourself. WIRE
  keeps no copy of your choices. It uses only what Copilot passed on and
  what's still in the chat, so undoing an instruction removes it, and
  WIRE can't always tell if the end of a chat was lost. Check the "Left
  out so far" list before you share, especially after a restart. If WIRE
  can't read the whole chat, for example after `/compact`, it prepares no
  issue. Ask in a new chat, and say again what to leave out.
- **What if I need to file a bug?** Ask for an engineering report in the
  chat. WIRE doesn't save it as a report. If you see `generatedAt`, it
  tells you when WIRE prepared the findings, not when the call failed.
- **Does skipping the deck prevent file saves?** No. Even when a question
  only reads WIRE records, the Copilot app automatically saves any chart
  it displays to the session's files.

Here are other questions you can ask:

> What failed in Work IQ over the last three days?

> Compare workiq-ask with workiq-retrieve over the last 30 days.

> Where have I seen "took too long"?

> Which of last month's failures would make good eval cases?

> Make me a dark deck of my Work IQ findings for the last month.

Ask for a findings deck directly in the chat. The agent saves an HTML file
in `Documents\WIRE decks`. The default is a light deck for the last 30
days. To get two files, ask for **light and dark** in the same request.
Or ask "Can I get a light copy too?" in your next message after a dark
deck is saved. The copy keeps the same dates and options. Asking again for
a theme that deck is already saved in gives you that file's location
instead of another copy.

- The cover shows the dates. "Last week" means the previous Monday through
  Sunday in WIRE's time zone, and "this week" runs from Monday through today.
  For seven days ending today, ask for "the last 7 days".
- **At a glance** compares the success rate with the same number of days
  just before. If WIRE recorded no calls then, it says so and shows no change.
- **You wrote again** is the share of interactions with a failed call where
  you sent another message in the same request. It doesn't count
  interactions whose only problem was an empty read or a missing result.
- If WIRE couldn't read some chats in full, **At a glance** says so below
  the figures. The deck's counts may then be low.
- It covers what held up, every kind of failure, when failures clustered and
  the weakest services. **The bad** shows the errors in full, with any
  recorded HTTP status and codes, and says when the words came from a detail or
  the result. Long messages can continue on the next card. If only a returned entry has the error text, look for it in
  WIRE. Other slides may mark a shortened message **(in full on The bad)** or
  **(excerpt)**. If two different errors start with the same words, look for a
  reference such as **Error 2 on The bad**, then find **Error 2** on that
  slide.
- A later call to the same tool and operation doesn't prove anyone meant
  to retry. A missing completion record doesn't prove the call failed.
- When the period runs to today, today's bar is drawn open and marked as not
  over yet.
- The deck uses recorded activity across tools and services for the whole
  period. The slides feature selected services. For just one tool, service
  or operation, ask for a breakdown in chat instead. If WIRE has no activity
  for the period, there's no deck to save.
- If you ask for a figure a deck doesn't hold, such as token costs, WIRE
  saves nothing. It tells you what's missing and asks whether you still want
  the standard deck. Reply "Save the standard deck" in your next message to
  get it, with the dates in the question and the same options.
- If calls failed, ask for insights or recommendations to include **What
  you can do**, with a next step for each kind of failure.
- The deck leaves out prompt text, chat names, models and request IDs.
  Before sharing, review the recorded error messages for names, identifiers
  or other sensitive details.
- In the Copilot app the deck opens beside your chat in the WIRE panel. In the
  CLI, the answer gives where it was saved.
- Asking for slides, a presentation or a PowerPoint gives the same HTML deck,
  which also opens in a browser.

### Contact Work IQ support

If the error says when to contact support, follow that. Otherwise, contact Work
IQ support if a service error keeps happening. Give them the request ID for the
call that failed. With the interaction open in the WIRE panel, ask the agent
"What's the Work IQ request ID for this failed call?"

From the answer, send the failed call's **Work IQ request ID**, not the
chat's session ID. If the answer lists several calls or IDs together, don't pair
IDs with times by their order. Open the failed call in WIRE and copy its ID
from there. If the answer says no Work IQ request ID was recorded for the
failed call, use its start time from step 3 below.

To find these details in WIRE:

1. In **Analyze**, open the interaction. Under **Calls**, open the failed call.
2. Copy the **Work IQ request ID** shown with the error. Each failed call can
   have its own.
3. If there's no request ID, copy **Recorded start** from the call's details.
   It includes the date, time and time zone.
4. Add the tool, the operation and the error with its status and code.
   Remove any names or private details from the error text first.

<img src="images/call-support-details.png" alt="A failed workiq-fetch call to Mail. HTTP 503: ServiceUnavailable is followed by its Work IQ request ID. The call's details show the requested path /me/messages and Recorded start: Nov 23, 2026, 12:00:00 PM GMT+0." width="501">

Don't send the **Open in WIRE** link. It opens only on your computer.
**Recorded end** is when the call finished, not when the error occurred.

WIRE shows three kinds of ID. Each identifies something different:

| ID | What it identifies |
| --- | --- |
| **Work IQ request ID** | The failed call, as Work IQ recorded it. Give this one to Work IQ support. |
| **Model request ID** | The model request that made the call. |
| **Copilot session ID** | The chat. Different histories can share an ID, so note whether the chat started in the app, the Windows CLI or the CLI in WSL. |

## Skills

<!-- skills-table:start (generated by scripts/build-plugin-skills-table.mjs) -->
| Skill | For |
| --- | --- |
| `wire-analyze` | Call counts, outcomes and timing across interactions |
| `wire-interaction` | What one interaction did, call by call |
| `wire-diagnostic` | Why a call failed: the recorded reason and a next step |
| `wire-trends` | How activity, failures or timing changed by day, week or month |
| `wire-compare` | Two periods, tools, services, sources or models side by side |
| `wire-search` | Where a word or message appears in your saved activity |
| `wire-reports` | A report draft in WIRE, an issue for the Work IQ product team, or a report in the chat for filing bugs or evals |
| `wire-collection` | Collection status, source availability and gaps in recorded history |
| `wire-visualize` | Charts for counts, rates and comparisons in chat |
| `wire-evals` | Suggested Work IQ eval cases from recurring failures, saved to a file when you ask |
| `wire-findings-deck` | An HTML slide deck of your Work IQ findings: what held up, what failed, when and where |
<!-- skills-table:end -->

## What it asks first

Depending on your permissions, Copilot may ask before the agent reads a
full prompt, shows Search matches, edits a report draft or writes a file.
Answers about a failed call can already include a short prompt excerpt.

Even if you've allowed file writes, ask for a deck or a file of suggested
eval cases directly in that chat. For eval cases, you can also accept the
agent's confirmation question about saving them. A request relayed from
another chat isn't approval.

Only you can save a report. In WIRE, [review the report text](reporting.md#report-text-and-privacy)
and each file preview before choosing **Save report**. If you don't get
confirmation, use [Check save status](reporting.md#find-a-saved-report)
instead of saving again. The agent can't change settings or sources,
retry calls or start collection.

Only a permitted prompt read gives the sender and recorded reason for each
message. A record of Copilot delivering a message doesn't identify who
wrote it. The next saved message isn't necessarily part of the same request.

If you [hide an interaction](user-guide.md#hide-and-restore-interactions)
in the WIRE panel, the agent's visible call count can differ from the
total in Analyze. Hiding a row doesn't change that total.

### Check an unconfirmed draft edit

If you see "WIRE couldn't confirm the report draft change", the edit may
have gone through. Don't ask for it again yet. If you asked to change several
interactions, WIRE may have changed only some of them.

1. Open or reload **Reports** and look under **Drafts**. A new draft may
   already be there. Each draft shows how many interactions it holds.
2. In **Analyze**, open an interaction you asked to add or remove. The button
   at the top of the reader reads **In draft** with the draft's name if it's
   in one, or **Add to report** if it isn't. Repeat for the others.
3. Ask only for the changes that are missing, or make them with that button.
   See [Keep interactions in a draft](reporting.md#keep-interactions-in-a-draft).

This checks a draft, not a saved report. If **Save report** wasn't confirmed,
see [Find a saved report](reporting.md#find-a-saved-report).

## Remove WIRE

Confirm that WIRE has stopped before removing any files or the plugin.
Closing a browser tab doesn't stop WIRE. If you used `npm start`, press
Ctrl+C in that terminal and wait for the command to finish before deleting
the installation folder. Your saved activity and reports stay unless you
delete them separately.

### On Windows

These PowerShell commands use the default Windows installation folders.
Don't delete a folder another installation still uses.

1. If available, choose **WIRE > Stop WIRE** in the Start menu. If you know
   which `WIRE.exe` started this copy, you can run that executable with
   `stop` instead.

   **Don't continue unless you can confirm that this copy closed cleanly.**
   If Copilot used the original launcher because the updated one couldn't
   start, WIRE redirects matching **Stop WIRE** shortcuts only after it
   verifies which copy is running. If the shortcut still points to an
   inactive copy, "WIRE isn't running." can refer to that copy alone.
   If you can't confirm shutdown, leave the files in place.

2. Delete WIRE's program:

   ```powershell
   cmd /c rmdir /s /q "%LOCALAPPDATA%\WorkIQEvidence\installation-main"
   ```

3. Delete its launcher and downloaded tools. If WIRE is also set up in WSL,
   delete only `%LOCALAPPDATA%\WIRE\WindowsHost`.

   ```powershell
   cmd /c rmdir /s /q "%LOCALAPPDATA%\WIRE"
   ```

4. Delete its Start menu entries if present:

   ```powershell
   cmd /c rmdir /s /q "%APPDATA%\Microsoft\Windows\Start Menu\Programs\WIRE"
   ```

5. Optional, and permanent: delete your saved activity and reports.

   ```powershell
   cmd /c rmdir /s /q "%LOCALAPPDATA%\WorkIQEvidence"
   ```

### In WSL

Run these in one WSL terminal.

1. Find WIRE's folder and port:

   ```sh
   share="${XDG_DATA_HOME:-$HOME/.local/share}"
   ```

   ```sh
   port=$(sed -n 's/.*"port":\([0-9]*\).*/\1/p' "$share/WIRE/copilot-wsl.json")
   ```

2. Stop WIRE:

   ```sh
   pkill -TERM -f "scripts/(launch|start).mjs --port $port"
   ```

3. Delete WIRE's program and downloaded tools:

   ```sh
   rm -rf "$share/WorkIQEvidence/installation-main" "$share/WIRE"
   ```

4. In PowerShell on Windows, delete WIRE's WSL record. If no WIRE is left on
   Windows, delete `%LOCALAPPDATA%\WIRE` instead.

   ```powershell
   cmd /c del "%LOCALAPPDATA%\WIRE\wsl-setup.json"
   ```

5. Optional, and permanent: delete your saved activity and reports.

   ```sh
   rm -rf "$share/WorkIQEvidence"
   ```

### Remove the plugin

Run this, and in the WSL CLI too if the plugin is installed there:

```sh
copilot plugin uninstall wire@wire
```

Then remove the WIRE marketplace:

```sh
copilot plugin marketplace remove wire
```