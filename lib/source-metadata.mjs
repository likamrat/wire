import { DatabaseSync } from "node:sqlite";
import { statSync } from "node:fs";
import { createHash } from "node:crypto";

export const SOURCE_ADAPTER = "copilot-app-sqlite-v156";
const minimumSchemaVersion = 156;
export const DISCOVERY_LIMITS = Object.freeze({ pageSize: 250, maxSessions: 10000, maxWorkspaces: 20000, maxSessionIds: 100000 });
export const SOURCE_METADATA_MAX_BYTES = 16 * 1024 * 1024;
export const SOURCE_METADATA_READER_VERSION = 2;
const managedToolEventLimit = 100000;
const eventId = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,512}$/.test(value);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const columns = {
    sessions: ["id", "title", "session_type", "archived_at", "execution_location"],
    workspaces: ["id", "session_id", "project_id", "name", "archived_at", "host_id", "workspace_type"],
    projects: ["id", "name"],
};
const textColumn = column => column?.type.toUpperCase() === "TEXT" && column.hidden === 0;
// When the app created and last updated each chat. Optional: older app schemas lack them, and a value WIRE can't
// read as one exact instant is kept as null rather than guessed. SQLite's own "YYYY-MM-DD HH:MM:SS" form is UTC.
const sessionTimeColumns = ["created_at", "updated_at"];
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
export function sourceInstant(value) {
    if (typeof value !== "string") return null;
    const text = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,9})?$/.test(value) ? value.replace(" ", "T") + "Z" : value;
    if (!ISO_INSTANT.test(text)) return null;
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
const sourceError = (message, status, code) => Object.assign(new Error(message), { status, code });
const mappingError = (table, version, detail) => sourceError(
    `Unsupported ${table} mapping in Copilot app metadata version ${version}: ${detail}. No history was replaced.`, 422, "source_mapping_unsupported");
const metadataUnavailable = error => Object.assign(sourceError(
    `Local Copilot metadata could not be read (${error.code ?? "READ_FAILED"}). Check the saved source path and local access.`,
    503, "source_metadata_unavailable"), { cause: error });

export function statMetadataFile(file, { optional = false, ...options } = {}) {
    try { return statSync(file, options); }
    catch (error) {
        if (error.syscall !== "stat" || typeof error.code !== "string") throw error;
        if (optional && error.code === "ENOENT") return null;
        throw metadataUnavailable(error);
    }
}

export function metadataReadVersion(databaseFile) {
    const stamp = (file, optional = false) => {
        const info = statMetadataFile(file, { bigint: true, optional });
        return info ? [info.size.toString(), info.mtimeNs.toString()] : null;
    };
    const wal = stamp(databaseFile + "-wal", true);
    return createHash("sha256").update(JSON.stringify([stamp(databaseFile), wal])).digest("hex");
}

export function readMetadataSnapshot(databaseFile, { observeChange = false } = {}) {
    const readVersion = metadataReadVersion(databaseFile);
    const projection = readMetadataProjection(databaseFile);
    if (metadataReadVersion(databaseFile) !== readVersion) {
        if (observeChange) return { projection, readVersion, changedDuringRead: true };
        throw sourceError("Source metadata changed during its SQL read. Last good evidence was retained.", 409, "COLLECTION_SOURCE_CHANGED");
    }
    return { projection, readVersion };
}

// An archived chat keeps its archived workspace; an active chat is judged by its active workspaces only.
const currentWorkspaces = workspaces => {
    const active = workspaces.filter(workspace => !workspace.archived_at);
    return active.length ? active : workspaces;
};

export function sourcePromptCreation(workspaces) {
    const active = currentWorkspaces(workspaces), workspace = active[0];
    return active.length === 1 && workspace.created_by === "agent"
        && typeof workspace.creator_session_id === "string" && UUID.test(workspace.creator_session_id)
        ? { actor: "agent", creatorSessionId: workspace.creator_session_id } : null;
}

