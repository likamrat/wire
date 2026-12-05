import { open } from "node:fs/promises";
import { lstatSync } from "node:fs";
import path from "node:path";
import { hash, sourceFileStamp, TAIL_LIMITS } from "./collector-io.mjs";
import { retainEvent } from "./collector.mjs";
import { completeWorkIqCall, managedErrorServers } from "./history.mjs";
import { filterDeletedRecords } from "./deletion-identities.mjs";
import { safeDeletionFile } from "./deletion-storage.mjs";
import { maintenanceMetadata } from "./historical-maintenance.mjs";
import { selectedManagedStart } from "./source-metadata.mjs";
import { sourceDatabaseIdentity, sourceMetadataStamp } from "./source-reader.mjs";
import { sourceHost } from "./source-host.mjs";

const { digest, sha, id, instant, requireThat } = maintenanceMetadata;

// Seek only the two sealed JSONL regions. Never discover targets, scan history, or follow payload pointers.
async function readBoundFailurePair(config, target, { consumedCursor, tailRetrieve = false, retainedOnly = false } = {}, mappedServer, verifyRead) {
    const file = await safeDeletionFile(config.sessionRoot, path.join(target.sourceSessionId, "events.jsonl"));
    await verifyRead?.();
    const handle = await open(file, "r");
    try {
        const before = await handle.stat(), source = target.sourceEvent;
        requireThat(before.isFile() && before.nlink === 1 && source.offset + source.bytes <= before.size, "Bound source file is missing, linked or incomplete.");
        async function region(offset, length, expected) {
            await verifyRead?.();
            const bytes = Buffer.alloc(length);
            let read = 0;
            while (read < length) {
                const next = await handle.read(bytes, read, length - read, offset + read);
                requireThat(next.bytesRead > 0, "Bound source region became incomplete.");
                read += next.bytesRead;
            }
            requireThat(hash(bytes) === expected && bytes.at(-1) === 10 && bytes.indexOf(10) === bytes.length - 1,
                "Bound source region changed or is not one complete JSONL entry.");
            let value;
            try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
            catch (error) {
                if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
                requireThat(false, "Bound source entry is not readable UTF-8 JSON.");
            }
            return value;
        }
        const startup = await region(0, source.startupBytes, source.startupSha256);
        requireThat(startup?.type === "session.start" && id(startup.id) && instant(startup.timestamp)
            && startup.data?.version === 1 && startup.data.sessionId === target.sourceSessionId,
            "Bound source session identity changed.");
        let start;
        if (target.sourceStart) {
            const pin = target.sourceStart, call = target.call;
            const boundary = Buffer.alloc(1);
            requireThat((await handle.read(boundary, 0, 1, pin.offset - 1)).bytesRead === 1 && boundary[0] === 10,
                "The original start does not begin at a JSONL boundary.");
            start = await region(pin.offset, pin.bytes, pin.sha256);
            const logical = start.data?.mcpToolName ?? start.data?.toolName?.replace(/^workiq-/, "");
            requireThat(start.id === call.startEventId && start.type === "tool.execution_start" && start.timestamp === call.startedAt
                && start.data?.toolCallId === call.toolCallId && call.tool === `workiq-${logical}`
                && (mappedServer ? start.data.mcpServerName === mappedServer && start.data.toolName === `${mappedServer}-${logical}`
                    : start.data.mcpServerName === "workiq" || start.data.mcpConfigServerName === "workiq" || start.data.toolName === call.tool),
            "The exact original start does not match the retained tool call.");
        }
        if (consumedCursor) {
            const qualifiedPrefix = retainedOnly
                ? Number.isSafeInteger(consumedCursor.droppedBytes) && consumedCursor.droppedBytes >= 0
                    && consumedCursor.droppedBytes <= consumedCursor.offset
                : tailRetrieve
                ? Number.isSafeInteger(consumedCursor.droppedBytes) && consumedCursor.droppedBytes >= source.startupBytes
                    && source.offset >= consumedCursor.droppedBytes
                : consumedCursor.droppedBytes === 0;
            requireThat(consumedCursor.identity === `${before.dev}:${before.ino}:${before.birthtimeMs}:${startup.id}`
                && Number.isSafeInteger(consumedCursor.offset) && consumedCursor.offset >= source.offset + source.bytes
                && consumedCursor.offset <= before.size && qualifiedPrefix,
            "The aged-out target is not qualified within this consumed source generation.");
        }
        const boundary = Buffer.alloc(1);
        requireThat((await handle.read(boundary, 0, 1, source.offset - 1)).bytesRead === 1 && boundary[0] === 10,
            "Bound completion does not start at a JSONL boundary.");
        const event = await region(source.offset, source.bytes, source.sha256), call = target.call;
        requireThat(event?.id === call.completionEventId && event.type === "tool.execution_complete"
            && event.timestamp === call.completedAt && event.data?.toolCallId === call.toolCallId && event.data.success === false
            && event.data.result == null && event.data.error?.code === "failure"
            && typeof event.data.error.message === "string",
        "Bound source completion identity, outcome or error shape changed.");
        requireThat(sourceFileStamp(await handle.stat()) === sourceFileStamp(before), "Bound source file changed during the exact read.");
        const verifyFile = () => requireThat(sourceFileStamp(lstatSync(file)) === sourceFileStamp(before),
            "The original source changed before diagnostic publication.");
        if (mappedServer) verifyFile();
        return { start, event, verifyFile };
    } finally { await handle.close(); }
}

