import test from "node:test";
import assert from "node:assert/strict";
import { validateEvaluationDiagnostic } from "../../lib/evaluation-diagnostics.mjs";

const secretMarker = "SYNTHETIC_PRIVATE_ERROR_CONTENT";
const diagnostic = { schemaVersion: 1, stage: "source-read", errorCode: "unknown-error", sendInvoked: false, responseObserved: false,
    transportEffect: "not-invoked", transportEffectKnown: true, size: null, cleanupStages: [] };

test("historical diagnostics reject unrecognized fields and forged content", () => {
    assert.equal(validateEvaluationDiagnostic(structuredClone(diagnostic)).errorCode, "unknown-error");
    validateEvaluationDiagnostic({ ...diagnostic, stage: "session-create", errorCode: "cli-executable-not-found" });
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, message: secretMarker }), /Invalid safe/);
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, stage: secretMarker }), /Invalid safe/);
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, errorCode: secretMarker }), /Invalid safe/);
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, sendInvoked: false, responseObserved: true }), /Invalid safe/);
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, size: { kind: "reference-content", measured: 70000, limit: 65536, unit: "bytes", text: secretMarker } }), /Invalid safe/);
    const sessionError = { origin: "sdk-session-error", statusBasis: "provider-reported", errorType: "unknown", errorCode: null,
        statusCode: null, providerCallIdPresent: false, serviceRequestIdPresent: false };
    validateEvaluationDiagnostic({ ...diagnostic, sessionError });
    for (const invalid of [{ sessionError: { ...sessionError, message: secretMarker } },
        { sessionError: { ...sessionError, statusBasis: "observed-workiq-http" } }, { numericErrorCode: 2 ** 40 }]) {
        assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, ...invalid }), /Invalid safe/);
    }
});
