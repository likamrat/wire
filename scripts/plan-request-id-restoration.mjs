// Read-only planner for the sealed request-ID restoration. It reads the stopped store and the approved
// Copilot history, then writes a version 2 retained-error plan and its source manifest for
// scripts/maintain-retained-errors.mjs. It never writes inside the store.
import { parseArgs } from "node:util";
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { BOARD_ID } from "../lib/evidence.mjs";
import { BoardError, loadBoardState, resolveDataDir } from "../lib/store.mjs";
import { hash } from "../lib/collector-io.mjs";
import { retainEvent } from "../lib/collector.mjs";
import { completeWorkIqCall } from "../lib/history.mjs";
import { buildRequestActivity } from "../lib/activity-analytics.mjs";
import { assessmentSource } from "../lib/assessment-read-model.mjs";
import { maintenanceStateGuard } from "../lib/historical-maintenance.mjs";
import { inspectRetainedErrorRepair, retainedErrorTargetKey } from "../lib/retained-error-repair.mjs";

const sourceRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const digest = value => hash(JSON.stringify(value));
const carriers = call => ({ failureEvidence: call.failureEvidence, resultEvidence: call.resultEvidence, apiResults: call.apiResults });
const withoutRequestIds = value => JSON.parse(JSON.stringify(value ?? null, (key, item) => key === "requestId" ? undefined : item));
const hasRequestId = value => JSON.stringify(value ?? null).includes('"requestId":"');
const counts = records => {
    const activity = buildRequestActivity(records);
    return { toolCalls: activity.tool.length, failedCalls: activity.tool.filter(row => row.outcome === "failure").length,
        returnedEntries: activity["reported-api"].length };
};
// Store files the repair never writes; Apply refuses if any of them changes.
const preservedRoots = ["assessment-evidence", "exports", "github-profile", "http-records", "import", "microsoft-session",
    "migration-manifest.json", "prior-state.snapshot.json"];

function lines(bytes) {
    const out = [];
    for (let start = 0, i = 0; i < bytes.length; i++) if (bytes[i] === 10) { out.push({ offset: start, bytes: bytes.subarray(start, i + 1) }); start = i + 1; }
    return out;
}
async function files(root, relative) {
    const full = path.join(root, relative);
    try {
        const entries = await readdir(full, { withFileTypes: true });
        return (await Promise.all(entries.map(entry => entry.isDirectory() ? files(root, path.join(relative, entry.name))
            : entry.isFile() ? [relative ? path.join(relative, entry.name) : entry.name] : []))).flat();
    } catch (error) {
        if (error.code === "ENOTDIR") return [relative];
        if (error.code === "ENOENT") return [];
        throw error;
    }
}
function stopped(pid) {
    try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") return; throw error; }
    throw new BoardError("The WIRE runtime with this PID is still running. Stop WIRE first.", 409);
}

