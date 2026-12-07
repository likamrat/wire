// WIRE page addresses the agent can open, built from the same filters it queried.
// Only known pages and parameters are produced; WIRE re-validates every address it loads.
export const TREND_MEASURES = ["rhythm", "problems", "tools", "services", "timing", "authors", "prompt-size", "models", "usage"];
// v2 links survive WIRE restarts; a v1 link from an earlier WIRE still opens WIRE, which explains it.
const BOOKMARK = /^interaction-bookmark-v[12]-[0-9a-f]{32}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAGES = new Set(["analyze", "trends", "compare", "reports", "request", "collection-status"]);
const PARAMS = new Set(["layer", "bucket", "from", "to", "source", "origins", "chatStates", "tool", "service", "services", "result",
    "authors", "endpoint", "session", "project", "scope", "measure", "period", "section", "aFrom", "aTo", "bFrom", "bTo", "record"]);

function single(values) { return Array.isArray(values) && values.length === 1 ? values[0] : undefined; }

function filterParams(filters = {}, { dates = true } = {}) {
    const params = {
        ...(dates && filters.from && { from: filters.from }),
        ...(dates && filters.to && { to: filters.to }),
        source: single(filters.sources),
        origins: filters.origins?.length ? filters.origins.join(",") : undefined,
        chatStates: filters.chatStates?.length ? filters.chatStates.join(",") : undefined,
        tool: single(filters.tools),
        service: single(filters.workloads),
        services: filters.services?.length ? filters.services.join(",") : undefined,
        result: filters.outcomes?.length ? filters.outcomes.join(",") : undefined,
        authors: filters.promptAuthors?.length ? filters.promptAuthors.join(",") : undefined,
        endpoint: single(filters.endpoints),
        session: single(filters.sourceSessionIds),
        project: single(filters.projectIds) === null ? "unscoped" : single(filters.projectIds),
    };
    return params;
}

function address(page, params) {
    const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== ""));
    const text = query.toString();
    return `/${page}${text ? `?${text}` : ""}`;
}

export const views = {
    analyze: (filters, { layer, bucket } = {}) => address("analyze", { layer, bucket, ...filterParams(filters) }),
    trends: (measure, { from, to } = {}) => address("trends", {
        ...(TREND_MEASURES.includes(measure) && { measure, section: "charts" }),
        ...(from && to && { period: "custom", from, to }),
    }),
    compare: (baseline, later, filters, { layer } = {}) => address("compare", {
        layer, ...filterParams(filters, { dates: false }),
        aFrom: baseline.from, aTo: baseline.to, bFrom: later.from, bTo: later.to,
    }),
    request: bookmark => BOOKMARK.test(bookmark ?? "") ? address("request", { record: bookmark }) : null,
    reports: () => "/reports",
    collection: () => "/collection-status",
};

// Accepts only an address this module could have produced. Returns null otherwise.
export function safeView(view) {
    if (typeof view !== "string" || view.length > 4000 || !view.startsWith("/")) return null;
    let url;
    try { url = new URL(view, "http://wire.invalid"); } catch { return null; }
    if (url.origin !== "http://wire.invalid" || url.hash) return null;
    const page = url.pathname.slice(1);
    if (!PAGES.has(page)) return null;
    for (const [key, value] of url.searchParams) {
        if (!usable(key, value)) return null;
    }
    return `${url.pathname}${url.search}`;
}

function usable(key, value) {
    if (!PARAMS.has(key) || value.length > 1000) return false;
    if (["from", "to", "aFrom", "aTo", "bFrom", "bTo"].includes(key) && !DAY.test(value)) return false;
    return key !== "record" || BOOKMARK.test(value);
}

// The page the WIRE panel reports it shows. WIRE's own addresses put Analyze at "/" and can carry
// parameters the agent never produces; those are dropped rather than losing the whole page.
export function reportedView(path) {
    if (typeof path !== "string" || path.length > 4000 || !path.startsWith("/")) return null;
    let url;
    try { url = new URL(path, "http://wire.invalid"); } catch { return null; }
    if (url.origin !== "http://wire.invalid") return null;
    const page = url.pathname === "/" ? "analyze" : url.pathname.slice(1);
    if (!PAGES.has(page)) return null;
    return address(page, Object.fromEntries([...url.searchParams].filter(([key, value]) => usable(key, value))));
}