// Any creator detail on the chat's workspace, even partial, unreadable or naming another actor, means an agent may have created it,
// so its first message can't be read as a person's by the absence of agent markers. The creator's session ID links the chat
// to a parent's create_session call only when it is readable text in a TEXT column.
export function sourceCreatorEvidence(workspaces, fields) {
    const active = currentWorkspaces(workspaces);
    const present = value => value !== undefined && value !== null;
    if (!active.some(workspace => present(workspace.creator_session_id)
        || present(workspace.created_by) && workspace.created_by !== "user")) return null;
    const id = active.length === 1 && fields.creator_session_id?.text ? active[0].creator_session_id : null;
    return { creatorSessionId: typeof id === "string" && UUID.test(id) ? id : null };
}

function validateMapping(db, version) {
    if (!Number.isSafeInteger(version) || version < minimumSchemaVersion) {
        throw sourceError(`Unsupported Copilot app metadata version ${version}. This read-only adapter requires generation ${minimumSchemaVersion} or later with the supported source mapping; no history was replaced.`, 422, "source_mapping_unsupported");
    }
    let creatorColumns = false;
    const creatorFields = {}, timeFields = [];
    for (const [table, required] of Object.entries(columns)) {
        const definition = db.prepare(`PRAGMA main.table_list(${table})`).get();
        if (definition?.type !== "table") throw mappingError(table, version, "required ordinary table missing");
        const actual = db.prepare(`PRAGMA main.table_xinfo(${table})`).all();
        const byName = new Map(actual.map(column => [column.name, column]));
        const incompatible = required.filter(name => !textColumn(byName.get(name)));
        if (incompatible.length) throw mappingError(table, version, `required ordinary TEXT columns missing or incompatible (${incompatible.join(", ")})`);
        if (byName.get("id").pk !== 1 || actual.filter(column => column.pk).length !== 1) {
            throw mappingError(table, version, "id must remain the sole primary key");
        }
        if (table === "workspaces") {
            creatorColumns = ["created_by", "creator_session_id"].every(name => textColumn(byName.get(name)));
            // Creator columns are optional. Whatever exists is read as evidence that an agent may have created the chat;
            // only a TEXT column can supply the creator's session ID.
            for (const name of ["created_by", "creator_session_id"]) if (byName.has(name)) creatorFields[name] = { text: textColumn(byName.get(name)) };
        }
        if (table === "sessions") for (const name of sessionTimeColumns) if (textColumn(byName.get(name))) timeFields.push(name);
    }
    return { creatorColumns, creatorFields, timeFields };
}

function managedMappingExists(db, version) {
    const table = "session_managed_mcp_event_display_names";
    const definition = db.prepare(`PRAGMA main.table_list(${table})`).get();
    if (!definition) return false;
    const fields = db.prepare(`PRAGMA main.table_xinfo(${table})`).all();
    const byName = new Map(fields.map(field => [field.name, field]));
    if (definition.type !== "table" || ["session_id", "event_id", "display_name"].some(name => !textColumn(byName.get(name)))
        || byName.get("session_id").pk !== 1 || byName.get("event_id").pk !== 2 || fields.filter(field => field.pk).length !== 2) {
        throw mappingError(table, version, "event identity mapping is incompatible");
    }
    return true;
}

// Exact original inspection is narrower than roster discovery. Refuse an unindexed workspace lookup.
export function selectedManagedStart(databaseFile, sessionId, startId) {
    if (!UUID.test(sessionId) || !eventId(startId)) return false;
    const db = new DatabaseSync(databaseFile, { readOnly: true, timeout: 1000 });
    try {
        db.exec("PRAGMA query_only=ON; BEGIN");
        const version = db.prepare("PRAGMA user_version").get().user_version;
        validateMapping(db, version);
        if (!managedMappingExists(db, version)) return false;
        const select = "SELECT archived_at,host_id,workspace_type FROM workspaces WHERE session_id=? LIMIT 2";
        if (!db.prepare("EXPLAIN QUERY PLAN " + select).all(sessionId).every(r => /^SEARCH workspaces USING .*INDEX .+ \(session_id=\?\)$/.test(r.detail))) return false;
        const s = db.prepare("SELECT archived_at,execution_location,session_type FROM sessions WHERE id=?").get(sessionId);
        if (!s || s.archived_at !== null || s.execution_location !== "local") return false;
        const workspaces = db.prepare(select).all(sessionId);
        if (workspaces.length ? workspaces.length !== 1 || workspaces[0].archived_at !== null || workspaces[0].host_id !== "local"
            || !["worktree", "branch", "folder"].includes(workspaces[0].workspace_type)
            : !["chat", "standalone", "general_chat", "side_chat", "cli_session", "workflow"].includes(s.session_type)) return false;
        return !!db.prepare(`SELECT 1 FROM session_managed_mcp_event_display_names
            WHERE session_id=? AND event_id=? AND display_name IN ('Work IQ','WorkIQ')`).get(sessionId, startId);
    } finally { db.close(); }
}

