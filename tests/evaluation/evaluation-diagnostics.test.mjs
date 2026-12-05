import test from "node:test";
import assert from "node:assert/strict";
import { createEvaluationDiagnostic, readEvaluationDiagnostic, validateEvaluationDiagnostic } from "../../lib/evaluation-diagnostics.mjs";

const secretMarker = "SYNTHETIC_PRIVATE_ERROR_CONTENT";

test("historical diagnostics reject unrecognized fields and cannot be forged by error properties", () => {
    const error = Object.assign(new Error(secretMarker), { code: secretMarker, diagnostic: { stage: "send", message: secretMarker } });
    assert.equal(readEvaluationDiagnostic(error), null);
    const diagnostic = createEvaluationDiagnostic(error, { stage: "source-read", sendInvoked: false });
    assert.equal(diagnostic.errorCode, "unknown-error");
    const missingCli = createEvaluationDiagnostic(new Error("Copilot CLI not found at " + secretMarker), { stage: "session-create", sendInvoked: false });
    assert.equal(missingCli.errorCode, "cli-executable-not-found");
    assert.doesNotMatch(JSON.stringify(missingCli), new RegExp(secretMarker));
    assert.doesNotMatch(JSON.stringify(diagnostic), new RegExp(secretMarker));
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, message: secretMarker }), /Invalid safe/);
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, stage: secretMarker }), /Invalid safe/);
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, sendInvoked: false, responseObserved: true }), /Invalid safe/);
    assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, size: { kind: "reference-content", measured: 70000, limit: 65536, unit: "bytes", text: secretMarker } }), /Invalid safe/);
    const sessionError = { origin: "sdk-session-error", statusBasis: "provider-reported", errorType: "unknown", errorCode: null,
        statusCode: null, providerCallIdPresent: false, serviceRequestIdPresent: false };
    assert.equal(Object.hasOwn(diagnostic, "sessionError"), false);
    assert.equal(Object.hasOwn(diagnostic, "sendRpc"), false);
    validateEvaluationDiagnostic({ ...diagnostic, sessionError });
    for (const invalid of [{ sessionError: { ...sessionError, message: secretMarker } },
        { sessionError: { ...sessionError, statusBasis: "observed-workiq-http" } }, { numericErrorCode: 2 ** 40 }]) {
        assert.throws(() => validateEvaluationDiagnostic({ ...diagnostic, ...invalid }), /Invalid safe/);
    }
});

test("result diagnostics keep unknown historical errors and never retain near-match exception prose", () => {
    const legacy = createEvaluationDiagnostic(new Error(secretMarker), { stage: "result-validation", sendInvoked: true, responseObserved: true });
    assert.equal(validateEvaluationDiagnostic(legacy).errorCode, "unknown-error");
    const diagnostic = createEvaluationDiagnostic(new TypeError("invalid-evidence-anchor: " + secretMarker), {
        stage: "result-validation", sendInvoked: true, responseObserved: true,
    });
    assert.equal(diagnostic.errorCode, "unknown-error");
    assert.doesNotMatch(JSON.stringify(diagnostic), new RegExp(secretMarker));
});
