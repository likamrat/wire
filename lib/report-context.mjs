import { reportContextRef } from "./report-ref.mjs";
import { createHmac } from "node:crypto";
export { reportContextRef } from "./report-ref.mjs";
import { createRequestContext } from "../web/request-context.mjs";
import { promptAuthorship, promptAvailabilityFields } from "./prompt-authorship.mjs";
import { BoardError } from "./store.mjs";
import { REPORT_CONTEXT_BOUNDARY, REPORT_CONTEXT_LIMITATION, REPORT_CONTEXT_LIMITS } from "./report-context-shape.mjs";
import { buildAssessmentModel, assessmentSource, assessmentHash } from "./assessment-read-model.mjs";
import { readRetainedResponse } from "./assessment.mjs";
import { collectorFor } from "./collector.mjs";
import { projectReportCopy } from "./prompt-projection.mjs";
import { retainedMessageRelation } from "./history.mjs";
import { retainedPromptStatus, scanTree } from "./privacy.mjs";
import { activityDeletionVersion } from "./deletion-identities.mjs";
import { chatOrigin } from "./retained-population.mjs";
import { withheldKey } from "./report-visibility.mjs";
import { followUpKeys } from "./report-choices.mjs";

const selector = createRequestContext();
const eligibleSource = scenario => ["copilot-app", "copilot-app-chat"].includes(scenario.sourceHost)
    && typeof scenario.sourceSessionId === "string" && scenario.sourceSessionId.length > 0
    && scenario.sample !== true && scenario.synthetic !== true && scenario.evidenceLayer !== "synthetic-http-fixture"
    && scenario.workloadKind !== "public-metadata-demonstration";

function matchesOrigin(scenario, prompt, origin) {
    return scenario.sourceHost === origin.sourceHost && chatOrigin(scenario) !== null && chatOrigin(scenario) === chatOrigin(origin)
        && selector.sameMessage(prompt, origin.userPrompt);
}

export function reportPromptAllowed(records, scenario, prompt, authors) {
    const origins = scenario.sourceSessionId && typeof prompt?.sourceEventId === "string" && prompt.sourceEventId
        ? records.filter(record => record.sourceSessionId === scenario.sourceSessionId
            && record.userPrompt?.sourceEventId === prompt.sourceEventId) : [];
    if (!origins.length) return authors.includes("unknown") && authors.includes(promptAuthorship.read(prompt).actor);
    if (origins.length !== 1 || !eligibleSource(origins[0]) || !matchesOrigin(scenario, prompt, origins[0])) return false;
    return authors.includes(promptAuthorship.read(origins[0].userPrompt).actor);
}

// An eligible originating group does not authorize a conflicting copy's own excluded sender.
function copyAllowed(records, scenario, prompt, authors) {
    const actor = promptAuthorship.read(prompt).actor;
    return (actor === "unknown" || authors.includes(actor))
        && (!prompt.sourceEventId || scenario.followUpPrompts.filter(copy => copy.sourceEventId === prompt.sourceEventId).length === 1)
        && reportPromptAllowed(records, scenario, prompt, authors);
}

function linkedCopiesAgree(before, after) {
    const copies = before.followUpPrompts.filter(prompt => prompt.sourceEventId === after.userPrompt.sourceEventId);
    if (copies.length !== 1 || !matchesOrigin(before, copies[0], after)) return false;
    const copy = promptAuthorship.read(copies[0]).actor, origin = promptAuthorship.read(after.userPrompt).actor;
    return copy === "unknown" || origin === "unknown" || copy === origin;
}

