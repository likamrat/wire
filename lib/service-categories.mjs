// The shell serializes this factory so browser and report copy share one definition.
export function createServiceCategories() {
    const entries = [
        ["Mail", "Mail", "Email messages, folders and mailbox operations."],
        ["Calendar", "Calendar", "Meetings and calendar operations."],
        ["Files", "Files", "Files, drives, SharePoint sites and lists, and spreadsheets."],
        ["Teams", "Teams", "Teams, channels, chats and online meetings."],
        ["People", "People", "Contacts, user profiles, photos and presence."],
        ["Tasks", "Tasks", "Planner plans, task buckets and to-do operations."],
        ["Notes", "Notes", "OneNote notebooks, sections and pages."],
        ["Directory", "Directory", "Organization groups, applications, roles and directory objects."],
        ["Search", "Search and retrieval", "Search or retrieval. A target path can identify a service; the tool name alone does not identify the services searched."],
        ["Discovery", "Discovery", "Finds available API paths, schemas or agents. Preparation only; it does not run the data operation."],
        ["Copilot", "Asked Copilot", "Questions handed to Copilot, which picks its own sources and doesn’t report them. No single service applies. This doesn’t mean the call failed."],
        ["Multiple workloads", "More than one service", "One call targets different service categories, including targets whose service could not be identified."],
        ["Platform metadata", "Platform diagnostics", "Graph metadata or batch endpoints, separate from Office services. This category does not describe each batch operation."],
        ["Unknown", "Service not shown", "The record is missing a usable service target, or WIRE cannot classify its path. This does not mean the call failed."],
    ].map(([id, label, description]) => Object.freeze({ id, label, description }));
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const byLabel = new Map(entries.map((entry) => [entry.label, entry]));
    byLabel.set("Service not identified", byId.get("Unknown"));
    const definition = Object.freeze({
        id: "wire-activity-categories", version: 4,
        description: "Discovery remains preparation; shared driveItem paths are recognized as Files; a Copilot question without a recorded target is Asked Copilot rather than an unidentified service. This is a regrouping, not a change in recorded outcomes.",
    });
    const involvementDefinition = Object.freeze({
        id: "wire-service-involvement", version: 1,
        description: "Each canonical row counts once per supported service association. Services can overlap; percentages use all selected rows and must not be added as a 100% composition.",
        targetBasis: "Tool calls use recorded targets; returned entries use only their own endpoint or the existing single-target fallback, never parent batch positions or schema arguments.",
        purposeBasis: "Discovery is preparation, not a data service. Targetless retrieval is Search by tool purpose, not proof of downstream execution.",
        compatibility: "Separate from exclusive activity-category v3 counts. Freeze this definition and exact membership before reporting involvement; absent or different definitions cannot support involvement deltas.",
    });
    const operations = new Map([
        ["workiq-search_paths", { category: "Discovery", label: "API discovery", description: "Find available API paths.", pathLabel: null }],
        ["workiq-get_schema", { category: "Discovery", label: "Schema lookup", description: "Inspect an operation schema; the described operation is not executed.", pathLabel: "Schema path" }],
        ["workiq-list_agents", { category: "Discovery", label: "Agent discovery", description: "Find available Copilot agents.", pathLabel: null }],
        ["workiq-ask", { category: null, label: "Copilot assistance", description: "Ask Copilot or a selected agent.", pathLabel: "API path" }],
    ].map(([tool, entry]) => [tool, Object.freeze(entry)]));
    function operation(tool) { return operations.get(tool) ?? null; }
    const retrievalCapabilities = new Map([
        ["People", "people"], ["Meetings", "meetings"], ["OneDriveAndSharePoint", "OneDrive and SharePoint"],
        ["Email", "email"], ["TeamsMessages", "Teams messages"], ["Dataverse", "Dataverse"], ["GraphConnectors", "connected sources"],
    ]);
    function requestedSearchScope(call) {
        if (call?.tool !== "workiq-retrieve") return null;
        const capabilities = call.requestArgs?.capabilities;
        if (capabilities == null || Array.isArray(capabilities) && !capabilities.length) return null;
        const names = new Set();
        let unsupported = !Array.isArray(capabilities);
        for (const capability of Array.isArray(capabilities) ? capabilities : []) {
            const name = capability && typeof capability === "object" && !Array.isArray(capability)
                ? retrievalCapabilities.get(capability.name) : null;
            if (name) names.add(name);
            else unsupported = true;
        }
        if (!names.size) return {
            label: "Requested sources not identified",
            description: "The recorded source choices are not recognized.",
        };
        const labels = [...names], list = labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}` : labels[0];
        return {
            label: `Requested sources: ${list}`,
            description: unsupported ? "Some requested sources could not be identified." : "",
        };
    }
    function serviceEvidence(row, layer = "tool") {
        if (row?.serviceAssociation?.layer === layer) return row.serviceAssociation.gaps[0] ?? null;
        if (!["Unknown", "Copilot"].includes(row?.workload)) return null;
        const paths = row.targets?.length ? row.targets : [row.endpoint];
        if (paths.some(target => ["/me/translateExchangeIds", "/users/{id}/translateExchangeIds"].includes(target?.path ?? target))) return {
            reason: "exchange-item-type", label: "Exchange item type not identified",
            description: "This path requests conversion of Exchange item IDs. It does not say whether they refer to mail, events or contacts.",
        };
        if (paths.some(target => (target?.path ?? target) === "/businessapps/me")) return {
            reason: "business-app-not-named", label: "Business app not named",
            description: "The recorded /businessapps/me path does not name a specific business app.",
        };
        const targetPresent = paths.some(value => typeof (value?.path ?? value) === "string"
            && (value?.path ?? value).startsWith("/")) || row.endpoint?.id === "operation:multiple-targets";
        if (layer === "tool" && row.tool === "workiq-ask" && !targetPresent && !row.targetCount
            && row.endpoint?.path !== "[endpoint unavailable]") return {
            reason: "hosted-routing", label: "Not in this record",
            description: "This call asked Work IQ for help. Its record does not identify a service or API path.",
        };
        if (targetPresent) return {
            reason: "unrecognized-path", label: "Path not recognized",
            description: "A target path was recorded, but WIRE cannot match it to a supported service category.",
        };
        if (row.targetCount > 0 || row.endpoint?.path === "[endpoint unavailable]") return {
            reason: "unsupported-target", label: "Target format not supported",
            description: "Target metadata is present, but it is not a supported relative path or trusted Microsoft Graph URL.",
        };
        return {
            reason: "missing-target", label: "No target recorded",
            description: "No service target is available in this recorded evidence.",
        };
    }
    // Input is a canonical normalized row. The caller supplies the existing classifier.
    function associate(row, layer, classify) {
        if (typeof classify !== "function") throw new TypeError("A supported service classifier is required.");
        if (layer === "tool" && operation(row.tool)?.category === "Discovery") return {
            layer, services: [], status: "not-applicable", basis: "preparation", gaps: [],
        };
        const targets = layer === "reported-api" ? row.endpoint?.path ? [row.endpoint] : []
            : row.targets?.length ? row.targets : row.endpoint?.path ? [row.endpoint] : [];
        const known = new Set(), gaps = new Map();
        const addGap = evidence => { if (evidence) gaps.set(evidence.reason, evidence); };
        for (const target of targets) {
            const service = classify(target);
            if (byId.has(service) && !["Unknown", "Multiple workloads", "Discovery", "Copilot"].includes(service)) known.add(service);
            else addGap(serviceEvidence({ workload: "Unknown", endpoint: target, targets: [target], targetCount: 1 }, layer));
        }
        let basis = known.size ? "recorded-target" : "none";
        if (!targets.length) {
            if (layer === "tool" && row.tool === "workiq-retrieve") {
                known.add("Search"); basis = "tool-purpose";
            } else if (layer === "reported-api" && row.endpoint?.id === "operation:divergent-result-target") {
                addGap({
                    reason: "unattributed-result", label: "Result target not identified",
                    description: "This entry has no path. Another result names a different target from the request, so the request cannot identify this entry.",
                });
            } else if (layer === "reported-api" && row.endpoint?.id === "operation:unattributed-batch-result") {
                addGap({
                    reason: "unattributed-result", label: "Result target not identified",
                    description: "This returned entry has no target path. Its parent call has multiple targets; array position does not identify which target produced it.",
                });
            } else addGap(serviceEvidence({ workload: "Unknown", tool: row.tool, endpoint: row.endpoint, targetCount: 0 }, layer));
        }
        return {
            layer, services: entries.filter(entry => known.has(entry.id)).map(entry => entry.id),
            status: known.size ? gaps.size ? "partial" : "identified" : "missing",
            basis, gaps: [...gaps.values()],
        };
    }
    function rowEvidence(row, layer) {
        return row?.serviceAssociation?.layer === layer ? row.serviceAssociation.gaps : [serviceEvidence(row, layer)].filter(Boolean);
    }
    function explainRows(rows, layer = "tool") {
        return [...new Map(rows.flatMap(row => rowEvidence(row, layer)).map(value => [value.reason, value.description])).values()].join(" ");
    }
    function evidenceGroups(rows, layer = "tool") {
        const groups = new Map();
        for (const row of rows) {
            const evidence = serviceEvidence(row, layer);
            if (!evidence) continue;
            const tool = row.tool || "Tool not identified", key = JSON.stringify([tool, evidence.reason]);
            if (!groups.has(key)) groups.set(key, { tool, purpose: layer === "tool" ? operation(tool)?.label ?? null : null, evidence, count: 0 });
            groups.get(key).count++;
        }
        return [...groups.values()];
    }
    function describe(value, groupCount) {
        const other = value === "group:other" || value === "Other" || /^Other \(\d+ groups\)$/.test(value);
        if (other) {
            if (groupCount !== undefined && (!Number.isSafeInteger(groupCount) || groupCount < 1)) throw new TypeError("Other requires a positive category count.");
            return {
                id: "group:other", label: value === "group:other" ? "Other" : value,
                description: groupCount === undefined
                    ? "Additional categories grouped to keep this chart readable; choose Show all to see them separately."
                    : `${groupCount} additional ${groupCount === 1 ? "category is" : "categories are"} grouped to keep this chart readable; choose Show all to see them separately.`,
            };
        }
        return byId.get(value) || byLabel.get(value) || byId.get("Unknown");
    }
    function used(values) {
        const ids = new Set(values.map((value) => describe(value).id));
        return entries.filter((entry) => ids.has(entry.id));
    }
    function display(value, groupCount) {
        const entry = describe(value, groupCount);
        return entry.id === "Unknown" ? { ...entry, label: "Unidentified service",
            description: "Service details were not recorded, or the saved target could not be identified. This does not mean the call failed." } : entry;
    }
    function displayEvidence(evidence, { screen = false } = {}) {
        if (!evidence) return null;
        if (screen) {
            const wording = {
                "exchange-item-type": ["Exchange ID conversion", "The path converts Exchange IDs. It doesn’t say whether they identify mail, events or contacts."],
                "business-app-not-named": ["Business app not named", "The path /businessapps/me identifies a business app but doesn’t name it."],
                "hosted-routing": ["Apps unknown", "WIRE can’t tell which apps, if any, Copilot used."],
                "missing-target": ["Service target not recorded", "The call record does not include a service target."],
                "unrecognized-path": ["Recorded path not recognized", "A service target path is recorded, but WIRE cannot classify it."],
                "unsupported-target": ["Recorded target format unsupported", "Target metadata is recorded, but its format cannot identify a service."],
                "unattributed-result": ["Returned target not identified", "This returned entry has no target path; its position does not identify a target in the parent batch."],
                "native-target-unqualified": ["Service not identified", "This record does not establish which service was used."],
            }[evidence.reason];
            if (wording) return { ...evidence, label: wording[0], description: wording[1] };
        }
        const wording = {
            "hosted-routing": ["Services not recorded", "Copilot may have used services, but this request did not record which ones."],
            "missing-target": ["Service target not recorded", "The call record does not include a service target."],
            "unrecognized-path": ["Service not identified", "A path was recorded, but WIRE could not identify its service."],
            "unsupported-target": ["Service target format unsupported", "The saved target format cannot identify a service."],
            "unattributed-result": ["Result's service not identified", "This returned result cannot be linked to one of its parent call's service targets."],
            "native-target-unqualified": ["Service not identified", "This record does not establish which service was used."],
        }[evidence.reason];
        return wording ? { ...evidence, label: wording[0], description: wording[1] } : evidence;
    }
    function availabilitySummary(rows, layer = "tool", { screen = false } = {}) {
        if (!Array.isArray(rows)) return { label: screen ? "Service evidence could not be read" : "Service evidence unavailable",
            description: "The service evidence could not be read.", hasKnown: false, onlyHosted: false };
        const gaps = [...new Map(rows.flatMap(row => rowEvidence(row, layer)).map(gap => [gap.reason, displayEvidence(gap, { screen })])).values()];
        if (!gaps.length) return null;
        const hasKnown = rows.some(row => row.serviceAssociation?.layer === layer ? row.serviceAssociation.services.length > 0
            : row.workload && !["Unknown", "Multiple workloads", "Discovery", "Copilot"].includes(row.workload));
        if (screen) {
            const hasIdentifiedService = rows.some(row => row.serviceAssociation?.layer === layer
                ? row.serviceAssociation.basis === "recorded-target" && row.serviceAssociation.services.length > 0
                : row.workload && !["Unknown", "Multiple workloads", "Discovery", "Copilot", "Search", "Platform metadata"].includes(row.workload));
            return { label: gaps.map(gap => gap.label).join("; "),
                notice: gaps.filter(gap => gap.reason !== "hosted-routing").map(gap => gap.label).join("; ") || null,
                description: gaps.map(gap => gap.description).join(" "), hasKnown, hasIdentifiedService,
                onlyHosted: gaps.every(gap => gap.reason === "hosted-routing") };
        }
        return { label: hasKnown ? "Some service details unavailable" : gaps.length === 1 ? gaps[0].label : "Service details unavailable",
            description: gaps.map(gap => gap.description).join(" "), hasKnown,
            onlyHosted: gaps.every(gap => gap.reason === "hosted-routing") };
    }
    function attributionReading(row, layer = "tool", { hasInputReferences = false } = {}) {
        if (!row) return { kind: "read-error",
            text: "WIRE could not read this call's service evidence. Service counts cannot establish its app attribution here. This is an evidence-read problem, not a recorded service failure." };
        const association = row.serviceAssociation?.layer === layer ? row.serviceAssociation : null;
        const gaps = rowEvidence(row, layer);
        if (layer === "tool" && association?.basis === "tool-purpose" && row.tool === "workiq-retrieve") {
            return { kind: "operation",
                text: "WIRE counts this as a search request. It can’t tell which apps were searched." };
        }
        if (!gaps.length) return null;
        if (layer === "tool" && gaps.every(gap => gap.reason === "hosted-routing")) return { kind: "operation",
            text: displayEvidence(gaps[0], { screen: true }).description
                + (hasInputReferences ? " The files listed in the request don’t tell us that either." : "") };
        const explanations = {
            "missing-target": "No usable service target is present in this saved record. The record cannot distinguish a source omission or a capture problem; missing attribution alone is not a reason to retry.",
            "unrecognized-path": "The recorded path does not identify a named app.",
            "unsupported-target": "Target metadata is present, but WIRE cannot interpret its format as a service path. Inspect the recorded request before treating this as a service or sign-in failure.",
            "unattributed-result": "This returned entry has no target path. Its position in the batch cannot identify which parent target it belongs to.",
            "native-target-unqualified": "This saved record does not establish which app was used.",
            "hosted-routing": "The saved Copilot request does not identify an app target.",
        };
        return { kind: "attribution-gap", text: [
            ...new Set(gaps.map(gap => explanations[gap.reason] ?? gap.description)),
            layer === "tool" ? "The call still counts; its result is shown separately."
                : "The returned result and its status still count.",
        ].join(" ") };
    }
    // One plain reading of what a call's category means and what the person can do about it.
    // Callers outside WIRE (the Copilot plugin) receive it with each call instead of the internal category ID.
    const join = names => names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
    const nextSteps = {
        Copilot: "Open the call to read the question Copilot was asked.",
        Discovery: "No action needed. It prepares a later call, which is counted under its own service.",
        "Platform metadata": "No action needed. The requests inside a batch aren’t classified one by one.",
        "exchange-item-type": "No action needed. It converts item IDs and doesn’t read the items.",
        "business-app-not-named": "Open the call to see what was asked of the app.",
        "hosted-routing": "Open the call to read what was asked.",
        "missing-target": "Open the call to see what it asked for. If one tool keeps showing this, send WIRE Feedback with the call open.",
        "unrecognized-path": "Open the call to see the path. If it belongs to a service, send WIRE Feedback with the call open.",
        "unsupported-target": "Open the call to see the recorded target. If it belongs to a service, send WIRE Feedback with the call open.",
        "unattributed-result": "Open the parent call to see the services it asked for.",
        "native-target-unqualified": "Open the call to see what was recorded.",
    };
    // "No action needed" says where a call's service is counted, never how the call went: for failed calls the step is to read the error.
    const forResult = (step, failed) => !failed || !/^No action needed\. /.test(step ?? "") ? step
        : `Open the failed call${failed > 1 ? "s" : ""} to read the recorded error. ${step.replace(/^No action needed\. /, "")}`;
    // A single call's own result is shown beside it, so its reading drops the category's "not a failure" reassurance.
    const withoutFailureNote = text => text.replace(/ This does(?:n’t|n't| not) mean the call failed\./, "");
    function reading(row, layer = "tool") {
        const id = byId.has(row?.workload) ? row.workload : "Unknown", entry = display(id), failed = row?.outcome === "failure" ? 1 : 0;
        const association = row?.serviceAssociation?.layer === layer ? row.serviceAssociation : null;
        const services = association ? [...association.services]
            : ["Discovery", "Copilot", "Multiple workloads", "Platform metadata", "Unknown"].includes(id) ? [] : [id];
        if (id === "Multiple workloads") {
            const names = services.map(service => byId.get(service).label);
            if (association?.gaps.length) names.push("a service WIRE couldn’t identify");
            return { category: id, label: names.length ? join(names) : entry.label,
                description: names.length ? `One call reached ${join(names)}. It counts once, in this group.` : entry.description,
                services, reason: null, nextStep: null };
        }
        if (id === "Unknown") {
            const evidence = serviceEvidence(row, layer), shown = displayEvidence(evidence, { screen: true });
            return { category: id, label: shown?.label ?? entry.label,
                description: shown?.description ?? withoutFailureNote(entry.description),
                services, reason: evidence?.reason ?? null, nextStep: forResult(nextSteps[evidence?.reason] ?? nextSteps["missing-target"], failed) };
        }
        return { category: id, label: entry.label, description: withoutFailureNote(entry.description), services, reason: null, nextStep: forResult(nextSteps[id] ?? null, failed) };
    }
    // The same reading for a group of calls in one category, naming each distinct reason or combination with its count.
    function groupReading(id, rows, layer = "tool") {
        const entry = display(id), parts = new Map();
        let failed = 0;
        for (const row of Array.isArray(rows) ? rows : []) {
            if ((byId.has(row?.workload) ? row.workload : "Unknown") !== entry.id) continue;
            const value = reading({ ...row, outcome: null }, layer), key = value.reason ?? value.label;
            if (!parts.has(key)) parts.set(key, { label: value.label, description: value.description, nextStep: value.nextStep, count: 0, failed: 0 });
            parts.get(key).count++;
            if (row?.outcome === "failure") { parts.get(key).failed++; failed++; }
        }
        const list = [...parts.values()].map(({ failed: partFailed, ...part }) => ({ ...part, nextStep: forResult(part.nextStep, partFailed) }))
            .sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1));
        if (!["Unknown", "Multiple workloads"].includes(entry.id) || !list.length) return {
            category: entry.id, label: entry.label, description: entry.description, nextStep: forResult(nextSteps[entry.id] ?? null, failed), parts: list };
        if (entry.id === "Multiple workloads") return { category: entry.id, label: entry.label,
            description: `Each call reached more than one service: ${join(list.map(part => `${part.label} (${part.count})`))}.`, nextStep: null, parts: list };
        // Each reason keeps its own next step; one combined instruction would not say which calls it applies to.
        return { category: entry.id, label: entry.label, nextStep: list.length === 1 ? list[0].nextStep : null, parts: list,
            description: [...list.map(part => `${part.label} (${part.count}): ${part.description}${list.length > 1 && part.nextStep ? ` ${part.nextStep}` : ""}`),
                "This doesn’t mean the calls failed."].join(" ") };
    }
    return Object.freeze({ entries: Object.freeze(entries), definition, involvementDefinition, operation, requestedSearchScope, associate, serviceEvidence, explainRows, evidenceGroups, describe, used,
        display, displayEvidence, availabilitySummary, attributionReading, reading, groupReading });
}

export const serviceCategories = createServiceCategories();
