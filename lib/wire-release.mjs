const repo = "likamrat/wire";
export const releaseTag = /^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
export function newerRelease(tag, previous) {
    if (!releaseTag.test(tag) || !releaseTag.test(previous)) return false;
    const a = tag.slice(1).split(".").map(Number), b = previous.slice(1).split(".").map(Number);
    return a.some((n, i) => n > b[i] && a.slice(0, i).every((v, j) => v === b[j]));
}
export const releaseUrl = tag => `https://github.com/${repo}/releases/tag/${tag}`;
export const releaseFailure = message => Object.assign(new Error(message), { code: "WIRE_UPDATE_FAILED" });

async function request(fetcher, url, options) {
    let response;
    try {
        response = await fetcher(url, { credentials: "omit", cache: "no-cache", signal: AbortSignal.timeout(15000), ...options });
    } catch { throw Object.assign(releaseFailure("Could not reach GitHub to check published WIRE releases. Check your network and try again."), { temporary: true }); }
    if (response.status >= 400 && response.status !== 404) {
        const code = response.status, now = Date.now();
        const exhausted = [403, 429].includes(code) && response.headers.get("x-ratelimit-remaining") === "0";
        const retry = response.headers.get("retry-after"), reset = response.headers.get("x-ratelimit-reset");
        const retryAfter = /^\d{1,12}$/.test(retry) ? now + Number(retry) * 1000 : retry?.endsWith(" GMT") ? Date.parse(retry) : 0;
        const resetAt = exhausted && /^\d{1,12}$/.test(reset) ? Number(reset) * 1000 : 0;
        const deadline = Math.max(Number.isFinite(retryAfter) ? retryAfter : 0, resetAt);
        const message = exhausted || code === 429 ? `GitHub's release check rate limit was reached (HTTP ${code}).`
            : deadline > now ? `GitHub asked WIRE to wait before checking releases again (HTTP ${code}).`
            : `GitHub release check failed (HTTP ${code}). Check again later.`;
        const error = releaseFailure(message);
        if (deadline > now) error.retryAt = deadline;
        error.temporary = exhausted || code === 429 || code >= 500 || deadline > now;
        throw error;
    }
    return response;
}

// GitHub's documented Latest link selects the published release. Inspect that
// one redirect only; neither a tag listing nor HTML is a publication record.
export async function latestPublicTag(fetcher = fetch) {
    const response = await request(fetcher, `https://github.com/${repo}/releases/latest`, { method: "HEAD", redirect: "manual" });
    const location = response.headers.get("location"), tag = location?.split("/").at(-1);
    if (![301,302,303,307,308].includes(response.status) || !releaseTag.test(tag ?? "")
        || location !== releaseUrl(tag) && location !== `/${repo}/releases/tag/${tag}`) {
        throw releaseFailure(`GitHub did not identify a latest stable WIRE release (HTTP ${response.status}). Nothing was installed.`);
    }
    return tag;
}

