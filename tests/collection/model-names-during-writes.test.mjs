import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { createCollector } from "../../lib/collector.mjs";
import { usagePreview } from "../analyze/usage-preview-fixture.mjs";

// The Copilot app writes its database continuously while a chat runs. Display names for model IDs must not drop
// back to raw IDs whenever a catalog read overlaps one of those writes.
test("model names stay on screen while the Copilot app keeps writing its database", { timeout: 60000 }, async t => {
    const cleanups = [];
    t.after(async () => { for (const work of cleanups.reverse()) await work(); });
    const { context, config } = await usagePreview({ after: work => cleanups.push(work) }, "react", { catalogModels: true, offline: true });
    const collector = await createCollector(context, { timers: false });
    cleanups.push(() => collector.close());
    const ids = new Set(["gpt-6-astra", "gpt-6.2-sol"]), names = { "gpt-6-astra": "GPT-6 Astra", "gpt-6.2-sol": "GPT-6.2 Sol" };
    assert.deepEqual(await collector.screenModelNames(ids), names);
    const writer = new Worker(`
        const { DatabaseSync } = require("node:sqlite"), { workerData } = require("node:worker_threads");
        const db = new DatabaseSync(workerData);
        db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL");
        const write = db.prepare("INSERT OR REPLACE INTO app_state(key,value) VALUES('lastActive',?)");
        const loop = () => { for (let i = 0; i < 50; i++) write.run(String(Math.random())); setImmediate(loop); };
        loop();`, { eval: true, workerData: config.appDbPath });
    cleanups.push(() => writer.terminate());
    const failed = new Promise((_, reject) => writer.once("error", reject));
    await new Promise(resolve => writer.once("online", resolve));
    const reads = [];
    for (let i = 0; i < 40; i++) reads.push(await Promise.race([collector.screenModelNames(ids), failed]));
    await writer.terminate();
    assert.deepEqual(reads.filter(read => JSON.stringify(read) !== JSON.stringify(names)), [], "every read during app writes keeps the names");
});
