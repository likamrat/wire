// Serialized with the report owners; only opaque verification survives withdrawal.
export function createReportSaveIdentity({ kind, api, digest = bytes => crypto.subtle.digest("SHA-256", bytes) }) {
    if (!["report", "comparison"].includes(kind) || typeof api?.publicationToken !== "function" || typeof api?.isCurrent !== "function") {
        throw new TypeError("Report save verification requires a report kind and current publication authority.");
    }
    let generation = 0, withdrawn = false, identity = null, preparedToken = null;
    const current = (version, token) => !withdrawn && version === generation && token != null && api.isCurrent(token);
    function hash(tuple) {
        const bytes = new TextEncoder().encode(JSON.stringify(tuple));
        try { return digest(bytes); }
        finally { bytes.fill(0); }
    }
    const hex = buffer => [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, "0")).join("");
    return {
        async prepareSaveIdentity(preview) {
            if (identity?.dispatched) throw new Error("Check the original report save before preparing another save identity.");
            identity = null; preparedToken = null;
            const version = ++generation, token = api.publicationToken();
            if (!current(version, token)) return null;
            if (typeof preview?.previewId !== "string" || !preview.previewId || typeof preview.bundleId !== "string" || !preview.bundleId
                || preview.title !== undefined && typeof preview.title !== "string") throw new TypeError("The prepared report identity is incomplete.");
            const next = { previewId: preview.previewId, bundleId: preview.bundleId, kind,
                expectedTitleRequired: preview.title !== undefined, ...(preview.localSaveRequest !== undefined ? { expectedLocalSave: true } : {}),
                fingerprint: "", dispatched: false, unknown: false };
            if (next.expectedLocalSave && (preview.localSaveRequest.version !== 1 || preview.localSaveRequest.bundleId !== next.bundleId
                || !/^[a-f0-9]{64}$/.test(preview.localSaveRequest.contentHash ?? ""))) throw new TypeError("The prepared report save binding is incomplete.");
            const pending = hash([kind, next.bundleId, next.expectedTitleRequired, next.expectedTitleRequired ? preview.title : null,
                ...(next.expectedLocalSave ? [preview.localSaveRequest.contentHash] : [])]);
            preview = null;
            const fingerprint = hex(await pending);
            if (!current(version, token)) return null;
            if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("Report identity hashing did not produce a SHA-256 fingerprint.");
            next.fingerprint = fingerprint;
            identity = next; preparedToken = token;
            return structuredClone(identity);
        },
        async matchesSaveIdentity(item) {
            const expected = identity, version = generation, token = api.publicationToken();
            if (!expected || !current(version, token)) return false;
            const itemKind = kind === "report" ? item?.kind ?? "report" : item?.kind;
            if (item?.bundleId !== expected.bundleId || itemKind !== kind
                || expected.expectedTitleRequired && typeof item.title !== "string"
                || kind === "comparison" && !expected.expectedTitleRequired && item.title !== undefined) return false;
            if (expected.expectedLocalSave && (item.privacyReview?.reviewerConfirmed !== false
                || item.privacyReview?.localSave?.method !== "explicit-local-save"
                || !/^[a-f0-9]{64}$/.test(item.privacyReview.localSave.contentHash ?? ""))) return false;
            const pending = hash([kind, item.bundleId, expected.expectedTitleRequired, expected.expectedTitleRequired ? item.title : null,
                ...(expected.expectedLocalSave ? [item.privacyReview.localSave.contentHash] : [])]);
            item = null;
            const fingerprint = hex(await pending);
            return expected === identity && current(version, token) && fingerprint === expected.fingerprint;
        },
        saveIdentity: () => identity && structuredClone(identity),
        invalidatePrepared() {
            if (identity?.dispatched) return;
            identity = null; preparedToken = null; generation++;
        },
        dispatched() {
            if (!identity || !current(generation, preparedToken)) return false;
            identity.dispatched = true;
            return true;
        },
        uncertain() { if (identity?.dispatched) identity.unknown = true; },
        settled() { if (!withdrawn) { identity = null; preparedToken = null; generation++; } },
        withdrawAccess() {
            if (withdrawn) return;
            withdrawn = true; generation++; preparedToken = null;
            if (identity?.dispatched) identity.unknown = true;
            else identity = null;
        },
        resumeAccess() {
            const token = api.publicationToken();
            if (token == null || !api.isCurrent(token)) return false;
            if (!withdrawn) return true;
            withdrawn = false; generation++;
            return true;
        },
    };
}