// The maintainer's preparation command requests Latest. Installed apps use
// these sources only for a verified tag's publisher-written notes.
export const latestRelease = (fetcher = fetch) => readReleaseRecord(fetcher);
// The public release feed comes first: it isn't counted against the REST API's
// 60 unauthenticated requests an hour, which addresses shared with other
// people can use up within minutes. The API is the fallback, for example
// for an older release the feed no longer lists.
export async function publishedNotes(tag, fetcher = fetch) {
    if (!releaseTag.test(tag)) throw releaseFailure("Invalid WIRE release tag.");
    try {
        const notes = await feedNotes(tag, fetcher);
        if (notes) return notes;
    } catch { /* The API below names its own failure. */ }
    return (await readReleaseRecord(fetcher, tag)).notes;
}
async function readLimited(response, limit, failure) {
    const reader = response.body?.getReader();
    if (!reader) throw failure("GitHub returned an empty release response.");
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            const {done,value} = await reader.read().catch(() => { throw failure("The GitHub release response was interrupted."); });
            if (done) break;
            if ((size += value.length) > limit) {
                await reader.cancel();
                throw failure("The GitHub release response exceeded the size limit.");
            }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    return Buffer.concat(chunks).toString("utf8");
}
const entities = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const decodeEntities = text => text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (match, name) => {
    if (name[0] !== "#") return entities[name.toLowerCase()] ?? match;
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
});
// The reader shows "### " headings, "- " and "1. " items and paragraphs, with **bold**,
// *italics*, `code` and [links](https://…) inside them. Other markup is reduced to its text.
function feedText(html) {
    // Line breaks inside HTML are spacing: a wrapped item or paragraph stays one line.
    const lists = [];
    const lines = decodeEntities(html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
        .replace(/\s*\n\s*/g, " ")
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<h([1-6])\b[^>]*>/gi, (_, level) => `\n${"#".repeat(Number(level))} `)
        .replace(/<(\/?)(ol|ul)\b([^>]*)>|<li\b[^>]*>/gi, (_, close, kind, attributes) => {
            if (kind) {
                if (close) lists.pop();
                else lists.push(kind.toLowerCase() === "ol" ? Number(/\sstart="(\d{1,9})"/i.exec(attributes)?.[1] ?? 1) : null);
                return "\n";
            }
            return Number.isInteger(lists.at(-1)) ? `\n${lists[lists.length - 1]++}. ` : "\n- ";
        })
        .replace(/<\/?(?:h[1-6]|li|p|div|blockquote|pre|hr|table|tr|details|summary)\b[^>]*>/gi, "\n")
        .replace(/<\/?(?:strong|b)\b[^>]*>/gi, "**")
        .replace(/<\/?(?:em|i)\b[^>]*>/gi, "*")
        .replace(/<code\b[^>]*>([^<`]*)<\/code\s*>/gi, "`$1`")
        .replace(/<a\b[^>]*?\shref="(https?:\/\/[^"\s()]+)"[^>]*>([^<]*(?:<(?!\/a\b)[^<]*)*)<\/a\s*>/gi,
            (_, href, label) => /^\s*$|[[\]]/.test(label.replace(/<[^>]*>/g, "")) ? label : `[${label}](${href})`)
        .replace(/<[^>]*>/g, "")).split("\n");
    const out = [];
    let marker = null;
    for (const raw of lines) {
        const line = raw.replace(/\s+/g, " ").trim();
        if (/^(?:-|\d{1,9}\.)$/.test(line)) { marker = line; continue; }
        if (!line) continue;
        out.push(marker && !/^(?:[-#]|\d{1,9}\. )/.test(line) ? `${marker} ${line}` : line);
        marker = null;
    }
    return out.join("\n");
}
async function feedNotes(tag, fetcher) {
    const response = await request(fetcher, `https://github.com/${repo}/releases.atom`,
        { headers: { Accept: "application/atom+xml" }, redirect: "error" });
    const failure = message => Object.assign(releaseFailure(message), { temporary: true });
    if (!response.ok) throw failure(`GitHub's release feed didn't answer (HTTP ${response.status}).`);
    const feed = await readLimited(response, 2 * 1024 * 1024, failure);
    const id = `<id>tag:github.com,2008:Repository/`;
    for (const [, entry] of feed.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const named = new RegExp(`${id}\\d{1,15}/${tag.replaceAll(".", "\\.")}</id>`).test(entry);
        if (!named || !entry.includes(`<link rel="alternate" type="text/html" href="${releaseUrl(tag)}"/>`)) continue;
        const content = /<content type="html">([\s\S]*?)<\/content>/.exec(entry)?.[1];
        const notes = content && feedText(decodeEntities(content));
        return notes && notes.length <= 64000 ? notes : null;
    }
    return null;
}
async function readReleaseRecord(fetcher, tag) {
    if (tag !== undefined && !releaseTag.test(tag)) throw releaseFailure("Invalid WIRE release tag.");
    const response = await request(fetcher, `https://api.github.com/repos/${repo}/releases/${tag ? `tags/${tag}` : "latest"}`,
        { headers: { Accept: "application/vnd.github+json" }, redirect: "error" });
    if (response.status === 404 && !tag) return null;
    if (!response.ok) throw releaseFailure(`GitHub could not confirm the published WIRE release (HTTP ${response.status}).`);
    const notesFailure = message => Object.assign(releaseFailure(message), { temporary: Boolean(tag) });
    const text = await readLimited(response, 512 * 1024, notesFailure);
    let record;
    try { record = JSON.parse(text); }
    catch { throw notesFailure("GitHub returned an unreadable WIRE release."); }
    if (!record || record.draft !== false || record.prerelease !== false || !record.published_at || tag && record.tag_name !== tag
        || typeof record.tag_name !== "string" || !releaseTag.test(record.tag_name)
        || record.html_url !== releaseUrl(record.tag_name)) throw releaseFailure("The published WIRE release has no usable stable version.");
    if (typeof record.body !== "string" || !record.body.trim() || record.body.length > 64000)
        throw notesFailure("The published WIRE release has no usable release notes.");
    return { tag: record.tag_name, notes: record.body, url: record.html_url };
}

// The running app shows each release's notes as GitHub publishes them now:
// the launcher keeps the text it read when it verified the release, and a
// publisher can edit the notes after that. An in-app update replaces the app
// but not the launcher, so the app's own reader is the one a new release can
// improve right after it's installed. Until GitHub answers, or if it can't,
// the launcher's text stays.
export function createReleaseNotesFiller({ fetcher = fetch, retryMs = 5 * 60000, refreshMs = 30 * 60000, onChange = () => {} } = {}) {
    const known = new Map();
    function lookup(tag) {
        const entry = known.get(tag);
        if (entry?.pending || entry && Date.now() < entry.retryAt) return entry;
        const pending = { ...entry, pending: true };
        known.set(tag, pending);
        publishedNotes(tag, fetcher).then(notes => ({ notes, retryAt: Date.now() + refreshMs }),
            error => entry?.notes ? { notes: entry.notes, retryAt: Date.now() + retryMs }
                : { reason: String(error?.message || "GitHub didn't return them.").slice(0, 300), retryAt: Date.now() + retryMs })
            .then(next => {
                known.set(tag, next);
                if (next.notes !== entry?.notes || next.reason !== entry?.reason) onChange(tag);
            });
        return pending;
    }
    function fill(release) {
        if (!release || typeof release.notes !== "string" || !releaseTag.test(release.tag ?? "")) return release;
        const entry = lookup(release.tag);
        if (entry.notes) {
            const { notesUnavailable: _, ...rest } = release;
            return { ...rest, notes: entry.notes };
        }
        if (release.notes.trim()) return release;
        return entry.reason && !release.notesUnavailable ? { ...release, notesUnavailable: entry.reason } : release;
    }
    return status => {
        if (!status || typeof status !== "object") return status;
        const next = { ...status };
        for (const key of ["installedRelease", "availableRelease"]) if (next[key]) next[key] = fill(next[key]);
        return next;
    };
}