async function plan({ dataDir, work, stoppedPid }) {
    if (!path.isAbsolute(dataDir ?? "") || !path.isAbsolute(work ?? "") || !Number.isSafeInteger(stoppedPid) || stoppedPid <= 0) {
        throw new BoardError("Use --data-dir and --work as absolute paths and --stopped-pid as the stopped WIRE runtime's PID.", 400);
    }
    stopped(stoppedPid);
    const dir = resolveDataDir({ dataDir });
    const configBytes = await readFile(path.join(dir, "collector", "config.json")), indexBytes = await readFile(path.join(dir, "collector", "index.json"));
    const config = JSON.parse(configBytes), index = JSON.parse(indexBytes);
    const state = await loadBoardState({ dataDir: dir, sessionId: "request-id-plan" }, { readOnly: true });
    const snapshot = JSON.parse(await readFile(path.join(dir, "private-evidence", state.evidenceFile)));
    const failed = snapshot.records.filter(record => record.sourceHost === "copilot-app" && !record.sample)
        .flatMap(record => (record.toolCalls ?? []).filter(call => call.toolSucceeded === false && call.reportedOutcome === "failed"
            && call.tool?.startsWith("workiq-") && !hasRequestId(carriers(call))).map(call => ({ record, call })));
    const skipped = {}, skip = why => { skipped[why] = (skipped[why] ?? 0) + 1; };
    const candidates = [], seen = new Set();
    for (const { record, call } of failed) {
        const source = record.sourceSessionId, key = JSON.stringify([source, call.toolCallId]);
        if (seen.has(key)) continue;
        seen.add(key);
        if (String(call.mcpServerName).startsWith("cc-")) { skip("managed connector (check-only by policy)"); continue; }
        let history;
        try { history = lines(await readFile(path.join(config.sessionRoot, source, "events.jsonl"))); }
        catch { skip("history file not found"); continue; }
        let checkpoint;
        try { checkpoint = JSON.parse(await readFile(path.join(dir, "collector", index.fingerprint, source + ".json"))); }
        catch { skip("no checkpoint"); continue; }
        const find = (id, type) => history.filter(line => line.bytes.includes(`"id":"${id}"`) && line.bytes.includes(`"${type}"`));
        const [end, ...extraEnd] = find(call.completionEventId, "tool.execution_complete"), [start, ...extraStart] = find(call.startEventId, "tool.execution_start");
        if (!end || !start || extraEnd.length || extraStart.length) { skip("original events not found exactly once"); continue; }
        const binding = Object.fromEntries(["tool", "toolCallId", "startEventId", "startedAt", "completionEventId", "completedAt"].map(name => [name, call[name]]));
        let projected;
        try { projected = completeWorkIqCall({ ...binding }, JSON.parse(JSON.stringify(retainEvent(JSON.parse(end.bytes), { credentialExclusions: 0 })))); }
        catch { skip("original completion unreadable"); continue; }
        if (!hasRequestId(carriers(projected))) { skip("original has no request ID"); continue; }
        if (!isDeepStrictEqual(carriers(call), withoutRequestIds(carriers(projected)))) { skip("saved error differs beyond the request ID"); continue; }
        const aliases = snapshot.records.filter(value => value.sourceSessionId === source && (value.toolCalls ?? []).some(other => other.toolCallId === call.toolCallId))
            .map(value => ({ scenarioId: value.scenarioId, recordSha256: digest(value), prompt: { sourceEventId: value.userPrompt?.sourceEventId,
                sourceTimestamp: value.userPrompt?.sourceTimestamp, textSha256: hash(value.userPrompt?.text ?? "") } }));
        candidates.push({ sourceSessionId: source, call: binding, aliases,
            sourceEvent: { offset: end.offset, bytes: end.bytes.length, sha256: hash(end.bytes), startupBytes: history[0].bytes.length, startupSha256: hash(history[0].bytes) },
            sourceStart: { offset: start.offset, bytes: start.bytes.length, sha256: hash(start.bytes) },
            checkpointContextSha256: digest(checkpoint), proposedCarriersSha256: digest(carriers(projected)) });
    }
    const population = counts(snapshot.records);
    const scope = (targets, older) => ({ version: 2, occurrences: targets.reduce((sum, target) => sum + target.aliases.length, 0),
        olderRetainedTargets: older, referenceTargets: [], readableTargets: [], noCauseTargets: [],
        requestIdTargets: targets.map(retainedErrorTargetKey), before: population, after: population });
    // Each candidate is checked alone first, so one refusal can't hide the others.
    const accepted = [], refused = [];
    for (const target of candidates) {
        let reason = null;
        for (const older of [[], [retainedErrorTargetKey(target)]]) {
            try { await inspectRetainedErrorRepair({ dataDir: dir, targets: [target], retainedErrorRepair: scope([target], older) }); accepted.push({ target, older: older.length > 0 }); reason = null; break; }
            catch (error) { reason = error.message; if (!/older-retained exception/.test(error.message)) break; }
        }
        if (reason) refused.push({ tool: target.call.tool, startedAt: target.call.startedAt, reason });
    }
    const chosen = accepted.slice(0, 32), targets = chosen.map(value => value.target);
    const summary = { failedWithoutRequestId: seen.size, skipped, refused, restorable: accepted.length, planned: targets.length,
        remainingForAnotherRun: accepted.length - targets.length };
    if (!targets.length) return { ...summary, plan: null };
    const retainedErrorRepair = scope(targets, chosen.filter(value => value.older).map(value => retainedErrorTargetKey(value.target)));
    const inspection = await inspectRetainedErrorRepair({ dataDir: dir, targets, retainedErrorRepair });
    const preservedFiles = [];
    for (const relative of (await Promise.all(preservedRoots.map(name => files(dir, name)))).flat().sort()) {
        preservedFiles.push({ path: relative, sha256: hash(await readFile(path.join(dir, relative))) });
    }
    const value = { schemaVersion: 2, operationId: randomUUID(),
        attestation: { packetSha256: digest(targets), recheckSha256: digest(inspection), stoppedRuntimePid: stoppedPid,
            recorderIdle: true, evaluatorIdle: true, noDispatchVerified: true },
        source: { configSha256: hash(configBytes), indexSha256: hash(indexBytes), ...assessmentSource(state, config), windowDays: config.windowDays },
        stateGuardSha256: maintenanceStateGuard(state), preservedFiles, targets, retainedErrorRepair };
    const manifest = [];
    for (const folder of ["lib", "scripts", "web"]) for (const name of (await readdir(path.join(sourceRoot, folder))).sort()) {
        if (name.endsWith(".mjs")) manifest.push({ path: path.join(folder, name), sha256: hash(await readFile(path.join(sourceRoot, folder, name))) });
    }
    await mkdir(work, { recursive: true });
    const planFile = path.join(work, "plan.json"), sourceManifestFile = path.join(work, "source.json"), journalFile = path.join(work, "journal.json");
    const planBytes = JSON.stringify(value);
    await writeFile(planFile, planBytes, { flag: "wx" });
    await writeFile(sourceManifestFile, JSON.stringify({ root: sourceRoot, files: manifest, sourceIdentity: digest(manifest) }), { flag: "wx" });
    return { ...summary, plan: { planFile, planSha256: hash(planBytes), sourceManifestFile, sourceIdentity: digest(manifest), journalFile,
        board: `${BOARD_ID}.state.json`, stateRevision: inspection.stateRevision, before: inspection.before, after: inspection.after } };
}

try {
    const { values } = parseArgs({ options: { "data-dir": { type: "string" }, work: { type: "string" }, "stopped-pid": { type: "string" } } });
    console.log(JSON.stringify(await plan({ dataDir: values["data-dir"], work: values.work, stoppedPid: Number(values["stopped-pid"]) }), null, 2));
} catch (error) {
    console.error(error instanceof BoardError ? error.message : `Request-ID planning failed: ${error.message}`);
    process.exitCode = 1;
}