// Serialized into the browser. Draft copies and consent never enter persistent storage.
export function createReportDraft({ contextSelector } = {}) {
    let version = 0;
    let withdrawn = false;
    let selection = "";
    let basis, authorityBasis;
    let options = { promptMode: "masked", formats: ["html"], manualTerms: [], overrides: [] };
    let context, contextVersion = 0, contextStatus;
    const ended = new Set();
    const basisKeys = ["sourceRevision", "membershipRevision", "consentRevision", "overrideRevision", "deletionEpoch"];
    const authorityKeys = ["consentRevision", "overrideRevision", "deletionEpoch"];
    const differentBasis = (a, b, keys = basisKeys) => a && b && keys.some(key => a[key] !== b[key]);
    function clearContext({ authority = false, writing = false } = {}) {
        if (!context) return false;
        contextVersion++;
        context.invalid = true;
        if (authority) {
            endEdits(key => context.copyKeys.has(key));
            context = undefined;
            if (!writing) version++;
        }
        return true;
    }
    // The person's own wording can quote text WIRE must forget. The copy is left out instead, so the recorded wording
    // doesn't come back by itself.
    function endEdits(matches) {
        const before = options.overrides;
        options.overrides = before.map(edit => edit.text !== undefined && matches(edit.key) ? { key: edit.key, omit: true, ...(edit.chat ? { chat: edit.chat } : {}) } : edit);
        for (const [index, edit] of before.entries()) if (edit !== options.overrides[index] && edit.omit !== true) ended.add(edit.key);
    }
    return {
        options: () => structuredClone(options),
        endEdits(matches) { if (!withdrawn) { endEdits(matches); version++; } },
        // Copies left out only because an edit had to end, until the person decides about them.
        endedEdits: () => [...ended].filter(key => options.overrides.some(edit => edit.key === key && edit.omit === true)),
        // One copy's choice, made by the person. Putting a copy back is a choice too: it outlasts an earlier "left out".
        chooseCopy(key, { omit, text, chat }) {
            if (withdrawn) return;
            ended.delete(key);
            options.overrides = [...options.overrides.filter(edit => edit.key !== key),
                { key, omit: omit === true, ...(omit === true || text === undefined ? {} : { text }), ...(chat ? { chat } : {}) }];
            version++;
        },
        hasUnsavedChoices: (initialFormats = ["html"]) => Boolean(options.title || options.resultText || options.reportFocus || options.reportNotes?.length
            || options.usageOptions && (!options.usageOptions.tokens || options.usageOptions.rows || options.usageOptions.question)
            || options.recordedContext || options.manualTerms.length || options.overrides.length || options.promptMode !== "masked"
            || options.formats.length !== initialFormats.length || initialFormats.some(format => !options.formats.includes(format))),
        token: () => version,
        current: (token) => !withdrawn && token === version,
        invalidate: () => { version++; },
        contextToken: () => contextVersion,
        contextRevision: () => context?.revision,
        contextCurrent: token => Boolean(!withdrawn && context && !context.invalid && token === contextVersion),
        clearContext,
        withdrawAccess() {
            if (withdrawn) return;
            withdrawn = true; version++; contextVersion++;
            selection = ""; basis = authorityBasis = context = contextStatus = undefined;
            endEdits(() => true); ended.clear();
            options = { promptMode: options.promptMode, formats: [...options.formats], manualTerms: [],
                overrides: options.overrides.filter(edit => edit.omit === true),
                ...(options.timeContext ? { timeContext: structuredClone(options.timeContext) } : {}),
                ...(options.recordedContext === undefined ? {} : { recordedContext: options.recordedContext }) };
        },
        resumeAccess() { if (withdrawn) { withdrawn = false; version++; contextVersion++; } },
        bindContext(preview) {
            if (withdrawn) return false;
            if (!preview.snapshot?.recordedContext && !preview.snapshot?.resultText) { context = undefined; contextVersion++; return true; }
            const next = { revision: preview.revision, basis: preview.snapshot.evaluationFacts?.basis
                ?? preview.snapshot.periodComparison?.periods.baseline.facts.basis };
            const collected = preview.collectedSourceFrozen === true;
            const stableSource = Boolean(collected && contextStatus?.preserveCollectedSource);
            const keys = stableSource ? authorityKeys : basisKeys;
            if (!Number.isSafeInteger(next.revision) || !next.basis
                || contextStatus && (!stableSource && next.revision < contextStatus.revision
                    || next.revision === contextStatus.revision && (contextStatus.pending || differentBasis(next.basis, contextStatus.basis))
                    || contextStatus.pending || contextStatus.basis && next.basis && keys.some(key => next.basis[key] < contextStatus.basis[key]))) return false;
            if (!stableSource) contextStatus = structuredClone(next);
            context = { ...structuredClone(next), collected, copyKeys: new Set([
                ...(preview.snapshot.recordedContext?.entries ?? []).filter(entry => entry.kind === "response").map(entry => entry.key),
                ...(preview.snapshot.resultText?.copies ?? []).map(entry => entry.key),
            ]), invalid: false };
            contextVersion++;
            return true;
        },
        observeContext(status, { writing = false, preserveCollectedSource = false } = {}) {
            if (withdrawn) return false;
            if (!Number.isSafeInteger(status?.revision) || contextStatus && status.revision < contextStatus.revision) return false;
            const next = { revision: status.revision, basis: status.assessment?.basis,
                pending: status.assessment?.pendingCleanup && status.assessment.kind !== "artifact-deletion",
                preserveCollectedSource };
            contextStatus = structuredClone(next);
            if (!context || next.revision < context.revision) return false;
            const stableSource = context.collected && preserveCollectedSource && (!context.basis || next.basis);
            return !stableSource && next.revision > context.revision || next.pending
                || differentBasis(next.basis, context.basis, stableSource ? authorityKeys : basisKeys)
                ? clearContext({ authority: true, writing }) : false;
        },
        synchronizeBasis(snapshot, scope, { paired = false } = {}) {
            if (withdrawn) return false;
            const ids = new Set(scope.requests.flatMap(request => request.aliases));
            const ordered = rows => rows.slice().sort((a, b) => a.scenarioId.localeCompare(b.scenarioId));
            const assessment = snapshot.assessment;
            const catalog = (assessment?.catalog || []).filter(item => ids.has(item.scenarioId)).map(item => {
                if (!item.responseTiming || paired) return item;
                const responseTiming = { ...item.responseTiming };
                // This is the whole catalogue's read revision, not a changed selected timing fact.
                delete responseTiming.sourceRevision;
                return { ...item, responseTiming };
            });
            const authority = JSON.stringify([
                snapshot.boardId, snapshot.deletionVersion,
                ordered(scope.baseRequests), ordered(scope.requests),
                ordered(snapshot.scenarios.filter(scenario => ids.has(scenario.scenarioId))),
                assessment?.source, assessment?.consent, assessment?.capabilities,
                assessment?.basis?.consentRevision, assessment?.basis?.overrideRevision, assessment?.basis?.deletionEpoch,
                ordered(catalog),
                // The snapshot exposes pooled model results, not per-report evaluation dependencies.
                // A changed revision with model results therefore requires a fresh actual review.
                !paired && assessment?.overview?.metrics?.some(metric => metric.origin === "model-assessed") ? snapshot.revision : null,
            ]);
            const next = JSON.stringify([authority,
                options.recordedContext && options.promptMode !== "none" ? [
                    scope.requests.map(request => contextSelector?.select(snapshot.scenarios, request.scenarioId)),
                    // Retained payload hashes are private, so a new revision requires actual review.
                    snapshot.revision,
                ] : null,
            ]);
            const changed = basis !== undefined && basis !== next;
            const authorityChanged = authorityBasis !== undefined && authorityBasis !== authority;
            basis = next;
            authorityBasis = authority;
            if (changed) version++;
            // Paired cohort authority excludes optional disclosure copies. Both
            // kinds of change still invalidate the disclosure token.
            return paired ? authorityChanged : changed;
        },
        clearSelection() {
            selection = "";
            basis = authorityBasis = undefined;
            delete options.title;
            delete options.resultText;
            delete options.reportFocus;
            delete options.usageOptions;
            delete options.reportNotes;
            delete options.resultTextKind;
            options.overrides = []; ended.clear();
            context = undefined;
            contextVersion++;
            version++;
        },
        synchronizeTime(timeContext, dateSelection) {
            if (withdrawn) return false;
            if (JSON.stringify(options.timeContext) === JSON.stringify(timeContext) && JSON.stringify(options.dateSelection) === JSON.stringify(dateSelection)) return false;
            options = { ...options, timeContext: structuredClone(timeContext), dateSelection: structuredClone(dateSelection) };
            version++;
            return true;
        },
        select(ids) {
            if (withdrawn) return;
            const next = JSON.stringify([...ids].sort());
            if (selection !== next) {
                selection = next;
                version++;
            }
        },
        change(patch) {
            if (withdrawn) return;
            options = { ...options, ...structuredClone(patch) };
            version++;
        },
        changePromptMode(mode) {
            if (withdrawn) return;
            if (!["none", "masked", "original"].includes(mode)) throw new TypeError("Choose a supported report text mode.");
            options = { ...options, promptMode: mode, ...(mode === "none" ? { recordedContext: false } : {}) };
            version++;
        },
        changeRecordedContext(enabled) {
            if (withdrawn) return;
            if (typeof enabled !== "boolean") throw new TypeError("Choose whether to include linked context.");
            options = { ...options, recordedContext: enabled };
            version++;
        },
    };
}