export function readMetadataProjection(databaseFile) {
    let db;
    try {
        db = new DatabaseSync(databaseFile, { readOnly: true, timeout: 1000 });
        db.exec("PRAGMA query_only=ON; BEGIN");
        const version = db.prepare("PRAGMA user_version").get().user_version;
        const { creatorColumns, creatorFields, timeFields } = validateMapping(db, version);
        let pages = 0;
        function validateRow(table, row) {
            if (columns[table].some(name => row[name] !== null && typeof row[name] !== "string")) {
                throw mappingError(table, version, "required values must remain text or null");
            }
        }
        function readPages(table, fields, limit) {
            const total = db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
            const rows = [];
            let after = "";
            while (rows.length < Math.min(total, limit)) {
                const page = db.prepare(`SELECT ${fields} FROM ${table} WHERE id > ? ORDER BY id LIMIT ?`).all(after, Math.min(DISCOVERY_LIMITS.pageSize, limit - rows.length));
                pages++;
                if (!page.length) break;
                for (const row of page) validateRow(table, row);
                rows.push(...page);
                after = page.at(-1).id;
            }
            if (rows.length < Math.min(total, limit)) throw mappingError(table, version, "IDs cannot be completely enumerated");
            return { total, rows };
        }
        const workspaces = readPages("workspaces", [...columns.workspaces, ...Object.keys(creatorFields)].join(","), DISCOVERY_LIMITS.maxWorkspaces);
        // An incomplete workspace map cannot establish that an apparently standalone session is active/local.
        if (workspaces.total > workspaces.rows.length) throw sourceError("Workspace mapping exceeds the 20,000-row safety bound. Collection paused without replacing last good data.", 422, "source_mapping_unsupported");
        const mappings = new Map();
        for (const workspace of workspaces.rows) {
            const id = workspace.session_id;
            if (!mappings.has(id)) mappings.set(id, []);
            mappings.get(id).push(workspace);
        }
        // Every chat's ID and archived time first, so the bounded full list holds every chat WIRE can collect: in ID order
        // alone it held a random sample once the app had more chats than the bound. Archived chats past the bound are
        // listed by ID only, so their activity stays hidden while archived chats are off.
        const isArchived = session => {
            const mapped = mappings.get(session.id) ?? [];
            return Boolean(session.archived_at) || mapped.length > 0 && mapped.every(w => w.archived_at);
        };
        const idTotal = db.prepare("SELECT count(*) AS n FROM sessions").get().n, idRows = [];
        for (let after = ""; idRows.length < Math.min(idTotal, DISCOVERY_LIMITS.maxSessionIds);) {
            const page = db.prepare("SELECT id,archived_at FROM sessions WHERE id > ? ORDER BY id LIMIT ?")
                .all(after, Math.min(DISCOVERY_LIMITS.pageSize * 40, DISCOVERY_LIMITS.maxSessionIds - idRows.length));
            pages++;
            if (!page.length) break;
            for (const row of page) if (typeof row.id !== "string" || row.archived_at !== null && typeof row.archived_at !== "string") {
                throw mappingError("sessions", version, "required values must remain text or null");
            }
            idRows.push(...page);
            after = page.at(-1).id;
        }
        if (idRows.length < Math.min(idTotal, DISCOVERY_LIMITS.maxSessionIds)) throw mappingError("sessions", version, "IDs cannot be completely enumerated");
        const ordered = [...idRows.filter(row => !isArchived(row)), ...idRows.filter(isArchived)];
        const chosen = ordered.slice(0, DISCOVERY_LIMITS.maxSessions).map(row => row.id);
        const fields = [...columns.sessions, ...timeFields].join(",");
        const sessions = { total: idTotal, rows: [] };
        for (let start = 0; start < chosen.length; start += DISCOVERY_LIMITS.pageSize) {
            const batch = chosen.slice(start, start + DISCOVERY_LIMITS.pageSize);
            const page = db.prepare(`SELECT ${fields} FROM sessions WHERE id IN (${batch.map(() => "?").join(",")})`).all(...batch);
            pages++;
            if (page.length !== batch.length) throw mappingError("sessions", version, "IDs cannot be completely enumerated");
            const byId = new Map(page.map(row => [row.id, row]));
            for (const id of batch) { validateRow("sessions", byId.get(id)); sessions.rows.push(byId.get(id)); }
        }
        const archivedBeyondLimit = ordered.slice(DISCOVERY_LIMITS.maxSessions).filter(row => isArchived(row) && UUID.test(row.id)).map(row => row.id).sort();
        const checkedAt = new Date().toISOString();
        const projectName = db.prepare("SELECT id,name FROM projects WHERE id=?");
        const roster = sessions.rows.map(session => {
            const mapped = mappings.get(session.id) ?? [];
            const active = mapped.filter(w => !w.archived_at), current = currentWorkspaces(mapped);
            const workspace = active[0] ?? mapped[0];
            const project = workspace?.project_id ? projectName.get(workspace.project_id) : null;
            if (project) validateRow("projects", project);
            const row = {
                adapter: SOURCE_ADAPTER,
                sessionId: session.id, appId: workspace?.id ?? session.id, appUrl: null,
                name: workspace?.name ?? session.title ?? "Chat name not recorded",
                projectId: workspace?.project_id ?? null,
                projectType: workspace?.workspace_type === "folder" ? "folder" : ["worktree", "branch"].includes(workspace?.workspace_type) ? "repository" : null,
                project: project?.name ?? null,
                checkedAt, archivedAt: session.archived_at ?? (mapped.length && !active.length ? workspace.archived_at : null),
                createdAt: sourceInstant(session.created_at), updatedAt: sourceInstant(session.updated_at),
                workspaceIds: mapped.map(w => w.id), activeWorkspaceIds: active.map(w => w.id),
                archiveEvidence: { sessionArchivedAt: session.archived_at, workspaces: mapped.map(w => ({ id: w.id, archivedAt: w.archived_at, hostId: w.host_id })) },
                localSourceVerified: session.execution_location === "local" && mapped.length <= 1
                    && (mapped.length > 0 || ["chat", "standalone", "general_chat", "side_chat", "cli_session", "workflow"].includes(session.session_type))
                    && mapped.every(workspace => workspace.host_id === "local" && ["worktree", "branch", "folder"].includes(workspace.workspace_type)),
                promptCreation: creatorColumns ? sourcePromptCreation(mapped) : null,
                creatorEvidence: sourceCreatorEvidence(mapped, creatorFields),
                eligible: false, disposition: "eligible",
            };
            // A local chat the app archived keeps its own disposition; collection reads it only when archived chats are included.
            if (!UUID.test(session.id)) row.disposition = "unmapped-invalid-id";
            else if (session.execution_location !== "local" || current.some(w => w.host_id !== "local" || w.workspace_type === "cloud")) row.disposition = "nonlocal-not-read";
            else if (current.some(w => !["worktree", "branch", "folder"].includes(w.workspace_type))) row.disposition = "unmapped-workspace-type";
            else if (new Set(current.map(w => w.project_id)).size > 1) row.disposition = "ambiguous-project-mapping";
            else if (!mapped.length && !["chat", "standalone", "general_chat", "side_chat", "cli_session", "workflow"].includes(session.session_type)) row.disposition = "unmapped-workspace-session";
            else if (row.archivedAt) row.disposition = "archived";
            else row.eligible = true;
            return row;
        });
        const known = new Set(sessions.rows.map(s => s.id));
        if (managedMappingExists(db, version)) {
            const eligible = roster.filter(row => row.eligible || row.disposition === "archived");
            if (eligible.length) {
                const rows = db.prepare(`SELECT session_id,event_id FROM session_managed_mcp_event_display_names
                    WHERE session_id IN (${eligible.map(() => "?").join(",")}) AND display_name IN ('Work IQ','WorkIQ')
                    ORDER BY session_id,event_id LIMIT ?`).all(...eligible.map(row => row.sessionId), managedToolEventLimit + 1);
                if (rows.length > managedToolEventLimit || rows.some(row => !eventId(row.event_id))) {
                    throw mappingError("session_managed_mcp_event_display_names", version, "event identities exceed the supported bounds");
                }
                const bySession = new Map(eligible.map(row => [row.sessionId, row]));
                for (const row of rows) (bySession.get(row.session_id).managedWorkIqEventIds ??= []).push(row.event_id);
            }
        }
        const orphanWorkspaces = workspaces.rows.filter(w => !w.session_id || !known.has(w.session_id));
        const dispositions = {};
        for (const row of roster) dispositions[row.disposition] = (dispositions[row.disposition] ?? 0) + 1;
        return {
            adapter: SOURCE_ADAPTER, schemaVersion: version, checkedAt, roster, archivedBeyondLimit,
            counts: {
                sessions: sessions.total, enumerated: roster.length, eligible: roster.filter(r => r.eligible).length,
                workspaces: workspaces.total, unmappedWorkspaces: orphanWorkspaces.length, pages,
                skippedByLimit: sessions.total - roster.length, dispositions,
                // Chats past the bound whose ID isn't a chat ID: no chat folder can carry it.
                skippedInvalidIds: ordered.slice(DISCOVERY_LIMITS.maxSessions).filter(row => !UUID.test(row.id)).length,
            },
            unmappedWorkspaces: orphanWorkspaces.map(w => ({ appId: w.id, sessionId: w.session_id, disposition: "missing-or-out-of-bound-session-mapping" })),
            limits: DISCOVERY_LIMITS,
        };
    } catch (error) {
        if (error.code === "source_mapping_unsupported") throw error;
        throw metadataUnavailable(error);
    } finally { db?.close(); }
}

