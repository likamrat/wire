import { createHash, timingSafeEqual } from "node:crypto";
import { BoardError, exclusiveBoard, loadBoardState, preparePublicationCheck, resolveDataDir } from "./store.mjs";
import { completionReferenceStore } from "./checkpoint-references.mjs";
import { examineInteraction } from "./usage-record-counting.mjs";

const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const target = new RegExp(`^history-(${uuid})-(${uuid})$`);
const sha = /^[a-f0-9]{64}$/;
const isHash = value => typeof value === "string" && sha.test(value);
const denied = () => new BoardError("This single-interaction inspection is not authorized.", 403);
const unavailable = reason => ({ status: "unverified", reason });
const stale = () => Object.assign(new BoardError("The reviewed activity changed. Nothing was verified.", 409), { code: "INSPECTION_STATE_CHANGED" });
const digest = value => createHash("sha256").update(value).digest("hex");

// Only the process owner can arm this grant. No request can choose the store, file or permitted target.
export function createChatCountInspection(grant) {
    if (!grant || typeof grant !== "object" || Object.keys(grant).sort().join(",") !== "accountHash,expiresAt,keyHash,revision,scenarioId,sourceFingerprint,storeRef"
        || typeof grant.scenarioId !== "string" || !target.test(grant.scenarioId)
        || ![grant.keyHash, grant.accountHash, grant.sourceFingerprint, grant.storeRef].every(isHash)
        || !Number.isSafeInteger(grant.revision) || grant.revision < 0 || !Number.isSafeInteger(grant.expiresAt)
        || grant.expiresAt <= Date.now() || grant.expiresAt > Date.now() + 120000) throw denied();
    const { scenarioId, keyHash, revision, expiresAt, accountHash, sourceFingerprint, storeRef } = grant;
    const [, chat, prompt] = target.exec(scenarioId);
    let spent = false;
    return async (session, collector, owner, ticket, input) => {
        if (spent || Date.now() >= expiresAt || !ticket || Object.keys(input).sort().join(",") !== "inspectionKey,scenarioId"
            || input.scenarioId !== scenarioId || typeof input.inspectionKey !== "string" || !sha.test(input.inspectionKey)
            || !timingSafeEqual(Buffer.from(keyHash, "hex"), Buffer.from(digest(input.inspectionKey), "hex"))) throw denied();
        spent = true;
        return collector.exclusiveActivity(async () => {
            const scope = await collector.openRecollectionScope(owner, ticket, "preview");
            if (!scope.newOnly || scope.config.approved !== true || scope.config.enabled !== true || scope.config.appPaused
                || digest(JSON.stringify([scope.config.appDbPath, scope.config.sessionRoot, scope.config.windowDays])) !== sourceFingerprint
                || typeof scope.correctionContext !== "function") throw denied();
            const check = () => {
                scope.check();
                if (Date.now() >= expiresAt) throw denied();
            };
            const verify = async () => { check(); await scope.verify(); check(); };
            const checkState = state => {
                check();
                if (state.revision !== revision || state.deletion?.pending || completionReferenceStore(state, resolveDataDir(session)) !== storeRef) throw stale();
            };
            const state = await loadBoardState(session, { readOnly: true });
            await verify();
            checkState(state);
            const rows = state.evidence.filter(r => r.scenarioId === scenarioId);
            if (rows.length !== 1 || rows[0].sourceSessionId !== chat || rows[0].userPrompt?.sourceEventId !== prompt
                || rows[0].sourceOrigin && rows[0].sourceOrigin !== "app") return unavailable("interaction-ineligible");
            if (rows[0].usageCalls?.length) return unavailable("already-counted");
            await verify();
            const correctionContext = async id => {
                if (id !== chat) throw denied();
                const context = await scope.correctionContext(id);
                return context && { ...context, events: context.verifiedEvents(state) };
            };
            const result = await examineInteraction({ config: scope.config, check, verify, correctionContext, accountHash },
                state, scenarioId, Date.now());
            await verify();
            return exclusiveBoard(session, async current => {
                checkState(current);
                if (Date.parse(rows[0].userPrompt.sourceTimestamp) < Date.now() - scope.config.windowDays * 86400000) {
                    return unavailable("prompt-outside-window");
                }
                if (result.assertCurrent) await preparePublicationCheck(result.assertCurrent, result.preparePublication);
                check();
                if (result.reason || result.more) return unavailable(result.reason ?? "additional-read-required");
                if (!result.calls?.length || !Number.isSafeInteger(result.total)) throw new BoardError("No complete model count was verified.", 409);
                return { status: "verified", tokens: result.total, modelCalls: result.calls.length,
                    callsSha256: digest(JSON.stringify(result.calls)) };
            }, { readOnly: true });
        });
    };
}