export function proposeReportContext(records, selected, authors, { visibility = null, withheld = new Set() } = {}) {
    if (!promptAuthorship.validSelection(authors)) throw new BoardError("Choose supported report context authors.", 422);
    const filtered = authors !== undefined;
    authors = promptAuthorship.selection(authors);
    const allowed = scenario => authors.includes(promptAuthorship.read(scenario.userPrompt).actor);
    const anchors = selected.map(record => {
        const context = selector.select(records, record.scenarioId);
        const eligible = context.groups.filter(group => eligibleSource(group.scenario));
        const admitted = eligible.filter(group => allowed(group.scenario));
        const groups = admitted.filter(group => {
            if (group.relation === "selected") return true;
            if (group.relation === "preceding") return linkedCopiesAgree(group.scenario, record);
            // Without an author filter the selected appendix still includes the earlier copy.
            // Keep the original conflict refusal rather than silently dropping its edit alias.
            const origin = group.scenario.userPrompt;
            if (!filtered && record.followUpPrompts.some(copy => copy.sourceEventId === origin.sourceEventId
                && (copy.text !== origin.text || copy.status !== origin.status))) {
                throw new BoardError("Linked copies of a recorded message conflict. Narrow the report rather than substituting text.", 422);
            }
            return linkedCopiesAgree(record, group.scenario);
        });
        if (groups.length !== admitted.length) context.gaps.push("Linked message copies could not be verified. The neighboring interaction is not included.");
        // Refuse a hidden neighbor before any of its text or replies are read.
        visibility?.assertVisible(groups.map(group => group.scenario));
        const ids = new Set(groups.map(group => group.scenario.scenarioId));
        const kept = context.groups.find(group => group.relation === "selected")?.scenario.followUpPrompts ?? [];
        const included = context.messages.filter(message => ids.has(message.scenarioId)
            && (message.kind !== "follow-up" || !withheld.has(withheldKey(record, kept.indexOf(message.source)))));
        const messages = included.filter(message => message.kind !== "follow-up" || copyAllowed(records, record, message.source, authors));
        return { ...context, groups, messages, authorExcludedGroups: eligible.length - admitted.length,
            sourceExcludedGroups: context.groups.length - eligible.length,
            authorExcludedMessages: included.length - messages.length };
    });
    return { anchors };
}

export function reportDisclosureRecords(records, selected, authors) {
    if (!authors) return selected;
    return selected.map(scenario => ({ ...scenario, followUpPrompts: (scenario.followUpPrompts ?? []).map(prompt =>
        copyAllowed(records, scenario, prompt, authors) ? prompt : {
            status: "unavailable", text: null, reportAuthorExcluded: true,
            authorship: { actor: "unknown", basis: "missing-source" },
        }) }));
}

export const reportContextSource = (session, state) =>
    collectorFor(session)?.assessmentSource(state) ?? state.personalEvaluation?.source ?? assessmentSource(state);
const messageIdentity = (scenario, prompt) => typeof scenario.sourceSessionId === "string" && scenario.sourceSessionId
    && typeof prompt?.sourceEventId === "string" && prompt.sourceEventId
    ? JSON.stringify([scenario.sourceSessionId, prompt.sourceEventId]) : null;