export function validateMetadataProjection(value) {
    const invalid = () => sourceError("The source reader returned an invalid metadata projection. Last good evidence was retained.", 503, "source_metadata_invalid");
    const count = number => Number.isSafeInteger(number) && number >= 0;
    const text = value => value === null || typeof value === "string";
    if (!value || value.adapter !== SOURCE_ADAPTER || !Number.isSafeInteger(value.schemaVersion)
        || value.schemaVersion < minimumSchemaVersion || !Number.isFinite(Date.parse(value.checkedAt))
        || JSON.stringify(value.limits) !== JSON.stringify(DISCOVERY_LIMITS)
        || !Array.isArray(value.roster) || value.roster.length > DISCOVERY_LIMITS.maxSessions
        || !Array.isArray(value.unmappedWorkspaces) || value.unmappedWorkspaces.length > DISCOVERY_LIMITS.maxWorkspaces
        || !value.counts || !["sessions", "enumerated", "eligible", "workspaces", "unmappedWorkspaces", "pages", "skippedByLimit"].every(key => count(value.counts[key]))
        || value.counts.enumerated !== value.roster.length || value.counts.workspaces > DISCOVERY_LIMITS.maxWorkspaces
        || value.counts.sessions - value.roster.length !== value.counts.skippedByLimit
        || value.counts.unmappedWorkspaces !== value.unmappedWorkspaces.length) throw invalid();
    const dispositions = new Set(["eligible", "unmapped-invalid-id", "archived", "nonlocal-not-read",
        "unmapped-workspace-type", "ambiguous-project-mapping", "unmapped-workspace-session"]);
    const observed = {};
    let managedToolEvents = 0;
    for (const row of value.roster) {
        if (!row || row.adapter !== SOURCE_ADAPTER || !text(row.sessionId) || !text(row.appId)
            || typeof row.name !== "string" || !text(row.projectId) || !text(row.project) || !text(row.archivedAt)
            || ![null, "folder", "repository"].includes(row.projectType) || row.appUrl !== null
            || row.checkedAt !== value.checkedAt || !dispositions.has(row.disposition)
            || row.eligible !== (row.disposition === "eligible") || row.eligible && (!UUID.test(row.sessionId) || row.archivedAt !== null)
            || row.disposition === "archived" && (!UUID.test(row.sessionId) || !text(row.archivedAt) || row.archivedAt === null)
            || ["createdAt", "updatedAt"].some(key => Object.hasOwn(row, key) && row[key] !== null && sourceInstant(row[key]) !== row[key])
            || Object.hasOwn(row, "localSourceVerified") && typeof row.localSourceVerified !== "boolean"
            || ![row.workspaceIds, row.activeWorkspaceIds].every(ids => Array.isArray(ids)
                && ids.length <= DISCOVERY_LIMITS.maxWorkspaces && ids.every(text))
            || !row.archiveEvidence || !text(row.archiveEvidence.sessionArchivedAt)
            || !Array.isArray(row.archiveEvidence.workspaces)
            || row.archiveEvidence.workspaces.length !== row.workspaceIds.length
            || row.archiveEvidence.workspaces.some(workspace => !workspace || !text(workspace.id)
                || !text(workspace.archivedAt) || !text(workspace.hostId))
            || row.promptCreation !== null && (row.promptCreation?.actor !== "agent" || !UUID.test(row.promptCreation.creatorSessionId))
            || row.creatorEvidence !== undefined && row.creatorEvidence !== null && (Object.keys(row.creatorEvidence).join() !== "creatorSessionId"
                || row.creatorEvidence.creatorSessionId !== null && !UUID.test(row.creatorEvidence.creatorSessionId))) throw invalid();
        if (row.managedWorkIqEventIds !== undefined) {
            if (!row.eligible && row.disposition !== "archived" || !Array.isArray(row.managedWorkIqEventIds)
                || row.managedWorkIqEventIds.length > managedToolEventLimit || !row.managedWorkIqEventIds.every(eventId)
                || new Set(row.managedWorkIqEventIds).size !== row.managedWorkIqEventIds.length) throw invalid();
            managedToolEvents += row.managedWorkIqEventIds.length;
            if (managedToolEvents > managedToolEventLimit) throw invalid();
        }
        const workspaceIds = new Set(row.workspaceIds);
        if (row.activeWorkspaceIds.some(id => !workspaceIds.has(id))) throw invalid();
        observed[row.disposition] = (observed[row.disposition] ?? 0) + 1;
    }
    if (new Set(value.roster.map(row => row.sessionId)).size !== value.roster.length
        || value.counts.eligible !== value.roster.filter(row => row.eligible).length
        || value.archivedBeyondLimit !== undefined && (!Array.isArray(value.archivedBeyondLimit) || value.archivedBeyondLimit.length > value.counts.skippedByLimit
            || !value.archivedBeyondLimit.every(id => typeof id === "string" && UUID.test(id))
            || new Set([...value.archivedBeyondLimit, ...value.roster.map(row => row.sessionId)]).size !== value.archivedBeyondLimit.length + value.roster.length)
        || value.counts.skippedInvalidIds !== undefined && (!count(value.counts.skippedInvalidIds)
            || (value.archivedBeyondLimit?.length ?? 0) + value.counts.skippedInvalidIds > value.counts.skippedByLimit)
        || value.unmappedWorkspaces.some(row => !row || !text(row.appId) || !text(row.sessionId)
            || row.disposition !== "missing-or-out-of-bound-session-mapping")
        || !value.counts.dispositions || Object.keys(value.counts.dispositions).length !== Object.keys(observed).length
        || Object.entries(observed).some(([key, count]) => value.counts.dispositions[key] !== count)
        || Buffer.byteLength(JSON.stringify({ schemaVersion: SOURCE_METADATA_READER_VERSION, platform: "win32",
            projection: value, readVersion: "0".repeat(64) })) > SOURCE_METADATA_MAX_BYTES) throw invalid();
    return value;
}