export async function readBoundFailureCompletion(config, target, options) {
    return (await readBoundFailurePair(config, target, options)).event;
}

// The read-only observer obtains its own app mapping, never a caller's assurance or an opaque server name alone.
export function managedFailureInspection(config, verifyRead) {
    const files = sourceHost(config);
    let stamp;
    const fileChecks = [];
    function verify() {
        if (stamp) requireThat(sourceMetadataStamp(files) === stamp,
            "The original app mapping changed during inspection.");
        for (const check of fileChecks) check();
    }
    return { verify, async project(target, cursor, server) {
        requireThat(config.approved === true && !config.appPaused && target.sourceStart && /^cc-[A-Za-z0-9_-]{1,200}$/.test(server),
            "Managed original inspection requires an approved app source and sealed start.");
        requireThat(!files.windowsDatabase, "Exact managed-start lookup is unavailable across the source-host boundary.");
        files.assertCurrent();
        await verifyRead?.();
        stamp ??= sourceMetadataStamp(files);
        if (target.database) requireThat(sourceDatabaseIdentity(files) === target.database, "The original app database changed.");
        requireThat(selectedManagedStart(files.databaseFile(), target.sourceSessionId, target.call.startEventId),
            "The original start is not currently mapped to Work IQ through an indexed local chat.");
        verify();
        const { start, event, verifyFile } = await readBoundFailurePair(config, target, { consumedCursor: cursor, retainedOnly: true }, server, verifyRead);
        fileChecks.push(verifyFile);
        const servers = managedErrorServers([event], [start], new Set([start.id]));
        requireThat(servers.get(event) === server, "The original error envelope is not qualified by the mapped start.");
        verify();
        return completeWorkIqCall({ ...target.call }, retainEvent(event, {}, { managedErrorServers: servers }));
    } };
}

