---
name: wire-collection
description: WIRE Collection. Load first, before wire_collection_status or wire_status, when the user asks whether WIRE's data is current or complete, such as why recent activity, a chat or a day is missing, whether WIRE is still collecting or up to date, when it last checked, why chats were left out or unreadable, or whether WIRE is running at all, or whether the WIRE plugin is up to date.
---

# WIRE Collection

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

Whether WIRE has the activity the user expects, and if not, why. WIRE reports its own collection state; read it, don't infer it from empty results.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Ask WIRE once

- `wire_collection_status` (one call) answers almost every question here: whether collection runs, when it last checked, when it last found new activity, the window it checked, coverage and each source's state. See the `collection-status` reference (`wire_reference`).
- `wire_status` only when the question is whether WIRE is running, which build it is, or whether the WIRE plugin is up to date or Copilot's plugin Update did nothing.
- If `wire_status` returns `plugin.localCopy`, give its `plugin.notice` and its `plugin.fix` command exactly as written, whatever the user asked.
- WIRE running after the user asked to set it up, start it or open it: call `wire_collection_status` too, and open the reply with what WIRE found, its reading as written, never with "Yes" or "No" (that request isn't a yes-or-no question).
- WIRE running but no Copilot history source approved (`state` is `disconnected`, or no source has `approved` true), including right after WIRE was set up, started or opened: the answer ends with "Next, choose **Review and connect** in the WIRE panel to connect your Copilot history."
- If a tool reports `wire_unavailable`, or `wire_status` returns `running: false`, tell the user what it says in plain words, once, with the next step it names (finish setup in the WIRE panel, try again, or start WIRE). Its message is written to you: do what it asks of you yourself and never paste a sentence that speaks of "the user" or tells you to act. When it says WIRE is being set up, first open the WIRE canvas (`open_canvas` with canvasId `wire`, no input) when it's one of your tools, then reply: "WIRE is being set up on this computer; the first setup takes a few minutes. You can follow it in the WIRE panel beside the chat, where you can also choose WSL instead. Ask me again once WIRE shows there." Add no step of your own, such as "start WIRE yourself"; open the WIRE canvas only when the message says to use it. Don't answer from memory.

## 2. Match the question to the answer

For a settings question, give just the requested settings by source from `workIqLines`. Distinguish the plugin switch from each server switch. Reading a configuration does not test reachability. If the user asks about a missing version, lead with what is unknown. Settings checks never establish the SDK version, timeout or retry policy.

When comparing a past request to a later check, compare the same source at both observations. Matching configurations don't rule out changes between checks or establish which plugin or server handled a call.

For setup, keep installation and collection state together in the first line and closing. A running app doesn't establish that collection is active. For questions about which sources were read, include `coverage` in `asked`. For freshness, give the checked window. Keep current history gaps separate from exclusions and unread chats in an older saved check. Don't attribute combined counts to a specific source without its own breakdown.

| The user asks… | Read |
|---|---|
| "Is WIRE up to date?", "when did it last check?" | `state`, `lastCheckedAt`, `lastNewDataAt` |
| "Why don't I see today / yesterday?" | `lastNewDataAt` against the date asked, `checkedWindow`, `state` |
| "Why is this chat missing?" | `lastCheck.coverage.excluded` (archived, unmapped) and `unavailable` or `limited` counts |
| "Is the CLI or WSL being collected?" | Include `coverage`. Give the named histories' current detection, approval and availability separately. An available source need not have been read; a saved check counts chats across sources. |
| "Did something go wrong?" | `lastFailure`, `lastCheckWarning`, `error` |

Give WIRE's own values and its time zone. Say what each state means for the user's question, for example "paused: WIRE isn't checking for new activity until collection is turned back on in WIRE".

**Say only what the status proves.** Open with the result's `reading.interpretation`. For a question about proof of a read, lead and close with what the check establishes. A combined count of eligible chats doesn't identify which histories were read. The current saved chats and the list for each source aren't a breakdown of that check. For availability alone, give the current source states. Keep the Collection status link once.

When explaining a partial check, use that check's `unavailable` and `limited` counts and reasons. A failure followed by a completed check means collection carried on, not that the check succeeded in full or that nothing was missed. Never say "nothing is lost", "fully up to date" or "resolved" unless WIRE's status says it.

## 3. What the user can do

You can't start, pause, resume or change collection, sources or settings. Point to WIRE's **Collection status** page (`wireUrl`) and say which control there answers their need. Archived chats are left out unless **Include archived chats** is on in WIRE.

Present with `wire-visualize`; a short list is usually enough.

**Hidden activity:** cards the user hid aren't a collection problem. If an answer elsewhere says some activity is hidden, don't explain it as missing data, and never suggest restoring it.