export async function collectReportContext(session, state, records, selected, authors, visible) {
    const proposal = proposeReportContext(records, selected, authors, visible);
    const source = reportContextSource(session, state);
    const groups = new Map(proposal.anchors.flatMap(anchor => anchor.groups.map(group => [group.scenario.scenarioId, group.scenario])));
    const model = buildAssessmentModel(state, { source });
    const id = (kind, value) => reportContextRef(state.pseudonymKey, kind, value);
    const copyKeys = new Map();
    const followUpKey = (scenario, index) => {
        if (!copyKeys.get(scenario.scenarioId)) copyKeys.set(scenario.scenarioId, followUpKeys(state.pseudonymKey, scenario));
        return copyKeys.get(scenario.scenarioId)[index];
    };
    const selectedIds = new Set(selected.map(record => record.scenarioId));
    const sources = new Map(), identities = new Map(), observations = new Map(), groupGaps = new Map(), groupKeys = new Map();
    let sourceBytes = 0;
    function addSource(entry) {
        if (sources.has(entry.key)) throw new BoardError("Recorded context has conflicting copy identities. Narrow the report.", 422);
        sourceBytes += Buffer.byteLength(entry.original ?? "");
        if (sources.size >= REPORT_CONTEXT_LIMITS.entries || sourceBytes > REPORT_CONTEXT_LIMITS.bytes) {
            throw new BoardError("Report context exceeds the 3000-copy or 4 MiB UTF-8 text budget. Narrow the selection.", 422);
        }
        sources.set(entry.key, entry);
    }
    const selectedMessages = new Map();
    for (const scenario of [...selected].sort((a, b) => a.scenarioId.localeCompare(b.scenarioId))) {
        const scenarioRef = id("scenario", scenario.scenarioId);
        const original = messageIdentity(scenario, scenario.userPrompt);
        if (original && !selectedMessages.has(original)) selectedMessages.set(original, `${scenarioRef}:origin`);
    }
    for (const scenario of [...selected].sort((a, b) => a.scenarioId.localeCompare(b.scenarioId))) {
        for (const [index, prompt] of (scenario.followUpPrompts ?? []).entries()) {
            const identity = messageIdentity(scenario, prompt);
            if (identity && !selectedMessages.has(identity)) selectedMessages.set(identity, followUpKey(scenario, index));
        }
    }
    function addMessage(scenario, prompt, kind, fallbackKey) {
        const identity = messageIdentity(scenario, prompt);
        const key = selectedMessages.get(identity) ?? fallbackKey;
        const typed = promptAuthorship.typedText(prompt);
        const status = retainedPromptStatus({ status: prompt?.status ?? "unavailable", text: typed });
        const original = status === "unavailable" || typeof typed !== "string" ? null : typed;
        if (identity && identities.has(identity)) {
            const existing = sources.get(identities.get(identity));
            if (existing.original !== original || existing.status !== status || existing.at !== (prompt?.sourceTimestamp ?? null)) {
                throw new BoardError("Linked copies of a recorded message conflict. Narrow the report rather than substituting text.", 422);
            }
            return existing.key;
        }
        const entry = { key, scenarioRef: id("scenario", scenario.scenarioId), eventRef: id("event", identity),
            observationRef: null, kind, at: prompt?.sourceTimestamp ?? null, status,
            original,
            ...promptAvailabilityFields(prompt),
            label: kind === "prompt" ? "Recorded prompt" : "Recorded follow-up",
            authorship: promptAuthorship.portable(prompt), originKind: promptAuthorship.originKind(scenario, prompt), finality: null };
        addSource(entry);
        if (identity) identities.set(identity, key);
        return key;
    }
    // Originating records own their retained message; linked follow-up copies reuse it.
    for (const scenario of groups.values()) groupKeys.set(scenario.scenarioId, [addMessage(scenario, scenario.userPrompt, "prompt",
        `${id("scenario", scenario.scenarioId)}:${selectedIds.has(scenario.scenarioId) ? "origin" : "context-origin"}`)]);
    for (const anchor of proposal.anchors) for (const message of anchor.messages.filter(message => message.kind === "follow-up")) {
        const scenario = groups.get(message.scenarioId);
        const index = scenario.followUpPrompts.indexOf(message.source);
        const kind = retainedMessageRelation(scenario.userPrompt, message.source) === "same-request" ? "follow-up" : "prompt";
        addMessage(scenario, message.source, kind, followUpKey(scenario, index));
    }
    for (const scenario of groups.values()) {
        const scenarioRef = id("scenario", scenario.scenarioId), gaps = [];
        groupGaps.set(scenario.scenarioId, gaps);
        const catalog = model.catalog.find(item => item.scenarioId === scenario.scenarioId);
        const view = catalog?.interactionRefs?.length === 1 ? model.details.get(catalog.interactionRefs[0]) : null;
        const answers = view?.observations.filter(observation => observation.kind === "answer" && observation.availability === "available") ?? [];
        if (!answers.length) {
            gaps.push("A recorded reply is missing or no longer authorized for this group; no text was reconstructed.");
            const key = `${scenarioRef}:context-response-unavailable`;
            addSource({ key, scenarioRef, eventRef: null, observationRef: null, kind: "response", at: null,
                status: "unavailable", original: null, label: "Recorded reply", finality: "unverified" });
            groupKeys.get(scenario.scenarioId).push(key);
        }
        for (const answer of answers) {
            if (observations.has(answer.observationRef)) {
                groupKeys.get(scenario.scenarioId).push(observations.get(answer.observationRef));
                continue;
            }
            const key = `${scenarioRef}:context-response:${answer.observationRef}`;
            let response;
            try { response = await readRetainedResponse(session, state, view, answer.observationRef); }
            catch (error) {
                if (!(error instanceof BoardError) || ![403, 404].includes(error.status)) throw error;
                gaps.push(error.status === 403 ? "A recorded reply is no longer authorized; its text is excluded."
                    : "A retained reply file is missing; its text is unavailable.");
            }
            addSource({ key, scenarioRef, eventRef: null, observationRef: answer.observationRef, kind: "response",
                at: answer.occurredAt, original: response?.text ?? null,
                status: !response ? "unavailable" : response.completeness === "full-record" ? "full" : "partial",
                label: "Recorded reply", finality: "unverified" });
            observations.set(answer.observationRef, key);
            groupKeys.get(scenario.scenarioId).push(key);
        }
    }
    const anchors = proposal.anchors.map(anchor => {
        const contextGroups = anchor.groups.map(group => {
            const scenario = group.scenario;
            const keys = [...groupKeys.get(scenario.scenarioId)];
            if (group.relation === "selected") for (const message of anchor.messages.filter(message => message.kind === "follow-up")) {
                const identity = messageIdentity(scenario, message.source);
                const key = identity ? identities.get(identity) : followUpKey(scenario, scenario.followUpPrompts.indexOf(message.source));
                if (key) keys.push(key);
            }
            return { scenarioRef: id("scenario", scenario.scenarioId), relation: group.relation, entryKeys: [...new Set(keys)] };
        });
        const entryKeys = [...new Set(contextGroups.flatMap(group => group.entryKeys))]
            .sort((left, right) => selector.compare(sources.get(left), sources.get(right)));
        return { scenarioRef: id("scenario", anchor.anchorId), groups: contextGroups, entryKeys,
            authorExcludedGroups: anchor.authorExcludedGroups,
            gaps: [...anchor.gaps, ...(anchor.authorExcludedGroups ? ["Linked context groups excluded by originating prompt author choice; their text is not disclosed."] : []),
                ...(anchor.sourceExcludedGroups ? ["Linked context excluded by existing report source-eligibility rules; its content is not disclosed."] : []),
                ...(anchor.authorExcludedMessages ? ["Recorded message text excluded by originating prompt author choice; no copy is disclosed."] : []),
                ...new Set(anchor.groups.flatMap(group => groupGaps.get(group.scenario.scenarioId)))] };
    });
    const entries = [...sources.values()];
    const dependencies = createHmac("sha256", state.pseudonymKey).update(JSON.stringify([
        [...groups.values()], anchors, entries.map(({ original, ...entry }) => ({ ...entry, textHash: assessmentHash(original ?? "") })),
        source, state.personalEvaluation?.consent, activityDeletionVersion(state), state.deletion?.identities,
    ])).digest("hex");
    return { anchors, entries, dependencies, scenarios: [...groups.values()] };
}

