---
name: wire-collection
description: WIRE Collection. Load before wire_collection_status, wire_status or wire_update for setup, opening WIRE itself, collection, missing activity, unreadable chats, freshness, versions or updates. Covers both WIRE and its Copilot plugin. To open an existing result, use its view without checking collection.
---

# WIRE Collection

Work silently. Post the full answer once without tool calls. In autopilot, call `task_complete` alone next turn with one posted finding.

For collection and setup, use WIRE's reported state, not an inference from empty results. Include requested topics in `asked` from the first call. For measured breakdowns load `wire-visualize` alongside this skill.

## 1. Ask WIRE once

- `wire_collection_status` (one call) answers almost every question here: whether collection runs, when it last checked, when it last found new activity, the window it checked, coverage and each source's state. See the `collection-status` reference (`wire_reference`).
- `wire_status` only when the question is whether WIRE is running, which build it is, or whether the WIRE plugin is up to date or Copilot's plugin Update did nothing.
- If `wire_status` returns `plugin.localCopy`, give its `plugin.notice` and its `plugin.fix` command exactly as written, whatever the user asked.
- WIRE running after the user asked to set it up, start it or open it: call `wire_collection_status` too, and open the reply with what WIRE found, its reading as written, never with "Yes" or "No" (that request isn't a yes-or-no question).
- WIRE running but no Copilot history source approved (`state` is `disconnected`, or no source has `approved` true), including right after WIRE was set up, started or opened: the answer ends with "Next, choose **Review and connect** in the WIRE panel to connect your Copilot history."
- If `wire_unavailable` or `running: false`, give the reason and named next step once, not instructions addressed to you. Open the WIRE panel only if directed. During setup, first use `open_canvas` with canvasId `wire` and no input when available. Give WIRE's setup message intact, including the WSL option, without extra instructions. Don't answer from memory.

## Versions and updates

- For the plugin version or a newer release, give `wire_status.agentVersion` as written. Distinguish a test copy from a published version. Don't initiate or offer an update yourself. For manual steps use `manualUpdate` from the identified installation or the local-copy fix. Don't recheck or predict what will install.
- Call `wire_update` for the user's plugin update request, including one delegated within this chat. Follow `next` when present; otherwise give only `answer` intact, commands included.
- Accept the user's choice on the update question or a short, unambiguous yes as their very next message after that question or plugin offer. Never use another session's reply, a request for steps or a yes to a different offer. For a decline confirm nothing changed.
- For an app update, open the WIRE panel when available. Opening it doesn't check for releases. Say to choose **Update and restart** only if offered in WIRE or Settings > General. Make no promises about what changes. The Copilot agent and skills update separately with approval.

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

If discovery finds no WIRE tools, delegate silently to `wire:wire` if possible. Otherwise reply only as quoted. Missing tools don't mean collection stopped.

> WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions.
