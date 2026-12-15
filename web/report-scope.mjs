export function createReportScope(authorship) {
    const countKeys = ["workIqActions", "returnedApiResults", "graphRequestSites", "graphVisibleStatuses", "ownedHttpRecords", "graphCodeReferences"];
    const plural = (n, unit) => `${n.toLocaleString()} ${unit}${n === 1 ? "" : "s"}`;
    return {
        inclusion(value) {
            if (!value.available) return "Report selection unavailable";
            return value.requests.length ? `One report with ${plural(value.requests.length, "request group")} included`
                : value.authorExcludedRequestGroups ? "No requests match the report's prompt authors" : "No requests selected";
        },
        resolve(catalog, kind, currentIds, selectedIds, authorSelection, originSelection) {
            if (authorSelection !== undefined && (!authorship || !authorship.validSelection(authorSelection))) throw new TypeError("Choose supported report prompt authors.");
            const ids = kind === "all" ? null : [...new Set(kind === "current" ? currentIds : selectedIds)];
            const requested = ids && new Set(ids);
            const promptAuthors = authorship?.selection(authorSelection);
            // Choosing every sender keeps prompts whose sender WIRE couldn't read; they are WIRE defects, not a third sender.
            const authorFilter = promptAuthors && promptAuthors.length !== authorship.actors.length ? promptAuthors : null;
            const baseRequests = (catalog?.requests || []).filter(r => !requested || r.aliases.some(id => requested.has(id)));
            const origins = Array.isArray(originSelection) && originSelection.length ? originSelection : null;
            const requests = baseRequests.filter(request => (!authorFilter || authorFilter.includes(request.promptAuthor ?? "unknown"))
                && (!origins || origins.includes(request.sourceOrigin === undefined ? "app" : request.sourceOrigin)));
            const sourceSessionIds = requests.map(request => request.sourceSessionId);
            const sourceSessionCount = Array.isArray(catalog?.requests) && sourceSessionIds.every(id => typeof id === "string" && id.length > 0)
                ? new Set(sourceSessionIds).size : null;
            const counts = Object.fromEntries(countKeys.map((key) => [key, requests.every(r => Number.isSafeInteger(r.counts?.[key]) && r.counts[key] >= 0) ? requests.reduce((n, r) => n + r.counts[key], 0) : null]));
            return {
                requests, baseRequests, counts, ids, promptAuthors, sourceSessionCount, authorExcludedRequestGroups: baseRequests.length - requests.length,
                available: Boolean(catalog) && Object.values(counts).every(value => value !== null),
                excludedRequestedGroups: ids?.filter(id => !baseRequests.some(request => request.aliases.includes(id))).length || 0,
                selection: revision => ({ kind, revision, ...(ids ? { scenarioIds: ids } : {}),
                    ...(authorSelection !== undefined && authorFilter ? { promptAuthors } : {}), ...(origins ? { origins: [...origins] } : {}) }),
            };
        },
        summary(value) {
            if (!value.available) return "Report result counts are unavailable. Refresh before previewing; missing counts are not zero.";
            const c = value.counts;
            if (!value.requests.length) return value.authorExcludedRequestGroups
                ? `None of the ${plural(value.baseRequests.length, "request group")} in this scope match the prompt authors. Your base selection is kept; change the author choice to include them.`
                : "No requests selected. Select interactions in Analyze or deliberately choose Current view or All collected activity.";
            const narrowed = value.authorExcludedRequestGroups ? `${value.requests.length.toLocaleString()} of ${plural(value.baseRequests.length, "request group")} match the prompt authors` : plural(value.requests.length, "request group");
            const github = `${narrowed}: ${plural(c.workIqActions, "Work IQ tool call")}, ${plural(c.returnedApiResults, "tool-returned API result")}, ${plural(c.graphRequestSites, "recorded Graph request site")} (${c.graphVisibleStatuses.toLocaleString()} with visible status), ${plural(c.ownedHttpRecords, "owned HTTP record")}, ${plural(c.graphCodeReferences, "Graph code reference")}.`;
            return `${github} These are separate units, not a combined total.`;
        },
    };
}
