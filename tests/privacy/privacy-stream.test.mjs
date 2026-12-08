import test from "node:test";
import assert from "node:assert/strict";
import { createArrayPrivacyScan, scanTree, scanSourceForExport, PRIVACY_SCAN_LIMITS } from "../../lib/privacy.mjs";
import { reviewRecords } from "../support/frontend-fixture.mjs";

test("incremental selected-field scanning equals one ordinary array scan across arbitrary chunk boundaries", () => {
    const values = [
        { message: "An invented message.", metadata: { source: "invented", index: 0 } },
        { message: "Contact someone@example.invalid", fields: [null, false, 4, "second"] },
        { nested: [{ text: "Third representation." }] },
    ];
    const scan = createArrayPrivacyScan();
    for (const value of values) scan.append(value);
    assert.deepEqual(scan.finish(), scanTree(values));
    assert.throws(() => scan.append({ text: "Cannot extend a finished scan" }), { status: 422 });
});

test("incremental privacy text budget is cumulative and cannot publish a partial successful scan", () => {
    const text = "x".repeat(2 * 1024 * 1024);
    assert.ok(scanTree([text]));
    const scan = createArrayPrivacyScan();
    scan.append(text);
    assert.throws(() => scan.append(text), error => error.status === 422 && /too much text/.test(error.message));
    assert.throws(() => scan.finish(), { status: 422 });
});

test("incremental privacy field budget and unsupported-value failures stay terminal", () => {
    const scan = createArrayPrivacyScan();
    // The open array is one field; each chunk adds four (index, object, key, value).
    for (let index = 0; index < Math.floor((PRIVACY_SCAN_LIMITS.fields - 1) / 4); index++) scan.append({ text: "x" });
    assert.throws(() => scan.append({ text: "x" }), error => error.status === 422 && /too many recorded details/.test(error.message));
    assert.throws(() => scan.finish(), { status: 422 });
    const invalid = createArrayPrivacyScan();
    assert.throws(() => invalid.append({ hidden: undefined }), { status: 422 });
    assert.throws(() => invalid.append({ text: "Cannot continue after a rejected chunk" }), { status: 422 });
});

test("even a non-Error traversal exception cannot turn a failed sequence into a partial successful scan", () => {
    const scan = createArrayPrivacyScan();
    const invalid = new Proxy({}, { ownKeys() { throw undefined; } });
    let rejected = false;
    try { scan.append(invalid); } catch { rejected = true; }
    assert.equal(rejected, true);
    assert.throws(() => scan.finish(), { status: 422 });
});

test("the richer review fixture satisfies the unchanged report privacy producer contract", () => {
    const records = reviewRecords(), scan = scanSourceForExport(records, Buffer.alloc(32, 7));
    assert.equal(scan.allSelectedFieldsScanned, true);
    assert.equal(scan.toolArgumentObjects, records.reduce((sum, record) => sum + record.toolCalls.length, 0));
    assert.equal(scan.selectedScenarioCount, records.length);
});
