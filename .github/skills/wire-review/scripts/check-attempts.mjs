import { createHash } from "node:crypto";

function text(row, key) {
    const value = row?.[key];
    if (typeof value !== "string" || !value.trim() || /^(?:tbd|todo|n\/a|none|unknown)$/i.test(value.trim()))
        throw new Error(`Missing ${key} in review history.`);
    return value.trim();
}

export function checkAttempts(history, cause, revision) {
    if (text(history, "cause") !== cause) throw new Error("Review history belongs to a different cause.");
    const { attempts } = history;
    if (!Array.isArray(attempts) || !attempts.length) throw new Error("Empty attempt history.");

    const decisions = new Set();
    let limit = 2;
    if (Object.hasOwn(history, "limit") || Object.hasOwn(history, "source")) {
        if (Object.hasOwn(history, "limit") && ![1, 2].includes(history.limit))
            throw new Error("Expected an initial limit of one or two.");
        decisions.add(text(history, "source"));
        limit = history.limit ?? 2;
    }
    for (const [index, row] of attempts.entries()) {
        const number = index + 1;
        if (row?.number !== number) throw new Error(`Expected attempt number ${number}.`);
        if (number > limit) {
            if (!row.reopen) throw new Error("Attempt limit reached. Stop and reassess the design.");
            const source = text(row.reopen, "source");
            if (decisions.has(source)) throw new Error("User decision reused.");
            decisions.add(source);
            text(row.reopen, "failedAssumption");
            text(row.reopen, "alternative");
            if (![1, 2].includes(row.reopen.limit)) throw new Error("Expected a reopening limit of one or two.");
            limit += row.reopen.limit;
        } else if (Object.hasOwn(row, "reopen")) {
            throw new Error("Cannot reset an active attempt limit.");
        }
        const roles = ["coordinator", "worker", "reviewer"].map(key => text(row, key).toLowerCase());
        if (new Set(roles).size !== roles.length) throw new Error("Review roles must be distinct.");
        for (const key of ["assumption", "challenge", "agreement"]) text(row, key);

        const latest = number === attempts.length;
        if (latest && revision === undefined) {
            if (["revision", "verdict", "evidence", "recurrence"].some(key => Object.hasOwn(row, key)))
                throw new Error("Already submitted. Do not replay an attempt.");
            break;
        }
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(text(row, "revision")) || (latest && row.revision !== revision))
            throw new Error(`Invalid or mismatched revision for attempt ${number}.`);
        text(row, "evidence");
        if (row.verdict === "accepted") {
            if (!latest) text(row, "recurrence");
            else if (Object.hasOwn(row, "recurrence")) throw new Error("The defect recurred after acceptance.");
        } else if (row.verdict !== "rejected" || latest) {
            throw new Error(`Attempt ${number}: ${row.verdict === "rejected" ? "rejected" : "missing or invalid verdict"}.`);
        }
    }

    // Compare the same plan across both phases, including earlier verdicts.
    const { revision: submitted, verdict, evidence, ...plan } = attempts.at(-1);
    const input = [cause, history.limit, history.source, attempts.slice(0, -1), plan];
    return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
