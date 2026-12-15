export function createReportScope(authorship) {
    const countKeys = ["workIqActions", "returnedApiResults", "graphRequestSites", "graphVisibleStatuses", "ownedHttpRecords", "graphCodeReferences"];
    const plural = (n, unit) => `${n.toLocaleString()} ${unit}${n === 1 ? "" : "s"}`;
    function filterName(value) {
        return value.authorExcludedRequestGroups ? value.sourceExcludedRequestGroups ? "prompt author and chat history" : "prompt author"
            : value.sourceExcludedRequestGroups ? "chat history" : "";
    }
    return {
        filterSummary(value, format = n => n.toLocaleString()) {
            if (!value.available) return "Interaction counts are unavailable for this scope.";
            const authors = value.authorExcludedRequestGroups, histories = value.sourceExcludedRequestGroups;
            const included = `${format(value.requests.length)} of ${format(value.baseRequests.length)} ${value.baseRequests.length === 1 ? "interaction" : "interactions"} included.`;
            if (!authors && !histories) return included;
            const excluded = authors && histories ? `${format(authors)} excluded by prompt author, ${format(histories)} by chat history`
                : `${format(authors || histories)} excluded by ${filterName(value)}`;
            return `${included} ${excluded}. Your selection is kept.`;
        },
        inclusion(value) {
            if (!value.available) return "Report selection unavailable";
            return value.requests.length ? `One report with ${plural(value.requests.length, "request group")} included`
                : filterName(value) ? `No requests match the selected ${filterName(value)}` : "No requests selected";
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
            // Match export selection: a request excluded by author cannot also be excluded by history.
            const authored = authorFilter ? baseRequests.filter(request => authorFilter.includes(request.promptAuthor ?? "unknown")) : baseRequests;
            const requests = origins ? authored.filter(request => origins.includes(request.sourceOrigin === undefined ? "app" : request.sourceOrigin)) : authored;
            const sourceSessionIds = requests.map(request => request.sourceSessionId);
            const sourceSessionCount = Array.isArray(catalog?.requests) && sourceSessionIds.every(id => typeof id === "string" && id.length > 0)
                ? new Set(sourceSessionIds).size : null;
            const counts = Object.fromEntries(countKeys.map((key) => [key, requests.every(r => Number.isSafeInteger(r.counts?.[key]) && r.counts[key] >= 0) ? requests.reduce((n, r) => n + r.counts[key], 0) : null]));
            return {
                requests, baseRequests, counts, ids, promptAuthors, sourceSessionCount,
                authorExcludedRequestGroups: baseRequests.length - authored.length, sourceExcludedRequestGroups: authored.length - requests.length,
                available: Boolean(catalog) && Object.values(counts).every(value => value !== null),
                excludedRequestedGroups: ids?.filter(id => !baseRequests.some(request => request.aliases.includes(id))).length || 0,
                selection: revision => ({ kind, revision, ...(ids ? { scenarioIds: ids } : {}),
                    ...(authorSelection !== undefined && authorFilter ? { promptAuthors } : {}), ...(origins ? { origins: [...origins] } : {}) }),
            };
        },
        summary(value) {
            if (!value.available) return "Report result counts are unavailable. Refresh before previewing; missing counts are not zero.";
            const c = value.counts;
            const filter = filterName(value);
            if (!value.requests.length) return filter
                ? `No requests match the selected ${filter}. Your selection is kept. Change the filters to include more requests.`
                : "No requests selected. Select interactions in Analyze or deliberately choose Current view or All collected activity.";
            const narrowed = filter ? `${value.requests.length.toLocaleString()} of ${plural(value.baseRequests.length, "request group")} match the selected ${filter}` : plural(value.requests.length, "request group");
            const github = `${narrowed}: ${plural(c.workIqActions, "Work IQ tool call")}, ${plural(c.returnedApiResults, "tool-returned API result")}, ${plural(c.graphRequestSites, "recorded Graph request site")} (${c.graphVisibleStatuses.toLocaleString()} with visible status), ${plural(c.ownedHttpRecords, "owned HTTP record")}, ${plural(c.graphCodeReferences, "Graph code reference")}.`;
            return `${github} These are separate units, not a combined total.`;
        },
    };
}
