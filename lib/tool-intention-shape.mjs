// The saved shape of Copilot's recorded one-line descriptions of tool calls ("intentionSummary" on a tool request).
// Absent: no choice yet (on by default once the collector records its start). "revoked": the user turned it off.
// A peer of saved replies, never covered by that consent. No product imports: the store validates this on every read.
export const INTENTION_LIMITS = Object.freeze({ bytesPerItem: 512, items: 10000, mutations: 64 });

const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const ref = value => typeof value === "string" && /^[a-z]+-[a-f0-9]{32}$/.test(value);
const instant = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const plain = value => value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
function shape(value, keys, optional = []) {
    if (!plain(value) || keys.some(key => !Object.hasOwn(value, key))
        || Object.keys(value).some(key => !keys.includes(key) && !optional.includes(key))) throw invalid();
}
function invalid() { return Object.assign(new TypeError("Invalid saved tool-call intentions."), { code: "TOOL_INTENTIONS_INVALID" }); }
function assert(condition) { if (!condition) throw invalid(); }

export function defaultToolIntentions() {
    return { schemaVersion: 1, consent: defaultIntentionConsent(), items: [], mutations: {} };
}
export function defaultIntentionConsent() {
    return { revision: 0, state: "off", sourceConfigRef: null, grantedAt: null, revokedAt: null };
}
export function validateIntentionConsent(value) {
    shape(value, ["revision", "state", "sourceConfigRef", "grantedAt", "revokedAt"]);
    assert(Number.isSafeInteger(value.revision) && value.revision >= 0 && ["off", "enabled", "revoked"].includes(value.state));
    if (value.state === "enabled") assert(value.revision > 0 && ref(value.sourceConfigRef) && instant(value.grantedAt) && value.revokedAt === null);
    else if (value.state === "revoked") assert(value.revision > 0 && value.sourceConfigRef === null
        && (value.grantedAt === null || instant(value.grantedAt)) && instant(value.revokedAt));
    else assert(value.sourceConfigRef === null && value.grantedAt === null && value.revokedAt === null);
    return value;
}
export function validateToolIntentions(value) {
    shape(value, ["schemaVersion", "consent", "items", "mutations"]);
    assert(value.schemaVersion === 1);
    validateIntentionConsent(value.consent);
    assert(Array.isArray(value.items) && value.items.length <= INTENTION_LIMITS.items);
    const keys = new Set();
    for (const item of value.items) {
        shape(item, ["key", "consentRevision", "text", "completeness"]);
        assert(hash(item.key) && !keys.has(item.key) && Number.isSafeInteger(item.consentRevision) && item.consentRevision > 0
            && item.consentRevision <= value.consent.revision && typeof item.text === "string" && item.text.length > 0
            && Buffer.byteLength(item.text) <= INTENTION_LIMITS.bytesPerItem && ["full-record", "bounded-fragment"].includes(item.completeness));
        keys.add(item.key);
    }
    assert(plain(value.mutations) && Object.keys(value.mutations).length <= INTENTION_LIMITS.mutations);
    for (const [mutationRef, mutation] of Object.entries(value.mutations)) {
        shape(mutation, ["ownerHash", "inputHash", "receipt"], ["receiptTokenHash"]);
        assert(/^mutation-[a-f0-9]{32}$/.test(mutationRef) && hash(mutation.ownerHash) && hash(mutation.inputHash)
            && (mutation.receiptTokenHash === undefined || hash(mutation.receiptTokenHash)));
        shape(mutation.receipt, ["schemaVersion", "mutationRef", "phase", "consent"], ["operationId"]);
        assert(mutation.receipt.schemaVersion === 1 && mutation.receipt.mutationRef === mutationRef && ["complete", "pending"].includes(mutation.receipt.phase)
            && (mutation.receipt.operationId === undefined || /^[a-f0-9-]{36}$/.test(mutation.receipt.operationId)));
        validateIntentionConsent(mutation.receipt.consent);
    }
    return value;
}

// Removes the intentions of deleted calls (or all of them), never touching consent. Used for the live state and every recovery copy.
export function pruneDeletedIntentions(value, deletedCalls, all = false) {
    if (!value) return value;
    const items = all ? [] : value.items.filter(item => !deletedCalls.has(item.key));
    return items.length === value.items.length ? value : { ...value, items };
}
// After consent is withdrawn: no text from the withdrawn grant remains, in the live state or any copy.
export function withdrawnIntentions(value, consent, revokedRevision) {
    if (!value) return value;
    return { ...value, consent: structuredClone(consent), items: value.items.filter(item => item.consentRevision > revokedRevision) };
}
export function finalizeIntentionCleanup(state, operationId) {
    for (const mutation of Object.values(state.toolIntentions?.mutations ?? {})) {
        if (mutation.receipt.phase === "pending" && mutation.receipt.operationId === operationId) {
            const { operationId: _done, ...receipt } = mutation.receipt;
            mutation.receipt = { ...receipt, phase: "complete" };
        }
    }
}
