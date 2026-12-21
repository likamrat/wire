// The Copilot app changed its chats while WIRE read or saved them, even after WIRE read again within the check, for
// example a chat an agent is still writing. Each check reads again; this long without one completing is a failure.
export const SOURCE_CHANGE_SETTLE_MS = 5 * 60 * 1000;
// Shared, serialized presentation contract. Local history coverage is not an action outcome.
export function createCollectionStatus() {
    const dispositions = {
        eligible: "Copilot chats with a verified local history location",
        archived: "archived Copilot chats",
        "unmapped-invalid-id": "Copilot chats with an invalid identifier",
        "nonlocal-not-read": "Copilot chats hosted elsewhere",
        "ambiguous-project-mapping": "Copilot chats linked to more than one project",
        "unmapped-workspace-session": "Copilot chats without a verified workspace link",
        "unmapped-workspace-type": "Copilot chats with an unrecognized workspace type",
    };
    const reasons = {
        missing: { label: "Saved Copilot chat history file not found", explanation: "WIRE could not find this chat's saved history. It cannot collect new activity from the missing file; previously collected activity is kept.", guidance: "Refresh cannot restore a missing file. Review the source location only if you moved the Copilot history folder.", aliases: "missing absent ENOENT" },
        permission: { label: "Access denied to saved Copilot chat history", explanation: "Your computer blocked WIRE from opening this chat's history. New activity from it cannot be collected until access is restored.", guidance: "Check access to the approved history folder, then try Refresh. WIRE cannot change your computer's file permissions.", aliases: "permission unreadable EACCES EPERM" },
        read: { label: "Saved Copilot chat history file could not be read", explanation: "WIRE could not open this chat's history during the check. Activity that has not already been collected may be missing.", guidance: "Check that the history folder or drive is available, then try Refresh. Previously collected activity is kept.", aliases: "read error unreadable busy" },
        unsupported: { label: "Saved Copilot chat history could not be verified", explanation: "WIRE could not verify this file's chat identity or format, so no new activity was read from it. Previously collected activity is kept.", guidance: "There is no repair action for this format in WIRE. Technical details below can help with support; changing source paths is not a format repair.", aliases: "unsupported invalid source startup identity schema" },
        unknown: { label: "Saved Copilot chat history read failed for an unknown reason", explanation: "WIRE could not read this chat's history and could not establish why. Activity that has not already been collected may be missing.", guidance: "Technical details below can help with support. There is no known repair to recommend until the cause is established.", aliases: "unknown unreadable failed" },
        truncated: { label: "Earlier Copilot chat history may be incomplete", explanation: "WIRE first reads the last 64 MiB, then reads earlier history in small batches within the approved window. Some entries or links may still be missing.", guidance: "Automatic collection continues the remaining batches. While paused, Refresh advances one bounded cycle. Skipped entries and missing links remain disclosed.", aliases: "truncated older tail size cap backfill" },
        malformed: { label: "Some Copilot chat history entries have an invalid format", explanation: "Some prompts, actions or results may be missing because WIRE could not read their saved format. Other readable entries can still be collected.", guidance: "WIRE cannot reconstruct the skipped entries. Refreshing the same history again will not repair their format.", aliases: "malformed invalid JSON unsupported message unreadable entries decoded" },
        oversized: { label: "Some Copilot chat history entries exceed the size limit", explanation: "Entries larger than 1 MiB are not retained in full. For some larger tool results, WIRE can recover the recorded completion status; the result body and other missing details stay unavailable.", guidance: "A recovered tool status does not restore the omitted result or prove that an HTTP request succeeded.", aliases: "oversized large size cap" },
        context: { label: "Some request-to-action links may be incomplete", explanation: "An action or result may not be linked to the prompt it belongs to. WIRE could not retain enough earlier chat context to connect them; collected activity is kept.", guidance: "This does not mean the action or service failed. Inspect the chat's collected activity if a prompt, action or result looks disconnected.", aliases: "context not retained correlation evictions relationships" },
    };
    const checkSummaries = {
        missing: "The history file was not found. Checking again cannot recreate an absent file. Review the source location only if you moved the history folder.",
        permission: "The operating system denied access. Check access to the approved source before checking again.",
        read: "A local file error prevented reading. Check source access; a later check may succeed.",
        unsupported: "The opening record or chat identity could not be verified. WIRE will not guess or repair the format.",
        unknown: "The read failed for an unknown reason. Technical details may help with support; no repair is known.",
        truncated: "The initial read covers the last 64 MiB. Earlier history is read in bounded batches; finishing the byte range does not prove every entry or link was retained.",
        malformed: "Invalid or unsupported history content was skipped. Readable entries remain; missing content cannot be reconstructed.",
        oversized: "Entries over 1 MiB remain excluded in full. A bounded tool completion status may be recovered, but its omitted result and missing links remain unavailable.",
        context: "Older linking context exceeded the collector's working-memory limit. Request, action or result links may be absent; collected evidence stays.",
    };
    const reasonTitles = {
        missing: "History file not found",
        permission: "History access denied",
        read: "History file read error",
        unsupported: "History format not verified",
        unknown: "History read failed: cause unknown",
        truncated: "Older history beyond read limit",
        malformed: "Invalid history entries",
        oversized: "History entries above size limit",
        context: "Incomplete request-to-action links",
    };
    function searchTerms(row) {
        return [row.name, row.project, row.sessionId, row.unavailable ? "Unavailable history" : "Limited history",
            ...row.reasons.flatMap(reason => [reason, reasonTitles[reason], reasons[reason]?.label, reasons[reason]?.aliases])];
    }
    function impact(coverage, { pending = coverage?.pending, unfinished = 0, unchecked = 0, skipped = 0, enabled } = {}) {
        const c = coverage ?? {}, validCount = value => Number.isSafeInteger(value) && value >= 0;
        const groups = Object.entries(c.groups ?? {}).filter(([, total]) => validCount(total) && total > 0);
        const classified = validCount(c.unavailable) && validCount(c.limited) && groups.length > 0
            && Object.values(c.groups ?? {}).every(validCount)
            && groups.every(([code]) => Object.hasOwn(reasons, code))
            && groups.reduce((total, [, amount]) => total + amount, 0) === c.unavailable + c.limited;
        const progressKnown = [pending, unfinished, unchecked, skipped].every(validCount);
        const continuing = pending > 0 || unchecked > 0;
        const affected = c.unavailable > 0 || c.limited > 0 || c.affected > 0;
        const linkGaps = classified && groups.some(([code]) => code === "context");
        const onlyLinks = linkGaps && c.unavailable === 0 && groups.every(([code]) => code === "context");
        const fixedGaps = classified && progressKnown && groups.every(([code]) =>
            ["missing", "truncated", "oversized", "malformed", "context"].includes(code));
        let explanation = c.eligible > 0 && c.unavailable === c.eligible && pending === 0 && unchecked === 0
            ? "New activity from these chats couldn't be collected. WIRE couldn't read any of their history."
            : onlyLinks ? "Some prompts may not be linked to their actions or results. Collected activity is still available."
            : affected && linkGaps
                ? "Some activity or links between prompts and actions may be missing from WIRE because parts of chat history couldn't be read."
            : affected ? "Some activity may be missing from WIRE because parts of chat history couldn't be fully included."
            : continuing ? "Some activity may not appear yet: this refresh didn't finish reading all chat history."
            : unfinished > 0 ? "Recent activity may not appear yet because Copilot was still saving some history."
            : skipped > 0 ? "Activity from some chats may be missing because those chats were not checked."
            : "Some activity may be missing from WIRE. The check couldn't confirm how much history was included.";
        if (onlyLinks) {
            if (continuing) explanation += " More history remains to be read, so additional activity may not appear yet.";
            if (unfinished > 0) explanation += " Copilot was still saving some history; recent activity may not appear yet.";
            if (skipped > 0) explanation += " Some chats were not checked, so their activity may be missing.";
            if (!progressKnown) explanation += " The check couldn't confirm whether all history was read.";
        }
        const guidance = (continuing ? enabled === true
            ? "Automatic checks can continue reading the remaining history." + (affected && !linkGaps ? " Other reported gaps may remain." : "")
            : enabled === false ? "Refresh can continue reading the remaining history; automatic collection stays paused."
                : "Check collection progress before trying again; automatic collection could not be confirmed."
            : unfinished > 0 ? "Try Refresh after Copilot finishes saving. Already collected activity is kept."
            : onlyLinks ? "This does not mean an action failed. Refresh alone won't repair links between a prompt and its actions or results."
            : fixedGaps && !skipped ? "Repeating Refresh alone won't fix these gaps. Collected activity is kept."
            : "See collection details for the cause and any useful next step. Collected activity is kept.")
            + (linkGaps && (continuing || unfinished > 0)
                ? " Further reading does not guarantee that missing prompt-to-action links will be restored." : "");
        return { explanation, guidance, action: {
            label: affected ? "See currently affected chats" : continuing || unfinished > 0 ? "View collection progress" : "View collection details",
            href: affected ? "/collection-status?setting=issues" : "/collection-status",
        } };
    }
    const count = value => value.toLocaleString("en-US");
    const issuesAction = { label: "See which chats and why", href: "/collection-status?setting=issues" };
    // The chats a view is built from, as far as they matter to it: only gaps that can change what the view shows.
    // A chat with only incomplete prompt-to-action links still has all its calls; a chat with no history file has nothing
    // WIRE could read now. Chats with gaps that hold activity in the view are counted against the view's own chats.
    // Whether one chat's gap can change counts built from it: "partial" when some of its activity may be missing,
    // "unreadable" when none of it could be read; null for only incomplete links or a history file that no longer exists.
    function readGap(issue) {
        if (!issue || issue.reasons.every(reason => reason === "context")) return null;
        if (!issue.unavailable) return "partial";
        return issue.reasons.every(reason => reason === "missing") ? null : "unreadable";
    }
    function viewGap(issues = [], chatIds = [], { pending = 0 } = {}) {
        const inView = new Set(chatIds.filter(Boolean));
        const touched = issues.filter(issue => inView.has(issue.sessionId) && readGap(issue)).length;
        const unread = touched ? 0 : issues.filter(issue => !inView.has(issue.sessionId) && readGap(issue) === "unreadable").length;
        const text = [
            touched && `${count(touched)} of the ${count(inView.size)} ${inView.size === 1 ? "chat" : "chats"} behind these numbers ${touched === 1 ? "wasn’t" : "weren’t"} fully read, so these counts may be low.`,
            unread && `WIRE couldn’t read ${count(unread)} saved ${unread === 1 ? "chat" : "chats"} at all, so any activity in ${unread === 1 ? "it" : "them"} is missing here.`,
            pending > 0 && `WIRE is still reading ${count(pending)} ${pending === 1 ? "chat" : "chats"}, so recent activity may not appear yet.`,
        ].filter(Boolean).join(" ");
        return text ? { text, chats: inView.size, affectedChats: touched, unreadableChats: unread, pendingChats: pending, action: issuesAction } : null;
    }
    // One plain line about every saved chat WIRE couldn't read in full, for Collection status.
    function gapLine(c) {
        if (!c?.eligible || !(c.unavailable > 0 || c.limited > 0)) return null;
        const noFile = c.groups?.missing ?? 0, unreadable = Math.max(0, c.unavailable - noFile);
        const parts = [unreadable && `${count(unreadable)} couldn’t be read`, c.limited > 0 && `${count(c.limited)} ${c.limited === 1 ? "was" : "were"} only partly read`,
            noFile && `${count(noFile)} ${noFile === 1 ? "has" : "have"} no history file WIRE can find`].filter(Boolean);
        const list = parts.length < 3 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
        return `Of your ${count(c.eligible)} saved chats, ${list}, so some of their activity may be missing.`;
    }
    function coverage(roster = [], cursors = [], evidenceIds = []) {
        const saved = new Map(cursors.map(row => [row.sessionId, row]));
        const retained = new Set(evidenceIds), issues = [], seen = new Set();
        const summary = { eligible: 0, readable: 0, pending: 0, unavailable: 0, limited: 0, affected: 0, groups: {}, excluded: {} };
        for (const source of roster) {
            if (seen.has(source.sessionId)) continue;
            seen.add(source.sessionId);
            if (!source.eligible) {
                const disposition = source.disposition ?? "unknown";
                summary.excluded[disposition] = (summary.excluded[disposition] ?? 0) + 1;
                continue;
            }
            summary.eligible++;
            const row = saved.get(source.sessionId), categories = [];
            if (row?.error) {
                categories.push(row.errorCode === "ENOENT" ? "missing"
                    : ["EACCES", "EPERM"].includes(row.errorCode) ? "permission"
                    : ["EIO", "EBUSY", "EMFILE", "ENFILE", "EISDIR", "ENOTDIR"].includes(row.errorCode) ? "read"
                    : ["HISTORY_STARTUP_INVALID", "HISTORY_IDENTITY_UNSUPPORTED"].includes(row.errorCode) ? "unsupported" : "unknown");
                summary.unavailable++;
            } else if (row?.scanned) summary.readable++;
            if (!row || (!row.error && (!row.scanned || row.backfillPending === true
                || (row.cursor?.backlogBytes ?? 0) > (row.cursor?.partialBytes ?? 0)))) summary.pending++;
            for (const [key, amount] of [["truncated", Math.max(row?.cursor?.droppedBytes ?? 0, row?.backfill?.omittedBytes ?? 0)],
                ["malformed", (row?.cursor?.malformedLines ?? 0) + (row?.diagnostics?.unsupportedPromptContents ?? 0) + (row?.backfill?.malformedLines ?? 0)],
                ["oversized", (row?.cursor?.oversizedLines ?? 0) + (row?.backfill?.oversizedLines ?? 0)],
                ["context", (row?.diagnostics?.contextEvictions ?? 0) + (row?.backfill?.contextEvictions ?? 0)]]) {
                if (amount > 0) categories.push(key);
            }
            if (!categories.length) continue;
            if (!row.error) summary.limited++;
            summary.groups[categories[0]] = (summary.groups[categories[0]] ?? 0) + 1;
            issues.push({
                sessionId: source.sessionId, name: source.name || "Copilot chat name not recorded",
                project: source.project || null, projectId: source.projectId || null,
                reasons: categories, unavailable: Boolean(row.error), lastAttemptAt: row.lastAttemptAt ?? null,
                hasPriorEvidence: retained.has(source.sessionId),
            });
        }
        summary.affected = issues.length;
        return { summary, issues };
    }
    function view(status) {
        const c = status.historyCoverage ?? {};
        const allUnavailable = c.eligible > 0 && c.unavailable === c.eligible && !c.pending;
        const settling = sourceChanged(status) && !changesPersist(status);
        const severity = status.error && !settling || allUnavailable || status.state === "stopped" ? "error"
            : c.affected || c.unavailable || c.limited ? "warning" : "normal";
        const label = !status.config ? "Set up collection"
            : settling ? "Checking history again"
            : status.error ? "Collection cannot check history"
            : status.state === "stopped" ? "Collection stopped"
            : status.state === "paused" ? "Collection paused"
            : !status.discovery || !status.lastCheckedAt ? "Checking history"
            : allUnavailable ? "History unavailable"
            : c.pending ? "Importing history"
            : status.state === "collecting" ? "Checking history"
            : c.eligible === 0 ? "No local Copilot chats to collect" : "Collection active";
        return { label, severity };
    }
    // The Copilot app changed its chats while WIRE read or saved them, even after WIRE read again within the check.
    // The next check normally succeeds; only a change that keeps WIRE from completing a check past the settle time is an error.
    function sourceChanged(status) {
        const failure = status.lastFailure;
        return Boolean(status.error && Number.isSafeInteger(failure?.repeats) && !failure.nextCompletedAt);
    }
    const changesPersist = status => sourceChanged(status) && status.lastFailure.retrying === false;
    function sourceChangeText(status, retained = "") {
        return changesPersist(status)
            ? `The Copilot app kept changing its chats for several minutes, so WIRE couldn’t read them.${retained} WIRE keeps checking. If no agent is still working in a chat, close and reopen the Copilot app, and WIRE will read your chats at its next check.`
            : `The Copilot app was saving changes to its chats while WIRE read them, for example a chat that’s still being written, so WIRE set that read aside.${retained} ${nextHistoryCheck(status)}`;
    }
    function nextHistoryCheck(status) {
        return status.config.enabled ? "WIRE will check again automatically."
            : "Collection is paused. Use Refresh in Analyze for a one-time check.";
    }
    function entry(status, { hasEvidence = false, unavailable = false, reason = "" } = {}) {
        const retained = hasEvidence ? " Retained evidence is still available." : "";
        if (unavailable) return { severity: "error",
            text: (reason === "runtime_unavailable" ? "Local runtime unavailable. Start WIRE if it is stopped, then retry." : "Collection status unavailable. Retry the connection.")
                + (hasEvidence ? " Showing the last accepted view." : ""),
            action: "View collection status" };
        if (!status) return null;
        if (!status.config?.approved) return { severity: "normal",
            text: hasEvidence ? "Collection is not connected. Retained evidence is available." : "Connect local Copilot chats to collect Work IQ activity.",
            action: "Review source in Settings" };
        const state = view(status);
        if (sourceChanged(status)) return changesPersist(status)
            ? { severity: "error", text: sourceChangeText(status, hasEvidence ? " Showing saved activity." : ""), action: "View collection status" }
            : null;
        if (state.severity === "error") return { severity: "error", text: state.label + "." + retained,
            action: state.label === "History unavailable" ? "View history issues" : "View collection status", issues: state.label === "History unavailable" };
        if (status.state === "paused") return { severity: "normal", text: "Collection is paused." + retained, action: "Open Settings" };
        // Routine checks and historical gaps belong in Collection status, not the entry viewport.
        if (!hasEvidence) {
            if (!status.discovery || !status.lastCheckedAt || status.historyCoverage?.pending) return {
                severity: "normal", text: "Reading approved Copilot chat history. No activity collected yet.", action: "View collection details" };
            if (status.historyCoverage?.eligible === 0) return {
                severity: "normal", text: "No verified local Copilot chat histories were found.", action: "Review source in Settings" };
        }
        return null;
    }
    // Page health describes the collector; history coverage remains a separate result.
    // `when` formats an ISO time in the reader's time zone; without it the verdict names no time.
    function page(status, { when } = {}) {
        const c = status.historyCoverage, approved = status.config?.approved;
        const sourceAction = { label: "Review source in Settings", href: "/settings?section=connection&setting=source" };
        if (!approved) return { label: "Not connected", guidance: "Collection is optional. Connect a local source to collect new evidence; retained evidence stays available.", action: sourceAction };
        if (sourceChanged(status)) return changesPersist(status)
            ? { label: "Collection cannot check history", severity: "error", guidance: sourceChangeText(status, " Previously collected activity is kept."), explainsError: true }
            : { label: "Checking history again", guidance: sourceChangeText(status, " Previously collected activity is unaffected."), explainsError: true };
        if (status.error || status.state === "error") return { label: "Collection cannot check history", severity: "error",
            guidance: "Review the source and the error below. Previously collected evidence is kept.", action: sourceAction };
        if (status.state === "stopped") return { label: "Collection stopped", severity: "error",
            guidance: "Collection is not running. Start the WIRE runtime to collect new activity. Previously collected evidence is kept." };
        if (status.state === "disconnected") return { label: "Collection disconnected", severity: "error",
            guidance: "The approved source is not connected. Review the source in Settings. Previously collected evidence is kept.", action: sourceAction };
        if (status.state === "paused") return { label: "Collection paused",
            guidance: "Automatic checks are paused. Resume in Settings when you want new activity collected. Previously collected evidence is kept.",
            action: { label: "Resume in Settings", href: "/settings?section=connection&setting=collection-state" } };
        if (!status.discovery || !status.lastCheckedAt) return { label: "Checking history",
            guidance: "Waiting for the first check of approved history. No reading result is available yet." };
        if (status.state === "collecting") return { label: "Checking history",
            guidance: "Reading approved local history. You can keep browsing previously collected evidence." };
        const verdict = status.config.enabled === false ? "Collecting only when you choose Refresh" : "Collecting on schedule";
        if (c?.eligible === 0) return { label: verdict,
            guidance: "No eligible local chats were found. Review the approved source if you expected chats here.", action: sourceAction };
        if (c?.eligible > 0 && c.unavailable === c.eligible) return { label: "Chat history couldn't be read", severity: "error",
            guidance: "New activity from these chats cannot be collected yet. Previously collected activity is kept; see the reasons below." };
        if (c?.pending) return { label: verdict,
            guidance: "Some history is still being read. Automatic checks will continue; other reported gaps may remain." };
        // A plain verdict first: whether collection runs, and when it last found something new.
        const label = verdict;
        const latest = status.lastNewDataAt && typeof when === "function" ? `Last new activity ${when(status.lastNewDataAt)}.` : "";
        const gaps = gapLine(c);
        return { label, guidance: [latest, gaps ?? "Every saved chat was read in full."].filter(Boolean).join(" "),
            ...(gaps ? { action: issuesAction } : {}) };
    }
    // The Work IQ plugin and address each source's Copilot home named at WIRE's collection checks (lib/workiq-connection.mjs).
    // A value holds only from the check that first saw it; a moment no check covered has no value, never today's.
    function workIqConnectionAt(log, at) {
        const spans = log?.spans ?? [];
        const t = Date.parse(at);
        if (!spans.length || !Number.isFinite(t)) return { state: "not-recorded" };
        if (log.recordedSince && t < Date.parse(log.recordedSince)) return { state: "before-recording", recordedSince: log.recordedSince };
        if (t < Date.parse(spans[0].observedAt)) return { state: "no-longer-kept", keptSince: spans[0].observedAt };
        for (let i = 0; i < spans.length; i++) {
            const span = spans[i];
            if (t >= Date.parse(span.observedAt) && t <= Date.parse(span.confirmedAt)) return { state: "recorded", span };
            const next = spans[i + 1];
            if (next && t > Date.parse(span.confirmedAt) && t < Date.parse(next.observedAt)) return { state: "between-checks", before: span, after: next };
        }
        return { state: "after-last-check", before: spans.at(-1) };
    }
    const LOCAL_TRANSPORTS = new Set(["stdio", "local"]);
    const TRANSPORT_TEXT = { http: "HTTP", "streamable-http": "HTTP (streamable)", sse: "server-sent events", stdio: "local command", local: "local command" };
    function setting(enabled, suffix = "") {
        return enabled === true ? `On${suffix}` : enabled === false ? `Off${suffix}` : "Not recorded";
    }
    // Copilot's server setting is independent of the plugin setting. Neither says the server was reached.
    function workIqServerFacts(server) {
        const local = LOCAL_TRANSPORTS.has(server.transport);
        const where = local ? "runs on this computer, no address"
            : server.address ? `${server.address}${server.partsRemoved ? " (private parts not kept)" : ""}`
            : server.partsRemoved ? "address not kept: it could carry a key" : "no address in its settings";
        const type = TRANSPORT_TEXT[server.transport];
        const capitalized = text => text[0].toUpperCase() + text.slice(1);
        const status = server.enabled === false ? "turned off in Copilot's MCP settings"
            : server.enabled === true ? "on in Copilot's MCP settings" : "server setting not recorded";
        return {
            text: `${server.name} · ${type ?? "connection type not recorded"} · ${where} · ${status}`,
            rows: [["MCP server", server.name], ["Server setting", setting(server.enabled, " in Copilot")],
                ["Connection type", type ? capitalized(type) : "Not recorded"],
                ["Address", local || !server.address ? capitalized(where) : where]],
        };
    }
    // A source with no Work IQ plugin isn't a source without Work IQ: a GitHub-managed connection has no local definition.
    function workIqFacts(plugins) {
        if (!plugins?.length) {
            const plugin = "None installed in this source's Copilot home";
            const address = "Not on this device: a GitHub-managed Work IQ connection isn't defined locally";
            return { plugin, address, rows: [["Plugin", plugin], ["MCP server", address]] };
        }
        const rows = [], names = [], addresses = [];
        for (const p of plugins) {
            const name = `${p.id} ${p.version ?? "(version not recorded)"}`;
            rows.push(["Plugin", name], ["Plugin setting", setting(p.enabled)]);
            names.push(name + (p.enabled === false ? " (plugin off)" : ""));
            const missing = p.mcpConfig === "unreadable" ? "Its MCP settings couldn't be read"
                : p.mcpConfig !== "read" ? "No MCP settings found for this plugin"
                : !p.servers?.length ? "Its MCP settings name no server" : null;
            if (missing) {
                rows.push(["MCP server", missing]);
                addresses.push(missing);
            } else for (const server of p.servers) {
                const facts = workIqServerFacts(server);
                rows.push(...facts.rows);
                addresses.push(facts.text);
            }
        }
        return { plugin: names.join("; "), address: addresses.join("; "), rows };
    }
    const workIq = {
        connectionAt: workIqConnectionAt,
        // Today's value for one source, with when a check first saw it. `when` formats an ISO time for the reader.
        current(entry, when) {
            if (!entry || typeof entry !== "object") return null;
            const problem = entry.lastReadProblem ? `WIRE couldn't read this source's Copilot settings at its last check, at ${when(entry.lastReadProblem.at)}.` : null;
            if (!entry.current) return { plugin: problem ? "Not recorded" : "Not recorded yet: WIRE notes it at its next check", address: null, since: null, problem };
            return { ...workIqFacts(entry.current.plugins), since: when(entry.current.observedAt), problem };
        },
        // The value in effect for one source at one moment, or why WIRE has none. `null` when this WIRE keeps no record.
        // A summary holds only the latest spans: a moment before them, while older ones exist, needs the full record.
        at(entry, at, when) {
            if (!entry || typeof entry !== "object" || !Array.isArray(entry.spans)) return null;
            const t = Date.parse(at), first = entry.spans[0];
            if (first && Number.isFinite(t) && t < Date.parse(first.observedAt) && entry.spanCount > entry.spans.length
                && !(entry.recordedSince && t < Date.parse(entry.recordedSince))) return { state: "not-loaded" };
            const found = workIqConnectionAt(entry, at);
            if (found.state === "recorded") return { state: found.state, ...workIqFacts(found.span.plugins) };
            const text = {
                "before-recording": () => `Not recorded: WIRE started noting this on ${when(found.recordedSince)}, after this call`,
                "no-longer-kept": () => `No longer kept: WIRE keeps this from ${when(found.keptSince)}`,
                "between-checks": () => `Not recorded: no check ran between ${when(found.before.confirmedAt)} and ${when(found.after.observedAt)}`,
                "after-last-check": () => `Not recorded yet: the last check was at ${when(found.before.confirmedAt)}`,
            }[found.state];
            return { state: found.state, plugin: text ? text() : "Not recorded yet", address: null };
        },
    };
    return { reasons, reasonTitles, checkSummaries, dispositions, coverage, impact, view, entry, page, searchTerms, viewGap, gapLine, readGap, workIq };
}
// The collector's own reading of its record (lib/workiq-connection.mjs) is this same resolver.
export const workIqConnectionAt = createCollectionStatus().workIq.connectionAt;