export function projectReportContext(collected, options, selectedReview, choiceFor) {
    if (!collected) return null;
    const selected = new Map(selectedReview.map(entry => [entry.key, entry]));
    if (selected.size !== selectedReview.length || new Set(collected.entries.map(entry => entry.key)).size !== collected.entries.length) {
        throw new BoardError("Report copies have duplicate identities. Prepare a fresh selection.", 422);
    }
    const review = collected.entries.map(entry => {
        const { at, ...copySource } = entry;
        const source = selected.get(entry.key);
        if (source && (source.original !== entry.original || source.status !== entry.status)) {
            throw new BoardError("Linked copies of a recorded message conflict. Narrow the report rather than substituting text.", 422);
        }
        const copy = source ?? projectReportCopy(copySource, options, choiceFor?.(entry.key));
        const { original, ...metadata } = copySource;
        return { ...copy, ...metadata, original: copy.original,
            timeStatus: typeof at === "string" && Number.isFinite(Date.parse(at)) ? "recorded" : "unknown" };
    });
    const entries = review.map(({ original, segments, edited, at, ...entry }) => entry);
    const coverage = { groups: new Set(collected.anchors.flatMap(anchor => anchor.groups.map(group => group.scenarioRef))).size,
        entries: entries.length, included: entries.filter(entry => entry.text !== null).length,
        omitted: entries.filter(entry => entry.omitted).length,
        unavailable: entries.filter(entry => entry.status === "unavailable" && entry.activityState !== "automatic").length,
        ...(entries.some(entry => entry.activityState === "automatic") ? { noNewMessage: entries.filter(entry => entry.activityState === "automatic").length } : {}),
        partial: entries.filter(entry => entry.status === "partial").length,
        authorExcludedGroups: collected.anchors.reduce((sum, anchor) => sum + anchor.authorExcludedGroups, 0),
        sourceBytes: review.reduce((sum, entry) => sum + Buffer.byteLength(entry.original ?? ""), 0),
        projectedBytes: entries.reduce((sum, entry) => sum + Buffer.byteLength(entry.text ?? ""), 0) };
    const copies = new Map([...selectedReview, ...review].map(entry => [entry.key, entry]));
    if (copies.size > REPORT_CONTEXT_LIMITS.entries || [...copies.values()].some(entry => typeof entry.original !== "string" && entry.original !== null)
        || [...copies.values()].reduce((sum, entry) => sum + Buffer.byteLength(entry.original ?? ""), 0) > REPORT_CONTEXT_LIMITS.bytes
        || [...copies.values()].reduce((sum, entry) => sum + Buffer.byteLength(entry.text ?? ""), 0) > REPORT_CONTEXT_LIMITS.bytes) {
        throw new BoardError("Selected and contextual copies exceed the 3000-copy or 4 MiB UTF-8 text budget. Narrow the report.", 422);
    }
    return { frozen: { schemaVersion: 1, boundary: REPORT_CONTEXT_BOUNDARY, limitation: REPORT_CONTEXT_LIMITATION,
        anchors: collected.anchors, entries, coverage },
        review: review.filter(entry => !selected.has(entry.key)),
        scan: scanTree(review.filter(entry => !selected.has(entry.key)).map(entry => entry.original)) };
}
