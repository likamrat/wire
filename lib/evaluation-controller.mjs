import { rm } from "node:fs/promises";
import path from "node:path";
import { resolveDataDir } from "./store.mjs";
import { safeDeletionFile } from "./deletion-storage.mjs";

// Only the existing sealed, explicitly confirmed activity-deletion path calls this.
export async function cleanupDeletedEvaluationWork(session, state) {
    for (const run of state.personalEvaluation?.modelEvaluation?.runs ?? []) if (run.phase === "purged") {
        await rm(await safeDeletionFile(resolveDataDir(session), path.join("evaluation-work", run.runRef)), { recursive: true, force: true });
    }
}
