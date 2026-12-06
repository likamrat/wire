import test from "node:test";
import assert from "node:assert/strict";
import { refuseMicrosoftReportContent } from "../../lib/report-source-refusal.mjs";

test("saved Microsoft 365 report content is refused, including native period comparisons", () => {
    for (const value of [{ nativeEvidence: {} }, { nativeEvidenceHash: "x" }, { records: [{ recordKind: "native-conversation" }] },
        { periodComparison: { kind: "retained-period-report", schemaVersion: 2 } }, { periodComparison: { schemaVersion: 1, nativePeriods: null } }]) {
        assert.throws(() => refuseMicrosoftReportContent({ bundleId: "b" }, value), /no longer supported/);
    }
    refuseMicrosoftReportContent({ records: [{ recordKind: "interaction" }], periodComparison: { kind: "retained-period-report", schemaVersion: 1 } }, undefined);
});
