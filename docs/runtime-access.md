# Runtime access

`createCopilotRuntimeAccess` owns the local WIRE access gate. Normal startup
reserves the loopback endpoint before initializing it, with enforced
`collectionMode: "copilot-only"`.

A new store starts locally signed in; an explicit sign-out remains saved.
This gate does not approve a source. Incompatible stored state is refused
without resetting it. See [collection](collection.md) for storage and source permission.

Client changes need the [bootstrap protocol](#bootstrap-and-capabilities),
[access watch](#one-latest-state-watch) and [withdrawal rules](#client-publication-and-withdrawal).
Collector changes also need the [writer-admission contract](#collector-and-writer-admission).

**Contents**

- [Authority and operation effects](#authority-and-operation-effects)
- [Bootstrap and capabilities](#bootstrap-and-capabilities)
- [One latest-state watch](#one-latest-state-watch): [check a background return](#check-a-background-return)
- [Client publication and withdrawal](#client-publication-and-withdrawal)
- [Local WIRE account commands](#local-wire-account-commands)
- [Collector and writer admission](#collector-and-writer-admission)
- [Existing owner responsibilities](#existing-owner-responsibilities)
- [Fixture bindings](#fixture-bindings)
- [Check an access change](#check-an-access-change)

## Authority and operation effects

| State/change | Retained reading | Acquisition |
| --- | --- | --- |
| Current WIRE access | Still needs the relevant source/account and response authority | Still needs the source's approval and enabled policy |
| Pause | Preserved | Automatic acquisition stops; approved explicit GitHub manual checks remain separate |
| WIRE sign-out | Withdrawn across panels | Stopped without deleting evidence or signing other apps out |
| Account/generation replacement | Old publication is retired; new reads must requalify | Old leases cannot be rebound |

Presentation identity is not source permission. Browser data, a copied lease,
configuration, a successful page load or a recorded capture generation cannot
grant backend authority.

## Bootstrap and capabilities

| Entry | Contract |
| --- | --- |
| `GET` of `/`, `/analyze`, `/trends`, `/reports`, `/compare`, `/settings`, `/request`, `/collection-status`, `/help` or `/documentation` at the canonical `127.0.0.1` origin | Current renderer with one newly issued panel capability; named pages also accept a single trailing slash |
| `GET /` with the exact `localhost` host and actual port, no Origin header | Once ready, empty redirect to the canonical root; no capability or private content |
| `POST /api/session` | Independent-client handshake; exactly `{}` and `X-Wire-Session-Protocol: 1` |
| Invalid/missing/duplicate protocol | 409 `WIRE_CLIENT_UPDATE_REQUIRED`, before allocating authority |
| `/health` | Readiness check without allocating a panel |
| `/api/session/release` | Release the caller's own capability after its work/recovery ends |

The handshake returns exactly `{capability,runtimeId,accessBootstrap}` with
matching runtime IDs. The descriptor is immutable for that runtime, with
schema 1, enforced/unbound mode and, when applicable, the exact collection
mode. Explicit unbound is a validated compatibility mode, never inferred from
a missing or failed watch. Enforced renewal cannot silently downgrade.

Protocol metadata isn't authentication. Host, origin, JSON and fetch-site checks,
random capabilities, TTL and the 128-panel limit still apply.

- Each page GET allocates a capability, including on reload. Fetching HTML alone
  doesn't register an update blocker; a managed browser view participates after
  it uses its capability.
- Each awake participating view must fence its own edits and acknowledge the same
  update operation before one launcher restarts the installation. The
  notification carries no private data and can't authorize an update or renew
  data access.
- A normal operator restart ends the original document's updater authority. A
  still-open tab can **observe** release availability only after the access
  transport independently qualifies the replacement runtime. The launcher
  verifies an expiring, page-specific receipt bound to this installation,
  store, port, channel, build and executed client entry. This read uses the
  saved automatic-check preference and shared deadline. It cannot change a
  preference, install, acknowledge another view's readiness or replay any
  earlier operation. A clean document fences interaction before asking to
  reopen. Once verified, its connection cannot start new work. It uses the
  parked-page wake path to load its original address, where a fresh browser
  panel participates normally. No old capability is promoted and no update
  receipt is invented. A document reporting unfinished work, or an older
  observer that didn't report its state, still holds installation.
- On a clean departure, a verified browser page releases only its original
  panel. A verified clean page receiving a native browser freeze can park its
  participation in this instance. It cannot use its capability to resume work
  until it rejoins. On wake, it checks the runtime at the original address;
  if replaced, the new document verifies its actual installed build. A late
  freeze notification cannot undo a later wake.
- An unfinished edit, unconfirmed operation, unverified page or failure to
  deliver the clean freeze leaves the blocker in place. Merely being hidden,
  unreachable, or expired is never enough to classify a view as clean.
- If the browser can't deliver the release, the ordinary session expires after
  inactivity. Expiry doesn't clear a managed installation's update interlock.
- If a clean document leaves while its first update status is in transit, its
  departure is accepted only for that document's still-live original runtime
  grant. A suspended document or one with unresolved work doesn't take this
  path.

**Update and restart** installs once on this instance. Windows follow the
replacement at their original address. A managed reader that has checked for
unfinished work can stop participating in the restart decision: it first
guards input locally, then tells its original runtime that it is only reading.
It still listens for releases. Navigation does not ask to edit. When a user
enters an editor, that document requests permission asynchronously. Reading
and navigation remain available while it waits. WIRE doesn't buffer typing or
queue Save: after permission arrives, only a new edit or action can proceed.
If the runtime refuses, it shows the reason without changing the draft. Once
an update starts, a new edit can't race it. Sequence numbers keep a delayed reading
request from retiring a later editing permission. Neither message contains
field values or authorizes a save. In Reports, browsing date ranges or calendar
months needs no editing permission. A range change must be admitted before it
can replace the draft dates or invalidate a prepared preview.

A lost reading announcement, an unqualified older client or an editing document
without a confirmed release keeps its interlock. A missing reply is not proof
that a closed or disconnected editor finished. Resolve real unfinished work in
its original view; do not replay an uncertain restart. An earlier installation
doesn't acquire this behavior until it is actually running the new code.

There's no general HTML fallback for other paths, files, APIs or methods. The
localhost spelling is only an entry redirect for root navigation; fragments stay
with the browser. It isn't an alternate API or write origin. Requests with an
Origin header, a non-root path or non-navigation fetch metadata keep the
existing rejection, and the destination never comes from forwarded headers.

Every client must match this protocol and its runtime client. A successful
server start does not make an incompatible adapter safe to use.

The registered canvas targets only the selected canonical loopback port.

- It checks the health identity against the enforced handshake and pins that
  runtime for its action owner. A restricted unbound preview or a replacement
  process isn't a continuation.
- Its embedded browser obtains a different panel from the same server.
- Agent report previews aren't browser disclosure approval.
- Source checks stay in the normal browser flow. The canvas doesn't advertise
  the unsupported legacy history import or network diagnostic writes.

## One latest-state watch

`POST /api/access/watch` accepts exactly schema 1 and
`after: null | {runtimeId,authorizationRevision}`. It supplies current runtime,
generation, WIRE/retained/collection state, fixed timing metadata and admitted
collection-mode/control extensions. Cursor fields control waiting, not access.

There is one pending watch per capability. A valid replacement retires the
prior request; invalid input does not displace it. Null, older or foreign-runtime
cursors return current state; future revisions within the same runtime reject.
The server holds a current cursor for at most 1,000 ms. Watches do not renew
capability `lastUsed` or its TTL.

The client's freshness expires **5,000 ms from watch request start**, not
response receipt. Check monotonic freshness on dispatch, decode, publication
and resume; late timers/responses cannot extend it. Status/watch are safe
control observations, not independent private-read grants.

On delivery, validate the incoming watch against its own request-start deadline,
not the preceding observation's deadline.

- A still-fresh, same-generation watch can preserve an unretired view after a
  renderer pause. It can't revive a token already withdrawn by an expiry check,
  logout, generation change or page departure.
- If delivery leaves at most two maximum server waits of freshness, the next
  watch uses a null cursor for an immediate current-state response. This
  reserves room for the wait and its delivery; ordinary long polling resumes
  once freshness is replenished.
- This adds no overlapping watch, timer or capability renewal, and changes
  neither the five-second bound nor capability TTL.

| Transition | Client effect |
| --- | --- |
| Hidden tab with current authority | Keep the watch and accepted content |
| Page departure | Suspend publication |
| Failure, expiry, logout or generation loss | Clear private owners, including hidden ones |
| Readiness returns | Allow new authorized reads; do not restore old DOM, queries or mutations |

A hidden tab is not necessarily a suspended renderer. If the browser stops
delivering responses or running the client long enough that no current watch
can establish fresh authority, return must clear the old view and confirm access
before reading again. Keeping the watch active avoids needless blanking; it
cannot guarantee uninterrupted reading across server unavailability or expired
authority.

Withdrawal cannot erase copies already made outside WIRE.

### Check a background return

For a recurring interruption, distinguish the loaded client from the serving
version. Capture the first visible frame together with visibility/watch timing;
eventual restoration alone does not establish a fix. Check whether fresh
authority was available at return before treating either retained content or
clearance as a defect.

Returning to a visible tab also requests current collection status. That read
can overtake an earlier poll, so only the newest poll in the current operation
generation may:

- publish status or errors;
- accept source-control status;
- schedule the next poll.

This also fences its pending detailed issue read. Detail reads started by
entering Collection status capture the same poll generation.

A Settings write takes over responsibility for restarting ordinary polling when
it completes, including on failure. Fresh status neither retries that write nor
settles an unconfirmed outcome.

Collector failures and recovery can leave the evidence revision unchanged, so
that revision alone can't order these responses. A retired response must
neither bring back an old warning nor hide a newer failure.

`Collection cannot check history` reports a collector failure, not a recorded
tool failure or proof of sign-out. For example, `COLLECTION_SOURCE_CHANGED`
at `source-read` / `metadata-read` means approved metadata changed during its
bounded read and was refused. An enabled collector can recover on its next
ordinary interval without Refresh or reapproval. Persistent failures still
need their actual source error investigated; retained evidence and frozen
report facts are not rewritten to clear a warning.

## Client publication and withdrawal

The callable transport owns `publicationToken`, `isCurrent`, `accessState`,
`subscribeAccess`, `startAccess` and `suspendAccess`. Tokens must be defined,
non-null and synchronous; only literal `true` from the current check admits.
Missing methods, promises and truthy objects are not an unbound fallback.

For each asynchronous read:

1. Capture the original authority before starting work.
2. Recheck after every await and reentrant callback, before paint, error/finalizer
   effects, navigation, focus/scroll, image/frame completion or Search delivery.
3. Require matching `X-Wire-Runtime` and `X-Wire-Generation` response stamps.
   A new token cannot make an old continuation current.

Withdrawal closes publication **before** owner teardown. Each owner must
synchronously and idempotently:

- Abort owned reads/timers and retire callbacks.
- Clear held `Text.data` and `Attr.value` before detaching nodes; removing a
  parent alone is not erasure. Retire private select options and Copy/tooltip getters.
- Drop models, selections, queries, previews, object URLs and return preparations.

Withdrawal invokes no ordinary Back, Cancel, Save, recollection, deletion or
remote-preview cancellation. Clearance failure keeps publication closed.
Static navigation, headings, safe preferences and original opaque recovery
identities can remain; resume permits fresh intent, not cached private data.

Enforced reconnection never retries an old private path. Validated
unbound-to-unbound renewal keeps that mode's limited reading intent, but Search
still retires its old stream/receipt and uses a fresh read. Neither mode
automatically retries a mutation. Canonical routes are navigation intent, not
permission; lost private narrowing requires explicit recovery or an explicit
open-without-selection choice, never silent broadening.

## Local WIRE account commands

The existing account presenter uses backend-projected actions and the shared
control owner. `/api/access/command` takes schema, action, original operation
ID and generation. `/api/access/receipt` reads only the original owner's exact
operation. Status and these safe control reads remain usable while signed out;
private domain recovery still requires retained access.

`controlToken` and `isControlCurrent` are separate from private publication.
They preserve original command recovery across sign-out but retire on
capability/runtime replacement. Tokens are local call options, never request
JSON, headers or URLs. A replacement capability cannot adopt a receipt.

Capture the intended action before preflight. A delayed Sign out gesture must
not become Sign in after another panel changes state; repeated key/pointer
events cannot issue the opposite action. No mutation runs on readiness, focus,
status or receipt completion.

After dispatch, missing, pending or mismatched receipts remain unknown.
Read the original receipt rather than submit another command. Current state
may justify reading it but does not establish that operation's result. The
backend remains the only durable gate; a presenter flag is not sign-out.

## Collector and writer admission

The common lock order is:

```text
recorder coordination, where required
  -> collector settings/quiescence
    -> lifecycle admission
      -> board writer
```

1. Obtain a genuine acquisition lease before discovery or source reads.
   Source I/O stays outside lifecycle admission.
2. Inside final admission, recheck source configuration, operation epoch and
   original request authority.
3. Commit evidence, consented replies, checkpoints, index and manual receipt
   in that order. Finish the whole admitted commit before acknowledging queued sign-out.

| Failure boundary | Required response |
| --- | --- |
| Evidence commits but reply/checkpoint work fails | Report uncertainty. Admission orders work; it is not rollback or a multi-file transaction. Canonical identities support deduplicated continuation. |
| Settings may have persisted before failure | Close stale acquisition authority and read committed status; do not replay configuration. Settings persist before lifecycle adopts the committed pair. |
| Deferred scheduler work | Use the existing collector-owned async resource, outside listener reentry context. Add no second queue, timer or writer. |

Callbacks inside lifecycle admission must not reenter it or acquire an inverse
lock. HTTP request checks run after body parsing and again at actual queued
admission; expired/released panels cannot gain authority while waiting.
Releasing a panel after dispatch does not cancel an already-admitted effect.

Backend response revocation after dispatch suppresses private payload and
reports `wire_access_outcome_unknown`; transport keeps it unknown even when
an authentication status is involved. Only proved pre-dispatch refusal is
not-started. Backend response fencing cannot clear already-sent client bytes;
client withdrawal is independently required.

## Existing owner responsibilities

| Owner | Keep on withdrawal | Clear or retire |
| --- | --- | --- |
| Collection Settings | Unsent safe window/frequency draft; original write uncertainty | Source paths/baselines, private status/errors and old read/write callbacks |
| Reply saving | Original response-capture operation/token and unresolved outcome | Consent/source snapshots, payloads, private drafts and old detail callbacks |
| Reports (including reports from period comparisons) | Minimal original Save identity/fingerprint and uncertainty | Titles, masking terms, copy overrides, prepared bytes and private frames |
| Deletion/recollection | Original opaque operation/token and unknown result | Targets, counts, source lists, previews and return-focus references |
| Recorder | Original attempt recovery | Confirmation body, timers and detached Send callbacks |
| Search | Only intent allowed by its current explicit lifecycle contract | Results, receipts, private history/preparations, open documents and obsolete callbacks |

Collection configuration has no owner-local opaque receipt; preserve its
explicit read-current recovery rather than invent one. Fresh status and late
old success do not settle an unknown write. Report Save recovery fingerprints
the original identity without keeping raw private titles/bodies; shared
history reads must be fenced too.

## Fixture bindings

`createFixtureRuntimeAccess` is explicitly temporary, with matched source/store
paths and disabled timers. A top-level read binding alone does not qualify
fixture writers; the joined collector must use the same access object.
Routes withheld by the fixture policy remain withheld.

Fixture descriptors cannot activate unsupported sources.
An unavailable source dependency is not an empty or GitHub-only all-source cohort.

## Check an access change

Use the tests for the affected boundary: [runtime access](../tests/accounts/runtime-access.test.mjs)
and its [watch](../tests/accounts/runtime-access-watch.test.mjs), [collector access](../tests/collection/collector-access.test.mjs),
[client access](../tests/accounts/access-client.browser.test.mjs) or the [account gate](../tests/accounts/account-gate.browser.test.mjs).
For withdrawal, include the affected operation, such as a
[pending write](../tests/accounts/mutation-withdrawal.browser.test.mjs). Check backend admission
and client clearance together, including late responses and a second open panel.
Use the enforced fixture when testing enforced access, not a substitute
unbound descriptor.
