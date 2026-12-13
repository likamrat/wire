# Collection and private data

WIRE reads approved local GitHub Copilot app metadata and history. This
reference explains collection permissions, read limits and saved-data operations.
For setup, see [Connect local history](user-guide.md#connect-local-history).

**Contents**

- [What WIRE saves and where](#what-wire-saves-and-where)
- [Operations and permissions](#operations-and-permissions)
- [Store ownership](#store-ownership)
- [Source mapping and bounded reads](#source-mapping-and-bounded-reads)
- [Evidence fidelity](#evidence-fidelity)
- [Optional replies](#optional-replies)
- [Optional call descriptions](#optional-call-descriptions)
- [Deletion](#deletion)
- [Explicit recollection](#explicit-recollection)
- [Refresh and uncertain outcomes](#refresh-and-uncertain-outcomes)

Collection does not rerun Work IQ requests or read remote-only chats through a
provider. WIRE reads the GitHub Copilot app and the GitHub Copilot CLI only.

## What WIRE saves and where

GitHub Copilot already keeps your chats in its own history on your computer.
WIRE reads that history, read-only, from the sources you approved, and saves
what it needs in the **WIRE data folder** on the computer running WIRE.
Collection only writes there: it doesn't copy anything to a cloud service or an
online document, and it never changes Copilot's own files. What you do with
WIRE's data afterwards is up to you, such as asking the WIRE agent (its answer
becomes part of your Copilot chat), or saving, downloading or sharing a report.

<a href="images/wire-storage-dark.svg#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-storage-narrow-dark.svg">
    <img src="images/wire-storage-dark.svg" alt="GitHub Copilot keeps its history on this computer. WIRE reads the approved sources read-only: the Copilot app's history and token records, and the Copilot CLI's chat history on Windows and in WSL. Collection saves activity, optional text (Copilot replies and call descriptions) and settings and saved reports in the WIRE data folder; WIRE's pages and the WIRE agent read the same allowed facts from it. Work IQ result contents, the model's private reasoning, attachment contents and detected credentials aren't copied. The data folder defaults to %LOCALAPPDATA%\WorkIQEvidence\data on Windows and ~/.local/share/WorkIQEvidence/data on Linux and in WSL; the key also gives the default on another system WIRE doesn't fully support, and WORKIQ_EVIDENCE_DATA_DIR sets any other folder." width="982">
  </picture>
</a>
<a href="images/wire-storage.svg#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-storage-narrow.svg">
    <img src="images/wire-storage.svg" alt="GitHub Copilot keeps its history on this computer. WIRE reads the approved sources read-only: the Copilot app's history and token records, and the Copilot CLI's chat history on Windows and in WSL. Collection saves activity, optional text (Copilot replies and call descriptions) and settings and saved reports in the WIRE data folder; WIRE's pages and the WIRE agent read the same allowed facts from it. Work IQ result contents, the model's private reasoning, attachment contents and detected credentials aren't copied. The data folder defaults to %LOCALAPPDATA%\WorkIQEvidence\data on Windows and ~/.local/share/WorkIQEvidence/data on Linux and in WSL; the key also gives the default on another system WIRE doesn't fully support, and WORKIQ_EVIDENCE_DATA_DIR sets any other folder." width="982">
  </picture>
</a>

### What WIRE keeps

| What | Kept in the WIRE data folder |
| --- | --- |
| Activity | Each prompt's text, who sent it and when. Each Work IQ call's tool, operation, target, timing and outcome, with returned status codes, screened error text and sizes. Token counts. What Copilot recorded about each call and request, such as its effort, how the request ended and the skills it loaded. Each source's Work IQ plugin version and address. |
| Optional text | Copilot's replies, only while **Recorded replies** is on. Copilot's one-line description of each Work IQ call, while **Save what each Work IQ call was for** is on (the default). |
| Settings and reports | Source approvals and consent, collection progress, named report drafts and the files of every report you save (in its `exports` folder). |

WIRE doesn't keep what Work IQ returned (the mail, files, chats or meetings it
found), the model's private reasoning, the contents of attachments, or
detected credentials. Search builds its index in memory while WIRE runs and
doesn't save it. Theme and palette choices stay in each browser.

When an update changes how WIRE stores its data, it keeps a recovery copy in a
`backups` folder next to the data folder. Deleting activity, replies or call
descriptions deletes them from recovery copies too.

### Where the data folder is

The data folder is on the computer running WIRE, not on the computer that
made the chats:

<!-- macos-support:start -->

| WIRE runs on | Default data folder |
| --- | --- |
| Windows with `LOCALAPPDATA` set | `%LOCALAPPDATA%\WorkIQEvidence\data` |
| Linux, or Linux Node in WSL, with `LOCALAPPDATA` unset | `~/.local/share/WorkIQEvidence/data` |
| macOS, with `LOCALAPPDATA` unset | `~/Library/Application Support/WorkIQEvidence/data` |

WIRE uses `LOCALAPPDATA` when set; otherwise `~/Library/Application Support`
on macOS and `.local/share` under the home directory on Linux and WSL. In WSL,
that's the Linux user's home, not the Windows profile.
WIRE doesn't fully support macOS.

<!-- macos-support:end -->

To choose another folder, set `WORKIQ_EVIDENCE_DATA_DIR` to an absolute path
outside the source directory. It takes precedence over the defaults above.

A WIRE running on Windows that reads a Copilot CLI source in WSL keeps
everything in its Windows data folder; reading a WSL source doesn't move it.
A WIRE running inside WSL has its own data folder under the Linux user's home.
See [Store ownership](#store-ownership).

### Settings that change what's kept

| Setting | Default | Turning it on | Turning it off |
| --- | --- | --- | --- |
| **Settings > Privacy & saved data > Recorded replies** | Off | Saves Copilot's replies from chats read from then on. Replies that weren't saved aren't restored. | Deletes the saved replies. Your activity and saved reports stay. |
| **Settings > Privacy & saved data > Save what each Work IQ call was for** | On | Saves Copilot's description of each Work IQ call recorded from then on: from WIRE's first collection with an approved source, or from when you turn it back on. Earlier calls, and calls Copilot didn't describe, have none. | Deletes the saved descriptions, including recovery copies, not the calls. Stays off across restarts and updates. |
Two actions also change what's kept:

- **Review deletion** in **Privacy & saved data** previews the activity you
  choose. Only a separate confirmation deletes it, with its replies and call
  descriptions, including recovery copies. Saved reports and downloads can
  keep copies.
- **Hide** on an interaction only hides it from view. Nothing is deleted;
  restore it from the **Hidden** tab in Analyze.

### Example: what ends up where

You ask Copilot in the app to list the open questions in a review thread.
Copilot calls Work IQ twice and answers.

- **Copilot's history** (Copilot's own files on your computer) holds your
  prompt, both calls with everything Work IQ returned, and Copilot's reply.
- **The WIRE data folder**, after WIRE's next check, holds your prompt, both
  calls with their tool, target, timing and outcome, the token counts and how
  the request ended. It holds Copilot's description of each call (on by default),
  and Copilot's reply only while **Recorded replies** is on. It
  never holds the messages Work IQ returned.
- **A saved report** adds its files to the data folder's `exports` folder.
  Downloads and copies you make are files wherever you put them.
- **Asking the WIRE agent** about the request reads those saved facts through
  WIRE, and its answer becomes part of your Copilot chat. Eval cases or a
  findings deck it saves at your request go to `Documents/WIRE eval cases` or
  `Documents/WIRE decks` in your home folder on the computer running Copilot.

## Operations and permissions

| Operation | Effect |
| --- | --- |
| Review and approve a source | Validates the local metadata/history mapping and deliberately starts or switches the approved collector. |
| Save preferences | Changes the approved history window and check frequency; preserves Pause. A shorter window continues from where the longer one stopped instead of rereading chats; a chat read again for new activity rereads only its 64 KB startup header and the 128 bytes before its saved position. Interactions the window no longer covers keep the token usage they had, and their uncounted receipts aren't kept. If a chat WIRE already checked can't continue (its saved checkpoint is missing, or a reference-backed store has no room to register it), the shorter window is refused and nothing is saved or read. A longer window or a changed source reads again from the start. |
| Pause collection | Stops automatic acquisition; retained activity stays readable. |
| Refresh | One bounded read of already-approved local history, including the deliberate GitHub manual exception under Pause. |
| Read stored activity | Reads WIRE's saved view/status, without checking original history. |
| Token records | Separately approves the displayed usage file for the identified Copilot account. On by default for a source that isn't approved yet; turn it off to read only the approved history. A connected source without a saved choice shows **Off until you approve** and reads nothing until someone chooses **Approve token records** or **Keep off**. |
| [Count tokens in chats already read](#count-tokens-in-chats-already-read) | Checks eligible chats for missing totals. Only a separate confirmation saves the counts shown. |
| Save Copilot replies locally | Separate permission for bounded, screened assistant text from the same approved source. |
| Review deletion | Previews an exact retained-activity scope; a separate confirmation deletes it. |
| Missing calls and results | Preview missing, nondeleted activity in selected approved chats and dates. Confirm separately to save it. |
| Sign out | Stops collection and hides private retained content across this instance's tabs, without deleting it or signing out of GitHub, Copilot or other independent WIRE instances. |

View dates, Search, opening an interaction, report selection and report
disclosure do not grant collection or reply-saving permission.

## Store ownership

The default data folder follows the environment running Node.js; see
[Where the data folder is](#where-the-data-folder-is). These are storage
defaults, not a guarantee that Copilot history is available in that
environment; source paths still need review and approval.

- A store has one writer, regardless of its port or checkout.
- On the same host, a replacement checkout can use that store after its current
  runtime has stopped.

Concurrent instances need distinct data directories and reachable ports. They
may each approve the same Copilot input, but each instance owns its cached
activity, cursors, settings, source approval, reply consent and saved reports.

- An independent instance reads history using its own window and progress.
- It doesn't borrow another instance's cursor or consent, or synchronize
  reports.
- Windows and WSL can run together without moving the Windows store. For a
  launch example, see [platform setup](development.md#windows-wsl-and-linux).

Rules for storage code:

- Content-addressed evidence snapshots are separate from atomic state metadata.
- Each changed collection cycle writes a complete new snapshot. WIRE reclaims
  superseded ones at startup and shortly after each new one, in the board's
  writer queue. It keeps the current snapshot; any snapshot named in WIRE's
  state, recovery copies, migration manifest or the store's `backups` folder
  (manifests excepted); any a prepared report has pinned; the two newest
  superseded ones; anything written in the last two minutes; and any file
  that isn't a board snapshot, such as Microsoft 365 retention blocks.
  Nothing runs while a deletion is unfinished. Reclaiming only unlinks
  unreferenced files, so an interrupted pass leaves a readable store and the
  next pass finishes it. See `lib/evidence-retention.mjs`.
- A process lock rejects a live writer. An unverified owner isn't permission to
  remove a lock.
- Preserve approvals, unresolved receipts, pseudonym keys and saved output when
  changing storage code.
- Incompatible stores must fail explicitly, not be stripped, reset or bypassed
  with empty data.

## Source mapping and bounded reads

### Approved paths

The suggested source comes from `COPILOT_HOME`, otherwise `.copilot` in the
home directory of the user running WIRE: `data.db` and `session-state`.

- In WSL, these defaults don't automatically locate a Windows user's source.
  Enter the actual paths in **Settings > Sources**; WSL can qualify Windows drive paths
  or their mounted equivalents.
  If WIRE confirms that `data.db` is missing from the distribution's own filesystem,
  Settings keeps the path editable. Correct it and approve again.
- **Browse** asks the WIRE host to open its own chooser: a file for **Metadata
  database**, filtered to `data.db` on Windows, and a folder for **Chat history
  folder**. The browser sends only which field to fill, never a path to list.
  WIRE uses the Windows dialogs, and Zenity on Linux (WSL included) when a
  graphical display is available. The Linux chooser hasn't been verified
  interactively yet. Without a usable chooser,
  Settings says so and the typed path still works. A chosen path fills the
  draft; it doesn't approve or read anything until **Approve and switch
  source**.
- WIRE checks those named paths, not arbitrary home-directory contents.
- Approval and schema validation come before any history read.

#### Managed connectors

Managed connectors may record an opaque `cc-*` server name. WIRE recognizes
their Work IQ calls only when the approved app metadata labels that exact
session and event as **Work IQ** or **WorkIQ**. A tool named `fetch` alone isn't
enough.

- One bounded read admits at most 100,000 managed Work IQ event identities.
  Incompatible mappings fail explicitly without replacing evidence.
- If a recognized operation needs an app mapping, even when the start carries
  only the logical tool name, WIRE rechecks that decision if metadata changes
  before it saves progress. A changed mapping stops the stale read; the next
  check can collect the call from the unchanged cursor.
- A mapping first supplied **after** progress was saved is different. Updating
  WIRE or refreshing doesn't rewind the cursor or authorize a historical
  reread. Use **Missing calls and results** to review eligible missing calls; only a
  separately confirmed preview can save them.

A failed managed call can return a JSON error labeled with its opaque connector
name. WIRE reads supported diagnostics and returned entries only when:

- the name matches the unique earlier call start in the source or its bounded
  checkpoint; and
- the app still identifies that event as Work IQ.

A connector name alone doesn't qualify an error. Response bodies and inner
identifiers stay excluded.

When the privacy screen withholds a Work IQ error (for example, a returned page
in it carries a sensitivity marking or a credential), WIRE still keeps each
returned entry's HTTP status and an error code that reads as a code, so the
call is named by that code. The error's text, data and request IDs stay
withheld.

### GitHub Copilot CLI sources

The GitHub Copilot CLI on Windows and in WSL writes the same chat history
format as the app. Each CLI is approved, paused and removed on its own in
**Settings > Sources**, beside the app. WIRE reads nothing from a CLI until
it's approved, and a CLI's chats are never merged with the app's or with the
other CLI's.

- **Detection** checks only that a CLI's `.copilot` folder exists, with its
  `session-state` folder and command history file. It reads no chat metadata.
  For WSL it uses only running distributions, so it never starts one, and
  checks each at its default user's home: the `DefaultUid` Windows registers
  for that distribution, resolved through its `/etc/passwd`. Other users'
  homes aren't considered.
- **Ownership.** The app writes to the same Windows `session-state` folder.
  A chat there belongs to the Windows CLI only when the app's complete chat
  list doesn't include it and its own `workspace.yaml` names the
  `github/cli` client. The app's list is complete when every chat past its
  bounded full list is named by ID; an ID no chat folder can carry doesn't
  count. If the app's list can't be read completely, WIRE
  attributes nothing in that folder to the CLI. In a home without the app's
  `data.db`, chats with no recorded client also belong to the CLI; another
  named client never does.
- **Identity.** Stored keys are `cli-windows.<session ID>` and
  `cli-wsl.<session ID>`, so the same session ID in both places stays two
  chats. App keys are unchanged. Readers show the plain session ID, which is
  the one `copilot --resume` accepts.
- **Work IQ.** The CLI records GitHub-managed connectors by name, without the
  app's event mapping. A call counts as Work IQ only when its start event
  records GitHub-managed configuration, a `github-copilot-connector-*` server
  name on both server fields, a tool name built from that server, a Work IQ
  tool and the display name **Work IQ**. A display name alone never counts.
- **Memory injection.** The CLI writes memory it adds to a prompt as a
  separate message without a message ID. It isn't a prompt and isn't kept.
- **Token records.** Token counts come only from each chat's own receipts.
  WIRE doesn't take token counts from a CLI's `config.json` or its
  `session-store.db`: no
  non-secret record ties that file to the signed-in account, so it can't be
  approved the way the app's is. A request to turn it on is refused. (WIRE
  reads `config.json` only for the [Work IQ plugin](#work-iq-plugin-and-address).) Chats
  without receipts, including those from older CLI versions, show token usage
  as unavailable, never zero.
  A large tool response doesn't erase the model receipts before or after it.
  For Windows and WSL CLI collection, WIRE can check up to two 4 MiB chunks
  for one complete tool response, within the same 32 MiB collection budget.
  During normal collection, WIRE can also save a new successful Work IQ call's
  end time, duration and returned-text size when the result matches the
  original managed start, prompt, run, turn and parent chain. If the start
  fell on a previous read, WIRE can check one preceding 4 MiB window within
  the same budget. It counts only the UTF-8 bytes of `result.content`, not
  duplicate representations, and saves no result body. An unproved call
  stays without an outcome; identifying the entry as a tool response can
  still preserve independently verified model counts. An unidentified entry
  isn't grounds to show a subtotal.
  For a Windows or WSL interaction WIRE collected before it recognized the
  response, open it in Analyze, choose **Tokens** and then **Check this chat
  log**. WIRE rereads only that chat in its approved CLI folder. **Save
  count** rechecks the match and fills only that interaction. Neither step
  turns on a source, changes its collection position or reads a CLI token database.
  To correct a saved call that still says it has no result, open **Settings >
  Privacy & saved data > Missing calls and results > Choose chats**, select the CLI chat and one day, and choose
  **Also add results Copilot saved later for calls WIRE already has**. For a large
  successful result, the review can show the end time, duration and UTF-8 size
  of `result.content` when the original call and its hook chain agree. It
  doesn't count a second copy of the text in `detailedContent` or
  `structuredContent`, save the returned text, or change the interaction's
  model tokens. Check the listed calls before confirming. Later read parts
  and final verification are separate choices.
- **Analyze, Trends, Compare and reports.** The Source filter, **By source**
  view and report source choice appear when two or more GitHub Copilot
  sources have activity. Trends takes the source choice from Analyze or its
  own filters and carries it into Compare, where it applies to both periods
  and their drill-downs. A report without a source choice keeps every source,
  as before; a chosen set is frozen in its scope.
- **Privacy actions.** **Review deletion** and **Missing calls and results** show
  the same source choice. The server checks it at preview and confirmation:
  deletion removes only the chosen sources' identities, receipts and
  checkpoint events, and leaves another source's records, receipts and
  checkpoints byte-identical even when the session IDs match. Choosing every
  source is the usual whole-store deletion. Stores using segmented native
  retention still allow only whole-store deletion. **Count tokens** reads
  only the app's token file, so it counts app chats; it refuses a CLI source
  and says how many CLI interactions it left as read.
- **Earlier builds.** A configuration with a paused app or a CLI source, or a
  store holding CLI chats, is saved as version 2. Builds without CLI sources
  accept only version 1, so they refuse to start on it instead of reading the
  app despite its pause or showing CLI chats as the app's; they change
  nothing. A version 1 configuration written by an earlier trial build is
  raised at startup, before any read. The version is never lowered, even
  after CLI sources are removed. App-only stores stay version 1.

### Work IQ plugin and address

At each source check (every 30 seconds while collecting, and each manual
check), WIRE notes which Work IQ plugin each checked source's Copilot home
has installed and the service address its MCP configuration names. The
home is the folder holding the approved `data.db` (app) or above the approved
`session-state` folder (each CLI), so Windows and each WSL CLI keep their own
record. A WSL home is read only while its distribution is already running.

- **What's read.** Only named files: the home's `config.json` (install
  records) and `settings.json` (plugin and MCP server on/off), then for a
  `workiq` or `workiq-preview` plugin its manifest and MCP configuration
  (`mcp.json`, `.mcp.json`, `.github/mcp.json` or the manifest's
  `mcpServers`) under `installed-plugins`. Files over 1 MiB (config) or
  256 KiB (plugin) aren't read. No chat history, account database,
  `mcp-config.json`, token store or other plugin is opened.
- **What's kept.** Plugin ID, version, whether it's on, and per MCP server
  it declares its name, transport, an address with only scheme, host,
  port and a plain path, and whether the home's `disabledMcpServers` turns it
  off. A server's on/off is kept apart from its plugin's: an enabled plugin can
  declare a server Copilot's MCP settings turn off. `mcpConfig` says whether the
  plugin's MCP settings were read, not found or unreadable, so missing or
  unreadable settings never read as "no server". None of this says a server was
  reachable or which server handled a past call. User info, query, fragment and a path segment that
  could carry a key are dropped (`partsRemoved`). Credentials, client IDs,
  headers and local commands aren't kept.
- **When.** A check's reading is saved only when that check commits; a
  stopped, withdrawn or refused check saves nothing. Each saved span runs from
  the check that first saw the values (`observedAt`) to the last check that
  saw them again within 5 minutes (`confirmedAt`). A change or a longer gap
  starts a new span. Nothing is dated earlier than the check that saw it, and
  activity from before `recordedSince` stays *not recorded yet*. The file is
  `collector/workiq-connection.json`; the latest 200 spans per source are
  kept.
- **Where it shows.** Collection status carries `sources.<origin>.workIq`:
  the current span, the latest five spans and `spanCount` (all spans with
  `details`), and any `lastReadProblem`. `workIqConnectionAt` in
  `lib/workiq-connection.mjs` gives the value recorded at one moment:
  `recorded`, `between-checks`, `before-recording`, `no-longer-kept` or
  `after-last-check`.
- **Limit.** The Copilot app reaches Work IQ through a GitHub-managed
  connector. Its definition isn't in the local Copilot home (`config.json`,
  `settings.json`, `mcp-config.json` and the managed-settings cache don't name
  it), so its version and address aren't available. Status says so with
  `managedConnectorAddress: "not-in-local-configuration"`. An empty plugin list
  means no Work IQ plugin is installed in that home, not that Work IQ wasn't
  used. Settings a repository or managed policy applies on top of the home's
  own aren't read.
- **Work IQ SDK version.** It's a third number, apart from the plugin's
  version and the Copilot app or CLI version (kept from each chat's start
  record). No supported local source reports it: Copilot's plugin manifest and
  MCP settings formats have no field for it, the installed Work IQ plugin
  files checked on Windows (3.7.3) and WSL (3.0.0) name none, and Copilot's
  chat-log format (checked in CLI 1.0.117 to 1.0.126) records no SDK, MCP
  protocol or server version. Those plugins declare only a remote MCP server,
  so nothing on this computer reports what the service runs. WIRE keeps no SDK
  field and never fills one from the plugin version; the WIRE agent says the
  SDK version isn't reported.

### Account profile

Account presentation uses a separate, bounded, profile-only read of the approved
database. For the supported account mapping (schema 207 or later), it chooses
the profile in this order:

1. `app_state.activeWorkspaceId` to the workspace's linked GitHub account.
2. Otherwise, the app's GitHub default.
3. Otherwise, the first GitHub account in creation order.

A missing link that needs repair, or an ambiguous selection, stays unavailable.

What the read exposes:

- Only bounded selection and profile metadata, including
  `settings_json.avatarUrl`, leave the reader. Tokens and history aren't read by
  this projection.
- WIRE fetches supported GitHub-hosted images through its local image route,
  with an account-bound cache and short-lived tickets.
- It rechecks the profile within 15 seconds while visible. Successful
  same-profile reads renew the image ticket without replacing the image; image
  requests alone don't renew it. Moving to another workspace linked to the same
  account isn't a profile change: the photo stays and isn't downloaded again.

If unrelated metadata changes during a profile read, WIRE makes one fresh
read-only check of the selected profile. It accepts matching profile facts from
the same database, not an old cached identity; changed or unreadable results
stay unavailable. Collection's chat-list discovery also makes one fresh
read-only check: it accepts the fresh read only when the database and the
complete approved chat list match. A second change during that check, a
replaced database or a changed list refuses without advancing any history
position.

The display association neither grants access nor assigns ownership of history.

Each Copilot app chat on the roster keeps when the app created it and last
updated it (`createdAt`, `updatedAt`, UTC), as of that roster check. The
snapshot's chat coverage (`sessions`) serves them, so a chat WIRE couldn't read
can still be placed in a date range. They're null for CLI chats, for older app
versions without these times and for a value that isn't one exact instant.

### Native metadata reads

Native metadata access uses the local read-only SQLite projection. For
Windows-owned live metadata, WSL runs that same projection through an existing
Windows Node 24+ executable (`node.exe`) using WSL interop. This bounded,
short-lived helper avoids opening Windows WAL shared memory from Linux. It
accepts only the approved database path, returns metadata and exits; it is
not a second WIRE server, daemon or database copy.

The source reader preserves these checks:

- The helper's version covers the actual SQL read. WSL checks database identity,
  database/WAL sizes and exact modification times before accepting it.
- History files use qualified filesystem paths. Unavailable readers or
  unsupported mappings refuse without bypassing locks or replacing saved evidence.
- Metadata changes during publication require a fresh bounded projection and
  unchanged selected-source eligibility, membership and provenance. Source-file,
  authority or store conflicts still refuse.
- During an authorized stamped selected-chat read, a concurrent metadata commit can
  trigger one fresh read-only transaction. WIRE requires the same database,
  selected mappings and managed event identities. Only the fresh transaction's
  fully checked stamp can advance the read. If metadata changes again during
  that check, or access is withdrawn, WIRE refuses rather than using the first result.
- Final pre-write validation allows one fresh membership check before the
  same rename. A second freshness change refuses; no write is repeated or
  interrupted write relabeled as success.

### Schema and read bounds

The adapter checks the consumed ordinary `sessions`, `workspaces` and
`projects` mapping, required text and null values, and sole `id` primary keys.

- Schema generation 156 is the minimum. A later number alone neither grants nor
  denies compatibility. Additive fields and indexes can stay compatible.
- Optional creator fields qualify authorship only as a compatible pair with
  valid recorded evidence.
- Unknown host, location or workspace values don't establish local scope.

| Read boundary | Limit |
| --- | --- |
| Discovery | 250 mappings/page. Every chat's ID and archived state first (up to 100,000), then full details for at most 10,000 chats, active ones first, and 20,000 workspaces. Archived chats past 10,000 are known by ID only, so their activity stays hidden while **Include archived chats** is off |
| Reconciliation | Every 30 seconds and on an approved manual check |
| Approved history window | 7, 30, 90 or 120 days for GitHub Copilot sources; changing it does not prune older retained evidence |
| Initial log region | Last 64 MiB, read in 4 MiB chunks |
| Per-cycle event budget | 32 MiB, shared by reads and rereads |
| Ordinary entry | 1 MiB |
| Correlation context | 2,000 events / 512 KiB; one newly observed pending original has a separate 1 MiB + 2 KiB allowance within the event cap |

Only verified local mappings qualify. Ambiguous, archived, missing, unmapped
and nonlocal sources keep distinct dispositions; a directory alone proves none.
An archived local chat qualifies only with **Include archived chats** on (see
[Archived and deleted chats](#archived-and-deleted-chats)).
Live tails take priority over bounded earlier-prefix continuation. Chats
already read to their end are checked first; chats still being read for the
first time share at most half of each cycle's budget, so new activity, sender
rechecks and token counts aren't held up while a backlog catches up.
A chat WIRE has never read and holds nothing from isn't read at all while its
log hasn't changed since the start of the current history window; WIRE reads it
normally once the log changes or a wider window covers it.

#### Archived and deleted chats

Two switches in the **GitHub Copilot app** source under **Settings** >
**Sources** decide whether archived and deleted chats count. Each GitHub
Copilot CLI source has its own **Include deleted chats** switch. All are off by
default, including after an upgrade. Turning one off only hides activity:
nothing WIRE saved is removed, and turning it back on shows the same records
again. Saved reports don't change. A report draft or preview that holds hidden
activity says which switch hides it and can't be prepared until that switch is
on again.

- **Include archived chats** off: WIRE doesn't read chats the Copilot app has
  archived, and activity it already has from them is hidden in Analyze,
  Trends, Compare, Search and report preparation, in every count and filter.
  That includes copies an early WIRE version saved from those chats.
- **Include archived chats** on: WIRE reads, rechecks and fills in an archived
  chat exactly like an active one, under the same history window and read
  limits. Its activity shows **Archived chat** on its Analyze row, in the reader,
  after the chat's name in the **Chat** filter, in **Filtered to chat** and on
  Search results. Unarchiving removes the label at the next check.
- A chat is deleted only when the app's complete chat list, read successfully,
  no longer has it. A failed or partial read never marks a chat deleted, and a
  deleted chat isn't a collection problem. WIRE can't read it again.
- **Include deleted chats** off: activity WIRE collected before the chat was
  deleted stays saved but hidden everywhere. On: it's shown with the
  **Deleted chat** label, and a sender WIRE couldn't read there can't be
  rechecked.
- An active chat has no label.
- The Copilot CLI has no archive. Its `/session delete`, `/session prune` and
  `/session delete-all` commands, and **x** in the `/resume` picker, remove the
  chat's folder from `session-state`. A CLI chat WIRE collected is deleted only
  when a complete listing of that source's folder no longer has the chat's
  folder. A source that's paused, a stopped WSL distribution or an unreadable
  folder keeps the last known state.
- While a switch is on, the Analyze **Filters** panel offers **Chats**:
  **Active**, plus **Archived** or **Deleted** for each kind that's on. The
  choice applies to every count and chart, and carries into Trends and period
  comparison. A saved view or address that names a kind of chat whose switch is
  now off drops that choice. The reader shows the label beside the prompt
  author, and **Interaction details** gives the archive date or says where the chat
  was deleted.

#### Split completions

A complete tool-result line can supply a supported successful
completion only with its exact original start in the same verified read. A
Work IQ connector start qualifies through the app's current mapping of that
exact start, as for ordinary collection; its name alone doesn't. A verified
main-agent failure keeps its failed outcome and completion time; its
error wasn't read, so the reader says the details exceeded the saving limit.
**Check this chat log** accepts that same completion line as the call's end
when counting model tokens, without reading its error or a tool charge.

Copilot can save a blob result twice in one entry (`content` and
`detailedContent`) and again in its `postToolUse` hook, so both entries can
pass 4 MiB. WIRE reads an entry longer than one read in 1 MiB pieces and
keeps only the fields it keeps for any large entry. Fields it knows
but doesn't keep (`result`, `error`, `rte`, `toolTelemetry`) are skipped
unread. An unrecognized top-level or `data` field still refuses the entry,
because it could name another scope; **Check chats for missing calls** names
that field.

An ordinary read takes such an entry up to 24 MiB. A read that starts a
collection cycle, or a reading step of **Check chats for missing calls**, takes
one entry up to 64 MiB (`LARGE_LINE_LIMITS.entryBytes`); a later read in the
cycle leaves it for the next cycle instead of skipping it, and that chat is read
first in the next cycle, ahead of chats already read to their end. That cycle or step may
then read up to 144 MiB (`LARGE_LINE_LIMITS.cycleBytes`), enough to read back
over the call's `postToolUse` hook, which holds the same result, to its start.
Memory stays at one 1 MiB piece, and nothing else is read in that cycle. An
entry over 64 MiB still leaves the call without a recorded result, and the
reader says so. If a cycle that read a large entry whole fails for that chat, the next
cycle reads from the same position under the ordinary limits, so a failure can't
make WIRE reread the same entry every cycle. **Check chats for missing calls**
still can't check a chat over the 64 MiB history window to its start; it reports
the call as not read to the end (`read-budget`).

When the person stops a request, Copilot writes an `abort` event instead of a
completion. WIRE keeps the main request's abort, with only its short reason code
such as `user_initiated`, and links it to calls still open before it in the
same read. A history gap or the call's own completion breaks that link, so a
stop is never inferred from a missing completion. **Check chats for missing
calls** applies the same rule to calls WIRE already saved without a result:
with saved-call results selected, Preview lists each as "mark as stopped by you
in the chat", and only Confirm saves it.

- For a newly observed completion split from its start by a chunk boundary or
  restart, WIRE can make one fresh lookbehind ending at that exact completion.
- The lookbehind, including source guards, is at most 4 MiB and uses the same
  cycle budget (32 MiB, or 144 MiB after an entry read whole).
- When large entries, such as the call's own `postToolUse` hook, hide its
  start from that window, WIRE reads further back, up to 24 MiB, in bounded
  reads that end exactly where the completion starts. After a completion
  that one cycle read whole, it reads back as far as that completion's size
  plus 4 MiB, up to 68 MiB. It then adds the
  completion it already verified, if the source is unchanged. A window that
  begins inside an entry first checks up to 1 MiB before it for that entry's
  start, unless WIRE has read the chat from its first byte and met no entry over
  1 MiB. Ordinary entries keep the 4 MiB bound.
- A saved start isn't authority. If the cycle lacks room, the cursor stops
  before that completion and retries later.
- An original start outside the bounded span stays unavailable.

#### Hooks and telemetry

Optional tool labels and completion telemetry don't establish identity,
authorship or an outcome. WIRE qualifies the observed `preToolUse`,
`preMcpToolCall` and `postToolUse` hook pairs only when all of these agree: the
complete parent chain, unique invocation IDs, source, tool, call, arguments and
chronology.

- Missing hook turn fields aren't a general scope exception.
- Hook payloads aren't retained.
- Newer Copilot versions add a `readOnly` flag to the call's start, the MCP
  request's `_meta` object to the `preMcpToolCall` input and the call's ID to
  the `postToolUse` input. WIRE accepts them only as a boolean, an object it
  neither keeps nor compares, and this call's own ID. Any other new field still
  refuses the match, and **Check chats for missing calls** names it.
- Hook success flags don't establish tool success, and tool completion doesn't
  establish application or task success.

#### Large results

Compact projection validates the entire UTF-8/JSON entry before admitting any
metadata.

- Long scalar tails that can't be selected are validated without allocating
  their discarded string tokens.
- Structural tokens count toward a 100,000-token parser page, with bounded
  batches and a depth limit of 64. A large entry may use one page per
  100,000 bytes it holds (`projectionPages`), so an ordinary dense result is
  read to its end. Memory stays bounded by one batch; parsing time grows with
  the bytes the read already admitted.
- Excessively complex results stay unavailable. Neither omitted bodies nor a
  parser limit establishes a failure, timeout or returned API outcome.
- When an update lets WIRE read or match results it used to refuse
  (`COMPLETION_QUALIFICATION_VERSION`), ordinary collection reads each whole
  collected chat that still has a saved Work IQ call without a result again
  from its start, once, within its usual read budget. The call's age doesn't
  matter: version 2 extends this to calls saved before the collection window,
  which version 1 skipped. Only a call WIRE already saved can take a result, so
  nothing else from before the window is added. Results it can now use are
  recorded without **Check chats for missing calls**; nothing else changes. A
  chat over the 64 MiB history window isn't reread this way.
- A failed Work IQ call an older decoder saved as code `failure` with an
  unreadable reason (`unsupported-format`, no returned entries) gets its reason
  from its own completion when the decoder learns the shape
  (`FAILURE_REASON_READ_VERSION`). Version 1 covers session-tagged batch and
  retrieval envelopes with added fields, and Copilot's MCP transport HTTP
  errors (`MCP request failed: Transport send error: Client error: HTTP 4xx`),
  where only Copilot's sentence and the status are kept and the endpoint's body
  is checked for shape but never kept. Collection reads each collected chat
  with such a call from its start in bounded pages across cycles, with no size
  limit, and stops once those calls are filled. Between cycles it keeps only
  its position and the identifying fields of starts it already matched (event
  ID, time, tool, server and turn), never arguments or error text. The
  completion must
  match the saved call's start, completion, time, tool and request exactly;
  only the call's error fields change, and only to a readable reason. A chat
  whose history is gone keeps what was saved. No Check or Confirm is needed.
  Version 2 also adds Work IQ's request ID to a failed call saved before WIRE
  kept it. Only the ID is added, and only to a saved error that reads back from
  its completion exactly as saved; nothing else about the call changes. The
  chat's checkpoint records which calls were restored and which completions
  had no request ID to give. An error WIRE excluded as sensitive stays
  excluded, and its request ID isn't read either.
- Installing this reader doesn't rewrite already-consumed historical
  completions.

#### Copilot's call facts

WIRE keeps a few facts Copilot records about each Work IQ call and chat. It
keeps only sizes, limits, codes and versions, never result text.

- **Per Work IQ call**, from the completion's telemetry:
  - whether Copilot saved the result to a file instead of handing it to the
    model, with the result's original size;
  - the large-result limit;
  - the chat context in use and its limit;
  - for a failed call, Copilot's failure type and the step it failed at.
- **Per interaction**, from the chat's start record: the Copilot version and
  the reasoning effort the chat started with. Model and effort changes during
  the chat are kept with the request they happened in (see
  [How a request ran](#how-a-request-ran)).
- **Per model request**, from its own usage receipt: the reasoning effort
  Copilot recorded for that request (`reasoningEffort`), kept with its model
  and tokens. Each Work IQ call shows the effort of the model request that made
  it, through the same receipt links WIRE uses for that request's tokens; calls
  made by one request share it. It's never filled from the chat's starting
  effort, a later setting or a default: a receipt without it reads **Not
  recorded**, one saved before WIRE kept it reads **Not kept** until the chat's
  history fills it (`COPILOT_FACTS_READ_VERSION`), and a call WIRE can't link
  to one main-chat request reads **Not linked**.
- Other telemetry, such as file IDs and tool sources, isn't read.

A missing fact is never zero:

- **Not recorded**: the completion has no such facts; Copilot didn't record
  them.
- **Not kept**: WIRE has no history to read them from: the chat's history
  file is gone, or its completion is too large to read.

Every call WIRE shows takes these facts from its chat's history file, in
ordinary collection: the same chats whose calls WIRE shows, including, with
archived chats included, archived chats past the app's bounded list that WIRE
holds activity from. A call saved without them is read again from its chat's
start (`COPILOT_FACTS_READ_VERSION`), in bounded pages across cycles, keeping
only the read position between cycles. A completion larger than a page is
read in pieces within the cycle's budget; one that didn't fit is read again in
a later cycle, at most three times. Only these facts are added, and only to
calls whose completion ID, time and outcome match. No Check or Confirm is
needed.

#### How a request ran

From the persisted events of each request (its prompt to the next prompt;
steering stays in the request), WIRE keeps, in time order:

| Copilot event | Kept as |
| --- | --- |
| `session.error` | Error type and code, the endpoint's code, HTTP status, Copilot's request IDs and a screened message. An error naming another request's message isn't this request's ending. |
| `abort` (main agent) | Stop and its reason code, such as `user_initiated`. |
| `session.shutdown` | Normal or crash, with a screened crash reason. |
| `session.resume` | Copilot restarted the chat, with the model it resumed with. |
| `session.compaction_start` / `_complete`, `session.truncation` | History trims: trigger, success, token and message counts and limit. Never the summary, instructions or checkpoint path. |
| `session.model_change` | From and to model, effort, and who or what switched it (`source`, `cause`). A switch after a request's last work is shown on the next request, as made before it, not on the request that had already finished. |
| `session.warning` | Warning type and a screened message. |
| `subagent.selected` / `deselected` | The main agent's selection. |
| `subagent.failed`, cancelled `subagent.completed` | The sub-agent's name, outcome and a screened error. |
| `skill.invoked` | The skill's name, where it came from (`source`, such as `plugin` or `project`), what triggered it (`trigger`: you, the agent, or loaded with an agent) and the plugin's name, with the main agent or the sub-agent that loaded it. Never its content, description, arguments, allowed tools or path. |

Each request also keeps the skills the main agent loaded earlier in the
chat, which stay in its context. Copilot's record doesn't name the call a
skill was loaded for, so a load belongs to the request (or the chat), never to
one Work IQ call. Only a recorded load counts: `session.skills_loaded` lists
installed skills and isn't kept, and instructions read some other way, such as
the WIRE agent reading a guide with `wire_reference` when a skill can't load,
aren't a load. A request read before WIRE kept skill loads shows **Not kept**;
"none" holds only for a request read whole from its prompt. Earlier loads are
complete only when WIRE read the chat from its start while keeping them
(`skillsSince` and `chatSkills` in the chat's run state); otherwise WIRE lists
those it holds and says there may be others. Interactions saved before WIRE kept
skill loads get them from the same once-per-chat read that fills their run
facts. When that read is already under way, it also completes the skill loads of
the chat's other interactions saved with only part of them. It never starts a
read for skill loads alone.

Each Work IQ call also keeps the agent that ran it: a sub-agent named by
its own `subagent.started` (linked through the task call), or the main agent
with the selection recorded before the call. Agent descriptions aren't kept.
Events Copilot marks ephemeral (`model.call_failure`, `session.idle`,
`assistant.usage`) are never written to the history file, so nothing depends
on them.

WIRE's readings are kept apart from these records:

- **How it ended**: the first recorded ending after the request's last
  main-agent work, or Copilot's final reply (`responseTiming`). Without one,
  "interrupted" when Copilot restarted the chat after that work, "no end
  recorded" when the next request started, or "no end recorded yet".
- **Who ended it**: only what the ending names: you (`user_initiated`),
  Copilot (its limits, sign-in or policy errors, a crash, or its reply), the
  model service (capacity or model request errors, HTTP 5xx). For a call,
  Copilot's failure type names the Work IQ server (`server_error`) or the
  network (`transport_failure`). Otherwise it's "not recorded"; no cause is
  inferred from timing.

A request first read partway, or one saved before WIRE kept these, is read
again from its chat's start with Copilot's call facts (`COPILOT_FACTS_READ_VERSION`),
in the same bounded pages: requests are placed on the prompts WIRE saved
interactions for, and a steering message WIRE can't place stops attaching
events. That read waits while the chat's own reads are catching up, and calls
added by **Check chats for missing calls** never start it. Nothing else is
changed. A request whose history file is gone, or with a gap inside it, shows
**Not kept** and never "none".

#### Next-page markers and repeated fetches

For each Work IQ call, WIRE keeps whether its result pointed to another page
(`nextPage`, `web/fetch-patterns.mjs`). It checks only whether a next-page key
such as `@odata.nextLink` exists in a successful entry's body. It never keeps
the link, its token or any result content.

- **Present** or **absent**: WIRE read the page information of every
  successful entry.
- **Unavailable**: WIRE couldn't read it. The result went to a file, has no
  page structure, or was only partly readable. Unavailable is never absent.
- **Not kept**: the call was saved before WIRE kept this. An older saved
  call's recorded next-page marker still reads as present.

Analyze reads each request's calls together, in time order. A later call to
an operation that an earlier call already fetched is one of these:

- **Next page**: the earlier result pointed to another page, and the later
  call asked for one after the earlier call finished.
- **Fetched again**: the same request or page again, or the same operation
  started over without a page.
- **Can't tell**: the later call asked for a page, but the earlier page
  information wasn't available, or the earlier result had no next page.

Request arguments are compared in memory only. WIRE also notes when a result
saved to a file, or a main-chat history trim recorded between the two calls,
came before a repeat. It states the order, never a cause. Trims WIRE didn't
keep are never read as none.

### Event reading and committed progress

The reader follows this order:

1. Check unchanged tails by file stamp. For changed sources, verify startup
   and cursor-boundary identity. Partial UTF-8/JSONL tails wait for completion
   without storing raw fragments.
2. Correlate only qualified events. Gaps, malformed/oversize events and
   evictions remain explicit; nearest earlier text cannot bridge a gap.
3. Commit evidence and consented replies before advancing checkpoints, index
   and manual-check receipts.

Restart deduplicates canonical identities. A late completion can update an
unknown result without adding a call; rotation or truncation can't erase
retained evidence.

A saved start may omit empty completion ID, time or duration fields. To fill
them, the reprojected call must:

- match the same saved prompt and start facts;
- have a recorded outcome; and
- have consistent completion timing.

A call ID and order alone don't qualify, and this doesn't widen historical
reads.

#### Store binding

The bounded-history index barrier preserves committed progress.
Source-reader instances use schema 3 to bind the store to its host, and older
readers refuse rather than ignore that ownership.

- Use a compatible reader when restarting an existing store.
- Don't remove its owner binding or writer lock to make an older or
  different-host reader accept it.
- Within the same approved WSL store and source, a Windows-drive remount may
  change only the virtual device number. The reader keeps the saved identity
  when the qualified Windows path, inode, birth time, startup event and saved
  anchors still agree. It doesn't reset cursors or adopt another host's store.

## Evidence fidelity

### Token usage

WIRE reads numeric `session.usage_record` receipts during ordinary approved
collection.

#### What qualifies a token count

A call needs all of these:

- an exact model/API-call match to a response linked to the originating
  message, or a directly linked interaction receipt;
- a complete root response boundary;
- a prompt-to-run or prompt-to-message link;
- at least one matching Work IQ tool request; and
- receipts for every linked response call.

How the count is formed:

- WIRE subtracts recorded cache reads and writes from inclusive input.
- A root completion receipt can establish the exchange boundary even without
  saved reply text, latency, a logical message ID or a model name on the reply.
  The usage receipt identifies the model.
- Missing cache counts still allow an exact input and output total.
- If an earlier receipt appears again during a different request, its identical
  event ID, original time and data keep it from counting twice or hiding the
  newer request's tokens. A similar-looking or changed receipt isn't a match.
- When a telemetry run ID is reused, WIRE can use each prompt's unique message
  and request identities instead, but only if every competing claim and run
  receipt has an exclusive request owner. The complete-root, tool-link, privacy
  and receipt-conflict checks still apply, and the shared run doesn't contribute
  extra receipts to either prompt.

Opaque model request and accounting IDs can contain `/`, `+` and `=`.
IDs longer than 512 characters, up to 4,096, must use one base64 alphabet
with padding only at the end; the producer documents no length bound.
WIRE compares bounded, privacy-screened values by an internal digest, without
putting the raw opaque ID in new retained model metadata or in reports.
A reply an older WIRE saved without its request ID, because it couldn't yet
read opaque IDs, matches the same reply read later with one when everything
else agrees; that isn't a conflict. Different request IDs still are.

#### The call before a prompt

A prompt's input is measured from the last main-chat model call before it.
WIRE keeps that call's input total and time with each count. A chat's first
prompt, read from the chat's start, has none, so its first call counts whole.
A count saved before WIRE kept the call, by an earlier version, takes it on a
later collection: from the app's token records for a count made from them,
otherwise from the chat's log, read from its start in bounded pages across
cycles. Only the read position and the last main-chat call's input and time
are kept between cycles, and the count itself never changes. Missing history
before the prompt leaves it without one.

#### What doesn't establish a total

- The [SDK's `initiator`](https://github.com/github/copilot-sdk/blob/03056de9b9f21203c14037536097c0e1a8774822/nodejs/src/generated/session-events.ts)
  may be `user` for a model request carrying a prompt, or `agent` for the next
  request after a tool result. Neither proves prompt authorship or request
  ownership.
- Nested activity, a competing owner or an incomplete window can't establish a
  whole-interaction total.
- Conflicting, partial or unsupported receipts don't establish a
  whole-interaction count.
- If two different retained prompts in one chat claim the same model receipt
  or request, neither total counts toward the day. Matching IDs in a different
  chat are independent.
- WIRE doesn't sum `session.usage_checkpoint`, reason from chat order alone,
  subscribe to live SDK events or start a backfill.

#### Where an exchange starts and ends

- A message the producer delivers as `steering` carries the same run ID into
  the running interaction. Its model calls count with that root prompt; it isn't
  a rival prompt. A Work IQ call made after it also belongs to the root's
  request, even when the reply names the steering message, and the request
  shows the steering message as a following message. Requests
  saved earlier under a steering message keep that prompt, and later calls in
  the same exchange stay with them.
- When both the prompt and a reply record a run ID, the run decides ownership.
  Copilot can repeat the first prompt's `originatingMessageId` on replies to
  later prompts. A Work IQ call follows the same rule: it belongs to the prompt
  that owns its reply's run, and an unclear run owner leaves it unlinked.
  A later reply with its own verified run and model request doesn't withdraw
  the earlier prompt's saved count just because it repeats that message ID.
- An exchange that stopped before a final answer still spent every model call
  it recorded. Once the next independent prompt begins or Copilot ends the
  session, those calls are its total and the reader says it stopped early.
  A reply to it after that point conflicts.
- If Copilot recorded the final reply but not its turn end, a later independent
  prompt or session shutdown can still bound the exchange. Its own receipts
  count once, on the first matching call date, not the date the exchange closed.
  An observer, checkpoint or nested tool shutdown does not end the user's exchange.
- The assistant message Copilot writes after a background notification has no
  turn, model request, run or originating message. It isn't a rival reply when
  it sits in a metered round, or between rounds with only its own tool
  completion before a round this exchange meters.
- Only a skipped, oversized or withheld entry between the prompt and the next
  prompt blocks a total. An unread prefix, pasted image or withheld entry
  elsewhere in the chat doesn't. Neither does an oversized line the reader
  verifies as a tool completion or tool hook from the main agent. A Work IQ
  call can fail after the model used tokens: a large error response doesn't
  hide the model's separate receipts or provide a missing failure reason.
  When WIRE verifies a large successful result against its original tool
  start, it keeps the tool's own token count separately if the result records one.
  If a later copy of that completion contradicts the charge for the same
  operation, WIRE withdraws the tool count without changing the model total or
  the recorded success.
  The gap keeps its place and is marked. Withheld prompt text keeps its run and message
  identity, so it can still contest ownership.
- A gap is missing evidence. It never clears a total that was already verified.
  A later token record explicitly naming a different chat for the same counted
  model request is a conflict, not a gap: WIRE withdraws the disputed total.
  The same applies if a counted receipt's own time, request or amounts change.
  A later receipt for the same model request with matching counts, model and
  run doesn't move the first charge to the later delivery time. If the amounts
  disagree, WIRE keeps the disagreement through restart. Unrelated chat
  activity cannot turn the disputed receipt into a replacement charge.

<a id="older-journals-without-receipts"></a>

#### The Copilot app's usage index

Older Copilot journals have no per-call receipts. The Copilot app also keeps
its own per-call accounting in `session-store.db` beside the approved chat
database (`turns` and `assistant_usage_events`). Source approval doesn't
cover it. **Token records** under the GitHub Copilot app in **Settings > Sources** shows the exact
resolved file and records a separate approval (`usageRecords`). The switch starts on
for a source that isn't approved yet, so first approval lists it under **What
approving allows**; nothing is read until that confirmation. Existing approvals
keep their saved setting, including an explicit Off. A source approved before
this choice existed has none (`usageRecordsReview`): Settings shows **Off until
you approve** without the switch, reads nothing, and offers **Approve token
records** or **Keep off** below the named file. Either is a single
confirmation that records the choice. Saving the schedule or switching paths
doesn't answer it. The approval names
that file and the Copilot account the
app reports. If WIRE can't identify that account at first approval, it connects
the source with token records off and says so. A later request to turn them on
is refused until the account can be identified; the refusal says to turn the
switch off to continue without them. Reading the file uses no tokens and costs
nothing. Only turning the
switch on or off changes the approval; saving other preferences keeps it as
granted. Changing an approved source's path turns the switch off; if the account or file
later differs, including between a read and its commit, WIRE stops reading it and
Settings asks for a new approval.
With it on, when the journal can't establish a total, WIRE reads that index
read-only for the same approved chat.

- WIRE reads the turn's prompt text only to match it (never retained) and each
  call's model, token counts, sub-agent marker and time.
- A missing file means no records. A file WIRE can't access or open, whose
  tables don't match, or whose chat exceeds 5,000 turns, 50,000 calls or 16 MiB
  of prompt text is a failed read: the reader says so and an existing total
  stays. A chat is never read in part.
- Approval applies when collection next reads a chat. Chats WIRE already read
  in full aren't recounted until they change, unless you
  [count them explicitly](#count-tokens-in-chats-already-read).
  An interaction in such a chat that has no total and no recorded reason says
  WIRE hasn't counted it since reading the chat. Reading the chat again
  replaces that reason.
- Turning it off stops every read of the file. Totals already counted stay
  until the journal extends that exchange.
- A stored indexed total is retired when the app changes that turn's calls,
  including a corrected amount, model, time or turn on the same row.
  If the turn now names a different prompt, its charges no longer count
  for the original interaction, even when the amounts haven't changed.
  A total keeps the app turn it was counted from, so rows the app later files
  under another turn with the same prompt text withdraw it; WIRE never moves
  them to the other prompt. A withdrawn total keeps those turns, so later
  collection, a restart or **Count tokens in chats already read** can't give
  the rows to the other prompt either. Totals saved before WIRE kept the turn
  are compared as before.
- If an exchange stopped without an answer, starting another chat turn can
  establish its end. WIRE keeps its verified tokens after restart even when
  Copilot has already added the newer turn to its records.

- A prompt's indexed turn counts only when the exact prompt text and occurrence
  match. Sending the same words into a running request isn't a second indexed
  turn when the journal identifies it as a continuation of that request.
- Each of the journal's main-agent model rounds for that exchange must hold at
  least one indexed call, and every indexed call must fall inside one of those
  rounds. If the journal identifies two different model requests in one round,
  a single accounting row can't stand in for both. Repeated replies from the
  same request count only once toward that check.
- Checkpoint and observer entries don't open or close model rounds. A recorded
  total isn't withdrawn just because an observer announces another turn.
- A partial last journal entry can hide another model request. Collection
  waits for that entry to finish before adding a new total from the accounting
  file. The incomplete entry alone doesn't remove a previously verified count.
- The exchange ends at the journal prompt that owns the next indexed turn, so
  steering stays with its root. Indexed sub-agent calls are included and
  disclosed in the reader. A matching turn number can't assign a model call
  to a prompt that was recorded later than the charge.
- Journal receipts always take precedence. The index isn't copied, and no
  prompt text is retained from it. WSL collection doesn't read a Windows-owned
  index.

These optional fields use the existing evidence snapshot; no store conversion
is needed.

#### Check one chat log

For a **single blank interaction**, its **Token usage** reader has a different
action: **Check this chat log**. It rereads only the named, currently approved
Copilot chat, with collection active and within the approved window. It does
not require **Token records** to be on. If the log can't establish the total
for a GitHub Copilot app prompt and **Token records** is approved for the current
account, it reads only that chat's rows from the per-call accounting file and
applies the same qualification as ordinary collection; otherwise it never opens
that file. Checking shows a proposed model total and its calls without saving.
A chat log WIRE read to its end that is larger than 64 MiB is refused as too
large without being opened. The log is also left unopened when WIRE hasn't
finished reading it, when only an unfinished last entry remains or when WIRE has
no usable saved reading of the chat; the check names which applies.

**Save count** rereads and verifies the same source, prompt, Work IQ calls and
model receipts. It fills only the still-missing count. A change to the account,
source, dates, saved activity or receipts prevents saving. A partial, ambiguous
or unavailable chat gives no total. For a larger log, **Read next part** continues
the check. If another message arrives during the check, close it, **Refresh**
in Analyze and start a fresh check for the original interaction.
During Save, WIRE asks before reading each additional part and saves
only after it verifies the complete count. Each step reads at most 32 MiB
including read guards. The whole log must fit the 64 MiB history window and
the check is limited to 20,000 original events, 32 Work IQ calls and 512 model
receipts. All steps share the original two-minute deadline.
If the log contains an identical copy of a model charge, WIRE counts it once.
A repeated, byte-identical model reply inside the same exchange doesn't add
another model call. A reply delivered outside that exchange still has to pass
the ownership and timing checks.
A changed entry with the same event ID prevents saving.
Selecting a recent call doesn't extend the approved collection window. If its
prompt falls outside that window, WIRE explains why it didn't open the chat log.
If another panel changes that window while the count is under review, the
old Save offer closes. Checking against the new window is a separate choice.
Ordinary collection also leaves a missing total blank when its prompt is
outside the new window. Shortening the window doesn't remove existing totals.
A large pasted image doesn't hide the count when WIRE can verify that the
entry is just an image from this chat. WIRE doesn't save the image.
A large result from another tool does not hide model receipts if WIRE can
verify that entire entry is a main-agent tool completion. Its body and its
own service charge are not part of the model total. If that other tool failed,
WIRE can still check the model count without reconstructing the tool's error.
An unidentified entry still blocks Save of a count from the log's own token
records, and the check says a large entry couldn't be identified. A count from
Copilot's approved token records, like one from ordinary collection, keeps such
an entry as a gap instead.
If several large results arrive together, each must match its own saved
successful call in this interaction. Saving the model count leaves each tool's
outcome and charge unchanged. A model request shared by two calls counts once.
If the log includes a fuller breakdown of the same tool charge, it must confirm
the saved total and every saved input or output count. The check doesn't add
the extra detail to the saved call.
If Copilot logged hooks between the start and the result, WIRE verifies the
complete chain against that chat, tool and arguments. When a large result and
its start fall in different reads, WIRE can reread up to 4 MiB ending at the
result. This uses the same step budget; **Read next part** may still be needed.
A conflicting hook elsewhere in the log blocks Save. Hook payloads aren't
saved or counted.
If WIRE has no saved result for a Work IQ call, the outcome stays **unknown**.
A closed exchange can still have a count if its model receipts identify that
call's start. A large error entry can be checked for that link without saving
its body or supplying a missing tool charge.
It won't rewrite a collector checkpoint: if the saved history cannot reproduce
the count or distinguish later activity from this exchange, it offers no save.
If identical saved copies point to the same original, a chat-log Save fills
only the opened copy. Disagreeing copies cannot confirm one another.
If only the token receipts are missing from saved history, the same next
independent prompt in both records can mark the end. Later prompts in the chat
don't need a delivery label of their own.
For the last request, a matching session shutdown or completion receipt can
establish that boundary. Without either, the log and saved history must both
link the same final answer to the prompt, its model request and the turn-end
event. A turn end alone isn't enough. A model charge can arrive after the
close if it matches in both places and identifies a request made before the close.
If saved history identifies another model request, its charge must also be
present in the log. Different request IDs for the same reply, or token records
that disagree, prevent Save even if the closing events agree. A missing request
ID in older saved history isn't a contradiction. If a saved reply names a
different model than its token record, WIRE leaves the count unavailable.
Resumed work without a separate prompt withdraws that count.
An edit in a different Copilot chat does not, by itself, cancel this check.
WIRE rechecks the selected chat and account before accepting the newer app state.
After a lost response, **Check saved count** checks the original result, without
counting again. If you close the dialog before it answers, the receipt stays
available. Its late answer won't appear on another interaction.
**Check earlier save** checks an outstanding receipt that can't be matched to
the open interaction. It never reads this chat or starts a new save.
If WIRE can't read the receipt in this tab, **Check count receipt** retries
that receipt after browser storage is available. It won't start a fresh check
or overwrite an unreadable receipt.

While collection is paused, the interaction stays readable but a new chat-log
check isn't available. When collection resumes, you can choose **Check this
chat log** in the same open interaction. Resuming doesn't start that check.

#### Count tokens in chats already read

**Settings > Sources > Count tokens in chats already read** is a separate,
never automatic operation. It's offered only while token records are approved
for the current file and account, the source is approved and collection isn't
paused or signed out. Turning records off, a changed approval, Pause or sign-out
hides it and retires an open check.

1. **Check chats** writes nothing. It considers approved local chats in the
   approved window whose retained interactions have tool calls and no total;
   a total already on a record is never touched. Identical saved copies of one
   prompt and its calls count as one interaction. If one copy already has a
   total, Settings doesn't offer to count it again. If distinct prompts claim
   the same charge, Settings explains the conflict without replacing either
   saved reading. For each chat (up to 128, 32 MiB
   of reading, the last 64 MiB per file and 20,000 saved records) it rereads the
   original journal, rechecks the approval, reads only that chat's index rows and
   applies the same qualification as ordinary collection. A chat larger than the
   reading still left is refused as too large without being read, so the
   remaining chats are still checked. It shows how many
   interactions in how many chats can be counted, their tokens, and how many
   can't, by reason. If the chat log itself has model token records, Settings
   points to **Check this chat log** under **Tokens** in that interaction's
   reader. That is a
   separate review, even when the accounting file is missing.
   If the log ends partway through an entry, WIRE skips that chat instead of
   offering a total based on the earlier entries.
2. Confirming within two minutes rereads the same chats and refuses, with
   **Nothing was saved**, if the stored activity, configuration, approval,
   account, journal stamps, row digests or previewed totals changed. Records
   written to other chats in Copilot's file don't refuse by themselves. The
   single writer then adds only `usageCalls` (the ordinary indexed shape) and
   clears `usageGap` on exactly the previewed interactions, with one receipt
   (operation, counted interactions and chats, refused count, tokens). Collector
   checkpoints aren't rewritten; ordinary collection keeps these totals by the
   existing rules.
3. A lost response offers **Check result**, also after reload. It reads the
   original receipt and never confirms again.

When a response explicitly identifies a retained Work IQ run, its request-only
receipt can survive a collection restart before the final boundary arrives.
Sending a follow-up into the same running request doesn't discard that receipt
when another prompt starts. A separately saved prompt remains a separate owner.
WIRE still shows no total until it verifies the complete exchange.

#### Chats read before counting improved

Ordinary collection doesn't reread a chat that hasn't changed. When a WIRE
release can count interactions it previously left without a total, it rereads
each unchanged chat that still has one in the approved window from byte 0,
once, under the same source approval and read limits. Only a chat log that WIRE
last read completely from its start, with nothing dropped and no invalid
entries, qualifies, whatever its size; a log read only from its end keeps its
missing totals rather than being credited from part of its history. (Version 1
of this reread also skipped logs over 64 MiB, so interactions in such chats
showed **WIRE hasn't counted tokens** indefinitely.) The reread continues in 4 MiB parts, also after a restart. During it, an
interaction that had no total gets none: its count is decided only from the
part that reaches the end of the unchanged log, using the token records kept in
the chat's collector checkpoint, which deletion redacts like any other read
entry. The pending marker in the collector index names no interaction, receipt
or request, so deleting the interaction mid-reread removes everything read for
it when the deletion commits. A contradicting charge withholds the count as
conflicting. Until the end, Analyze, reports and exports show no total. It uses
only the chat log's own token records, not the Token records file. While the log
is unchanged, it never changes a total an interaction already has unless a
recorded charge contradicts it. If new entries arrive, the reread is abandoned
and the ordinary rules apply; the chat can be reread once it is idle again. A
chat
read once under the current rules says **WIRE hasn't counted tokens for this
interaction since it read this chat** until it changes or counting improves
again. Developers bump `USAGE_QUALIFICATION_VERSION` in
`lib/usage-receipts.mjs` with such a change.

A saved interaction WIRE never counted and gave no reason for, prompted before
the approved window, is counted by the same reread, once per chat
(`SAVED_USAGE_QUALIFICATION_VERSION`). Only an interaction WIRE already saved
can take a total, so nothing else from those dates is added, and while that
reread runs the chat's checkpoint keeps the token records from before the
window so a reread in several parts can't undercount. When the chat is reread
only for such interactions, nothing else about it changes: an interaction it
can count gets its total and Input, and one it can't gets the reason the read
found, such as a history gap. Its model, timing, calls and senders keep what
was saved.

#### Model display names

WIRE reads screen labels from every model list the approved app database
keeps, so a name doesn't depend on which workspace is open:

- each signed-in account's list in `copilot-available-models-v2`, the selected
  account's first, then that key's root list (first when it's the selected
  account's only list);
- `copilot-cloud-available-models-v2`;
- the older `copilot-available-models`, which still names retired models.

A model takes the first name found. A list over 256 entries, or one that names
an ID two ways, gives no names. If WIRE can't tell which account is selected,
it still reads every list, without putting one first. Only exact ID/name
pairs for models already in the current evidence reach the screen. Missing,
conflicting or unavailable labels leave the recorded ID intact. A newly
prepared report freezes the same names in its token tables and Compare's
Response models; a token table shows an unnamed ID only if it's on WIRE's
public model list, otherwise "Other model". A catalog refresh does not rewrite
receipts, saved evidence or exported reports.

#### Returned text size

A matched Work IQ completion may keep its returned text byte count (roughly four
UTF-8 bytes per token), not its body. The same qualification applies when the
recorder reads an earlier portion of a journal. Structured entries alone do
not establish a text byte count.

When there's no message-level prompt link, an explicitly owned model request in
the verified run can link its tool ID to one exact start. WIRE can then include
that call's returned text size without changing prompt authorship. Older
receipts without that link aren't rewritten.

The separate offline `maintain-returned-text.mjs` policy can fill three missing
sizes for two successful retrieves and one successful fetch in one explicitly
linked, four-call interaction. It never measures the fourth, failed ask. The
sealed review pins the signed-in account and chat mapping, source events, exact
byte counts, and both sides of each change in the saved call and its checkpoint.
It refuses an incomplete source, an existing size, or changed inputs. No body,
token count, result entry, diagnostic or saved report is rewritten.

Prepare does not apply the review. Apply requires the reviewed seal and a stopped
instance. If interrupted after the write fence, normal collection refuses to
start; only a separate `resume` of the same verified journal can reconcile the
known file states. An uncertain dispatch stays stopped. Success restores the
original collector index. Installing this code does not run the policy or
authorize a correction.

#### Tool operation tokens

For a separately metered tool, the [Copilot completion contract](https://github.com/github/copilot-sdk/blob/03056de9b9f21203c14037536097c0e1a8774822/nodejs/src/generated/session-events.ts#L10775-L10781)
can supply `tool.execution_complete.data.toolUsage`, even on failure.

- Ordinary collection keeps token counts only for a uniquely matched Work IQ
  invocation, including when WIRE reads the start and completion from an
  earlier portion of the chat on separate passes.
- When **Missing calls and results** finds a missing call, confirming it also keeps
  that call's own verified tool count. It doesn't recount the interaction or
  add the tool's charge to the model's total.
- Tool operation and accounting IDs use the same bounded, privacy-screened
  alphabet as model request IDs, including `/`, `+` and `=`. Only the tool
  operation ID's digest is kept for conflict detection. No quota, charge,
  provider detail or extra result text is retained.
- Input or output can be missing independently.
- These counts don't enter conversation model totals.

Call details can also show the model receipt that names the exact tool start.
The model request must not be later than the tool start, and when both record
a turn ID, the IDs must agree.
It is a separate reading, already included in the interaction total. When one
model request starts several Work IQ calls, they share the receipt; WIRE does
not divide it among them. Identical saved copies of the same prompt, calls and
receipts keep that link without adding another charge. Without a verified link,
Call details omits this reading.

#### Sources for the mapping

The journal mapping follows the
[public Copilot reader](https://github.com/markrussinovich/agent-session-insights/blob/d65c0119b31cea27743e4f4ec21be158977e06aa/sources.py)
and the [SDK per-call/aggregate distinction](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing).

The reference project's [redacted journal](https://github.com/markrussinovich/agent-session-insights/blob/d65c0119b31cea27743e4f4ec21be158977e06aa/examples/creation-session.jsonl)
has 120 distinct call receipts but only 21 assistant message call IDs. An
explicit interaction reference can bind more receipts; message count alone
isn't model-call count. A redacted example doesn't prove a particular installed
source has all the required fields.

| Fact | Preserve |
| --- | --- |
| Original prompt and timestamp | Never replace them with a conflicting later delivery or host-transformed instructions. New associations need unique explicit message/tool-request links and compatible ownership. |
| Automatic continuation | No new message is distinct from a missing/excluded prompt. Event kind does not establish author; unknown records do not default to User. |
| Tool diagnostic | Screened message/code/status/details stay with their original call or returned entry, separately from optional assistant replies. |
| Model and final-response timing | Require qualified source/message/response/turn links. Tool hints, deployment names and the current account cannot fill missing provenance. |

### Services, paths and diagnostics

Service classification uses recorded target paths, not the connector's display
name or prompt wording.

- User-profile relationships such as `/me/manager` and `/me/directReports` are
  People operations. A more specific downstream path can identify another
  service.
- A shared-link target, `/shares/{id}/driveItem`, and its `/content`
  (download) and `/children` (folder listing) navigations are Files
  operations. The sharing token is withheld; other paths under a shared item
  stay unrecognized.
- Correcting path recognition updates live views of retained calls without
  rereading history or changing outcomes. Saved report facts and files stay
  frozen.

#### Paths that name less than they seem

- An exact `/me/translateExchangeIds` or `/users/{id}/translateExchangeIds`
  target identifies an Exchange ID conversion request. It doesn't say whether
  the item is mail, an event or a contact.
- The public operation name survives normalization; user IDs, item IDs and
  query values don't become part of its path template.
- An older record that keeps only `/me/{id}` can't establish the operation.
- The generic `/businessapps/me` route identifies no particular business app.
  WIRE tells that recorded limit apart from a path it doesn't recognize.

Ask returns an answer and a conversation ID, not an app-by-app execution log.
Requested sources, attached files and citations don't establish which apps
Copilot used.

#### Paths on returned entries

A structured Work IQ batch can report a path on an individual result. When its
completion matches one recorded Work IQ start, WIRE keeps the normalized path
beside that result's status, without query values, bodies or literal
identifiers.

- A sibling's path is never substituted.
- An older result saved without that path doesn't gain one on reopen.
- A lone requested target can supply explicitly labeled request context, but
  not if another result reports a different path. A pathless sibling then keeps
  its status and no service assignment.

#### Diagnostics

Diagnostics exclude credentials, sensitive or payload-shaped text, stacks,
headers and inner identifiers.

- Text is bounded to 8 KiB.
- Envelope inspection may keep complete entries before malformed syntax, marked
  partial with an unknown supplied total.
- Missing diagnostics stay unavailable. The reader doesn't reconstruct them
  from other calls.

If a Work IQ error message is unreadable, a separately recorded status, code or
error detail on the same error can still explain the failure. WIRE screens
those fields separately and does not assign them to individual requested paths.

A Work IQ error envelope may supply only an HTTP status, with no error text.
WIRE keeps and shows that status without treating the envelope as unreadable or
inventing a cause. An older record's saved status stays readable without
rewriting its evidence. A reported 503 means Service unavailable; it doesn't
establish which downstream service failed or whether an operation took effect.

The decoder also recognizes:

- the `ask` failure envelope with a null response and separate
  `error`/`errorCode`;
- a complete `fetch` results batch with a session ID. Each returned error stays
  with its own entry and keeps Work IQ's request ID for the call; WIRE doesn't
  keep the batch's session ID;
- an error-only completion with a session ID and optional request ID. The
  screened error belongs to the failing tool, not to an inferred API request;
- an empty `fetch_blob` response carrying a nested error and status;
- a retrieval that stopped with `stoppedReason: "error"` and no hits. If the
  retrieval includes `error` and `errorCode`, WIRE keeps the screened reason
  and code. If it only records the stop, WIRE says the source supplied no reason.
  An error returned in a matched retrieval's structured or single-text result
  stays with that result, separate from the invocation error. Empty retrieval
  hits aren't returned API entries.

It keeps the screened diagnostic and Work IQ's request ID (only a UUID, the
reference Work IQ support asks for), not conversation IDs, recovery
instructions or encoded file contents. Work IQ can add correlation or
processing fields, such as a session ID, beside a recognized error, batch or
status. WIRE skips those other fields unread rather than discarding the
recognized error. An envelope with no recognized error field stays unsupported;
the decoder doesn't search arbitrary response bodies for error-like prose.

These rules apply when original events are collected. Reading an older cache
can't recover text an earlier collector already discarded. A separately
approved, source-bound repair must update the canonical record and any retained
checkpoint together; installing new code isn't that approval. Saved reports keep
their original facts and files.

### Guarded retained-error restoration

The retained-error maintenance policy is separate from ordinary collection and
needs its own reviewed, sealed user decision.

- It binds exact original start and completion regions, canonical calls, every
  retained alias, and both record and checkpoint preimages.
- A named older-retained-target exception doesn't change the collector's
  history window or authorize new calls.
- Restored returned entries are disclosed separately from unchanged tool-call
  counts and outcomes.

#### Checkpoint references

Where an inline diagnostic would exceed the existing 512 KiB context bound,
checkpoint schema 2 can reference the exact completed failed call in the
current canonical evidence snapshot. It stores no second diagnostic blob.

- Resolution checks the store, source namespace, completion identity and time,
  failed outcome and alias agreement. Missing or conflicting dependencies
  refuse.
- At most 32 references and 64 KiB of referenced error carriers can be
  projected from one checkpoint.
- Compact stored events stay separate from hydrated reading events, so
  hydration can't force unrelated context out of the saved cache.

#### Schema 4 fence

Only the explicitly applied maintenance operation installs collector-index
schema 4 and its compatible-reader fence. Ordinary startup and collection never
upgrade a schema-3 store to this format.

- Keep a compatible reader afterward. Older readers refuse schema 4 rather than
  discard its references.
- Source switching preserves the fence; references can't cross store or source
  namespaces.
- Deletion removes the cached event and its canonical dependency together.
  Saved reports stay independent.

#### Prepare and Apply

Prepare doesn't publish evidence or install the fence. Apply:

1. blocks ordinary collection with the operation's pending fence;
2. writes the sealed checkpoint and evidence postimages;
3. releases the pending fence only after the completion journal is durable.

An interruption resumes the same journal; it doesn't create another operation or
restore an old whole board. Once all sealed postimages are committed,
finalization needs no new original-history read. If release is interrupted, the
same operation must finish it before collection can restart. There's no generic
rollback command.

A version 2 plan can also name `requestIdTargets`: saved failures whose
diagnostic already matches the original in every fact except Work IQ's request
ID, the reference Work IQ's errors ask you to give support. The repair adds only
that ID (UUID only). Any other difference refuses the target, and counts must
not change.

With WIRE stopped, `scripts/plan-request-id-restoration.mjs` finds those
failures and writes the plan without changing the store:

```text
node scripts/plan-request-id-restoration.mjs --data-dir "<absolute store>" --work "<absolute empty folder outside the store and checkout>" --stopped-pid <stopped WIRE PID>
```

It prints what it skipped and why, and `planSha256`, `sourceIdentity` and the
file paths for Prepare and Apply. `"plan": null` means there's nothing left to
restore. Managed-connector calls are left out, as the policy keeps them
check-only.

`scripts/maintain-retained-errors.mjs` uses this policy through the existing
maintenance protocol. `inspectRetainedErrorRepair` is a read-only projection
check, not Prepare, approval or permission to apply it.

For managed calls, the read-only check can compare a sealed original completion
with a proposed diagnostic. The approved app must still map its exact start to
Work IQ, and the original start, envelope and retained aliases must agree on
the connector. A different completion or a changed mapping invalidates the
check. The result contains counts and hashes, not the original error text.
This comparison does not enable managed-call writes or discover original
records from an interaction.

Newly collected, unambiguously matched managed `fetch` failures can also carry
a private location for the original error: the source generation and byte
ranges and hashes of the startup, start and completion. These are not report
or Analyze fields. WIRE records them during its ordinary bounded source read;
it does not scan an older chat to reconstruct missing locations.

An explicit original diagnostic read for one retained completion requires an
active approved app source and the current evidence revision. It uses an
indexed lookup for that chat and start event and checks the sealed original
bytes. Without a local indexed mapping, it refuses rather than enumerating
other chats. It returns screened diagnostic facts with returned-entry positions,
not the original payload, and does not change saved evidence. Calls saved
without a location remain readable as before, but this operation cannot recover
their original reason.

### Prompt authorship

Every prompt has a sender: Human or Agent. A prompt whose sender WIRE can't
read is a WIRE defect, never a third sender. WIRE counts it, shows it as a WIRE
problem on its Analyze row, reader, Prompt authors widget and Trends, and never
defaults it to Human or Agent.

The sender comes from Copilot's own record, not the `user.message` role or the
wording. From version 24, when the layout checks below stop, Copilot's markers
decide. An agent, schedule, automation, skill or `system` source, the
agent-authored or continuation flag, or an agent reply that caused the message
(`causalDependencies`) makes an **Agent prompt**. A message with none of these
is a **Human prompt**. A host-added sender frame WIRE can't validate, a command
source, an agent-created chat's first message without its kickoff and an
unrecognized source value stay WIRE defects. Reading a message as a person's
because it has no agent marker never applies to a chat's first message when
anything says an agent may have created the chat: creator details on its
workspace, even partial or unreadable ones, or an exact kickoff in another
chat's `create_session` call. That message is an **Agent prompt** when a
readable creator session ID links the kickoff to this chat, and otherwise a
WIRE defect (`creator-kickoff-v1`).

- Host-added image references must match the event's attachment metadata. They
  don't supply an author themselves.
- While collection is on, WIRE rechecks every saved prompt whose sender an
  older rule couldn't read against its original Copilot record, whatever its
  age, within the usual bounded reads per chat, and saves what the current rule
  reads. This includes a follow-up copy whose message never started an
  interaction of its own, including one saved before WIRE kept follow-up
  senders. Only copies with the same event, time and text as the checked
  original take the result. A sender already read as Human or Agent isn't
  reopened. A prompt whose original is no longer available stays a defect.
  With **Include archived chats** on, archived chats are rechecked like
  active ones. A deleted chat can't be read again, so its row and reader say
  its sender can't be rechecked. A chat WIRE no longer collects (Copilot no
  longer links it to a workspace, or it no longer runs on this computer)
  isn't read either; the row and reader say so and why, instead of promising
  a recheck.
- An HTTP request from WIRE's own network check in Settings runs only after a
  person confirms it, and no Copilot prompt started it. Its interaction is a
  **Human prompt** (`wire-settings-action`), including a copy saved before WIRE
  kept a sender for it. Saved reports record it as a user source.
- Before WIRE read Copilot's chat history, an early version saved some calls as
  hand-built legacy snapshots, labeled `human-authored` or
  `coordinator-message`, with no link to a Copilot message or call. No source
  record names their sender, so they stay a WIRE defect and are never given
  one. The row and reader say that an early version of WIRE saved the copy
  without that link. When exactly one interaction WIRE collected from the same
  chat has a call with the same tool and request for each of the copy's calls,
  they also say WIRE later collected those calls separately. The copy stays its
  own interaction; calls without IDs were already left out of call counts.
- Literal image-reference examples in the original prompt, or a supported canvas
  attachment, stay content, not host provenance.

#### Messages sent without typed text

When a person sends a Copilot app message without typing, for example a pasted
image, the app saves its original as only the context it appended after the
empty text: a blank line, then whole `canvas-context`, `system_notification` or
`system_reminder` frames, and nothing else. Each `canvas-context` line names a
canvas (`- name="…"`). WIRE keeps that original unchanged in the store, so
identity, sender and recheck checks are unaffected, and reads the typed text as
empty everywhere it presents the person's words: the Analyze row, the reader, Copy,
Prompt size (**No typed text**), Search and newly prepared reports. The row
and reader say **Sent without typed text** and name what the app added; the
reader keeps the frames under **Added by the Copilot app**, collapsed and
opaque. Any other text, or a frame WIRE doesn't recognize, stays the person's
prompt. This is a read-time derivation, so prompts saved before it are shown
the same way without a repair or recollection. The sender check is unchanged:
these messages keep the sender Copilot recorded. Saved reports keep their
frozen text; a report prepared now records the prompt as empty with that note,
and its frozen size reads **0 characters (empty message)**.

#### Sender versus requester

The sender of a saved message is separate from the link between a call and its
initiating request.

- Within existing checkpoint limits, WIRE keeps the assistant's outstanding
  tool-request identifiers beyond the recent-event window, so a later start can
  still match the original message and turn. This keeps no extra reply text.
- A uniquely linked Work IQ call keeps its prompt and assistant-request event
  references. A group-level link from an older record isn't evidence for each
  call in it.
- A Work IQ call a sub-agent made stays with the prompt whose request spawned
  that sub-agent. The [session event schema](https://github.com/microsoft/copilot-sdk/blob/2dfe56f7a205e0a4f13b6c02fc36afeb035650eb/nodejs/src/generated/session-events.ts)
  marks the call with the sub-agent's `agentId`; the sub-agent's own
  `assistant.turn_start` with that `agentId` and the call's `turnId` names
  the spawning task call (`parentToolCallId`); and exactly one main-agent
  reply requested that task call and names the original message. Nested
  sub-agents repeat the step. Any reply that requested the call itself must
  be the same sub-agent turn. The call gets no direct prompt link, because
  the main-agent reply requested the task, not the call. Instead it keeps its
  own `delegation` fact: the prompt, the task call that spawned its sub-agent
  and, when exactly one is recorded, the sub-agent reply that requested it.
  A later read can't erase that fact or add it to a call linked another way,
  and it never carries the main agent's model charge. If a later read records
  evidence that contradicts the chain, such as a second reply requesting the
  same task call or a requesting reply from another turn, the call's fact
  becomes `conflict` and no later read restores it. Interaction details
  describes each call from its own fact, so calls added later keep accurate
  wording. Older readers that don't know the fact say only what the direct
  links show. With no recorded spawn the call keeps its earlier handling;
  disagreeing or competing records leave the original unresolved. Order,
  timing and shared runs aren't used.
  Calls saved before this was supported move automatically: while collection
  is on, WIRE reads that chat's original history from its start in bounded
  pages across cycles, with no collection window and no limit on the chat's
  size. Between cycles it keeps only the link IDs and its place in the file,
  never prompt, reply or argument text. Deleting activity, an ineligible
  source or a chat with nothing left to move removes that paused read. A prompt
  that has no saved interaction yet gets its text by rereading only its own
  page when the move is applied. It then moves each such call, with its saved
  facts unchanged,
  to the interaction its own recorded link names. That link is the sub-agent
  chain or the single requesting reply in the call's turn. The same applies to a
  call an older WIRE saved under skill instructions it treated as the prompt.
  A group left empty is removed, saved reports keep their bytes, and a call
  with no recorded link stays where it is. Saved groups that already name the
  same prompt, which an older collection could leave as separate rows for one
  interaction, fold into one row when every folded call carries a recorded
  link to that prompt. **Missing calls and results** still adds
  only missing calls.
- Each new call also keeps `agentMarkerEvidence`: whether Copilot recorded the
  sub-agent `agentId` on its start (`recorded`), recorded none
  (`source-field-absent`) or recorded a value WIRE can't read (`invalid`). The
  ID itself isn't kept. This answers only who ran the call. It doesn't choose a
  prompt, author or model charge, so a marked call whose spawn chain wasn't
  recorded stays without an original, and Interaction details says the sub-agent's
  starting request wasn't in the recorded history. An unreadable marker never
  reads as the main agent's call. Copies of one start that disagree become
  `conflict`, which also withdraws that call's link and delegation; no later
  read restores either. A call saved before the marker was kept has no value,
  a later read doesn't add one, and Interaction details says the record can't tell.
- Reading old records doesn't reopen history or assign a requester from a skill
  or system message.
- Two distinct retained starts for the same invocation can't prove a direct
  link. New collection marks that conflict before trimming the checkpoint, so
  keeping only one start doesn't erase the conflict after restart.

If an original assistant request arrives after its tool call was saved as
complete, WIRE can add a missing direct link to the same prompt without changing
the sender, call or result. The prompt identity, text and time and all existing
call facts must match. A request replayed from a checkpoint doesn't repair
history.

If copies of a single message name conflicting senders, WIRE can't read the
sender and counts the prompt as a defect, even when the timestamp and original
text agree.

#### Host framing that isn't sender evidence

Several host additions are neutral framing. WIRE recognizes each only at its
supported position, and the usual source, timestamp, sender, attachment and
agent-created kickoff checks still decide the author:

- The direct-message source reference: the supported UUID/revision envelope and
  fixed footer, only at the exact outer boundary after the original text. Typed
  imitations, altered or duplicate references and unsupported layouts don't
  establish a human author.
- The `[[PLAN]] ` prefix: runtime mode framing, recognized only after the
  qualified timestamp and outside the exact displayed message. The historical
  plan-mode notice and app branch context are also neutral; their prose can't
  establish a sender.
- Steering delivery without a timestamp: the supported steering path can omit
  the timestamp wrapper around a cross-session sender envelope. WIRE accepts only
  that complete, isolated sender frame with a valid logical message ID and
  recorded steering delivery, and still validates the sender fields and source
  contradictions. Timestamp-free direct input, extra context and other delivery
  paths don't gain a guessed human author.
- Trailing whitespace: the runtime can remove trailing spaces and line
  endings from model input while keeping them in the timeline. WIRE recognizes
  that exact trailing transform without changing retained text or normalizing
  leading or internal text.
- Attachment descriptors: the app's display and model projections can
  differ for an attachment. For one explicit file with a unique displayed label,
  WIRE checks the whole path-bearing model descriptor against that recorded
  label and path. Missing or ambiguous metadata and any other body difference
  stay unqualified. This isn't fuzzy matching or general Markdown removal;
  original timeline text stays intact, file contents are never opened and
  attachment paths aren't added to retention.

#### Unverified reason codes

New author qualification can keep a closed `issue` code with the existing
actor/basis pair. None of these codes proves malformed source data or supplies
an author, and raw host context stays excluded.

| Code | Meaning |
| --- | --- |
| `body-boundary-v1` | The original prompt did not match a supported transformed-message boundary. |
| `host-wrapper-v1` | The host-added prefix was not recognized. |
| `source-value-v1` | An unsupported source value. WIRE saves neither the value nor the host text. |
| `workspace-origin-v1` | Workspace details without verified origin. |
| `canvas-layout-v1` | Canvas context whose end, boundaries or following host text WIRE doesn't recognize, including an image notice without the direct-message reference. |
| `host-context-bound-v1` | More host-added context than WIRE checks for sender details (over 65,536 characters). From version 21, frames read whole after the original don't count toward the bound once the app's direct-message reference or a verified cross-chat sender frame is present; the host context before the original still does. From version 23, neither does a canvas read whole immediately after the original. |
| `sender-fields-v1` | Diagnostic: a `user` source sits beside the agent-authored or continuation flag. The screen says WIRE can't tell who sent the prompt. |
| `origin-referent-v1` | Diagnostic: host-added sender details sit beside another sender claim, and no contract says which describes this prompt. The screen says WIRE can't tell who sent the prompt. |
| `command-source-v1` | A Copilot command created the prompt; the record doesn't say whether a person or an agent ran it. |
| `host-suffix-v1` | A frame after the original, beside the direct-message reference, that isn't a known neutral host frame. |
| `delivery-layout-v1` | Copilot delivered the message itself (`system` source) and WIRE couldn't check what the model received for a sender, for example because the timeline shows a label instead of that text. The basis stays `system-source`, so grouping is unchanged. |
| `creator-kickoff-v1` | Something says an agent may have created the chat, but no readable creator session ID links its first message to that agent's `create_session` kickoff. A WIRE defect, never a Human prompt by default. |

A layout rejection can't be turned into a claim of contradictory sender records.
Separate qualified origin evidence can establish an author without making the
model-text layout supported. Canonical evidence owners resolve origin
disagreements before author filtering; duplicate-only legacy copies don't
override the current owner.

#### Classifier versions

Each version covers newly consumed originals. From version 24, the automatic
recheck also reads the original of every saved prompt an older version couldn't
read. A sender already read as Human or Agent isn't reopened or relabeled;
correcting one needs a separately approved, source-qualified repair. Rows
before version 24 keep the label of their time: **Sender unclear** is now a
WIRE problem message, not a sender.

| Version | Adds |
| --- | --- |
| 9 | The direct-message source reference as neutral framing. |
| 10 | An autopilot-mode transition notice when the recorded mode is autopilot, without a plan marker or mixed mode blocks. This keeps a supported sender envelope visible to the same author checks. Autopilot mode alone never means an agent authored the prompt or that an automatic continuation occurred. |
| 11 | Checks the direct-message reference and a following image notice separately. |
| 12 | A canvas attachment immediately before that reference. The canvas contents stay opaque, including quoted sender or attachment markers. With a matching timestamp, message ID, delivery and original text, the reference can accompany the app's ordered workspace sections outside plan mode. Workspace text alone doesn't establish a sender, and a cross-chat sender, automatic continuation or agent-created first message still goes through its own origin checks. |
| 13 | Reads the Copilot journal's `user.message.data.agentAuthored: true` as an explicit Agent origin, including a kickoff with no separate sender envelope. A false or absent flag doesn't identify a Human. An explicit user or system source that contradicts the flag stays unverified. `shell` is a supported execution mode, not a sender. |
| 14 | An older idle original with no logical send ID. It needs a valid journal event ID, the matching timestamp and exact original display boundary, plus either the validated app direct-input reference or an explicit host-added cross-chat sender. An ID, plain timestamped text or a marker typed in the prompt isn't enough, and WIRE doesn't invent a logical message ID or attach a tool call to a message by order. |
| 15 | A system-delivered message carrying the [SDK's per-message continuation flag](https://github.com/microsoft/copilot-sdk/blob/2dfe56f7a205e0a4f13b6c02fc36afeb035650eb/nodejs/src/generated/session-events.ts#L7321-L7323) becomes **Agent prompt (automatic continuation)** when there's no competing sender evidence or unresolved kickoff guard. See [reader compatibility](#prompt-origin-reader-compatibility). |
| 16 | A `system` source records that Copilot delivered the message, not who wrote it. A system-delivered message with a valid host-added cross-chat sender frame becomes **Agent prompt**, as the same frame does without a source. An agent-authored flag or continuation flag still competes with that frame and keeps the sender unclear. Without a frame, the row and reader say **Copilot delivered this without saying whether a person or an agent wrote it.** |
| 17 | Saves `canvas-layout-v1` or `host-context-bound-v1` with an unsupported layout, so the row and reader say which layout stopped the sender check. The sender stays unclear; nothing new is accepted as Human or Agent. Reports and interaction facts keep the established `unsupported-source` without these codes, so existing saved-report readers open them unchanged. |
| 18 | Known neutral host frames appended after the original (`system_notification`, `system_reminder`, `canvas-context`, and the validated image notice) no longer hide positive origin evidence. With the app's validated direct-message reference, or a verified cross-chat sender frame before the original, WIRE reads whole frames from the end in any order and keeps their contents opaque. Beside the reference, a sender-bearing frame (cross-chat, forwarded, coordinator or peer sender guidance) makes the origin conflicting, and any other frame or a second reference keeps the sender unclear with `host-suffix-v1`. Without that evidence, only the exact earlier layouts qualify. Steering input with no timestamp qualifies only with the validated reference. This covers the Copilot app layout that places a notice between the prompt or canvas and the reference. |
| 19 | Reads Copilot's documented send provenance tags ([`SessionSendParams.source`](https://github.com/microsoft/copilot-sdk/blob/2dfe56f7a205e0a4f13b6c02fc36afeb035650eb/java/sdk/src/generated/java/com/microsoft/copilot/generated/rpc/SessionSendParams.java)). `schedule-<id>` and `automation-<id>` turns are sent automatically, not by a person at the time, and become **Agent prompt**; saved reports record them as another agent's prompt. `command-<id>` names a command without saying who ran it and keeps the sender unclear with `command-source-v1`. A `system` source names only the delivery, so Copilot's agent-authored mark on a system-delivered message identifies an **Agent prompt** instead of conflicting. A hidden skill injection (`skill-<name>`) is host context inside the current request: it no longer becomes the prompt for the calls that follow it, and compact checkpoints keep a closed mark so rescans agree. Interactions already saved under an injection keep their identity. |
| 20 | Separates a proven mismatch from an unverified referent. A `user` source beside the agent-authored or continuation flag saves the diagnostic `sender-fields-v1`; these fields describe dispatch and writing, so WIRE doesn't call them a contradiction. A host-added sender frame beside another sender claim (for example a direct-message reference with a relay or peer guidance frame) saves `origin-referent-v1`, because no documented producer contract binds either frame to this message rather than to quoted or forwarded words. The screen gives the same sentence for both and for other unreconciled evidence: WIRE can't tell from this record whether a person or an agent sent the prompt. All three keep the saved-report reading unchanged. A reply naming hidden skill context names no original: WIRE uses the run's single qualified prompt only when the reply and the injection record that same run, otherwise the original stays unresolved. Saved anchors keep their identity. |
| 20 (grouping) | A message Copilot delivers itself without a named sender continues an earlier qualified prompt's request only when that request's single completion receipt ends after the delivery and after every reply naming it and every call those replies requested or that follows it before the next prompt. Work IQ and Graph evidence use the same decision. It must also share the prompt's interaction ID with no other prompt between. The delivery then appears as a follow-up whose author is unrecorded, and calls whose replies name it stay with the request's initiating prompt. A shared interaction ID alone isn't proof: Copilot can reuse it after a request completes, and older versions recorded no receipt. Then the delivery stays its own interaction marked Sender unclear. Saved interactions keep their identity: neither origin review nor recollection regroups an interaction already saved under the delivery. |
| 21 | A large open canvas no longer hides a supported sender. Version 18 reads known frames after the original whole and keeps their contents opaque, but the 65,536-character bound still counted them, so a Copilot app message with the validated direct-message reference and a large canvas stayed **Sender unclear** (`host-context-bound-v1`). Now only the host context before the original is bounded on that path: the reference still makes it a **Human prompt** and a verified cross-chat sender frame still makes it an **Agent prompt**. Without that evidence, a large canvas keeps `host-context-bound-v1`, and system delivery, unrecognized frames and conflicting sender claims are unchanged. |
| 22 | A system-delivered message whose model text WIRE couldn't check now keeps that reason as `delivery-layout-v1` rather than reading as if Copilot recorded no sender. Earlier versions saved only `system-source`, so the card said **Copilot delivered this without saying whether a person or an agent wrote it.** The author stays unclear and the delivery still joins an open request under the version 20 grouping rule. Saved reports keep the established `system-source` without the code. |
| 23 | A canvas's size no longer decides the sender. When the canvas immediately follows the original and WIRE reads it whole with opaque contents, it doesn't count toward the 65,536-character bound, with or without the direct-message reference. Before, the same timestamped message was a **Human prompt** with a small canvas and **Sender unclear** (`host-context-bound-v1`) with a large one. Host context before the original stays bounded, and canvas layouts WIRE doesn't recognize keep `canvas-layout-v1`. |
| 24 | Every prompt is Human or Agent. When the layout checks stop, Copilot's own markers decide (see [Prompt authorship](#prompt-authorship)): a `system` source is Copilot sending the message itself (**Agent prompt**), a `skill-<name>` source is skill instructions Copilot added (**Agent prompt**), and a message with no agent, automation, system or continuation marker is a **Human prompt**. Earlier versions left these unread when a canvas, notification or steering layout didn't match exactly. The automatic recheck now covers every older unread basis (`missing-source`, `invalid-source`, `unsupported-source`, `system-source`, `conflicting-source`) with no collection-window limit, and saves the original's reading directly. An unvalidated sender frame, a command source and the other cases in [Prompt authorship](#prompt-authorship) stay WIRE defects. Reports prepared from this version (presentation `senderVersion: 1`) name an unread sender as a WIRE problem instead of an author; saved reports keep their wording. |
| 25 | The recheck finds an agent-created chat's first message beyond the first 64 KB. It reads the chat's start in 64 KB steps up to 1 MiB, so a large startup no longer hides the first message. Before, every rechecked message in such a chat was handled as a possible first message, so an automatic continuation Copilot delivered (`system` source) read as **conflicting** and, saved under version 24, was never rechecked. Copies saved by older versions without a sender are rechecked once under this version. If the first message is still beyond 1 MiB, the earlier conservative handling stays. |

Both version 13 fields are defined in the
[Copilot session event schema](https://github.com/microsoft/copilot-sdk/blob/2dfe56f7a205e0a4f13b6c02fc36afeb035650eb/nodejs/src/generated/session-events.ts#L7281).
Older versioned `missing-source` entries are eligible for the bounded review
below, and so are older `system-source` entries from version 16. A review that
still finds no supported sender proposes no change. The
creator/kickoff and competing-source checks apply to version 14 too.

The review's private output also gives each unresolved original's closed layout
`observation.envelope` value, such as `canvas-image-without-reference` or
`host-suffix-over-bound`. Records saved before version 17 keep only the general
reason "WIRE can't read the sender details Copilot saved", so this review is how
to tell those causes apart. A review that still finds no supported sender doesn't
add the newer code to them. Version 15 saved that uncoded reason only when a
canvas layout or more than 65,536 characters of host context stopped the check,
so the screen says so for those records. An uncoded `invalid-source` saved by an
older rule means the recorded message didn't fit a supported form and the
failing detail wasn't kept. Before version 16, a `system-source` prompt wasn't
checked for another chat's sender frame. The row and reader name each limit as
a WIRE problem and say whether WIRE will recheck the prompt automatically (an
older rule's reading whose original is still available) or counts it as a
defect to fix.

Direct call links identify the request, not its author: a prompt an older
version couldn't read isn't made Human by its calls' links. From version 24 the
automatic recheck reads its original instead. To correct a sender already read
as Human or Agent, review that original through the procedure below rather than
refreshing the chat.

### Prompt origin reader compatibility

The continuation flag records injection by the autopilot loop, not merely the
mode that was open.

- A system message by itself, an idle delivery or wording that sounds automatic
  isn't enough for version 15.
- This is sender evidence for the message, not proof it started a particular
  call.
- Installing the classifier doesn't repair a previously qualified conflicting
  sender.

#### Readers must recognize `host-agent-authored`

Once `host-agent-authored` is written, both the active reader and the fallback
must recognize it in retained prompts, interaction validation and JSON-only
saved reports (v13 origin support or a verified reader backport).

- A v12 reader can open the saved JSON yet render the Agent prompt as
  unverified.
- An unchanged file hash or a healthy server doesn't prove compatible reading.
- Before first collection or offline repair on the real store, verify the
  intended primary and fallback on an invented marked prompt and its JSON-only
  saved report, as well as a previously saved report.
- Don't use a v12 fallback after a marked origin is written.

The collector schema-4 guard is separate and doesn't establish this
compatibility.

#### Historical origin correction

Historical origin correction is separate from collection. The prompt-origin
maintenance policy binds exact original regions, every retained origin and
follow-up copy, and its checkpoint preimage.

- Its read-only inspector proposes changes but doesn't authorize them.
- Prepare and Apply use the existing sealed maintenance journal and offline
  writer guards. They change only author metadata and need an explicit decision
  for the named retained targets.
- Prompt text, calls, source cursors, privacy choices and existing saved reports
  stay unchanged.
- An interruption resumes the same operation rather than creating a
  replacement.

Apply uses the existing persisted sealed-operation fence before any checkpoint
write, and normal collector startup refuses until that operation is complete.

- An index at schema 3 advances to the store-bound schema-4 reader capability.
  An existing schema-4 store keeps its registry and binding.
- No completion references are created by an author correction.
- Keep a compatible reader after application. Don't remove the fence or restore
  an older index to bypass it.

Named checkpoint-only companions can correct an existing context message without
creating a retained interaction. They're counted separately, preserve all tool
and repaired error carriers, and bind honest before and after checkpoint hashes.
Already-known origins stay outside the unknown-only repair population.

### Review older unverified authors as a group

Use the existing prompt-origin maintenance command. You don't need a screenshot,
a prompt excerpt or a hand-built event pin. Keep its output private: it contains
local source identifiers and hashes, not prompt or reply text.

```text
node scripts/maintain-prompt-origins.mjs --mode list --data-dir <absolute-store>
node scripts/maintain-prompt-origins.mjs --mode list --counts-only --data-dir <absolute-store>
node scripts/maintain-prompt-origins.mjs --mode review --data-dir <absolute-store> --batch <listed-batch>
```

The default is the current window and active sources. To review older dates or
archived local chats, add `--include-older` or `--include-archived` to both the
list and review commands. These options don't change collection settings.

#### List

`list` reads only the retained store. It groups older unverified origins and
their retained copies by chat, lists batches of up to four, and counts excluded
origins by reason. A candidate is **not** a finding that the author was human.

`--counts-only` returns no member or batch IDs. It counts canonical Work IQ tool
calls and their originating interactions across **all retained dates**,
including earlier and inactive Copilot records and excluding platform metadata.

- Follow-ups don't add interactions.
- All unverified interactions count, even if they have no reviewable event.
- The reason and version groups describe retained evidence, not what a new
  original lookup would find.
- The time and archive choices affect review eligibility, not this
  all-retained denominator.

`--mode list --originating-only` gives a private case list on **one** verified
retained revision. Each unverified canonical interaction has a store-bound case
reference and either its batch and one-based position or an exclusion.

- The saved call-to-prompt association is separate from who sent the message.
  Message order alone can't identify the initiating request.
- A listed source's `consumedBytes` is its retained fully consumed cursor (or
  null), not a live file check.
- Follow-up copies of selected originals are counted, but follow-up-only
  originals don't enter these batches.
- Use the same `--originating-only` and time and archive choices with
  `--mode review`. A general batch can't be substituted.
- The list needs no journal or checkpoint read. It isn't a proposal, permission
  or persistent index.

#### Check one case's call links

For one eligible listed case, `--mode links --link-check <linkCheck>` with the
same `--data-dir` reads only its retained store and one compact checkpoint, not
the Copilot database or original journal. It returns the case reference and one
opaque reference per selected Analyze call.

| Field | Meaning |
| --- | --- |
| `same-origin` / `different-origin` | A unique retained start and assistant request name a logical message. |
| `checkpointOriginRef` | Identifies that message without exposing its source ID. |
| `retainedSender` | Describes only that message's saved checkpoint metadata. |
| `fullSourceUniquenessChecked` | Always false. An older checkpoint may already have discarded a competing start before it could be marked. |

A missing start or request is a limit of the checkpoint, not proof that the
journal lacks it. A disagreement with a board link isn't resolved by preferring
either copy. The check can't prepare, apply or authorize a repair.

#### Review

`review` checks the selected chat's approved local mapping and reads one bounded
page of its fully consumed journal.

1. Run `review` for the listed batch.
2. If it returns `status: "continue"`, save that JSON as UTF-8 in a private file
   **outside** the checkout and store.
3. Run the same `review` command with `--previous <absolute-page-file>`. Keep
   each new page separate from the one you're reading.
4. Repeat until the full journal has been checked for competing event
   identities. No proposal is made before then.

Pages can't be mixed across batches or changed sources. An unreadable, oversized
or ambiguous source region prevents a complete review; it isn't an empty batch.

What a page must establish:

- Every ordinary entry must establish an unambiguous outer event ID and type,
  including escaped JSON keys.
- Noncanonical or duplicate fields inside an unselected payload don't establish
  or disprove a sender. Startup and each proposed original still need
  full-field verification.
- An ambiguous selected payload with a unique envelope stays unresolved. An
  ambiguous envelope can hide another selected ID and blocks the whole page.
- For a complete oversized entry already inside the same page budget, a bounded
  streaming check can establish just its unique outer ID, type and timestamp. It
  doesn't project a sender or payload; a collision still counts, and an
  oversized selected original can't become a target.
- Malformed input, excessive parser work and entries that can't fit a verified
  page still refuse.

Between pages of that exact source, a new check time, cycle counter or another
chat's cursor alone doesn't invalidate already verified bytes. These must still
match: the selected source and cursor, compact checkpoint preimage, original
journal, database identity and mapping, board and configuration, source
membership, host owners and global guards. Each invocation needs a stable
control read, and the final proposal seals the **current exact** index bytes.
Prepare and Apply don't use this page-continuation exception.

Named read-only author reviews use two independent metadata observations at each
page boundary.

- Both must identify the same physical database, schema and complete selected
  mapping, including managed events.
- Access, retained controls and the journal boundary are checked around each
  observation.
- Unrelated app commits don't require the whole Copilot database to become idle.
  Changed selected mappings, withdrawn access and changed history still refuse.
- These observations carry **no whole-database publication stamp** and can't
  replace the strict stamped reader used by collection or Prepare/Apply.
- The retained board, configuration and index must still stay unchanged during
  each page. A long review needs a stable WIRE store cut; the separate Copilot
  producer can remain active.

The selected mapping proof binds continuations and proposals. The revised
continuation seal rejects pages from the earlier stamped-review reader: start a
newly bound review rather than joining an old partial scan. Prepare and Apply
still perform their own strict metadata, original and checkpoint checks.

#### Read the result

The final `targets` are the corrections the original records actually support.
Reviewed corrections may identify either a human or an agent. `unresolved`
explains why other candidates stay unverified.

If an agent-created chat lacks its saved first-prompt ID, a completed review can
still prove a selected direct input was **not** its kickoff. It seals the
earlier first event's digest to this store, source mapping, complete journal and
exact selected region. An unsealed flag, a nearby timestamp or the first event
itself can't remove that guard. Prepare and Apply verify the same seal and
original; neither edits the collector's first-event pointer.

For **new collection**, the reader also checks the startup bytes it already
reads. If a verified first event isn't there, consecutive, already-approved
prefix pages can establish it across restart. Only the offset and byte anchor of
a clean prefix carry forward. A gap, malformed or duplicate fields, a replay
entry or a changed source can't turn the first *visible* prompt into the first
prompt of the chat. No extra file scan is started and previously retained
authors aren't bulk-updated.

For an exact original the classifier can't qualify, the private review receipt
includes the failed host-envelope condition, a fixed sender and delivery
category, the host flag states, and the checked original-region pin. It contains
no raw sender value, prompt or transformed input. For example, a missing logical
message ID and a timestamp disagreement are separate observations. These
observations explain a refusal; neither assigns a sender nor grants another
read.

#### Apply an approved correction

Listing, reviewing and installing a new reader don't write these changes. For an
approved correction:

1. Use the returned targets, source and state guard in the existing offline
   Prepare/Apply plan.
2. Preserve its stopped-runtime attestation, saved-file guards, review seal and
   separate confirmation.

A changed source invalidates the proposal. A stale batch must be listed again;
don't weaken the guards or replay calls.

#### Inspect a batch directly

For a complete correction batch, `inspectPromptOriginRepair` also accepts
`origins`: exact source and event identities, pinned original regions and the
explicit `olderRetained` choice. It uses the same classifier as collection,
derives every retained alias and checkpoint hash, and returns bound targets
alongside explicit unresolved or already-known exclusions. It doesn't infer
missing identities from matching text.

- One operation can include up to 32 origins.
- Each inspection, preparation or apply invocation stays within the existing
  32 MiB original-read budget.
- Both input paths reserve up to three complete original-verification passes,
  including their repeated event and startup reads. A larger batch refuses
  before reading.

#### Legacy and archived originals

Legacy copies with genuinely absent author metadata can be corrected without
treating missing versions on known authors as permission to overwrite them.

`includeArchived: true` permits review of exact retained originals from a
currently verified local archived source. It isn't source restoration or
collection.

- The resulting target seals that source mapping and the legacy exception.
- Current metadata must establish local provenance independently of the archive
  flag. Nonlocal, ambiguous and unavailable mappings refuse, and a compatible
  metadata reader is required for that proof.
- Explicit-source and legacy targets can't omit the fresh source mapping guard
  through the lower-level target interface.
- The older nonlegacy host-target format stays readable only when fresh
  metadata still matches its retained source identity. Cached eligibility alone
  never authorizes the correction.

Source mappings and pinned originals are checked again before first effects and
before board publication. Drift leaves the same journal and any pending fence in
place; completing an already committed postimage doesn't replay old source
reads. None of this changes the automatic legacy qualification threshold,
collection window, source eligibility or saved reports.

## Optional replies

**Settings > Privacy & saved data > Recorded replies** has a draft switch and a
separate confirmation. The supported category is already-recorded assistant
text.

| Bound | Maximum |
| --- | --- |
| One item | 64 KiB |
| Items per interaction | 20 |
| Text per interaction | 256 KiB |

- Partial capture and unverified finality stay explicit.
- Credentials are excluded. Entity response bodies, citation fetches and new
  source discovery aren't added.
- Reader and Search payload reads recheck current source, consent, membership,
  basis and integrity. Opening a reader doesn't turn on saving.
- Turning saving off removes optional text and its dependent retained
  annotations through sealed cleanup, not base activity or independently saved
  reports.
- Source or scope changes need a new deliberate approval. Browsing filters and
  ordinary collection within that approved scope don't.

Response-saving recovery keeps its original operation, token and storage owner.
Malformed, unreadable or multiple unresolved receipts block new changes rather
than choosing a convenient default.

## Optional call descriptions

**Settings > Privacy & saved data > Save what each Work IQ call was for** is
a peer of Recorded replies with its own choice, separate from reply consent.
It is on by default. With no stored choice, the collector records the on
setting and its start time before it first reads an approved source, either
on a fresh setup or on the first run after an update. An explicit off stays off
across restarts and updates; WIRE never turns it back on. Descriptions are
kept in WIRE's main state file in the data folder (see
[What WIRE saves and where](#what-wire-saves-and-where)), not in a separate
file.

- The supported field is the one-line `intentionSummary` Copilot records on a
  tool request in an assistant message. WIRE never reads reasoning, thinking or
  encrypted content, and doesn't derive a description when the field is absent.
- Only descriptions Copilot recorded after that start (or after it was turned
  back on), for Work IQ
  calls WIRE keeps, are saved. There is no backfill: a reread of an earlier log
  (a rewritten file, a one-time requalification, a chat read for the first
  time) never adds an earlier one, nor one without a usable time. A call that
  starts in a later read than its message is matched for up to 15 minutes, in
  memory only.
- Each item is bounded to 512 bytes (a longer one is kept as a marked
  fragment), 10,000 items in all. Detected credentials are excluded.
- Saving pauses while no Copilot source is connected; Settings then reads
  **Not saving right now: WIRE isn't connected to a Copilot source.**
- The reader shows a description under its own call, and `wire_get_interaction`
  gives it to the WIRE agent, only while the setting is on. It isn't
  added to Search, reports, comparisons or exports.
- Turning it off deletes every saved description, including WIRE's recovery
  copies, through the same sealed cleanup as reply withdrawal, not the calls.
  Turning it back on saves from that moment only. Deleting
  activity deletes the descriptions of the deleted calls. An uncertain change is
  checked with its original receipt, never repeated.

## Deletion

Deletion has three stages:

1. **Review deletion** begins with blank custom dates or an explicit All choice.
   Preview counts canonical calls, Graph records and HTTP diagnostics once,
   with retained-only copies disclosed separately.
2. Confirm the exact scope. Confirmation is panel-bound, expires after two
   minutes and revalidates revision, membership and supporting-file hashes.
3. If interrupted, use **Check deletion result** for the original receipt.
   Cleanup finishes only the sealed, hash-guarded plan after restart.

Filters, Reset and Clear selection never delete.

How dates apply:

- Ranges include both civil dates in the applied IANA zone, including 23- and
  25-hour DST days.
- Calls use their start time or their established group-capture fallback.
  Other layers don't borrow that clock.
- Unknown or invalid times stay out of ranges; All includes them.
- Spanning groups keep surviving records and shared prompts without changing
  their metadata.

| Scope | Treatment |
| --- | --- |
| Active evidence, checkpoints/context, dependent replies/annotations, unsaved caches, known managed recovery/migration copies | Included in the sealed plan |
| Source configuration, approval, cursors, roster and reading receipts | Preserved |
| Saved reports/comparisons and their managed copies, external downloads and original sources | Preserved; artifact deletion is separate |

This is logical and filesystem deletion, not forensic erasure or an undoable
backup.

Only hash-based suppression of the confirmed identities and events remains,
in the live state; recovery copies keep the deletion epoch, not a second copy
of those markers.
Polling, rotation, restart and later results can't automatically reimport them.
Genuinely new calls stay collectible; previously unread history wasn't part of
the confirmed set.

A durable journal comes before cleanup. An interruption blocks affected reads.
Changed, linked, unrecognized or ambiguous files and records refuse rather than
guess.

| Cleanup bound | Maximum |
| --- | --- |
| Files / total bytes | 20,000 / 2 GiB |
| One file | 16 MiB |
| Unique records / other compact metadata | 64 MiB / 32 MiB |

Collector checkpoints are read one chat at a time, so their events don't count
toward the compact metadata budget. Exceeding a bound refuses before anything changes.

Saved-artifact deletion has its own [scope and recovery contract](report-contract.md#saved-artifact-deletion);
activity permission isn't artifact mutation permission.

## Explicit recollection

In the normal Copilot runtime, this is a review of **missing, nondeleted
activity**.

- Both local source approval and active acquisition must still be valid. This
  operation doesn't use manual Refresh's Pause exception.
- A panel can preview its selected scope without writing evidence. Only a
  separate confirmation of that still-current preview can publish it.
- It can't restore suppressed calls or deleted prompts.
- Reading an existing receipt doesn't need another source read.

### Steps

1. Open **Missing calls and results > Choose chats**. **Check chats for missing
   calls** opens; select eligible approved local chats. Selection survives
   paging. Inclusive dates intersect the approved window for new activity; they
   do not grant wider history or a new source. With saved-call results
   selected, calls WIRE already saved are checked on every selected day, even
   one before the window; nothing new is added from those days. **Look for these results again** in Analyze
   opens the same panel with the chats and days already chosen.
2. Choose **Preview what WIRE finds** and read the deleted, newly available,
   already-present and unavailable counts. Bounds are 128 chats, 32 MiB per
   read, the last 64 MiB per file and 20,000 candidate records.
3. Confirm only the changes you reviewed (**Save N records**). If the result is
   uncertain, use **Check recollection result**, including after reload/restart,
   rather than confirming again.

An edit in a different Copilot chat doesn't invalidate your preview by itself.
WIRE rechecks the physical source database and the selected chats, their
histories and the proposed changes before saving.

- If Work IQ was identified late, confirming calls adds only those calls.
  For a wholly new interaction, a complete, in-scope review can also keep a
  private check of which model receipts were present. **Refresh** can then count
  the model receipts WIRE already holds, including after restart, without
  reopening the chat. The calls, receipts, totals and source must still match.
  An unrelated shutdown the next day doesn't move a finished interaction.
  If the interaction's own model receipts span two days, include both days in the review.
  A partial review, a missing receipt or a changed mapping is not a token count.
- A changed selection or expired preview needs a fresh review.
- The panel tells a known refusal before saving apart from a lost response. Only
  a lost response needs a receipt check.
- Neither is retried automatically.

### Corrections to saved calls

**Also add results Copilot saved later for calls WIRE already has** is off by
default; **Look for these results again** turns it on for its chats and days.
The preview names each proposed change (up to 32).

- An unknown can become a completed call only through the bounded original
  start and completion qualification. Omitted bodies or HTTP statuses aren't
  recovered from success alone.
- A verified Work IQ failure of 1 to 64 MiB that an older WIRE saved without a
  result becomes a failed call with its recorded time.
- One check reads a chat in consecutive bounded reads of the same unchanged
  file, so a call's start, hooks and completion can be matched across them.
- For each saved call it couldn't fill, Preview says why: Copilot recorded no
  result, the entry is over 64 MiB, large entries use a field WIRE doesn't
  recognize (named), the result didn't match the call, entries couldn't be
  read, or the check didn't reach the end. When you confirm, or choose **Record
  what WIRE found** if nothing needs restoring, the reader shows that outcome
  instead of offering the check again; Cancel changes nothing.
  WIRE keeps only the call's identity hash, counts and field names in its data
  folder, with its reader version; a WIRE that can read more offers the check
  again. Each collection cycle drops findings for calls that are no longer open
  in an eligible chat, and deleting activity removes them.
- When Copilot recorded that the request was stopped before the tool finished,
  the unknown call is marked as stopped, with the recorded reason.
- For an already completed call, WIRE can fill an absent result or failure
  carrier when the start, completion, outcome and retained entries agree. It
  never replaces conflicting facts.
- Duplicate targets, an unread prefix or incomplete tail, and missing or
  contradictory checkpoint evidence prevent correction.
- Checkpoints and saved reports aren't rewritten. If an existing checkpoint needs
  a different postimage, the separately reviewed maintenance path is required.

### Large chats

For **one chat, one day, missing records only**, a large log can take more than
one read.

- **Read next part** continues from the verified byte boundary. It doesn't start
  another scan or show partial counts as the final selection.
- After confirmation, **Continue verification and save if complete** checks the
  same original selection before any write.
- Each phase allows at most three 32 MiB reads (including repeated partial lines
  and source checks). The file must fit the 64 MiB source window.
- A continued read with an unfinished, malformed or oversized entry, or an
  unqualified prompt or credential-bearing entry excluded by retention, can't
  certify that day and offers no save.

Only one large-chat read is held in memory at once, with bounded screened event
context and no raw partial-line buffer on disk.
The same continuation can keep a model receipt from an earlier part until the
rest of its interaction is verified. It doesn't publish a count from a partial read.

- Cancellation, access withdrawal, restart or the original two-minute deadline
  retires it. Continued steps don't extend the deadline.
- The collector's normal source cursor and other stored receipts aren't used to
  resume a review.
- On the oldest partly approved day, only records inside the original window can
  be proposed. If any proposed record leaves the rolling window before saving,
  the whole selection is refused rather than silently shortened.

### Verified records only

**Verified records only (day incomplete)** is a runtime opt-in. Strict recovery
stays selected by default.

- A Copilot-only runtime started with `--verified-record-recovery` also offers
  this operation.
- Opening the chooser on that runtime doesn't read the chat list. **Load
  eligible chats** reads the list; previewing and confirming the selected calls
  stay separate.

This is a separate choice for one chat and one day, not a fallback from a failed
full-day preview. It lists up to 32 missing calls whose original identities,
explicit message and tool links, and recorded completions can be checked
independently.

- A completion with no reported outcome stays **unknown**.
- No completion is inferred from a neighboring event.
- An unidentified region that could hide another matching identity prevents the
  preview, even if it's outside the proposed calls.

#### Parser budget

In this mode only, each bounded read step can spend up to four extra parser
pages on structurally dense entries.

- Each page keeps the ordinary 100,000-token limit, yields between pages and
  rechecks access and the selected file.
- Only the completed, validated entry is available to the identity checks.
- An unread tail, an unsupported field or an exhausted budget still prevents
  recovery.
- Ordinary collection and strict recovery keep their existing limits.

#### Records that need not block a call

None of these grants access, supplies attribution or connects a prompt to a call
on its own:

- A supported SDK startup header can contain typed workspace, model and tool
  settings. WIRE still requires the source's mapped session identity and
  supported version. Its values aren't copied into the recovered call or its
  receipt.
- A separate assistant turn, or a text-free Copilot mode or permission notice.
  WIRE checks the notice's declared fields and identifiers against the whole
  source and its checkpoint. Unknown fields, ambiguous identifiers and
  unclassified oversized entries still prevent a verified-record preview.
- For a permissions notice recorded as `on`/`off`, both the previous and new
  modes must agree with their corresponding Boolean flags.
- A remote-session notice may name a canonical GitHub Copilot task URL. WIRE
  checks the task identifier for conflicting claims, but doesn't visit the URL,
  import the task or use it to connect a prompt to a call.
- If another saved prompt's text happens to equal the call ID, WIRE can tell that
  text apart from a second request. The complete checkpoint row and saved prompt
  must match a unique original, and the ID must appear there only as text. An
  actual competing request still rules out the call.

#### Linking a call to its prompt

The assistant's `originatingMessageId` identifies the initiating user message;
`parentId` identifies the preceding journal event. They need not point to the
same event.

- A review can verify the user's message across up to 32 typed, consecutively
  linked timeline notices and a matching turn start. The explicit origin,
  request, turn and call must agree; chronological order alone is never enough.
- Intervening system or developer text isn't a user prompt and isn't copied into
  the call.
- A linked turn end is checked against the completion. It changes neither its
  outcome nor the receipt's incomplete-day coverage.
- A prompt can also follow an independently verified session notice in the
  selected interval if the prompt names that immediately preceding event. This
  checks journal order only; the assistant must still name the prompt
  explicitly.

For a first message, WIRE can verify the recorded session-start,
prompt-submission and prompt-transformation hook pairs in order. All must belong
to this source, finish successfully without output, and agree with the original
message and its transformed copy. Hook text isn't saved and doesn't establish
authorship.

A task-linked prompt may also record a parent-task ID, an interaction ID, an
empty native-document list and reasoning settings. WIRE checks those IDs
separately from the source, prompt, request and call. A parent-task reference
may recur in the same role; neither ID can stand in for the initiating message.
A conflicting identity or checkpoint claim still prevents recovery.

#### System and developer instructions

The historical SDK also records which interaction received a system or developer
instruction. When that instruction immediately follows its original prompt, WIRE
can verify their shared interaction ID and bounded template metadata
(`promptVersion` and JSON `variables`).

- It screens the complete instruction but doesn't keep it or use it to choose a
  call's owner.
- A second request claiming the same call still excludes the call.
- If an instruction prevents the review, WIRE distinguishes an unverified prompt
  link, an unsupported template, excess template size, incomplete original
  verification and a privacy exclusion, without showing the contents.

#### Saved parents

If the original prompt exactly matches a single saved parent in this chat, WIRE
can keep that parent and its recorded author, including an agent author, without
writing a new prompt.

- The explicit request and call must agree on their turn. The originating prompt
  can be from an earlier turn.
- WIRE screens the complete original prompt and assistant request before using
  their bounded retained fields. It neither truncates the prompt to fit nor keeps
  the assistant's discarded text. This doesn't make an unresolved reference
  safe.
- If multiple saved parents claim the original prompt, or its saved parent is
  ineligible, WIRE doesn't treat that prompt as missing to recover the call.

For a newly verified human prompt, the assistant request may exceed the
individual-record limit because of reply text alone. WIRE screens the full
original, keeps only the bounded request, and requires an app-mapped start. The
prompt, call and completion still have to qualify independently.

A start that records only its logical tool name (such as `fetch`) can qualify
when the app identifies that exact start as Work IQ. The name alone can't qualify
a call or override a conflicting recorded server.

#### Unrelated tools, canvases and hooks

An unrelated external-tool request or canvas record can be classified when its
matching close is the next original event.

- The supported forms carry no tool arguments or canvas input; an empty
  arguments object is also allowed.
- Their IDs must be disjoint across the whole journal, including original fields
  that JSON parsing could hide. Even separate canvas lifecycles reusing an
  extension or canvas ID are refused.
- Neither an external completion nor a canvas close can supply a missing call
  outcome.

A compact, text-free post-tool hook may close directly after its matching
unrelated hook start. Its success flag describes the hook, not the tool call. An
unmatched close, an intervening record or an unverified hook body can't supply
that link.

#### Work IQ hook chains

For an app-mapped Work IQ start already linked to the user's prompt and the
assistant's request, the completion's parent can instead lead back through three
adjacent hook pairs: `preToolUse`, `preMcpToolCall`, then `postToolUse`. For an
app-mapped managed start, the MCP hook can name the exact same managed server as
the original start instead of the literal `workiq`. An unrelated server name or
an unmapped identifier doesn't establish this link.

The start, all six original hook records and the original completion must fit in
one read part. WIRE checks:

- every parent link and event time;
- the distinct event and invocation IDs across the source and checkpoint;
- the hook session, tool, `workiq` server on the MCP hook and arguments;
- the completion's own call and turn.

Only the completion reports the outcome; missing success stays unknown.

- Projected hooks, ambiguous original fields, credentials and deleted
  dependencies can't qualify the chain.
- WIRE binds the original bytes. For entries up to 16 KiB it can also verify
  harmless JSON spelling differences, such as `17.0` instead of `17`, without
  accepting duplicate keys or rounded values.
- Explicit `checkpoint: false` and `ephemeral: false` flags are compatible with
  an ordinary original; replay copies and transient records aren't.
- Even a directly linked call can't be proposed if another original in the
  journal could hide a conflicting identifier.
- WIRE refuses a split hook chain rather than carrying private arguments or
  result bodies into the next part.

#### Confirmation and receipt

Confirmation rereads the same bounded originals, using the same two-minute
deadline and explicit reading steps. A changed mapping, file, checkpoint,
approval, selection or review basis refuses the operation. The writer preserves
other records, consent, checkpoints and saved reports.

Its original receipt identifies each added call and always says **verified
records only; day incomplete**.

| Count | Meaning |
| --- | --- |
| Proposed, added | Calls. |
| Excluded | Observed candidates that weren't admitted. |
| Unknown | Proposed calls without a recorded outcome. |

None of these estimates the number of missing calls in the day. Byte-span
witnesses aren't stored.

If WIRE refused the original confirmation before writing, the panel says nothing
was saved and gives the reason. A lost response, or a response for a different
operation, isn't that proof: check the original receipt instead of confirming
again.

### Compatibility-mode previews

Older compatibility-mode previews can include deleted records. Only those
previews offer **Also restore original prompts for these requests**. It starts
unchecked and needs an exact association between the selected call and its
source prompt. Neither normal recovery mode offers that choice.

- Host envelopes can't promote an agent kickoff to User.
- Anonymous local records and owned HTTP diagnostics can't be recovered through
  this source reread.

### What confirmation publishes

Confirmation rechecks source stamps, mapping, approval, revision, expiry and
canonical membership. It then atomically publishes evidence, narrowly scoped
hash-only restoration grants and its receipt.

- Shared event and context suppression isn't cleared broadly.
- Deleted optional replies don't return.
- Saved reports, source files, cursors and settings stay unchanged.

The result check neither rescans nor repeats confirmation. Missing remembered
scope is stated, not reconstructed from receipt counts. Malformed or unreadable
recovery storage stays untouched and blocks new recollection. If the stored view
fails after commitment, read stored activity instead of recollecting again.

## Refresh and uncertain outcomes

A manual check's receipt and its applied stored revision are distinct.

- No-change, late results, outside-view updates and incomplete history stay
  separate.
- Previous accepted results survive an ordinary failed read. Access withdrawal
  instead clears private content.

A missing or unreadable approved metadata file is a known source-read failure,
including the file checks before opening SQLite.

- Refresh names the source problem and keeps Review source and Read stored
  activity available.
- It doesn't replay the check or change approval or Pause.
- An absent optional SQLite WAL is normal; an unreadable companion file isn't.
- Failures after publication begins still need outcome recovery rather than
  being relabeled as no-effect source failures.

GitHub checks don't have client-request correlation for a lost response, and a
newer last-check timestamp can't settle that operation.

- The tab's verified pending sentinel survives reload.
- Uncertain checks allow stored and status reads, not another dispatch.
- Sentinel storage failure blocks checking explicitly.
- This is tab-session protection, not runtime-wide cross-tab correlation.

Settings configuration uses its last-read version and rejects stale writes.
**Read current connection** reconciles saved settings without claiming a lost
write's original receipt. Unsent safe preferences can survive withdrawal;
private source-path drafts can't. See [runtime access](runtime-access.md).
