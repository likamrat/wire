# Development

WIRE runs as a local Node server with a browser interface. Start with the
[README](../README.md#getting-started) to clone and install it. This guide covers working
on the source, checking a change and troubleshooting a local installation.

**Contents**

- [Run locally](#run-locally)
- [Install with a coding agent](#install-with-a-coding-agent)
- [Windows, WSL and Linux](#windows-wsl-and-linux)
- [Changing the local port](#changing-the-local-port)
- [Keep development data separate](#keep-development-data-separate)
- [Check a change](#check-a-change)
- [PDF and browser tools](#pdf-and-browser-tools)
- [Troubleshoot a local run](#troubleshoot-a-local-run)
- [WIRE development skills](#wire-development-skills)
- [Find the owning code](#find-the-owning-code)

## Run locally

Use Node.js 24 or newer in the environment that will run WIRE. On WSL or Linux,
use native Linux Node and install dependencies there; do not reuse a Windows
`node_modules` directory.

```text
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:4000/` and keep the terminal running. Use **Ctrl+C** in
that terminal to stop WIRE; closing the browser tab leaves it running.

### Start WIRE on Windows without a terminal

Use the Windows host for a clean, built `main` installation of the official
repository. It starts the same managed launcher as `npm start`, so
**Settings > General > Check for updates** remains available. Closing the browser or the
shell that opened the shortcut does not stop WIRE. This is a per-user app,
not a Windows service, login task or crash restarter.

Run the installer once with native Windows Node, Git for Windows and the
in-box .NET Framework 4 compiler. Use your existing installation, local data
folder and port. For a new store, create the empty directory first. Installing
the host only prepares its files; it does not start WIRE or stop another owner.

```powershell
node .\scripts\windows-host\install.mjs --installation "C:\apps\wire" --data-dir "$env:LOCALAPPDATA\WorkIQEvidence\data" --port 4000
```

If Windows can build and run `WIRE.exe`, the installer prints its absolute
path under your local app data. Create a **Start WIRE** shortcut targeting
that executable and a **Stop WIRE** shortcut with the same quoted target
followed by `stop`. For example, right-click
the desktop, choose **New > Shortcut**, and paste the quoted path (add ` stop`
after it for Stop WIRE). Use the GUI executable
itself, not `cmd`, PowerShell or `node.exe`, as the shortcut target.
If replacing a running launcher, first use **its** normal clean-stop path;
do not close a shared Windows Terminal or kill the writer. Double-click Start
and open `http://127.0.0.1:4000/` if you used the default port. The
**Open WIRE** shortcut that Copilot setup may add only opens the browser.

**Stop WIRE** contacts only its own Windows host. It can stop a copy that
Copilot started through Node.js on that host. If the updated launcher
refuses to start, Copilot can try the original launcher only if it finds
one unambiguous match for the same installation, data folder and port.
Once WIRE verifies that the original executable is running the app, it
redirects matching **Stop WIRE** shortcuts to it. **Start WIRE** stays
with the updated launcher. The next time that launcher starts WIRE
successfully through Copilot, **Stop WIRE** follows it again.

WIRE doesn't recreate missing shortcuts. If it can't verify that **Stop
WIRE** reaches the running copy after fallback, the Copilot panel that
opened that copy shows a warning above WIRE. The shortcut may still point
to an inactive copy. Neither the message "WIRE isn't running." nor a zero exit
code from `stop-quiet` proves the active copy stopped. Don't replace or
remove files until you can confirm that copy closed cleanly.

If the launcher refuses to start, it displays the reason. After a failed
session, check `last-error.txt` beside the executable before restarting.
`WIRE.exe start-quiet` and `WIRE.exe stop-quiet` show no dialog. They write
errors to `last-error.txt`.

If app control, such as AppLocker, App Control for Business (formerly Windows
Defender Application Control) or Smart App Control, won't build or run
`WIRE.exe`, the installer says what Windows blocked and prints the host's
`binding.json` path instead. There is then no executable for shortcuts: open
the WIRE panel in the Copilot app to start WIRE in the background through
Node.js. Without a runnable `WIRE.exe`, the Stop command above isn't
available. A development host needs `WIRE.exe`, so its installer stops instead.

`--git` accepts an absolute `git.exe` if the intended Git is not first on PATH.
Use `--start-installed` **only** for an existing installation already qualified
for the [installed-launcher transition](#updating-wire), not for a fresh clone.
The installer can be run from a separate reviewed checkout for an existing
managed v0.1.6 installation; it does not change the selected release or its store.

#### Start a selected development revision

For a **new, separate development installation**, add `--development-main` to
the Windows host installer command above, with its own empty data directory
and port. The original clone must already contain a launcher supporting this
option. On first Start it verifies the clean checkout against official `main`
and enrolls that installation. Start never selects a newer commit.

After an approved push, finish open work and use **that host's Stop**. Wait
for it to confirm a clean close. To start the exact approved revision, use
the executable printed for that binding:

```powershell
& "<development host>\WIRE.exe" start-main <full-approved-commit>
```

WIRE requires the selected commit to equal the fetched official `main` tip.
It stages and checks the build, verifies the tip again, then starts it on the
original port and store. Open the usual address. A stale selection doesn't
switch builds. After a successful switch, an ordinary Stop and Start keeps
that revision, even if `main` has moved. If refused, read the host's reason;
use ordinary Start for the previous build only if the handoff is settled.

For a terminal-managed development installation, set `WIRE_UPDATE_CHANNEL=main`
and `WORKIQ_EVIDENCE_DATA_DIR` (the absolute development store path) in the
launcher's environment. Use `npm start -- --development-main --port PORT`
for enrollment and ordinary starts, or `npm start -- --start-main FULL_COMMIT
--port PORT` for the selection. Keep the same account, store and address.
Neither interface converts an existing release journal or upgrades its
launcher. Installing a shortcut doesn't add `--start-main` to a launcher
that lacks it or authorize moving an existing release store.

#### Test a build on an existing Windows installation

Use this only when you intend to run a reviewed test build on the **same
data folder and port** as your installed WIRE. For an isolated test, use
[a separate checkout](#run-a-feature-checkout-beside-main). Changing the
[Copilot plugin channel](#open-wire-in-the-github-copilot-app) alone doesn't
switch the running WIRE.

**Identify the two commits.** The tip of `plugin-test-vX.Y.Z` is the test
stamp. It sets `X.Y.Z-test.N` (with `N` starting at 1) in `plugin/plugin.json` and
`.github/plugin/marketplace.json` and points `source.ref` at that branch.
Nothing else changes in the stamp. Pass its full lowercase commit ID to
`--test-commit`. WIRE runs the stamp's single parent, which must build on
both the active version and official `main` without changing the store,
launcher or adapter protocols. Keep the stamp out of `main`.

1. Start from a clean, standalone official `main` installation with an
   active managed release and no unfinished update. Choose a target `X.Y.Z`
   newer than that release. Both **Start WIRE** and **Stop WIRE** must be
   readable and point to this installation, data folder and port.
2. Finish open work. Use that installation's **Stop WIRE** and confirm a
   clean close. The port must be free and both the main and Microsoft
   session data folders must be free of writer and recovery locks. If WIRE
   can't confirm shutdown, stop here. Don't remove locks.
3. From the **reviewed test source**, run the Windows installer with native
   Node.js and Git for Windows. Its launcher must match the selected parent.
   Replace the placeholders with the original absolute paths, explicit port
   number and reviewed test identifiers. Keep `--copilot` for a host set
   up by Copilot and `--git "<absolute path to git.exe>"` if you specified
   it before. Don't use `--development-main` or `--port auto`.

   ```powershell
   node .\scripts\windows-host\install.mjs `
     --installation "<original main folder>" --data-dir "<original data folder>" `
     --port "<port>" --start-installed `
     --test-version "X.Y.Z-test.N" --test-commit "<full stamp commit ID>"
   ```

   Setup stops before switching if it can't check both shortcuts or Windows
   can't build and run `WIRE.exe`. It doesn't create missing shortcuts.

   **If the installer was interrupted and you can't tell whether it switched
   builds**, keep all WIRE hosts stopped. Don't repeat the installation.
   Run the same reviewed installer with the exact arguments from step 3,
   adding `--recover-test`.

   Recovery checks the recorded selection and verifies the launcher files
   against their saved checksum. It finishes registering only the selected
   launcher, or prints its path if registration already finished. It doesn't
   fetch or build anything, switch versions or change saved activity.

   Continue to step 4 only when recovery confirms the `WIRE.exe` path. If
   setup stopped before WIRE recorded the selection, the arguments don't
   match or WIRE can't verify the registration, stop and inspect the reported
   problem. Don't edit the journal or start an older launcher.
4. Keep the printed `WIRE.exe` path. Start that executable without arguments,
   or open the matching updated Copilot panel. Old launchers refuse to start
   the test build. Wait for WIRE to be ready, then check that both shortcuts
   were verified for **this start**:

   ```powershell
   (Start-Process -FilePath '<printed WIRE.exe path>' -ArgumentList 'verify-shortcuts' -Wait -PassThru).ExitCode
   ```

   | Exit code | What to do |
   | --- | --- |
   | `0` | Both shortcuts were verified for the running host. Setup is complete. |
   | `1` | WIRE isn't ready, has stopped or couldn't verify the shortcuts. Check which host is running and its status. Leave setup incomplete until you can verify it. |
   | `2` | **Start WIRE** is missing. |
   | `3` | **Stop WIRE** is missing. |
   | `4` | Both shortcuts are missing. |

   If either shortcut is missing, stop setup and have it restored. Don't
   repeat the installation. A printed path, a response on the port or a successful Stop command
   alone doesn't verify setup. A Node.js fallback can't verify executable
   shortcuts. If you need to stop the test build directly, run the printed
   `WIRE.exe` with `stop` and confirm that copy closed cleanly.

**Try another build.** After a verified clean stop, repeat the procedure
with a higher `N` for the same `X.Y.Z` and the new stamp's ID. The new
parent must descend from the previous unstamped build and official `main`.
You don't need to switch to a release in between.

**Return to a release.** In **Settings > General**, choose **Check for
updates**, then **Update and restart** when offered. The official Latest
release must be compatible, descend from the unstamped build and be
`X.Y.Z` or higher. If you also changed the plugin channel, run
`node scripts/install-plugin.mjs` separately to return to the released plugin.

### Updating WIRE

On Windows or WSL, in-app updates need a clean standalone clone of the official
WIRE repository on `main`, with the updater already included. Use `npm start`
with the usual port and data folder, without development flags.

1. Automatic checks are on by default. To check now, open **Settings > General**
   and choose **Check for updates**. This works even if you turned automatic
   checks off.
2. When a release is available, choose **Update and restart** in General or in
   the notice at the lower right.

**Dismiss** hides the notification; the update stays available in General.

#### Update manually

Use the manual path for a clean official `main` clone on standalone Linux, or
if the installed version predates the updater.

1. Finish open work and stop only that clone's own WIRE process.
2. In that same clone, run `git pull --ff-only origin main`, `npm ci`,
   `npm run build` and `npm start` with the original OS user, data-folder
   override and port.

Don't switch a development copy to `main`. A conflict is a reason to stop, not
to rebase or discard someone's edits.

#### When WIRE offers an update

With automatic checks on, the first open tab checks after launch. While a tab
is awake, the launcher schedules one stable-release check per installation
every five minutes. Tabs share the result. Unchanged release metadata does
not trigger a Git fetch; WIRE still verifies Git daily, on a manual check and
before installation. After a failed check it keeps the last successful time.
If GitHub gives a retry time, both manual and automatic checks respect it.
Automatic checks also keep their normal five-minute spacing; failures without
a retry time back off for a day. A manual check can try again sooner when
GitHub hasn't set a limit.

- It checks [GitHub's public Latest release link](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases#linking-to-the-latest-release)
  without following the redirect. Only an exact `likamrat/wire` stable release
  URL qualifies. The launcher verifies the tag's pinned commit against official
  `main` before offering it, before building and again before switching. A
  merge, an unpublished tag, a draft or a prerelease is not a Latest release.
- The public release link does not require the REST API. Notes come first
  from GitHub's public release feed (`releases.atom`), which isn't counted
  against the REST API's 60 unauthenticated requests an hour; addresses
  shared with other people can exhaust that within minutes. WIRE uses the API
  only when the feed doesn't list that tag, and only when it has no notes
  saved for that exact tag and commit. If the shared quota is exhausted, the
  launcher links to that release on GitHub and waits at least an hour (or
  longer if GitHub requires it). The running app doesn't wait for the
  launcher: it reads missing notes itself, retries every five minutes and
  pushes them to open views. No credentials, distribution assets or webhooks
  are required.
- If Latest itself is temporarily unavailable, General identifies a previously
  verified release and keeps its notes, but won't install it from the saved
  result. A fresh check must identify and verify the release again.
- For an isolated development installation tracking **every** official main
  push, set `WIRE_UPDATE_CHANNEL=main` in the launcher's environment before
  starting it. This channel still checks daily. A docs-only push qualifies.
  This does not run GitHub Actions or change any other installation's channel.
- Git uses the current user's repository access. No source approval or Copilot
  sign-in is requested.
- A failed check isn't "up to date."

The v0.1.6 release launcher keeps a separate, versioned automatic-install
preference in the original installation journal. Existing automatic checks
never grant installation. General identifies a previously enabled automatic
installation beneath the checks switch. Turning the switch off withdraws both
choices; turning it on enables only background checks. With an awake browser tab, WIRE checks unfinished
work across the installation before using the same staged restart as a
manual update. A failed build or unconfirmed install isn't retried
automatically for the same commit. The `main` development channel and
supervised one-release transition don't offer automatic installation.

An in-app restart replaces the app, not its launcher. A v0.1.1 or v0.1.2
launcher still checks daily, even with a newer tab. For an existing managed
installation, use the following clean transition once a stable release
containing the new launcher is available:

1. Use **Check for updates** and **Update and restart** in the original
   installation. Keep your automatic-check preference as it is. Confirm the
   installed version in General, finish open work and stop that launcher
   normally. The updated child must record a clean close.
2. Change the command used to start this installation to the following.
   Run it with the original OS user, `WORKIQ_EVIDENCE_DATA_DIR` (or its
   original default), update channel and port. The script must come from a
   reviewed release supporting `--start-installed`.

   ```text
   node "<reviewed release>/scripts/launch.mjs" --start-installed "<absolute original installation>" --port <original port>
   ```

The script selects the verified active release *inside the original clone*.
That release runs both launcher and app under the original installation lock;
the account, reports, adapter and update preferences stay in place. Keep this
start command for later launches. Plain `npm start` in the old checkout still
uses the old launcher. Starting a new clone on the same store is not this
transition: it has its own update preferences.

On Windows the launcher forwards output from the detached writer instead of
giving it console handles that belong to another process. A collection refusal
should appear in Collection status without taking the server offline. This is
a **launcher** fix: replacing only the app leaves an older launcher in control.

If the selected store, port or clean-close receipt does not match, WIRE
refuses to start. Do not pull the base under an active slot, move journals,
or use crash recovery for a clean stop.

A launcher through v0.1.3 still uses the REST API to discover releases.
`--start-installed` can select the new discovery code only after a release
containing it is installed in that clone's active slot. If the old launcher
cannot verify the update, do not start a different installation against its
store or change the base under an active slot.

In particular, a v0.1.1 launcher serving a v0.1.2 slot cannot take over an
externally prepared release. A separate clean clone can verify and build the
target without interrupting WIRE. Obtain that verifier independently, from
the official repository at a separately reviewed full commit or an approved
offline copy; an unpublished development branch is not a distributed tool.
Preparation does **not** select a slot or authorize installation.

The v0.1.2 writer records only its fork ID and `closed`. The running parent
checks that ID when it stops its own child. The browser's runtime ID is
different, and the two store leases disappear on clean exit. Neither a free
port nor a post-stop journal read ties that close to the observed writer,
store and port. Keep the existing installation available if the original
launcher cannot reverify the release.

#### One-time supervised start for the v0.1.1 launcher serving v0.1.2

Only the **original service operator** can use this route. They must already
know the original startup command, OS account, canonical installation and data
directory, release channel and port, and control that specific launcher. They
must establish which writer owns the endpoint and both original store leases,
match the running v0.1.2 build to its verified slot, and review the exact
published v0.1.3 target. An independently prepared build can check compatibility
while WIRE is running; the supervisor will **not** adopt it.

1. Finish work in all original views. Stop the original service through its
   own normal control. **Its owner must witness the successful exit**, including
   completion of the managed child's clean close, both processes exiting and
   both exact leases being released. Keep control of restarts. A free port,
   vanished process or `closed` row found later cannot substitute for this
   witness.
2. Record the observed configuration in a private JSON file. Use `version: 1`,
   `channel: "release"`, canonical `installation`, the original numeric `port`,
   store fingerprint `store`, `launcherPid`, `writerPid`, `baseBuild` (v0.1.1
   commit), `slot` (original active slot ID), `activeBuild` (v0.1.2 commit),
   `targetTag: "v0.1.3"` and `targetBuild` (the reviewed full release commit).
   Include `closedChildId` from the exact clean-close receipt the owner just
   witnessed. It prevents reuse after another start; it is **not** proof of
   the original stop or permission to install.
3. Keep the original account, data-directory configuration and working
   directory (the original installation). From there, start the independently
   reviewed supervisor using its absolute script path:

   ```text
   node "<reviewed verifier>/scripts/launch.mjs" --supervise-legacy-update "<absolute private record>" --port <original port>
   ```

   This is an ordinary cold start of the **unchanged v0.1.2 slot**, not crash
   recovery. The supervisor uses the original installation journal and lock,
   issues its own new fork, and checks its ready response, store, port, build
   and running client. An interrupted or different activation is refused.
4. Open General at the original address. Check the reviewed release and choose
   **Update and restart** to confirm that offer. Starting the service is not
   this confirmation. WIRE builds a fresh slot, verifies Latest and Git again,
   checks readiness across views, cleanly stops its own writer and records the
   ordinary activation. There is no separate install replay command. If the
   result is uncertain, inspect the original operation and journal instead of
   repeating Apply.

After the updated child closes normally, use the regular `--start-installed`
command for future starts. The old maintenance record is no longer valid.
This only bootstraps the published v0.1.3 target; it does not retroactively
give v0.1.3's own older launcher the independent discovery implementation.

#### Prepare a release without Actions

Changes are made on feature branches and reach `main` one checked increment
at a time. Pushing to `main` doesn't create a release. When a version is
complete:

1. Run `node scripts/prepare-plugin-release.mjs vX.Y.Z`, then commit
   `plugin/plugin.json` and `.github/plugin/marketplace.json` to `main`.
   `scripts/prepare-release.mjs` refuses a commit where they don't match the
   new tag.
2. Prepare one draft release from that exact commit, as described below.
   While a stable draft is waiting for review, the script won't prepare another.
3. Build the prebuilt setup bundles from the same commit and attach them to
   the draft: `node scripts/build-release-bundle.mjs --tag vX.Y.Z --commit FULL_SHA --out <folder>`,
   then `gh release upload vX.Y.Z <folder>/* --repo likamrat/wire`. This adds
   `wire-vX.Y.Z-win32-x64.tar.gz`, `wire-vX.Y.Z-linux-x64.tar.gz` and
   `SHA256SUMS`. Plugin setup unpacks the bundle for its platform instead of
   running `npm ci` and `npm run build`, and builds as before when a release
   has none. WIRE's own update doesn't use them.
4. The maintainer reviews and publishes the draft. Installations then offer
   **Update and restart**, and Copilot's plugin **Update** installs the
   matching plugin.

A plugin-only update between releases uses the next release's number with a
`-plugin.N` suffix, such as `vX.Y.Z-plugin.1`. Build it from the released
`main` plus plugin changes only, run `node scripts/prepare-plugin-release.mjs`
with that tag, commit, push `main` and push the tag. No GitHub release is
needed, and WIRE's own update ignores the tag. The next release sets the
plugin back to its plain version.

Fetch official `main` and choose its exact commit. Run
`npm run release:prepare -- --commit FULL_SHA` to print the proposed next patch
version and notes after a stable release exists. To prepare the **first** public
release, also pass `--baseline PREVIOUSLY_DELIVERED_SHA --version vX.Y.Z`.
The baseline starts the notes range (exclusive); its development package version
does not set a minimum for the first public release. The chosen commit's
`package.json` version and both root versions in `package-lock.json` must match
the first tag without the `v`. This keeps Settings consistent even before a
published release is discovered. Subsequent cuts must be newer than the latest
published stable release, including explicit `--version` overrides. Check the
selected revision, or reuse checks of that same revision. `main` can continue
advancing.

Add `--draft` only when you intend to create a draft in `likamrat/wire` with
the signed-in GitHub CLI account. Review the version, target and wording on
GitHub, then publish explicitly. The generated commit list is an inventory,
not the public changelog. Documentation and Build follow the
[release-notes guide](../.github/skills/wire-end-to-end-delivery/references/release-notes.md)
before drafting or revising the notes. Open with a short summary. Keep `### Added`,
`### Changed`, `### Fixed` and `### Removed` for change types that have entries.
Within each, group the entries under short area headings such as
`#### Screens and design (UI/UX)`. The reviewed GitHub body supplies the
in-app notes. After an uncertain create or a conflicting tag, inspect the
existing draft and its target; do not re-tag or publish blindly.

The optional `scripts/release-workflow.yml.example` is **not an active workflow**.
Only after a separate activation decision, install it in `.github/workflows/`.
Its explicit dispatch runs broader checks on the chosen commit and invokes
the same draft preparation. It does not trigger on pushes or publish a draft.

#### What happens during an update

Start the update from any browser view of the installation. WIRE coordinates the
open views on its configured address and port, so you don't need to close clean
tabs.

Before you start:

- Finish an unsaved report or Settings edit in its original view.
- Resolve unconfirmed saves or deletions.
- Leave WIRE running while it prepares its replacement: keep its terminal
  open, or don't use **Stop WIRE** if you started it with the Windows host.

While it runs:

- App versions and the activation record stay inside this clone's Git
  directory, separate from evidence.
- On Windows, WIRE turns on Git long paths in the new stage only.
- It verifies the fetched `main` revision and checks out the exact commit you
  chose.
- On restart, every open browser view reloads at the same address, including
  views that were asleep or offline when they next run.

What it never does:

- Update another installation on a different port and store.
- Restore a previous copy of your store or take over a port.

If it can't verify a clean shutdown or compatible reader, leave the store and
lock intact and inspect the original launcher error.

An accepted **Update and restart** doesn't depend on other open views. The
runtime pauses scheduled collection, waits for the current pass and in-flight
requests, then asks the launcher to prepare the candidate while the old build
runs. At the handoff, admitted requests finish once (up to 20 seconds) and new
ones are refused as not started. A write is never interrupted. A refused
handoff leaves the old build running, and the message names the work that was
still running. Each tab keeps its own unsaved edits across the restart; see
[updates and open views](runtime-access.md).

The installed updater controls the transition. If it checks open views
before restarting, those checks still apply during the update, even when
the target version doesn't require them.

On managed startup, serving a page is not permission to write a new report
or publish new evidence. Before those writes the child checks its own launcher.
An updated launcher confirms that its durable activation is settled. With a
stock v0.1.8/v0.1.9 launcher the child uses a fresh reply on the owning fork:
the launcher must identify that child build and its verified client entry and
must have left the replacement phase. The old launcher stays in `restarting`
until after it clears the transition. A successful health read, a timer, or
an absent update offer alone can't confirm this. An in-flight Save waits
without sending a second Save; a failed handoff does not replay it.

Store read/write protocol 2 includes the explicit agent-authored origin. The
managed updater refuses a protocol-1/protocol-2 transition before stopping the
current writer. Qualify both the primary and fallback for the new retained and
saved-report vocabulary before a manual transition or author repair; see
[prompt origin reader compatibility](collection.md#prompt-origin-reader-compatibility).

#### Installations that stay manual

One-click activation is qualified on Windows and WSL. Standalone Linux uses the
same-folder manual path.

- Archives without `.git`, contributor worktrees, forks, modified clones and
  special development launch modes stay manual.
- For a directly launched runtime, **General** shows the package version and
  **Update instructions**. WIRE can't check or restart this copy; keep its usual
  update and restart process.
- Special modes can't bypass an active staged build or unresolved handoff.
- Don't use a new data folder to resolve an update problem.

#### Edge cases

- An expired tab can lose data access without resolving its draft or Save.
- If WIRE can't confirm that all panels finished, resolve their original
  operations before manually restarting. Don't replay them from a new tab.

For contributors: when adding a document consumed at runtime, list its tracked
path in `lib/update-runtime-docs.json` so changes to that document qualify. An
incompatible store or launcher change must update the compatibility
contract rather than silently treating older readers as compatible.

### Recover an interrupted managed writer

When WIRE stops unexpectedly, for example when the computer restarts, its last
child receipt still says `running`. An ordinary start (WIRE.exe, the Start
menu, the Copilot plugin or `npm start` with the original port) then restarts
it on its own, through the same checks as manual recovery below:

- This launcher holds the installation journal, so no other WIRE launcher runs.
- No process holds the old child's lock, so the old WIRE is gone.
- The writer recorded in the store's `collector.lock` has exited. A lock
  written before the computer last started counts as exited, even if its PID
  now names another process.
- Nothing is unfinished: no pending operation, saved-file result, sign-in
  change or unaccounted-for export.
- The build is the same settled activation and no update is in progress.

It then starts the same build on the same port and store, and records the old
child as **interrupted**. If any check fails, the start refuses with one plain
line ("WIRE stopped unexpectedly last time … can't confirm its data is safe to
reopen yet") and changes nothing. Don't remove its journals or collector
leases, move the data, or use a development launch to get around that refusal.

For a refusal you can't clear, or to restart on a different approved build,
the installation owner can run an explicit restart on the same address:

```text
npm start -- --recover-launch "<absolute path to reviewed custody JSON>" --port <original port>
```

Use the original clean standalone `main` clone, OS user and data directory.

If the interrupted writer was running from an **active update slot**, don't
pull the original clone or edit the slot. From a separately reviewed copy of
WIRE that supports active-slot recovery, run its launcher on the same host:

```text
node scripts/launch.mjs --recover-active-slot "<absolute original installation>" "<absolute custody JSON>" --port <original port>
```

Keep the original OS user, data directory and update channel. The reviewed
launcher stays running and serves the **original slot**, not its own build.
Use this route only for a settled slot whose child supports reviewed crash
recovery. An interrupted update or a change of build needs separate handling.

#### The custody record

The private JSON record has these fields:

| Field | Value |
| --- | --- |
| `version` | `1` for the base checkout; `2` for an active slot |
| `installation` | The canonical installation path |
| `interruptedBuild`, `targetBuild` | Full commits; `targetBuild` is the separately qualified, approved commit |
| `store` | The original launcher store fingerprint |
| `port` | Numeric |
| `launcherPid`, `writerPid` | From the original custody evidence |

For version `2`, also include `baseBuild` (the unchanged original checkout's
full commit) and `slot` (the active slot ID in the installation journal).
Both `interruptedBuild` and `targetBuild` must equal the slot's full commit.
Recovery does not select a new slot or change the fallback checkout.

Keep the record private. No historical child nonce, lease token or assertion
that all browser views were clear is required.

#### Before recovery

- Base-checkout recovery requires a base activation with no staged slot. Both
  paths require no update in progress.
- If changing code, separately authorize a compatible fast-forward in that clone
  and build it before invoking recovery.
- The target must contain the recovery launcher **and** child; older builds
  can't consume this handoff.

#### What recovery checks

1. WIRE locks both installation journals, fences the current child nonce,
   reserves the original port and pins both current lease tokens under their
   recovery locks. Both must belong to the recorded writer PID on this host.
2. It checks for unfinished store operations and unaccounted-for exports before
   admitting the new writer. Empty folders left by a completed report deletion
   are preserved only when both its receipt and deletion marker agree.
3. A successful admission records the fenced child as **interrupted**, not as
   cleanly closed.

Recovery doesn't recover an unsaved edit, resume an Apply or retry an operation.
Old panel capabilities aren't renewed. Keep original views and check their
original results; a restart can't certify browser-local work.

After the new runtime actually closes cleanly, a separately qualified older
reader can use its genuine close receipt; never roll back data. Without the
required evidence, or if an operation, lease or transition is unresolved, leave
the installation stopped.

### Test the updater

`npm run test:update-runtime` builds and updates a disposable clone using the
platform's own Git, Node and npm, then reopens a saved report at the original
address and verifies its bytes. It doesn't update your installation.

| `WIRE_UPDATE_BROWSER` | What it exercises |
| --- | --- |
| `release-discovery` | Two untouched tabs first show the installed release as current. A new fixture release then appears in both tabs at the normal five-minute deadline. No update is installed. |
| `release-install` | Opt into stable installs once. Two open tabs discover a release and return to the same pages without an Update click; the Settings tab's unsaved edit is restored. A normal stop/start retains the installation preference, signed-in state and saved report. |
| `release-service-restart` | An open tab with an unresolved operation reloads into the runtime after an operator stop/start, keeps its uncertainty marker and later shows a newly published release. |
| `release-reconnect-install` | After a same-address restart, one click updates a Settings tab, a report tab and a frozen Guide. Checks the named draft, report bytes, actual installed commit and single Apply. Set `WIRE_UPDATE_RECONNECT_BASE` to an ancestor commit to run that version's updater toward committed `HEAD`. |
| `release-limit` | A manual check encounters an exhausted GitHub quota. Two tabs show the reason and share the wait; after the reset, a manual check discovers the new release. No live GitHub requests. |
| `release-resilience` | A failed recheck preserves the prior version and notes without offering installation. A withdrawal during staging keeps the old writer. A later verified release installs even when GitHub's REST API can't supply its notes. |
| `launcher-rollout` | A managed v0.1.2 installation with automatic checks off installs the committed candidate, closes normally and starts its installed launcher on the same port. Verifies the saved preference, five-minute deadline, browser build and saved report. |
| `legacy-handoff` | A genuine v0.1.1 launcher serving v0.1.2 cannot reverify v0.1.3. Checks that an external stage cannot activate, then starts the unchanged slot under a reviewed owner and installs v0.1.3 through the user's explicit Update action. |
| `release` | On Windows with Edge Stable and Playwright Chromium, installs a simulated public docs-only release on an already-updated clone, across three pages in two browsers. Checks the unchanged second instance, release notes, guide image, saved report and settings. No GitHub writes. |
| `release-sleep` | Three open tabs lose their check and status replies. They must reconnect without repeating the check. One click in the release reader updates them and the other pages; a frozen Guide catches up at its original address on wake. A second update with a frozen tab holding an unsaved Settings edit installs, and that tab restores the edit on wake. |
| `release-upgrade` | Original v0.1.7 launcher and browser, with background checks on. A local fixture publishes the committed candidate as v0.1.8 after the first check. The notice must arrive unprompted; one reader click must reopen the reader and saved report on the verified candidate. |
| `1` | **Update and restart** in Settings, then verifies that the reloaded browser runs the new build. Needs Microsoft Edge Stable on Windows, or Playwright Chromium on WSL. |
| `reloaded` | Settings and Analyze in two windows of one browser profile, an unsent Settings edit in a second profile, a closed third and an offline fourth. One click restarts once; both windows keep their destinations, the edit is restored and the offline view catches up when it reconnects. |
| `manual` | Lets you try the update yourself on Windows or WSL. |

To try it yourself, in PowerShell:

```powershell
$env:WIRE_UPDATE_BROWSER = 'manual'
npm run test:update-runtime
Remove-Item Env:WIRE_UPDATE_BROWSER
```

1. Open the printed **Disposable update simulation** address in one tab.
2. In **Settings > General**, choose **Check for updates**. Checking doesn't
   install anything.
3. Try **Dismiss**, then choose **Update and restart** in General.
4. When the same page says **WIRE updated**, open **Reports** to read the saved
   example.

The simulation verifies the running revision. No GitHub release, account
connection or change to your usual WIRE installation is involved. It waits up to
20 minutes for the update, then stays open two minutes after verification so you
can inspect the result.

<!-- macos-support:start -->

## Install with a coding agent

Paste this prompt into a new chat in the GitHub Copilot CLI or the Copilot app.
The agent installs WIRE and the WIRE plugin, starts WIRE on port 4000 and
checks each step. If a check fails, it stops and tells you what went wrong.
It asks before installing anything other than WIRE, and never reads your chat
history.

You need Git, Node.js 24 or newer and the GitHub Copilot CLI. If Node.js is
missing, the agent offers to install it and waits for your answer. If Git or
the Copilot CLI is missing, it says how to install it and stops.

The agent never approves your Copilot source. When it finishes, open WIRE and
approve the source yourself; WIRE reads nothing until you do.

```text
Install WIRE (Work IQ Request Explorer) and its GitHub Copilot plugin on this computer, then prove both work.

Rules:
- Work one step at a time. After every step, check the result.
- If a check fails or anything is unclear, STOP. Tell me what failed, what you saw and what I can do.
- Never guess. Never use sudo or administrator rights. Never delete, move or overwrite anything.
- Ask me before installing any software other than WIRE itself.
- Never open or read my Copilot chat history files.

Settings (use these unless I changed them):
- PORT = 4000. The WIRE plugin only looks for WIRE on port 4000.
- REPO = https://github.com/likamrat/wire.git
- macOS (these paths contain a space, so always put them in double quotes):
  - INSTALL = ~/Library/Application Support/WorkIQEvidence/installation-main
  - DATA = ~/Library/Application Support/WorkIQEvidence/data
  - LOG = ~/Library/Application Support/WorkIQEvidence/wire.log
- Linux and WSL:
  - INSTALL = ~/.local/share/WorkIQEvidence/installation-main
  - DATA = ~/.local/share/WorkIQEvidence/data
  - LOG = ~/.local/share/WorkIQEvidence/wire.log
- Windows:
  - INSTALL = %LOCALAPPDATA%\WorkIQEvidence\installation-main
  - DATA = %LOCALAPPDATA%\WorkIQEvidence\data
  - There is no LOG on Windows. If WIRE.exe fails, it writes last-error.txt next to itself.

Step 1. Check this computer.
- Report the OS name and version, the CPU type (uname -m, or the Windows architecture) and the shell.
- Supported: macOS (Apple silicon or Intel), Linux, WSL, Windows 10 or 11. Anything else: stop.

Step 2. Check tools. Do not install anything yet.
- git --version. On macOS, if Git is missing, tell me to run xcode-select --install, then stop.
- node --version must be v24 or newer. If Node is missing or older, stop and offer one option:
  - macOS: the official Node.js 24 LTS installer from https://nodejs.org, or brew install node@24 if Homebrew is present.
  - Linux: the official Node.js 24 download or nvm.
  - Windows: winget install OpenJS.NodeJS.LTS
  Install only after I say yes, then check again.
- npm --version must work.
- copilot --version (GitHub Copilot CLI). If it's missing, stop and point me to
  https://docs.github.com/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli
  (macOS: brew install --cask copilot-cli, or npm install -g @github/copilot).
- curl --version (on Windows, curl.exe --version).

Step 3. Check whether WIRE is already here.
- Request http://127.0.0.1:PORT/health.
  - JSON with "service":"workiq-evidence" means WIRE is already running. Don't install or start another. Report "build" and go to Step 7.
  - If something else answers on PORT, stop and tell me.
- If INSTALL already exists:
  - If git -C INSTALL remote get-url origin is the likamrat/wire repository, reuse it. Report git -C INSTALL log -1 --format="%H %cs". Don't pull or change it. Go to Step 5.
  - Otherwise stop: "INSTALL already exists and isn't WIRE. Nothing was changed."
- If DATA exists and isn't empty, it is an earlier WIRE store. Keep it as it is.

Step 4. Download WIRE.
- Create the parent folder of INSTALL, then run: git clone --quiet REPO INSTALL
- Check: INSTALL/package.json exists and its "name" is "work-iq-evidence".

Step 5. Build WIRE. In INSTALL run:
- npm ci --no-audit --no-fund
- npm run build
Both must exit with code 0. If one fails, show its last 20 lines and stop.
PDF export is optional. Don't run npx playwright install unless I ask.

Step 6. Start WIRE so it keeps running after this chat ends.
- Create DATA if it's missing.
- macOS, Linux and WSL: WIRE must outlive your command.
  - Run the start command with your shell tool's detached mode (a background process that outlives the
    command), not as a plain "&" job inside a normal command. A plain background job is stopped when that
    command ends. This always happens inside a one-off wsl.exe call.
  - Create LOG's folder. Then, from INSTALL:
    - Linux and WSL:
      WORKIQ_EVIDENCE_DATA_DIR="DATA" setsid -f node scripts/launch.mjs --port PORT >> "LOG" 2>&1 < /dev/null
    - macOS (it has no setsid):
      WORKIQ_EVIDENCE_DATA_DIR="DATA" nohup node scripts/launch.mjs --port PORT >> "LOG" 2>&1 < /dev/null &
  - After 10 seconds, check that a process still listens on PORT (lsof -ti tcp:PORT).
    If none does, show the last 30 lines of LOG and try once more in detached mode. If that fails too, stop.
- Windows: from INSTALL run
  node scripts\windows-host\install.mjs --installation "INSTALL" --data-dir "DATA" --port PORT
  - If the last line is the path to WIRE.exe, start that WIRE.exe with no arguments.
  - If the last line ends in binding.json instead, Windows blocked WIRE.exe. Then start
    node scripts\launch.mjs --port PORT as a detached process with WORKIQ_EVIDENCE_DATA_DIR=DATA.
- Check http://127.0.0.1:PORT/health every 5 seconds for up to 3 minutes.
  Pass: JSON with "service":"workiq-evidence" and "protocol":1.
- If it never passes, stop and show why:
  - macOS, Linux and WSL: the last 30 lines of LOG.
  - Windows: last-error.txt next to WIRE.exe, if it exists.

Step 7. Install the WIRE plugin.
- Run copilot plugin list. If wire@wire is listed, don't reinstall. Report its version.
- Otherwise run:
  - copilot plugin marketplace add likamrat/wire
  - copilot plugin install wire@wire
- Check: copilot plugin list shows wire@wire.

Step 8. Report where Copilot keeps history here. Check existence only; never open these files.
- Copilot home is COPILOT_HOME if set, otherwise ~/.copilot. Report yes or no, with the full path, for:
  - <Copilot home>/data.db
  - <Copilot home>/session-state
- macOS only: list the names of folders under ~/Library/Application Support whose name contains
  "Copilot" or "GitHub", and say whether any of them directly contains a file named data.db.

Step 9. Final report.
- A short table: each step, ✅ or ❌, and one line of evidence.
- Then tell me:
  1. Open http://127.0.0.1:PORT in a browser. In WIRE, approve the Copilot source myself. WIRE reads nothing until I do. Never approve it for me.
  2. Quit and reopen the GitHub Copilot app, then open the WIRE canvas.
  3. On macOS, Linux and WSL: the WIRE panel can't start a WIRE installed this way. Start WIRE with the Step 6 command before opening the canvas.
  4. How to start WIRE again after a restart (the exact Step 6 command, with DATA filled in), and how to stop it.
     macOS, Linux and WSL: lsof -ti tcp:PORT gives the process ID; kill <that ID> stops WIRE cleanly.
     Windows: if Step 6 started WIRE.exe, run that same executable followed by stop.
     If Step 6 started scripts\launch.mjs directly, report that this installation has no
     WIRE.exe Stop command. Don't remove files without confirming a clean shutdown.
  5. Anything that didn't work on this computer.
```

### On macOS

WIRE doesn't fully support macOS, so this prompt is the way to run it on a
Mac. It has been tested on Windows and on Linux in WSL, not on a Mac.

- Start WIRE with the start command from the agent's final report. It always
  names WIRE's data folder.
- WIRE doesn't start again after you restart the Mac. Run the same start
  command.
- The WIRE panel can't set up or start WIRE. It says so and points to the
  start command. Start WIRE first, then open the panel.
- In-app updates are off. To update, stop WIRE, run
  `git pull --ff-only origin main`, `npm ci` and `npm run build` in its
  install folder, then run the start command again.
- The plugin only finds WIRE on port 4000. On another port, WIRE works in a
  browser but not in the panel.
- WIRE looks for your Copilot app history in `~/.copilot`. Where the Copilot
  app keeps its database on a Mac isn't confirmed, so check that WIRE finds it.
- Copilot CLI chats are labelled **GitHub Copilot CLI (Windows)**, which is
  wrong.

<!-- macos-support:end -->

## Windows, WSL and Linux

Starting the server and accessing Copilot history are separate requirements:

| Source location | What collection needs |
| --- | --- |
| Supported local metadata on the same OS as WIRE | Read access to the approved metadata database and history folder; WIRE opens SQLite read-only |
| Windows-owned live metadata read from WSL | Readable Windows source paths and an existing Windows Node 24+ available as `node.exe` through WSL interop, in addition to Linux Node running WIRE |
| GitHub Copilot CLI on Windows or in WSL | Read access to that CLI's chat history folder (`session-state`). WIRE on Windows reads a WSL CLI only while its distribution is running and never starts it |

For the WSL case, WIRE runs the same bounded metadata reader in a short-lived
Windows helper. It isn't another WIRE server or daemon and doesn't copy the
database. See [source access](collection.md#source-mapping-and-bounded-reads).
Installing Node or running WIRE on an OS doesn't by itself make a supported
Copilot source available.

### Run a second instance in WSL

If Windows WIRE is already on port 4000, run a second instance from a separate
WSL checkout:

1. Run `npm ci` and `npm run build` in that checkout.
2. Start it with a separate data folder and an unused port:

   ```sh
   WORKIQ_EVIDENCE_DATA_DIR="$HOME/.local/share/wire-wsl/data" npm start -- --port 4001
   ```

Port **4001 is an explicit example**, not a WSL default. Open the printed URL in
a browser that can reach the WSL listener; access from a Windows browser depends
on WSL localhost forwarding. The Windows instance can keep running; there's no
need to move its store or stop it.

Each instance needs its own source approval and optional reply-saving consent.
Its cached activity, collection cursors, settings and reports stay separate,
even when both instances read the same approved source. Use the
[data-location rules](collection.md#store-ownership) to select other folders;
don't point WSL at the Windows instance's writable store.

## Changing the local port

WIRE listens on `127.0.0.1:4000` by default. To choose another port:

```text
npm start -- --port 4100
```

- Use `--port 0` for an available port, then open the URL printed in the
  terminal.
- An occupied explicit port is an error.
- The port doesn't isolate or move data. `WORKIQ_EVIDENCE_DATA_DIR` selects the
  store, and a new port doesn't create a new store.

Before restarting on a different port, finish drafts and resolve unconfirmed
operations in the current tab.

- Browser preferences and recovery markers belong to that address.
- Unfinished previews belong to their panel.
- Named report drafts are stored with the instance.

Never repeat an uncertain operation at a new address.

## Keep development data separate

### Run a feature checkout beside main

From the feature checkout, install dependencies with `npm ci`, then run:

```text
npm run dev
```

This builds the checkout and starts the normal access-bound WIRE server with the
React renderer on loopback port 4100.

- Its private store is outside Git, keyed to the checkout's physical directory.
  Reopening the same checkout keeps its store; moving the checkout creates a new
  one.
- Different branches switched in the **same directory** share a store. Use
  separate worktrees to isolate them.
- The launcher refuses an inherited `WORKIQ_EVIDENCE_DATA_DIR`. Unset it in the
  contributor shell; don't copy main's store or approvals.

Open the **printed URL**, not main's port or a restricted preview.

- Choose an unused port with `npm run dev -- --port 4101`. Keep it stable for
  browser preferences and pending operations.
- For the other renderer, use `npm run dev -- --development-frontend bundled`.

The renderer doesn't select an account, approve a source or change permission.
**Review and connect** lets you independently approve supported local Copilot
history. Before approval the Account menu is neutral; a verified profile comes
from that instance's approved source, not a copied avatar or the branch name.

#### Verify one missing model count (private operator review)

This inspection is off by default. It runs in the authenticated process that
already owns the store. Never point a second runtime at that store or move its
schema-4 checkpoint to another directory. To review on disposable data:

```text
node --test --test-name-pattern="owner-only single chat count inspection" tests/collection/dynamic-collection.test.mjs
```

Only a separately admitted owner start may arm an inspection. The owner
supplies `WIRE_CHAT_COUNT_INSPECTION` as JSON with the exact `scenarioId`
(`history-<chat UUID>-<prompt event UUID>`), current board `revision`, canonical
`storeRef` (the index's `completionReferenceStore`), `sourceFingerprint`
(the current collector index fingerprint), `accountHash`, `keyHash` and
`expiresAt` (Unix milliseconds, at most two minutes ahead). `accountHash` is
SHA-256 of UTF-8 `JSON.stringify([sourceIdentity, host, accountId, lowercaseLogin])`
from the approved app profile; `keyHash` is SHA-256 of a fresh random 32-byte
key encoded as 64 lowercase hex characters. The owner gets these pins from
the authorized review, never from unverified client input. The inspection
start disables collector timers without changing saved preferences.

The operator supplies that key to the **client only** in
`WIRE_CHAT_INSPECTION_KEY` and uses the independently known owner runtime ID:

```text
node scripts/inspect-one-chat.mjs --port <owner-port> --runtime <owner-runtime-uuid> --interaction <approved-scenario-id>
```

The client uses the normal session entry to obtain a panel capability restricted
to the preview route. It cannot open activity, refresh, confirm or mint a
general-purpose panel. A verified result
contains only `status`, `tokens`, `modelCalls` and `callsSha256` (SHA-256 of
the private reader's ordered JSON call array). An incomplete read or conflict
returns a refusal, not a subtotal. No automatic continuation, Save operation,
or reusable receipt is created. Confirmation is disabled in this mode. The
result is not a restoration or authority to write; any later repair requires
separate approval and a fresh verification.

#### Open WIRE in the GitHub Copilot app

`plugin/` is the WIRE plugin for GitHub Copilot. It contains:

- The **WIRE** canvas (`com.github.copilot/extensions/wire`). It opens the user's
  WIRE beside the conversation, found by its setup record (`wire-locate.mjs`), not a
  fixed port. If WIRE isn't running, opening the canvas starts it hidden, through
  `WIRE.exe start-quiet` or the host's Node.js launcher, never plain `WIRE.exe`, whose
  refusals show a desktop dialog. It's started through Windows Management
  Instrumentation, so WIRE doesn't belong to Copilot's processes and keeps running
  after Copilot quits. A failed start shows one plain reason and **Try again**.
- Setup runs on first use: opening the canvas, or asking the WIRE agent, on a
  computer without WIRE. The panel is WIRE's own update screen (`setupScreen` in
  `wire-setup-screen.mjs`, with WIRE's styles copied into `setup-styles.css`). The
  steps are Prepare, Download, Install, Start and Open, each shown for at least
  5 s. Setup installs Node.js 24 and Git (MinGit) when they're missing, each checked
  against its published SHA-256, for this user only. It adds a clone of this
  repository at the plugin's release, WIRE's prebuilt files when they match the
  release (otherwise a build), and WIRE's own launcher (the Windows host, or a
  start script in WSL). Existing folders that aren't a WIRE installation are never
  overwritten.
- Setup state is shared by every chat (`wire-setup-state.mjs`). An interrupted
  setup continues, **Cancel** and **Use Windows Subsystem for Linux (WSL) instead**
  stop it cleanly, and a cancelled setup waits until the user starts it again.
  In the CLI, the agent asks where WIRE should run; no answer within a minute
  means not now.
  Tools can pass a `view`, a WIRE page address, to open that exact page.
- Inside the panel, WIRE runs in a frame served by the plugin. The frame tells
  WIRE it's inside Copilot (`web/copilot-host.mjs`), so each Analyze row, and
  the reader's failed-calls heading, offer one **Ask the WIRE agent** control.
  Browser WIRE never gets that message and never shows the control. One click
  sends only references to the plugin: the interaction, its record reference
  and each problem call's number, tool and call ID, or no calls for a row
  without problems. The plugin selects the WIRE agent in the current
  conversation and asks it to analyze all the problems in one answer, or the
  interaction itself. WIRE
  also reports which page is open and its cards (those in view, and the page's
  first cards for a page opened above them), so `wire_current_view` can resolve "this" or
  "what I'm looking at", and which cards are hidden (as opaque references). Each
  chat's latest report, with when that page and card first showed, is also kept
  as `current-view\<session ID>.json` in the plugin's data folder
  (`wire-current-view.mjs`), so a card can be confirmed open in a chat before
  anything is asked there. Receipts of chats unreported for a week are removed. The
  plugin keeps the latest hidden list in its data folder and shares it
  across conversations. Check that tools exclude hidden cards from
  lookups and quotes, count only visible activity and give the same
  notice regardless of which cards are hidden. Compare a visible call
  with and without a hidden call to the same service. The description
  must not reveal details from the hidden call.
- Read-only WIRE tools (`wire_query`, `wire_trends`, `wire_compare_periods`, `wire_compare`,
  `wire_find_failures`, `wire_search`, …) that call WIRE's own APIs, so WIRE does the counting.
  Each result also names the one chart the answer must draw (`chart`), chosen
  from the result's shape in `wire-guidance.mjs`, and trend buckets carry their
  own labels with partial weeks marked.
  Copilot's tool permissions apply to full prompts, Search excerpts, changes
  to named report drafts (`wire_edit_report_draft`) and file writes. Only the
  user can save a report in WIRE. Outside WIRE, `wire_save_eval_cases` writes
  Markdown in `Documents\WIRE eval cases` and `wire_save_findings_deck` writes
  HTML in `Documents\WIRE decks`. Both also check the user's
  [request to save](copilot-plugin.md#what-it-asks-first).
- The **WIRE** agent (`com.github.copilot/agents/wire.agent.md`), the single home
  for the rules every answer follows. The few it shares with a chat answering with
  WIRE's tools without it live once in the `answer-rules` reference
  (`skills/wire-visualize/references/answer-rules.md`). The agent points to that
  page, and the extension's answer guidance carries it to both.
- One skill per area under `skills/`, each with its own `references/`. A new skill
  needs a line in `scripts/build-plugin-skills-table.mjs`; run that script to
  update the [plugin guide's skills table](copilot-plugin.md#skills). Keep each
  skill's `description` short (the Agent Skills limit is 1,024 characters) and
  about when to use it; put rules and detail in the body or `references/`.
- The WIRE panel's setup and start screen is WIRE's update screen, drawn from a
  copy of WIRE's own styles. After changing the update screen, its buttons or the
  screen tokens, regenerate the copy:

  ```text
  node scripts/build-plugin-setup-styles.mjs
  ```

To try the checkout's plugin, load it for one CLI run without installing it:
`$env:COPILOT_PLUGIN_DIR_ONLY = "true"; copilot --plugin-dir ./plugin -p "<prompt>"`.

To check whether a WIRE answer reached a chat as one ordinary reply, run
`node scripts/check-reply-display.mjs <events.jsonl>` on a saved chat record
(add `--json` for every field). The reply is the chat's own assistant message
with text. The WIRE agent's answer inside its task call, the completion note and
a message sent to another session aren't. Each question is reported as shown
once, shown without a WIRE result's ready text (such as the prompts to try),
shown more than once, sent only to another session, only inside the task result,
only in the completion note, or no reply. It also says who answered: the WIRE
agent handed the question (`handoff`), the WIRE agent picked for the chat
(`selected`), or the chat's own model with WIRE's tools (`direct`, with whether
WIRE's answer rules reached it before the reply). The script exits 1 when a question in a
chat WIRE took part in isn't shown once. In the Copilot app, the plugin's stop
hook (`com.github.copilot/hooks/post-answer.*`) continues a turn with no reply
once, so the answer gets posted.
Never install the plugin from a folder (this checkout's `plugin` folder or a
test build): that local copy has no marketplace, so the Copilot app's
**Update** can't replace it and the user stays on its version. If one was
installed, `node scripts/install-plugin.mjs` backs it up, removes it and
installs `wire@wire` from the marketplace; `--check` only reports.

To test the plugin in the Copilot app, use a marketplace branch, never
`main`. Set the same `X.Y.Z-test.N` version in `plugin/plugin.json` and
`.github/plugin/marketplace.json` and pin `source.ref` to the branch.
For a matching Windows host, follow the
[test build procedure](#test-a-build-on-an-existing-windows-installation)
for the branch name, stamp and host selection. Keep the stamp out of `main`.

Run `node scripts/install-plugin.mjs --channel <branch>` after each push.
The plugin stays `wire@wire` with its data. Until you run
`node scripts/install-plugin.mjs` without `--channel`, Copilot's **Update**
installs the branch instead of the release.

In the CLI, use
`copilot --agent wire:wire`. With Copilot CLI 1.0.124, the plugin's tools load
only when the CLI's experimental features are on; the Copilot app turns
extensions on itself. Turn them on once:

```sh
copilot config experimental on
```

In WSL, install
the plugin in the WSL CLI too (from the marketplace). Its tools use the Windows WIRE through WSL
interop (Windows `curl.exe`), so there's still one WIRE and one store.
Remove an older `~/.copilot/extensions/workiq-evidence`
entry first so only one **WIRE** item appears.

For an unattended chat, check the ordinary **assistant reply** for the evidence
links and any requested chart. Autopilot may ask the agent to finish on a
later turn. The completion summary can restate one finding with the same
scope and limits. It can't supply missing evidence or replace the reply.

Check that `wire_suggest_prompts` exposes the optional `choice` parameter.
For general help, the agent calls it once without `choice` and posts
the menu and four **Try asking** questions. When the user asks what
WIRE can do and which option to use, the same tool takes `choice`
and returns the decision, its limits and one or two examples without
reading activity. Check the opening yourself. The display check can
find the examples even when the decision is missing.

For a standalone question about who saves a report, the agent uses
`wire-reports` and its save guidance without a menu or activity lookup.

Users install from the marketplace in `.github/plugin/marketplace.json`
([Use WIRE in GitHub Copilot](copilot-plugin.md#install-and-turn-on)). Its entry
pins the plugin to a release tag, and the plugin's version matches that release,
so Copilot's **Update** installs exactly the released plugin. Both files are set
when a version is released; see
[Prepare a release without Actions](#prepare-a-release-without-actions).

#### Disposable fixtures and tests

A disposable fixture needs an explicit owned data directory outside source,
disabled collection timers and invented source paths. Never point it at a normal
store, existing browser profile or original history.

Browser tests set up temporary stores through
[`tests/support/helpers.mjs`](../tests/support/helpers.mjs) and close their own resources. Reuse
that pattern for tests and image capture. A different port alone doesn't create
a separate store.

### Preview documentation changes

To read **uncommitted edits**, start your clone, fork or worktree with
`npm run dev`. In **Documentation**, open the source picker beside the title
and select **This checkout**.

WIRE then reads `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, the guides in
`docs/` and their images straight from your working folder, including changes
you haven't committed. Save a file and the page updates in place, keeping your
reading position.

Guides that differ show **Edited**, and guides that don't exist there yet show
**New**. In a clone of the WIRE repository they're compared with the GitHub
main that WIRE last fetched, or with the checkout's last commit if it has no
main comparison. A fork is compared with its own last commit.

The preview uses repository filenames to check links. It reads only guide and
image contents and doesn't upload your edits. An installation started with
`npm start` from a clean clone is managed by the updater and doesn't offer the
checkout preview.

To check **a pushed branch** before merging:

1. Commit the guide and its local images together and push the branch to
   `likamrat/wire`. A branch that exists only in a fork won't be listed.
2. In an official Git-backed installation, open **Documentation**, select
   **Installed version** and search for your branch under **Find a branch**.
3. Select the branch, open the edited guide and enlarge the changed image.
   Use **View this guide on GitHub** at the foot of the article to check the
   commit. The guide list, text and images all use that revision in this tab.
4. Open the picker again and choose **Installed version** to compare. The
   branch preview doesn't install code. The installed guides change when you
   [update WIRE](#when-wire-offers-an-update) to a build that includes the edit.

## Check a change

Find browser journeys, unit tests and fixtures under `tests` by feature.
Shared helpers live in `tests/support`. For literal Search matching:

```text
npm run check
npm run test:files -- tests/search/search-text.test.mjs
```

- `check` validates JavaScript syntax, `package-lock.json` sources
  (`https://registry.npmjs.org/`, SHA-512), `package.json` install script
  decisions (`allowScripts`) and absence of project `.npmrc` registry overrides.
  Runtime validators and focused tests cover inputs.
- It checks skill and agent wording, 24-word copies across files regardless
  of wrapping, and [word limits](../.github/skills/wire-skill-writing/scripts/instruction-limits.mjs)
  per entry and reference group. Count whitespace-separated words including
  frontmatter. The development total covers all `.github/skills` Markdown
  (including assets) and `AGENTS.md`.
- Run `test:files` from the root with explicit in-repository test files.
  Empty lists, globs, directories and missing paths fail. Pass options as
  `--test-*=value`, for example `--test-name-pattern=<pattern>`.
- Use `npm test` for broader coverage. Report scenarios, failures and skips
  in your pull request.

**Integration:** From the candidate root, set `$base` to a separate trusted
export of the last accepted tree. Each limit is the lower of the published
ceiling and the accepted word count. Only the user can raise limits or approve exceptions.

Save `node "$base\.github\skills\wire-skill-writing\scripts\check-instructions.mjs" --changes`
privately. Preserve each JSON row's `path`, `change`, `removed` and `added`
ranges. Add `owner`, `winner` (including preserved behavior), `counterexample`
and `replaced` for every changed decision, including plugin code and hooks.
In `replaced` quote each changed side (two words and eight letters or digits
minimum, `+` prefix for additions, array for multiple quotes).

Build runs `node "$base\scripts\check.mjs" <review.json>` even for `[]`.
Require exit zero, `WIRE integration passed` and [independent review](../.github/skills/wire-skill-writing/SKILL.md)
of every changed rule. Local `npm run check` cannot approve integration.

### Review a coordinated change

Link each [review](../.github/skills/wire-review/SKILL.md) history from
the handoff. `$history` names a private JSON file with `cause` (`$cause`)
and ordered `attempts`. For one initial attempt add `"limit": 1` and
the user decision reference `source`.

```powershell
node "$base\scripts\check.mjs" --before-code $cause $history
node "$base\scripts\check.mjs" --reviewed $cause $revision $plan $history
```

1. Append `number` (from one), distinct `coordinator`, `worker` and
   `reviewer` IDs, `assumption`, `challenge` and `agreement` reference.
   Run `--before-code`. Save its plan hash as `$plan`.
2. Log full commit `revision` before submission. Add `verdict` (`accepted`
   or `rejected`) and `evidence` reference. Run `--reviewed` before acceptance.
3. Preserve verdicts. Attach `recurrence` evidence if accepted work fails.
   Beyond the limit, continue numbering with `reopen` on the first additional
   row: `source`, `failedAssumption`, `alternative` and authorized `limit` (one or two).

Stop on failure. Build verifies both receipts and revision per cause.
Independently verify identities, decisions, timing, history and proof.
These commands grant no authority and never replace integration.

### Focused qualification checks

| Change | Command | What it covers |
| --- | --- | --- |
| Production installation | `npm run test:packaging` | Builds the browser assets, then checks the packaged browser and local Search against the same disposable install. |
| Analyze homepage ordering | `node --test tests/analyze/analyze-layout.qualification.mjs` (after building the browser assets) | Playwright exercises both arrows for each widget in both renderers. It checks full-width and paired widgets against the Settings preview on wide and narrow Analyze tabs, then restarts Chromium to verify the custom and restored layouts. Uses invented records. |

### Checks that need an explicit environment

Use a fresh PowerShell session for each:

- **Browser zoom:** With Chrome installed and the client built, set
  `$env:WIRE_CHART_NATIVE_ZOOM = '1'`. Run
  `node --test --test-concurrency=1 --test-name-pattern="actual 200% browser zoom|complete filter qualifications until reset \(native zoom\)" tests/analyze/analyze-entry-layout.browser.test.mjs tests/trends/chart-reference-integration.browser.test.mjs`.
  These checks zoom the browser itself, not just the page font.

### Changing a Copilot journal format

Run `npm run test:history-compatibility` when changing source recognition,
retention or historical recovery. It uses invented journals and disposable
stores.

It compares normal collection with recovery from the **same original events**
after the connector mapping arrives late. Compare the originating prompt,
author, call, start, completion and outcome, not just the count. A start without
an end can be retained as unknown by collection; it isn't independently
recoverable as a completed call.

For a newly observed layout:

- Add the smallest invented example to the existing fixtures.
- Keep an older layout in the comparison, and include a counterexample that
  would change attribution or exclusions.
- A new field isn't safe merely because the current collector ignores it.
- An unfamiliar record after a valid call must not produce an empty-success
  response or leave the earlier call available for confirmation.
- No test should require someone's real history or permission to replay it.

### Browser build and React evaluation

`npm run build` creates local, content-hashed browser modules in `dist/client`.

- Normal startup serves these assets from the existing Node server. It doesn't
  run a Vite server or need development dependencies at runtime.
- The panel bootstrap stays private and uncached.
- A missing build or a source/build mismatch fails explicitly. Rebuild rather
  than falling back to older code.
- Pre-paint theme and navigation preferences stay in the small inline
  bootstrap.

#### Routes and addresses

`lib/page-path.mjs` lists the shell's exact GET paths. `/` is Analyze; `/analyze`
and a single trailing slash are accepted aliases.

- A recognized legacy route fragment is replaced in the same history entry.
  Ordinary document anchors aren't routes.
- Don't add a catch-all SPA fallback. Assets, APIs, saved files and unknown
  paths must keep their own handling and access checks.
- The bundled and React clients use the same route controller. Its public query
  identifies destinations such as a Settings category, Help topic or saved
  report.
- Dates, filters, sort, pagination and chart controls stay off the address and
  links. Only validated display choices can survive a reload in that tab's
  history entry; record-derived selectors and Search text stay in authorized
  page memory.

A `privateView=required` marker carries no data or authority. Private state and
a modified-click handoff live only in the authorized page; copying the marker
can't recover them. An ordinary saved report link names the saved bundle, not
permission to read it.

An ordinary retained interaction may use `/request?record=…`. Its locator
(`interaction-bookmark-v2-…`) is a purpose-separated HMAC using the store's
existing pseudonym key, the deletion epoch and the exact record identity. So a
link keeps opening the same card on the same store across restarts, updates, a
new WIRE sign-in and collection-setting changes. It opens only while WIRE is
signed in, and stops after any deletion or in another store.

- Resolve it only in the currently admitted snapshot, with no lookup API,
  separate registry or write.
- A missing or ambiguous match is unavailable.
- Earlier `interaction-bookmark-v2-…` links also depended on the source
  binding and the local WIRE sign-in state. Each record's `earlierBookmarks`
  lists one link for `initial` (before the first sign-in) and one for each
  completed sign-in's operation ID. While the collection settings match,
  the page and plugin open the same card and continue with the current link.
  Deletion invalidates these links too.
- An `interaction-bookmark-v1-…` link was bound to the access generation,
  which changed at every start. It never resolves. The page directs you
  to open the card from Analyze.
- Search-owned reads, exact calls and other private scopes don't become ordinary
  bookmarks.

#### Run the React renderer

For React evaluation, use the [feature checkout launcher](#run-a-feature-checkout-beside-main).

For an already managed, explicitly owned evaluation store, set
`WORKIQ_EVIDENCE_DATA_DIR` to its absolute path and use
`npm start -- --development-frontend react --port <unused-port>`. Without an
explicit store, this lower-level React command refuses startup; it never
silently adopts the normal default store.

To offer **Verified records only (day incomplete)** on one Copilot-only runtime,
append `--verified-record-recovery` to its startup command.

- The option lasts only for that process. It doesn't change the store, approval,
  collection policy or default strict selection.
- Omitting it leaves verified-record recovery unavailable. See
  [explicit recollection](collection.md#explicit-recollection).

#### How the React shell is composed

The single React shell composes the header and navigation, Analyze overview and
activity, filter panel, Search and contextual reader.

- Existing chart, evidence, select-control and Search controllers are explicit
  native DOM adapters, not parallel authorities. React-owned structure and
  native-owned content don't replace each other's children.
- `web/frontend/workspace-state.ts` owns accepted evidence and scope, pending
  reads, navigation and reading generations, date drafts and return positions
  for both entries.
- Only public destination and readiness metadata enters the shell's React
  subscription. Private content stays fenced by the shared transport and its
  owned presenters. Reader exit releases response hosts as well as text
  readers.
- The compact Analyze hierarchy shares one accepted period, keeps actual scope
  qualifications visible and keeps complete breakdowns below full-width
  evidence.
- Trends, Reports, Compare and Settings still use their existing feature
  controllers.

Omitting the flag keeps the bundled established renderer. This development
selection isn't authorization to replace a live runtime.

#### Synthetic frontend check

For an isolated synthetic check without starting a normal store, install the
Chromium build for this checkout's Playwright version if it's missing:

```text
npx playwright install chromium
npm run test:frontend
```

This type-checks, builds and exercises both entries, including exact Search
Open/Back, accepted, failed and held filter reads, later navigation intent,
retired actions and cross-panel withdrawal with the reader, Search and filters
present.

- Repeated complete journeys check mounted-shell identity, released response
  hosts and stable connected DOM and listener counts.
- Raw heap and DOM-counter samples are also recorded. Browser-native input edit
  history isn't application-owned DOM leakage.
- `WIRE_FRONTEND_PROOFS` can name a private output directory for screenshots.
- `WIRE_FRONTEND_BROWSER=msedge` selects an already installed Edge for the
  evaluation fixture only; the bundle test still uses Playwright's Chromium.
  Neither test downloads a browser.

The `startServer` library keeps its inline compatibility entry when `frontend`
is omitted, for existing serialization-based fixtures. New frontend proof must
explicitly use `frontend: "bundled"` or `"react"` and the real build. Don't treat
an inline fixture as proof of the packaged browser entry.

#### Compare counts with main

1. Prepare this checkout and a separate trusted reference checkout for normal
   startup (`npm ci` and `npm run build --if-present` in each).
2. Set `WIRE_COUNT_REFERENCE_ROOT` to the reference checkout's absolute path.
3. Run `node --test tests/evidence/count-parity.qualification.mjs` here.

It launches the reference normally and this checkout in contributor mode on
ephemeral ports, approves the same invented source in two disposable stores,
and checks call and interaction identities as well as the counts shown across
pages and filters. It doesn't connect to either running installation or copy
personal history.

#### WSL portability

For source-reader changes, the opt-in `tests/collection/wsl-portability.qualification.mjs`
suite runs from Windows against an owned WSL installation of the same revision.
Set `WIRE_WSL_DISTRO`, `WIRE_WSL_NODE` and `WIRE_WSL_SOURCE` to its distribution
name, absolute Linux Node executable and checkout path. It uses invented sources
and disposable stores to check concurrent readers, restart, incremental reads
and refusals; the Windows helper requirement above still applies.

#### Packaging

Packaging changes have a separate lane:

```text
npm run test:packaging
```

It creates a disposable production-only installation and verifies saved-PDF
text extraction without development dependencies. Run it separately from other
installation or browser checks. `npm test` doesn't include it.

## PDF and browser tools

PDF generation uses the pinned Playwright runtime dependency and a local
browser: Playwright's Chromium, or the installed Microsoft Edge when Chromium
can't start, for example because a managed computer blocks its download.
To install Chromium:

```text
npx playwright install chromium
```

This is an optional browser download. HTML, JSON and Markdown don't need it. If
neither Chromium nor Edge can start, Save names both; install either one, or
deselect PDF and prepare the report again.

Saved-PDF reading uses PDF.js locally and doesn't need Chromium. It reads the
text layer, not OCR; no remote conversion service is used.

Rules for documentation images:

- Use an existing synthetic fixture, ordinary Playwright interactions and the
  unmodified normal renderer.
- Capture only useful states, and inspect every image for readability and
  private data.
- Close the owned runtime and browser, and remove its temporary store.
- Keep fixture provenance with capture evidence. Add a visible caption only when
  it helps explain the task.
- Application screenshots in Markdown use the GitHub Primer palette in Light
  mode and the browser's light color scheme. The capture sets all three and
  checks, before each image, that Primer's Light colors resolved in the page.
  It never changes saved reports or anyone's own WIRE. Theme-aware diagrams
  and brand assets keep their light and dark variants.
- Capture at device scale 2 and frame the part of the screen the text
  describes. Never enlarge a smaller capture.
- An image narrower than about 880 CSS pixels uses an HTML `img` element whose
  `width` is half its pixel width, so GitHub and the embedded Guide show it at
  its natural size. Wider images use ordinary Markdown and scale to the column.
- Optimize PNGs losslessly before committing. The installed Guide reads at most
  16 MiB per image and 32 MiB of images per guide.

### Capture documentation screenshots

[`tests/documentation/documentation-screenshots.mjs`](../tests/documentation/documentation-screenshots.mjs)
captures Analyze, the reader, Trends, Search, reporting, comparisons, Settings
and the embedded Guide with invented activity and disposable saved reports. A
second test captures the first-connection welcome and the new-source review in
**Settings > Sources** from an invented, unapproved Copilot app, with invented
CLI detection in place of this computer's profile and WSL. It never approves
a source, and it shows an ordinary Copilot home in place of the temporary
fixture paths.
A third test captures the WIRE panel and its **Ask the WIRE agent** rows for the
plugin guide. The plugin's own panel server frames WIRE on the invented activity;
Ask is answered locally and never reaches a chat.

1. Set `WIRE_DOC_OUTPUT` to an owned image directory and `WIRE_DOC_PROOF` to a
   separate private evidence directory. Set `WIRE_DOC_DAY=2026-11-27` to keep
   the dates the guides cite; the fixture and the browser's clock then start on
   that day. Without it, the activity is dated from today.
2. Run:

   ```text
   npm run build
   npm run test:files -- tests/documentation/documentation-screenshots.mjs
   ```

3. Inspect the captures before copying the applicable PNGs into `docs/images`.
   Keep receipts and extra proof images out of source.

To capture a subset, set `WIRE_DOC_CAPTURE`:

| Value | Captures |
| --- | --- |
| `widgets` | Count/share widgets and the prompt reader only: Analyze, the README overview, the reader with its token breakdown and its maximized view, Search over Analyze and live period comparison with its prompt sizes, without unrelated report journeys or screen captures. One synthetic saved report supplies the Search example. |
| `reports` | Report choices, reading, prompt sizes, copy inspection, file views and Save/Open, without recapturing Analyze, comparisons or Settings. |
| `analyze` | Analyze's figures and charts, an interaction row and its reader, the token breakdown and the README overview, without creating saved-report fixtures or visiting unrelated destinations. |
| `cards` | The `analyze` views plus the maximized reader, the draft picker, Search, and the **Hidden** tab with its restore actions. |
| `plugin` | Only the WIRE panel and the Ask rows for the plugin guide. |

The capture uses the feature checkout's compiled React renderer and needs
committed product source. It uses an available loopback port with collection
timers disabled, and closes its browsers, runtimes and temporary stores. The
fixture runs without the update launcher, so the capture gives WIRE's update
status this checkout's latest release tag and its commit; otherwise the account
menu would leave out **What's new**. It records source and fixture hashes,
image hashes and sizes, the supplied release, and inspected file formats in the
private evidence directory. To run only the connection captures,
add `--test-name-pattern=connection` after the file name.

#### Individual controls

For a change to an individual control, use its existing browser test rather than
rebuilding every documentation image. These tests take a private output
directory. Their images are proofs: publish guide images only from the
documentation capture above, so every one uses the same palette.

| What changed | Browser test | Output variable |
| --- | --- | --- |
| Keyboard paging or file controls | `tests/navigation/appwide-controls.browser.test.mjs` | `WIRE_VISUAL_PROOFS` |
| Settings search | `tests/settings/settings-search.browser.test.mjs` | `WIRE_SETTINGS_SEARCH_PROOFS` |
| Daily charts, sizing, dates or the return from a call | `tests/trends/trends.browser.test.mjs` | `WIRE_TRENDS_PROOFS` |
| Brand, navigation or avatar | `tests/appearance/branding.browser.test.mjs` | `WIRE_BRAND_PROOFS` |

For sidebar motion on populated charts, run
`node --test --test-name-pattern="populated Trends sidebar motion" tests/trends/trends.browser.test.mjs`.
Set `WIRE_TRENDS_PERFORMANCE` to a private JSON file for timings, or
`WIRE_TRENDS_PROFILE` for the Chromium CPU profile. For an actual divider drag,
build first and run `node --test tests/navigation/sidebar-resize.qualification.mjs`.

## Troubleshoot a local run

| What you see | What to check |
| --- | --- |
| WIRE cannot start because the port is owned | Use the existing WIRE window, or stop the WIRE process you started before restarting. |
| `npm ci`, plugin setup or an update stops with an npm code such as `EALLOWREMOTE` | Setup and updates name npm's code and reason. WIRE's lockfile uses public npm registry addresses, which npm fetches through the registry your computer is configured to use; that registry must provide the public npm packages. Don't add a project `.npmrc` to change it. |
| Plugin setup couldn't reach nodejs.org | Install Node.js 24 or newer yourself, then run setup again. |
| The page opens but no activity appears | Review the source paths and history window in Settings. Open Collection status for missing or unsupported history. See [Connect local history](user-guide.md#connect-local-history). |
| "Collection cannot check history" appears | Open Collection status for the failing source operation and reason. Retained activity stays available. A transient metadata change can recover on the next ordinary collection interval; investigate persistent failures using the [status diagnostic guidance](runtime-access.md#check-a-background-return). |
| Returning to a tab briefly shows "Checking WIRE access" | A current access watch should keep the accepted view. If the watch can no longer establish fresh authority, WIRE must confirm access again. For recurring interruptions, use the [access-watch diagnostic guidance](runtime-access.md#check-a-background-return). |
| WSL reports that the Windows source reader is unavailable | Make an existing Windows Node 24+ executable available as `node.exe` through WSL interop, and check access to the selected Windows paths. Do not copy the live database or share WIRE stores as a workaround. |
| PDF preparation cannot find a browser | WIRE tries Playwright's Chromium, then Microsoft Edge. Install Chromium with the command above or install or update Edge, or deselect PDF and prepare the report again. Other formats do not need a browser. |
| A save or deletion has an uncertain result | Use its status/result check. Do not repeat the action to see whether it worked. See [collection and recovery](collection.md#refresh-and-uncertain-outcomes) or [report saving](reporting.md#save-and-reopen). |

## WIRE development skills

The [skills landing page](../.github/skills/README.md) explains when to use
each optional WIRE skill. In a Copilot session opened in this checkout,
ask for one by name, for example, "Use wire-local-search to fix Search highlighting."
Copilot can also select a relevant skill from its description; GitHub's
[agent-skills guide](https://docs.github.com/en/copilot/concepts/customizations/agent-skills)
explains that mechanism.

No global installation or extra app configuration is needed. If an existing
session still shows an older skill catalog, use a new session in this checkout.
Human contributions do not require Copilot or skills.

## Find the owning code

| Work | Entry points and contract |
| --- | --- |
| Collection and persistence | `lib/source-discovery.mjs`, `source-reader.mjs`, `source-metadata.mjs`, `collector.mjs`, `collector-io.mjs`, `store.mjs`, `paths.mjs`; [collection](collection.md) |
| Access and uncertain effects | `lib/runtime-access.mjs`, `client-transport.mjs`, `web/client.mjs`; [runtime access](runtime-access.md) |
| Canonical evidence and filters | `lib/analytics.mjs`, `activity-analytics.mjs`, `activity-projection.mjs`, `service-categories.mjs`; [report meanings](report-contract.md#evidence-and-membership) |
| Search | `lib/search-text.mjs`, `search-retrieval.mjs`, `search-corpus.mjs`, `live-search.mjs`; [Search](live-search.md) and [corpus](search-corpus.md) |
| Reports | `lib/export.mjs`, `report-visibility.mjs`, `report-facts.mjs`, `report-artifacts.mjs`, `product-report.mjs`, `pdf.mjs`; [report contract](report-contract.md) |
| Local HTTP server and routes | `lib/server.mjs`; [runtime access](runtime-access.md) |
| Screens | `lib/render.mjs`, `web/client.mjs` and existing surface owners; [shared design](design.md) and [interaction behavior](interaction-design.md) |
| WIRE plugin | `plugin/`; [Use WIRE in GitHub Copilot](copilot-plugin.md) |

Read the contract for the boundary you change. Use source and tests for exact
schemas rather than copying them into another guide.

When changing bundled assets, keep their license notices intact, including the
[Asta Sans OFL](../assets/fonts/OFL.txt), React Icons MIT and Lucide ISC/Feather MIT notices.
Add icon roles to `web/icon-roles.mjs` and named `react-icons/lu` exports to
`scripts/react-icon-selection.mjs`. Run `npm run icons:generate` and commit the
generated SVG catalog; `npm run build` checks it against the installed package.
The packaged DOM and native renderers use this catalog without React roots,
an icon font, an external request, or a development dependency at startup.
