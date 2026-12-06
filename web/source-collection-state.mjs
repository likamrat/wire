// Serialized into the shell; source status never activates a collection mode.
export function createSourceCollectionState({ bootstrap }) {
    const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
        && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
    const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
    const controlsActive = Boolean(bootstrap && Object.hasOwn(bootstrap, "collectionMode"));
    const copilotOnly = bootstrap?.collectionMode === "copilot-only";
    const validBootstrap = exact(bootstrap, ["schemaVersion", "mode", "runtimeId", "maxWaitMs", "freshnessMs", "collectionMode"])
        && bootstrap.schemaVersion === 1 && bootstrap.mode === "enforced" && bootstrap.collectionMode === "copilot-only"
        && uuid(bootstrap.runtimeId)
        && bootstrap.maxWaitMs === 1000 && bootstrap.freshnessMs === 5000;
    const unavailable = () => new TypeError("Source-aware collection status is unavailable or invalid. Read current Settings; no action was started.");
    const revision = value => Number.isSafeInteger(value) && value >= 0;
    const positive = value => revision(value) && value > 0;
    const actions = (value, allowed) => Array.isArray(value) && new Set(value).size === value.length
        && value.every(action => allowed.includes(action));
    let latest = null, highWater = null, runtimeId = bootstrap?.runtimeId;
    const retired = new Set();
    function decode(value) {
        if (!exact(value, ["schemaVersion", "kind", "generation", "authorizationRevision", "global", "github"])
            || value.schemaVersion !== 1 || value.kind !== "source-aware-collection"
            || !revision(value.generation) || !revision(value.authorizationRevision)
            || !exact(value.github, ["status", "actions"])) throw unavailable();
        const global = value.global, github = value.github.status;
        if (!actions(global?.actions, ["pause", "resume"])
            || !(exact(global, ["state", "revision", "actions"]) && global.state === "legacy-compatible" && global.revision === null
                || exact(global, ["state", "revision", "paused", "actions"]) && global.state === "committed"
                    && positive(global.revision) && typeof global.paused === "boolean"
                    && global.actions.every(action => action === (global.paused ? "resume" : "pause")))
            || !github || typeof github !== "object" || Array.isArray(github)
            || !["stopped", "disconnected", "error", "collecting", "collecting-on-interval", "paused"].includes(github.state)
            || typeof github.connected !== "boolean" || !revision(github.revision)
            || !revision(github.deletionVersion) || !revision(github.artifactRevision)
            || !(github.config === null && github.configVersion === null
                || github.config?.approved === true && typeof github.config.enabled === "boolean"
                    && [7, 30, 90, 120].includes(github.config.windowDays) && [5, 15, 30, 60].includes(github.config.pollSeconds)
                    && typeof github.config.appDbPath === "string" && typeof github.config.sessionRoot === "string"
                    && typeof github.configVersion === "string" && /^[a-f0-9]{64}$/.test(github.configVersion))
            || Object.hasOwn(github, "sourceAware")
            || !actions(value.github.actions, ["configure", "collect-now", "set-interval"])
            || value.github.actions.some(action => action !== "configure" && github.config?.approved !== true)) throw unavailable();
        return structuredClone(value);
    }
    const validAccess = observed => Boolean(validBootstrap && observed?.readable
        && observed.mode === "enforced" && observed.collectionMode === bootstrap.collectionMode
        && uuid(observed.runtimeId) && revision(observed.state?.generation)
        && revision(observed.state?.authorizationRevision));
    const matches = observed => Boolean(validAccess(observed) && observed.runtimeId === runtimeId && latest
        && latest.generation === observed.state.generation && latest.authorizationRevision >= observed.state.authorizationRevision);
    return {
        controlsActive, copilotOnly,
        decode,
        receive(value, observed) {
            latest = null;
            if (!controlsActive || !validBootstrap) throw unavailable();
            const next = decode(value);
            if (!validAccess(observed) || retired.has(observed.runtimeId)
                || next.generation !== observed.state.generation || next.authorizationRevision < observed.state.authorizationRevision) throw unavailable();
            if (observed.runtimeId !== runtimeId) {
                retired.add(runtimeId); runtimeId = observed.runtimeId; highWater = null;
            }
            if (highWater && (next.generation < highWater.generation
                || next.authorizationRevision < highWater.authorizationRevision
                || next.generation === highWater.generation && (next.github.status.revision < highWater.githubRevision
                    || (next.global.revision ?? 0) < highWater.globalRevision))) throw unavailable();
            latest = next;
            if (!matches(observed)) { latest = null; throw unavailable(); }
            highWater = { generation: next.generation, authorizationRevision: next.authorizationRevision,
                githubRevision: next.github.status.revision,
                globalRevision: next.global.revision ?? 0 };
        },
        withdraw() { latest = null; },
        authorize(endpoint, input, observed) {
            if (!matches(observed)) { latest = null; throw unavailable(); }
            let valid = false;
            if (endpoint === "/api/collection/global/enabled") {
                valid = exact(input, ["schemaVersion", "enabled", "generation", "authorizationRevision", "expectedRevision"])
                    && input.schemaVersion === 1 && typeof input.enabled === "boolean"
                    && input.generation === latest.generation && input.authorizationRevision === latest.authorizationRevision
                    && input.expectedRevision === latest.global.revision
                    && latest.global.actions.includes(input.enabled ? "resume" : "pause");
            } else if (endpoint === "/api/collection/now") {
                const hasBasis = input && Object.hasOwn(input, "expectedBasis"), basis = input?.expectedBasis;
                valid = exact(input, hasBasis ? ["expectedBasis"] : []) && latest.github.actions.includes("collect-now")
                    && (!hasBasis || exact(basis, ["generation", "configVersion"])
                        && basis.generation === latest.generation && basis.configVersion === latest.github.status.configVersion);
            } else if (endpoint === "/api/collection/enabled") {
                valid = exact(input, ["enabled", "expectedConfigVersion"]) && typeof input.enabled === "boolean"
                    && input.expectedConfigVersion === latest.github.status.configVersion
                    && latest.github.actions.includes("set-interval");
            } else if (endpoint === "/api/collection/configure") {
                const records = Boolean(input) && Object.hasOwn(input, "usageRecords");
                const optional = ["appPaused", "cliSources", "archivedChats", "deletedChats"].filter(key => input && Object.hasOwn(input, key));
                const cli = input?.cliSources;
                valid = exact(input, ["appDbPath", "sessionRoot", "approved", "enabled", "windowDays", "pollSeconds", ...(records ? ["usageRecords"] : []), ...optional, "expectedConfigVersion"])
                    && (!records || typeof input.usageRecords === "boolean")
                    && (!Object.hasOwn(input, "appPaused") || typeof input.appPaused === "boolean")
                    && ["archivedChats", "deletedChats"].every(key => !Object.hasOwn(input, key) || typeof input[key] === "boolean")
                    && (cli === undefined || cli && typeof cli === "object" && !Array.isArray(cli)
                        && Object.entries(cli).every(([origin, entry]) => ["cli-windows", "cli-wsl"].includes(origin)
                            && entry && typeof entry.sessionRoot === "string" && typeof entry.paused === "boolean"
                            && (entry.usageRecords === undefined || typeof entry.usageRecords === "boolean")))
                    && input.expectedConfigVersion === latest.github.status.configVersion
                    && input.approved === true && typeof input.enabled === "boolean"
                    && typeof input.appDbPath === "string" && typeof input.sessionRoot === "string"
                    && [7, 30, 90, 120].includes(input.windowDays) && [5, 15, 30, 60].includes(input.pollSeconds)
                    && latest.github.actions.includes("configure");
            }
            if (!valid) throw unavailable();
        },
        view(observed) {
            const current = matches(observed);
            if (!current) latest = null;
            return { current, status: current ? structuredClone(latest) : null,
                actions: current ? { global: [...latest.global.actions], github: [...latest.github.actions] } : { global: [], github: [] } };
        },
    };
}