export async function inspectBoundFetch(state, index, input, scope) {
    const revision = state.evidenceRevision ?? state.revision;
    requireThat(revision === input.expectedEvidenceRevision && !state.deletion?.pending && !index.completionReferenceMaintenance,
        "The selected evidence changed or maintenance is pending.");
    const records = filterDeletedRecords(state.evidence ?? [], state.deletion);
    const selected = records.filter(r => r.scenarioId === input.scenarioId && !r.sample && !r.synthetic && !r.isLegacy
        && !r.assessmentMembershipPruned && r.sourceHost === "copilot-app" && r.workloadKind === "recorded-history");
    const record = selected[0], matches = record?.toolCalls?.filter(c => c.completionEventId === input.completionEventId) ?? [];
    requireThat(selected.length === 1 && matches.length === 1, "The selected retained completion is missing or ambiguous.");
    const call = matches[0], sourceSessionId = record.sourceSessionId, binding = call.originalFetchBinding;
    requireThat(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(sourceSessionId)
        && call.tool === "workiq-fetch" && call.toolSucceeded === false && call.reportedOutcome === "failed"
        && [call.toolCallId, call.startEventId, call.completionEventId].every(id)
        && records.filter(r => r.sourceSessionId === sourceSessionId).flatMap(r => r.toolCalls ?? [])
            .filter(c => c.toolCallId === call.toolCallId || c.startEventId === call.startEventId || c.completionEventId === call.completionEventId).length === 1,
    "The selected failure does not identify a unique managed fetch.");
    if (!binding) return { result: { status: "original-location-not-retained" } };
    const row = index.sources?.[sourceSessionId], cursor = row?.cursor, { sourceStart, sourceEvent, database, generation } = binding;
    requireThat(row?.scanned && !row.error && cursor && generation === hash(cursor.identity) && sha(database)
        && index.fingerprint === digest([scope.config.appDbPath, scope.config.sessionRoot, scope.config.windowDays])
        && [sourceStart, sourceEvent].every(pin => pin && Number.isSafeInteger(pin.offset) && Number.isSafeInteger(pin.bytes)
            && pin.bytes > 0 && pin.bytes <= TAIL_LIMITS.maxLineBytes && sha(pin.sha256))
        && Number.isSafeInteger(sourceEvent.startupBytes) && sourceEvent.startupBytes > 0 && sourceEvent.startupBytes <= 65536
        && sha(sourceEvent.startupSha256) && sourceStart.offset >= sourceEvent.startupBytes
        && sourceStart.offset + sourceStart.bytes <= sourceEvent.offset && sourceEvent.offset + sourceEvent.bytes <= cursor.offset,
    "The original locations no longer match the approved source generation.");
    const cutoff = Date.now() - scope.config.windowDays * 86400000;
    requireThat(Date.parse(record.userPrompt?.sourceTimestamp) >= cutoff
        && Date.parse(call.startedAt) >= Date.parse(record.userPrompt.sourceTimestamp)
        && Date.parse(call.completedAt) >= Date.parse(call.startedAt) && Date.parse(call.completedAt) <= Date.now(),
    "The selected fetch is outside the approved history window.");
    const inspector = managedFailureInspection(scope.config, scope.verify);
    const original = await inspector.project({ sourceSessionId, sourceStart, sourceEvent, database, call }, cursor, call.mcpServerName);
    const fields = value => value && ({ status: value.status, ...(value.code != null && { code: value.code }),
        ...(value.message && { reason: value.message }), ...(value.statusCode != null && { statusCode: value.statusCode }),
        ...(value.details?.length && { details: value.details.map(({ message, code, statusCode }) => ({
            ...(message && { reason: message }), ...(code != null && { code }), ...(statusCode != null && { statusCode }),
        })) }) });
    const returned = original.apiResults.filter(e => e.errorDiagnostic || e.statusCode >= 400).map(e => ({
        entry: e.index + 1, ...(e.statusCode != null && { statusCode: e.statusCode }), ...(e.errorDiagnostic && { diagnostic: fields(e.errorDiagnostic) }),
    }));
    const diagnostic = original.failureEvidence?.diagnostic, resultStatus = original.resultEvidence?.statusCode;
    return { verify: inspector.verify, result: { status: !diagnostic && resultStatus == null && !returned.length
        ? "no-error-detail-in-qualified-original" : "original-inspected", ...(diagnostic && { diagnostic: fields(diagnostic) }),
        ...(resultStatus != null && { resultStatusCode: resultStatus }), returned } };
}
