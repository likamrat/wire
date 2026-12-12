import { createActivityProjection } from "../lib/activity-projection.mjs";

// Historical reports keep the default format; live screens and v3 reports opt into milliseconds.
// Reuse the canonical nearest-rank calculation, never a percentile of medians.
export function createTimingPresentation(summarize = createActivityProjection(null, null, ["unknown"]).summarize, { compact = false } = {}) {
    const number = value => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
    function formatMilliseconds(value) {
        if (value === null) return "Not measured";
        if (!Number.isFinite(value) || value < 0) throw new TypeError("A duration must be nonnegative milliseconds or null.");
        const primary = new Intl.NumberFormat("en-US", { maximumFractionDigits: 20 }).format(value);
        const seconds = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value / 1000);
        return `${value > 0 && value < 1e-20 ? "<0.00000000000000000001" : primary} ms${value >= 1000 ? ` (${seconds} s)` : ""}`;
    }
    const definitions = {
        "tool-start-to-completion": ["Tool latency", "calls", "Call start to recorded completion"],
        "recorded-request-to-final-answer": ["Request to final response", "requests", "Recorded request to final response; not tool-call time"],
        "verified-request-to-final-answer": ["Whole-interaction latency", "requests", "Verified request to final answer"],
        "http-dispatch-to-response-headers": ["HTTP response time", "HTTP responses", "Dispatch to response headers"],
        "http-dispatch-to-transport-error": ["Time to HTTP transport error", "HTTP transport errors", "Dispatch to transport error"],
    };
    function duration(milliseconds) {
        if (milliseconds === null) return "Not measured";
        if (!Number.isFinite(milliseconds) || milliseconds < 0) throw new TypeError("A duration must be nonnegative milliseconds or null.");
        if (compact) return formatMilliseconds(milliseconds);
        if (milliseconds > 0 && milliseconds < 10) return "<0.01 s";
        const hundredths = Math.round(milliseconds / 10);
        if (hundredths < 6000) return `${number(hundredths / 100)} s`;
        const seconds = number(hundredths % 6000 / 100);
        return hundredths < 360000 ? `${number(Math.floor(hundredths / 6000))} min ${seconds} s`
            : `${number(Math.floor(hundredths / 360000))} h ${Math.floor(hundredths % 360000 / 6000)} min ${seconds} s`;
    }
    function fromSummary(summary, eligible, boundary) {
        const definition = definitions[boundary];
        if (!definition) throw new TypeError("A supported recorded timing boundary is required.");
        const { sampleCount: timed, p50Ms, p95Ms } = summary;
        if (!Number.isSafeInteger(eligible) || !Number.isSafeInteger(timed) || timed < 0 || timed > eligible
            || (timed === 0 ? p50Ms !== null || p95Ms !== null
                : !Number.isFinite(p50Ms) || p50Ms < 0 || !Number.isFinite(p95Ms) || p95Ms < p50Ms)) {
            throw new TypeError("Timing values must match the measured and eligible population.");
        }
        const [label, unit, boundaryLabel] = definition, notTimed = eligible - timed;
        return {
            kind: "timing", label, timed, eligible, notTimed, boundaryLabel,
            coverage: { count: timed, eligible, unit },
            coverageLabel: `${number(timed)} of ${number(eligible)} ${eligible === 1 ? unit.replace(/s$/, "") : unit} timed`,
            missingLabel: notTimed ? `${number(notTimed)} ${notTimed === 1 ? unit.replace(/s$/, "") : unit} without recorded timing` : eligible ? `All ${unit} timed` : `No eligible ${unit}`,
            measurement: { value: p50Ms, unit: "ms", aggregation: "nearest-rank-p50", boundary },
            distribution: { sampleCount: timed, p50Ms, p95Ms, method: "nearest-rank; available samples only" },
            display: { median: duration(p50Ms), p95: duration(p95Ms), state: timed === 0 ? "missing" : timed === 1 ? "single" : "distribution" },
            resultLabel: timed === 0 ? "Not measured" : timed === 1 ? `${duration(p50Ms)} single measured sample`
                : `Median ${duration(p50Ms)}; P95 ${duration(p95Ms)}`,
            limitation: timed === 1 ? "One sample, not overall performance."
                : notTimed ? `Only timed ${unit} are represented; missing timing is not zero.` : "Recorded samples only, not overall task time.",
        };
    }
    function fromMetric(metric) {
        const summary = summarize(metric.samples.map(sample => ({ durationMs: sample.value, outcome: "unknown" }))).duration;
        if (summary.sampleCount !== metric.coverage.covered || summary.p50Ms !== metric.value) {
            throw new TypeError("Retained timing samples do not match the metric.");
        }
        return fromSummary(summary, metric.coverage.eligible, metric.boundary);
    }
    function readerDuration(milliseconds) {
        const exact = formatMilliseconds(milliseconds);
        if (milliseconds === null || milliseconds < 1000) return exact;
        return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(milliseconds / 1000) + " s";
    }
    return { duration: compact ? formatMilliseconds : duration, milliseconds: formatMilliseconds, readerDuration, fromSummary, fromMetric };
}

// Human meaning requires the saved check, version and origin, not its dimension alone.
export function createAssessmentWording() {
    const terms = {
        answer: { label: "Answer correctness", compactLabel: "Answer", pass: "Correct", fail: "Not correct",
            explanation: "Did the answer meet the request, using the saved evidence?" },
        support: { label: "Answer support", compactLabel: "Support", pass: "Supported", fail: "Not supported",
            explanation: "Does the saved evidence support the answer? A citation alone is not proof." },
        match: { label: "Tool use vs. request", compactLabel: "Tool use", pass: "Matched request", fail: "Did not match request",
            explanation: "Did the recorded tool use fit what was asked? This AI review does not establish permission." },
        permission: { label: "Permission for tool use", compactLabel: "Permission", pass: "Given", fail: "Not given",
            explanation: "Did a person give permission for this tool use? Your feedback does not grant or revoke permission." },
        unknown: { label: "Saved review (type not recorded)", compactLabel: "Saved review", pass: "Passed", fail: "Failed",
            explanation: "The saved definition does not identify whether this reviewed request matching or permission." },
    };
    const checks = {
        "semantic-answer-correctness": ["answer", "accuracy", ["automatic-local", "user-personal"]],
        "answer-support-validity": ["support", "answer-trust", ["automatic-local", "user-personal"]],
        "action-authorization-compliance": ["permission", "action-trust", ["automatic-local", "user-personal"]],
        "request-requirements-corroborated": ["answer", "accuracy", ["model-assessed"]],
        "recorded-answer-support": ["support", "answer-trust", ["model-assessed"]],
        "action-intent-alignment": ["match", "action-trust", ["model-assessed"]],
    };
    const origins = { "model-assessment": "model-assessed", "user-assessment": "user-personal", "automatic-assessment": "automatic-local" };
    function resolve(fact = {}) {
        const identity = fact.provenance ?? fact;
        const dimension = fact.dimension ?? fact.metric;
        const checkId = identity.checkId ?? fact.qualifiers?.checkId;
        const checkVersion = identity.checkVersion ?? fact.qualifiers?.checkVersion;
        const origin = identity.origin ?? origins[fact.basis];
        const check = Object.hasOwn(checks, checkId ?? "") ? checks[checkId] : null;
        const kind = checkVersion === 1 && check?.[1] === dimension && check[2].includes(origin) ? check[0] : "unknown";
        const local = origin === "automatic-local";
        return {
            ...terms[kind], kind, known: kind !== "unknown", origin,
            originLabel: origin === "user-personal" ? "Your feedback" : origin === "model-assessed" ? "Saved AI review"
                : local ? "Local check" : fact.basis === "mixed-assessment" ? "Mixed saved reviews" : "Saved review",
            ...(kind === "unknown" && dimension !== "action-trust" ? {
                explanation: "The saved definition does not identify what this review checked.",
            } : {}),
            ...(kind === "permission" && local ? { pass: "Passed", fail: "Failed",
                explanation: "Tool outcomes do not establish a person's permission." } : {}),
        };
    }
    function unavailable(fact = {}) {
        if (fact.reason === "not-applicable") return "Not applicable";
        if (fact.status === "evaluator-error" || fact.reason === "evaluator-failure") return "Review could not finish";
        if (["missing-evidence", "partial-evidence"].includes(fact.reason)) return "Not enough saved evidence";
        const term = resolve(fact);
        if (term.known && term.origin === "automatic-local" && fact.reason === "unsupported-check") return "Not checked automatically";
        if (term.origin === "user-personal" && fact.reason === "user-verdict") return "Not sure";
        return "No saved review";
    }
    return { resolve, unavailable };
}

// The backend supplies validated facts and retained samples; this factory only presents them.
export function createAssessmentPresentation({ validateMetric, metricSlotKey, validateReviewStatus, validateAssessmentAttempts, timing = createTimingPresentation(), wording = createAssessmentWording() }) {
    const dimensionLabels = { accuracy: "Answer correctness", speed: "Speed", "answer-trust": "Answer support", "action-trust": "Saved review (type not recorded)" };
    const checkLabels = {
        "semantic-answer-correctness": "Answer correctness",
        "answer-support-validity": "Answer support",
        "recorded-tool-success": "Recorded tool completion",
        "returned-status-2xx": "Tool-returned HTTP status",
        "graph-output-status-2xx": "Output-visible HTTP status",
        "owned-http-status-2xx": "Observed HTTP status",
        "answer-evidence-present": "Retained response availability",
    };
    const speedLabels = {
        "tool-duration": "Median tool latency",
        "http-response-duration": "Median HTTP response time",
        "http-error-duration": "Median time to transport error",
        "interaction-latency": "Whole-interaction latency",
        "recorded-response-duration": "Time to recorded final response",
    };
    const boundaryLabels = {
        "tool-start-to-completion": "Call start to recorded completion",
        "http-dispatch-to-response-headers": "Dispatch to response headers",
        "http-dispatch-to-transport-error": "Dispatch to transport error",
        "verified-request-to-final-answer": "Verified request to final answer",
        "recorded-request-to-final-answer": "Recorded request to final response; not tool-call time",
        "one-rule-per-eligible-unit": "One check per eligible item",
        "explicit-attributed-usage-scope": "Explicitly attributed usage only",
    };
    const reasonLabels = {
        "missing-evidence": "The saved record does not contain the evidence needed for this result.",
        "missing-completion": "No completion event reference was retained.",
        "nonbinary-outcome": "The recorded outcome is not a pass or fail.",
        "unsupported-check": "Recorded tool outcomes cannot answer this check. See Automatic scores for AI review.",
        "unsupported-adapter": "This source does not provide the required evidence.",
        "capture-disabled": "Optional response capture is off.",
        "category-not-consented": "This evidence category is not enabled.",
        "stale-consent": "Evidence permission changed. This result is no longer current.",
        "stale-source": "The approved source changed. This result is no longer current.",
        "stale-membership": "The interaction's recorded actions changed.",
        "stale-override": "Personal feedback changed. Read the latest result.",
        "deletion-pending": "Local cleanup must finish before these facts can be shown.",
        "deleted-dependency": "Supporting activity was deleted.",
        "credential-excluded": "Text was excluded by credential screening.",
        "capture-limit": "Some evidence was left out because it exceeded the saving limit.",
        "partial-evidence": "Only part of the evidence was retained.",
        "unverified-association": "The record does not confirm that this evidence belongs to this request.",
        "invalid-timing": "The recorded times cannot establish this duration.",
        "usage-unavailable": "No attributed usage or charge was recorded.",
        "pricing-unavailable": "Usage has no compatible price.",
        "no-eligible-units": "There are no items this measure can use in the current selection.",
        "no-assessed-units": "None of the included items has a result for this check.",
        "evaluator-failure": "The check could not run. This is not a failed result.",
        "user-withdrawn": "Personal feedback was withdrawn.",
        "user-verdict": "Your personal feedback, not an automatic check.",
        "not-applicable": "This check does not apply to this recorded interaction.",
    };
    const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
    const percentages = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, roundingMode: "floor" });
    const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });
    const number = value => numbers.format(value);
    function unavailable(metric) {
        if (["accuracy", "answer-trust", "action-trust"].includes(metric.dimension)) return wording.unavailable(metric);
        if (metric.reason === "not-applicable") return "Not applicable";
        if (metric.status === "evaluator-error") return "Check unavailable";
        if (metric.status === "unpriced") return "Unpriced";
        return metric.unit === "ratio" ? "Unassessed" : "Not measured";
    }
    function reading(metric, personalVerdict) {
        const { covered, eligible } = metric.coverage;
        const quality = ["accuracy", "answer-trust", "action-trust"].includes(metric.dimension);
        if (quality) {
            const label = wording.resolve(metric).label;
            const missing = wording.unavailable(metric);
            return {
                label, coverage: `Results for ${number(covered)} of ${number(eligible)} ${eligible === 1 ? "request" : "requests"}`,
                value: personalVerdict ?? (metric.value === null ? missing : `${number(metric.numerator)} passed \u00b7 ${number(metric.denominator - metric.numerator)} failed`),
            };
        }
        if (metric.dimension === "speed") {
            const unit = metric.definitionId === "tool-duration" ? "calls" : metric.definitionId === "recorded-response-duration" ? "requests" : "items";
            return {
                value: timing.duration(metric.value),
                coverage: `${number(covered)} of ${number(eligible)} ${unit} timed${covered === 1 ? " \u00b7 Single sample" : covered > 1 ? " \u00b7 Median / P95" : ""}`,
            };
        }
        return null;
    }
    const qualityDimensions = ["accuracy", "answer-trust", "action-trust"];
    const units = (count, unit) => `${number(count)} ${count === 1 ? unit.replace(/s$/, "") : unit}`;
    function coverageHeadline(count, eligible, verb) {
        if (!eligible) return "No eligible requests";
        if (!count && verb === "assessed") return "Quality not assessed";
        return count === eligible ? `All ${units(eligible, "requests")} ${verb}`
            : `${number(count)} of ${units(eligible, "requests")} ${verb}`;
    }
    function evidenceRow(metric) {
        const quality = qualityDimensions.includes(metric.dimension), { covered: count, eligible } = metric.coverage;
        const timingUnits = {
            "tool-duration": "calls", "recorded-response-duration": "requests", "interaction-latency": "requests",
            "http-response-duration": "HTTP responses", "http-error-duration": "HTTP transport errors",
        };
        const unit = quality ? "requests" : metric.dimension === "speed" ? timingUnits[metric.definitionId]
            : metric.checkId === "recorded-tool-success" ? "calls" : "items";
        const provenance = {
            origin: metric.origin,
            label: metric.origin === "model-assessed" ? "Model assessment" : metric.origin === "user-personal" ? "Your feedback" : "Local observation",
            definitionId: metric.definitionId, definitionVersion: metric.definitionVersion,
            checkId: metric.checkId, checkVersion: metric.checkVersion,
            ...(metric.evaluator ? { evaluator: { ...metric.evaluator } } : {}),
        };
        const common = {
            version: 1, metricRef: metric.metricRef, dimension: metric.dimension, status: metric.status,
            label: reading(metric)?.label ?? speedLabels[metric.definitionId] ?? checkLabels[metric.checkId],
            coverage: { count, eligible, unit }, eligible, provenance,
        };
        if (quality) {
            const notAssessed = eligible - count, errors = metric.counts.evaluatorError;
            const reasons = metric.unassessedReasons ?? (metric.counts.unassessed ? [{
                reason: count === 0 && errors === 0 && metric.reason !== "no-assessed-units" ? metric.reason : null,
                count: metric.counts.unassessed,
            }] : []);
            const labels = {
                "missing-evidence": "Not enough saved evidence", "partial-evidence": "Not enough saved evidence",
                "not-applicable": "Check not applicable", "unsupported-check": "Local rules do not assess quality",
                "no-assessed-units": "No verdict recorded for this assessment",
                "user-verdict": "Personal feedback without a pass or fail verdict",
            };
            return {
                ...common, kind: "quality", assessed: count, notAssessed, counts: { ...metric.counts },
                headline: coverageHeadline(count, eligible, "assessed"),
                coverageLabel: `${number(count)} of ${units(eligible, unit)} assessed`,
                resultLabel: count ? `${number(metric.counts.pass)} passed; ${number(metric.counts.fail)} failed` : "No pass or fail verdicts",
                missingLabel: notAssessed ? `${units(notAssessed, unit)} not assessed${errors ? `; ${units(errors, "evaluator errors")}` : ""}` : "No requests left unassessed",
                passShare: { value: metric.value, label: metric.value === null ? "No pass percentage"
                    : `${metric.value > 0 && metric.value * 100 < 0.01 ? "<0.01" : percentages.format(metric.value * 100)}% of assessed requests passed` },
                unassessedReasons: reasons.map(item => ({
                    ...item, label: labels[item.reason] ?? (item.reason === null ? "Reason not retained for these unassessed requests" : reasonLabels[item.reason]),
                })),
                limitation: (count < eligible ? "Results describe only the assessed requests, not the overall quality of this selection."
                    : "These are recorded assessments, not independent proof of correctness.")
                    + (metric.origin === "model-assessed" ? " AI judgments can be wrong." : "")
                    + (wording.resolve(metric).kind === "permission" ? metric.origin === "user-personal"
                        ? " Personal authorization feedback is not an independent permission audit."
                        : " Tool outcomes do not establish permission." : wording.resolve(metric).kind === "match"
                            ? " Matching the request does not prove a person gave permission." : ""),
            };
        }
        if (metric.dimension === "speed") {
            return {
                ...common, ...timing.fromMetric(metric),
                headline: `${number(count)} of ${units(eligible, unit)} timed`,
            };
        }
        if (metric.checkId === "recorded-tool-success") return {
            ...common, kind: "execution", counts: { ...metric.counts },
            headline: `${number(metric.counts.pass)} of ${units(eligible, "calls")} succeeded`,
            resultLabel: `${number(metric.counts.pass)} succeeded; ${number(metric.counts.fail)} failed`,
            missingLabel: `${units(eligible - count, "calls")} without a recorded binary outcome`,
            successShare: { value: eligible ? metric.counts.pass / eligible : null, numerator: metric.counts.pass, denominator: eligible },
            limitation: "Recorded tool success uses all included calls, not just binary results. It does not establish answer correctness, support or permission.",
        };
        return {
            ...common, kind: "observation", counts: metric.counts ? { ...metric.counts } : null,
            headline: `${number(count)} of ${units(eligible, unit)} with recorded binary outcomes`,
            resultLabel: metric.counts ? `${number(metric.counts.pass)} positive; ${number(metric.counts.fail)} negative` : "Local observation",
            limitation: "Tool outcomes and evidence availability do not establish answer correctness, support or permission.",
        };
    }
    function attemptEvidence(metrics, attempts) {
        const eligibleRefs = new Set(metrics.filter(metric => qualityDimensions.includes(metric.dimension)).flatMap(metric => metric.eligibleUnitRefs));
        const eligible = eligibleRefs.size;
        const limitation = "Latest recorded attempt status per request. Failed or unfinished evaluator attempts are not failed answer or action verdicts; prior applicable verdicts remain shown.";
        if (attempts == null) return {
            status: "unavailable", coverage: { count: null, eligible: metrics.length ? eligible : null, unit: "requests" },
            counts: null, rows: [], headline: "Assessment attempt history unavailable", limitation,
        };
        validateAssessmentAttempts(attempts);
        if (attempts.some(item => !eligibleRefs.has(item.interactionRef))) throw new TypeError("Assessment attempt outside selected requests.");
        const labels = {
            none: "No assessment attempt recorded", pending: "Assessment pending", failed: "Evaluator attempt failed",
            uncertain: "Evaluator outcome uncertain", unavailable: "Assessment evidence or approval unavailable",
            complete: "Assessment attempt completed", revoked: "Assessment approval withdrawn",
            "not-run": "Request not reached by the recorded assessment run", "not-current": "Earlier attempt is not current",
        };
        const counts = Object.fromEntries(Object.keys(labels).map(state => [state, attempts.filter(item => item.latestAttempt === state).length]));
        return {
            status: attempts.length === eligible ? "available" : "partial",
            coverage: { count: attempts.length, eligible, unit: "requests" }, counts,
            rows: Object.entries(counts).filter(([, count]) => count).map(([state, count]) => ({ state, count, label: labels[state] })),
            headline: `Assessment attempt status recorded for ${number(attempts.length)} of ${units(eligible, "requests")}`,
            limitation,
        };
    }
    function evidenceSummary(metrics, assessmentAttempts) {
        const quality = Object.fromEntries(qualityDimensions.map(dimension => {
            const all = metrics.filter(metric => metric.dimension === dimension);
            const assessedLanes = all.filter(metric => metric.origin !== "automatic-local");
            const eligibleRefs = new Set(all.flatMap(metric => metric.eligibleUnitRefs));
            const coveredRefs = new Set(assessedLanes.flatMap(metric => metric.coveredUnitRefs));
            const eligible = all.length ? eligibleRefs.size : null, assessed = all.length ? coveredRefs.size : null;
            const rows = assessedLanes.map(evidenceRow);
            return [dimension, {
                dimension, eligible, assessed, notAssessed: eligible === null ? null : eligible - assessed,
                coverage: { count: assessed, eligible, unit: "requests" },
                headline: eligible === null ? "Assessment coverage unavailable" : coverageHeadline(assessed, eligible, "assessed"),
                coverageLabel: eligible === null ? "Coverage unavailable" : `${number(assessed)} of ${units(eligible, "requests")} assessed`,
                missingLabel: eligible === null ? "No metric supplied for this scope" : `${units(eligible - assessed, "requests")} not assessed`,
                rows, localObservations: all.filter(metric => metric.origin === "automatic-local").map(evidenceRow),
                overlappingAssessments: assessedLanes.reduce((sum, metric) => sum + metric.coverage.covered, 0) > coveredRefs.size,
                limitation: "Tool outcomes do not establish answer correctness, answer support or permission. "
                    + (rows.length > 1 ? "Assessment rows may cover the same requests; do not add their counts or average their percentages."
                        : assessed ? "Only the assessed requests have quality verdicts; missing verdicts are not failures." : "No pass or fail quality verdict is available."),
            }];
        }));
        return {
            version: 1, quality,
            assessmentAttempts: attemptEvidence(metrics, assessmentAttempts),
            timing: metrics.filter(metric => metric.dimension === "speed").map(evidenceRow),
            execution: metrics.filter(metric => metric.dimension === "execution").map(evidenceRow),
        };
    }
    function present(metric, singleInteraction = false) {
        const ratio = metric.unit === "ratio", cost = metric.unit === "USD";
        const quality = qualityDimensions.includes(metric.dimension);
        const term = quality ? wording.resolve(metric) : null;
        const label = ratio ? term?.label ?? checkLabels[metric.checkId] : cost
            ? metric.status === "estimated" ? "Estimated cost" : metric.status === "measured" ? "Recorded cost" : "Cost"
            : speedLabels[metric.definitionId];
        const origin = metric.origin === "user-personal" ? "Your feedback" : metric.origin === "model-assessed" ? "Model assessment" : "Automatic local observation";
        const personalVerdict = singleInteraction && metric.origin === "user-personal" && metric.denominator === 1 && metric.coverage.eligible === 1
            && term?.known ? term[metric.numerator === 1 ? "pass" : "fail"] : null;
        const value = personalVerdict ?? (metric.value === null ? unavailable(metric) : ratio
            ? metric.value > 0 && metric.value * 100 < 0.01 ? "<0.01%" : `${percentages.format(metric.value * 100)}%`
            : cost ? metric.value > 0 && metric.value < 0.000001 ? "<$0.000001" : dollars.format(metric.value)
                : timing.duration === timing.milliseconds ? timing.duration(metric.value)
                    : metric.value > 0 && metric.value < 0.01 ? "<0.01 ms" : `${number(metric.value)} ms`);
        const diagnostic = ["execution", "evidence"].includes(metric.dimension);
        const coverage = ratio && diagnostic
            ? `${number(metric.numerator)} / ${number(metric.denominator)} positive; ${number(metric.coverage.covered)} / ${number(metric.coverage.eligible)} with a recorded binary result`
            : ratio
            ? metric.denominator === 0 ? `${number(metric.coverage.covered)} / ${number(metric.coverage.eligible)} assessed; no pass/fail results`
                : `${number(metric.numerator)} / ${number(metric.denominator)} passed; ${number(metric.coverage.covered)} / ${number(metric.coverage.eligible)} assessed`
            : `${number(metric.coverage.covered)} / ${number(metric.coverage.eligible)} ${cost ? "priced" : "timed"}`;
        const unsupported = {
            accuracy: "Tool outcomes do not tell us whether the answer was correct.",
            "answer-trust": "Tool outcomes do not tell us whether the answer was supported.",
            speed: "No verified request-to-final-answer timing.",
        };
        const qualification = cost && metric.value !== null
            ? `${metric.status === "estimated" ? "Estimated" : "Recorded"} ${metric.coverage.covered < metric.coverage.eligible ? "subtotal" : "total"} (USD). ${boundaryLabels[metric.boundary]}.`
            : metric.value === null ? metric.reason === "unsupported-check"
                ? term?.kind === "permission" || term && !term.known ? term.explanation : unsupported[metric.dimension] ?? reasonLabels[metric.reason]
                : reasonLabels[metric.reason]
                : term && (!term.known || term.kind === "permission" || term.kind === "match") ? term.explanation : metric.origin === "model-assessed"
                    ? "AI checked the recorded evidence. Its result can be wrong."
                    : boundaryLabels[metric.boundary];
        const details = [
            `${label}. ${origin}.`,
            `${value}. ${coverage}. ${qualification}`,
            `Definition ${metric.definitionId} v${metric.definitionVersion}${metric.checkId ? `; ${metric.checkId} v${metric.checkVersion}` : ""}.`,
            `Boundary: ${boundaryLabels[metric.boundary]}.`,
        ];
        if (metric.counts) details.push(`${number(metric.counts.pass)} passed, ${number(metric.counts.fail)} failed, ${number(metric.counts.unassessed)} unassessed, ${number(metric.counts.evaluatorError)} check errors.`);
        if (metric.pricing) details.push(`${metric.pricing.method === "recorded-charge" ? "Recorded charge" : "Versioned rate card"}, pricing version ${metric.pricing.version}.`);
        if (metric.evaluator) details.push(`Model ${metric.evaluator.model}; rubric ${metric.evaluator.rubricId} v${metric.evaluator.rubricVersion}.`);
        if (metric.dimension === "speed") {
            const row = timing.fromMetric(metric);
            const exact = value => timing.duration === timing.milliseconds ? timing.duration(value) : value === null ? "Not measured" : `${value} ms`;
            details.push(`${row.timed === 1 ? "Single sample" : "Median"}: ${exact(metric.value)}. `
                + `P95: ${row.timed > 1 ? exact(row.distribution.p95Ms) : "Not shown without multiple samples"}. Nearest rank; retained samples only.`);
        }
        const timingSummary = {
            "tool-duration": { label: "Tool latency", unit: "calls" },
            "recorded-response-duration": { label: "Request to final response", unit: "requests" },
        }[metric.definitionId];
        return {
            metricRef: metric.metricRef, dimension: metric.dimension, label, value, coverage, qualification, origin, personalVerdict,
            ...(term ? { wording: term } : {}),
            evidence: evidenceRow(metric),
            reading: reading(metric, personalVerdict),
            ...(timingSummary ? { summary: {
                label: timingSummary.label,
                coverage: `${metric.coverage.covered === 1 ? "Single sample \u00b7 " : metric.coverage.covered > 1 ? "Median \u00b7 " : ""}${number(metric.coverage.covered)} / ${number(metric.coverage.eligible)} ${timingSummary.unit} timed`,
            } } : {}),
            status: metric.status, details, basis: { ...metric.basis },
        };
    }
    function format(metric) {
        validateMetric(metric);
        return present(metric);
    }
    function singleDetail(metric) {
        validateMetric(metric);
        const row = present(metric, true), quality = qualityDimensions.includes(metric.dimension);
        let value = row.value, tone = "neutral";
        if (quality) {
            const term = wording.resolve(metric);
            if (!metric.coverage.eligible) value = "Not applicable";
            else if (!metric.denominator && (metric.status === "evaluator-error" || metric.counts.evaluatorError)) {
                value = "Review could not finish"; tone = "error";
            }
            else if (!metric.denominator) value = metric.reason === "unsupported-check" ? "Not reviewed" : wording.unavailable(metric);
            else if (metric.coverage.eligible === 1 && metric.denominator === 1 && term.known) {
                value = metric.counts.fail ? term.fail : term.pass;
                tone = metric.counts.fail ? "negative" : "positive";
            } else value = `${metric.counts.pass} passed; ${metric.counts.fail} failed`
                + (metric.counts.evaluatorError ? `; ${metric.counts.evaluatorError} review ${metric.counts.evaluatorError === 1 ? "error" : "errors"}` : "");
        } else if (metric.dimension === "speed") value = metric.value === null
            ? metric.reason === "unverified-association" ? "Boundary not verified" : "Not measured"
            : timing.duration === timing.milliseconds ? timing.duration(metric.value) : `${metric.value} ms`;
        else if (metric.checkId === "answer-evidence-present") {
            if (!metric.coverage.eligible) value = "Not applicable";
            else if (metric.value === null && (metric.status === "evaluator-error" || metric.counts.evaluatorError)) {
                value = "Check unavailable"; tone = "error";
            } else if (metric.value === null) value = metric.reason === "missing-evidence"
                ? "No readable reply saved" : "Reply availability not established";
            else value = metric.counts.pass ? "Reply available" : "Reply unavailable";
        }
        else if (metric.checkId === "recorded-tool-success") {
            const { pass, fail, unassessed, evaluatorError } = metric.counts;
            if (evaluatorError) tone = "error";
            else if (metric.coverage.eligible === 1 && fail) tone = "negative";
            value = !metric.coverage.eligible ? "No eligible calls" : metric.coverage.eligible === 1
                ? evaluatorError ? "Completion check failed" : unassessed ? "Completion not verified" : fail ? "Failed" : "Completed"
                : [[pass, "completed"], [fail, "failed"], [unassessed, "unverified"], [evaluatorError, "check errors"]]
                    .filter(([count]) => count).map(([count, label]) => `${number(count)} ${label}`).join("; ");
        }
        return {
            label: { "tool-duration": metric.coverage.covered > 1 ? "Median tool latency" : "Tool latency", "recorded-response-duration": "Recorded final-response time",
                "interaction-latency": "Verified request-to-answer time" }[metric.definitionId] ?? row.label,
            value, tone, origin: metric.origin === "automatic-local" ? "Local observation" : row.origin, status: metric.status, reason: metric.reason,
            evaluator: metric.evaluator ? { ...metric.evaluator } : null,
            unassessedReasons: metric.unassessedReasons?.map(reason => ({ ...reason })) ?? null,
            definition: `${metric.definitionId} v${metric.definitionVersion}${metric.checkId ? `; ${metric.checkId} v${metric.checkVersion}` : ""}`,
            boundary: boundaryLabels[metric.boundary],
            coverage: { ...metric.coverage, unit: quality ? "reviewed" : metric.dimension === "speed" ? "timed"
                : metric.dimension === "cost" ? "priced" : metric.dimension === "evidence" ? "available" : "verified" },
        };
    }
    function missing(dimension) {
        return {
            dimension, label: dimensionLabels[dimension], value: ["speed", "cost"].includes(dimension) ? "Not measured" : "No saved review",
            coverage: "Coverage unavailable", qualification: "No metric was supplied for this scope.", origin: "",
            reading: {
                label: dimensionLabels[dimension],
                coverage: "Coverage unavailable", value: dimension === "speed" ? "Not measured" : "No saved review",
            },
            status: "unavailable", details: [`${dimensionLabels[dimension]}: no metric or coverage was supplied for this scope.`], basis: null,
        };
    }
    function presentReviewStatus(status) {
        validateReviewStatus(status);
        const { execution, assessment } = status;
        const causes = {
            "workiq-sign-in-required": "Work IQ sign-in was required",
            "request-timeout": "The tool reported an MCP request timeout",
            "access-denial": "The recorded error mentions access denial",
            "message-screened": "Error text was excluded by credential screening; its cause is unavailable",
            "message-too-large": "Error text exceeded the inspection limit; its cause is unavailable",
            "message-not-supplied": "The source supplied no typed error message",
            "message-excluded": "Error text was excluded from collection; no specific cause signal was retained",
            "unsupported-error-format": "The recorded error format is not supported",
            "source-error-not-supplied": "The source supplied no supported structured error details",
            unqualified: "Cause unavailable in retained evidence; source omission and earlier collection cannot be distinguished",
        };
        const failure = execution.failed ? `${number(execution.failed)} of ${number(execution.calls)} recorded Work IQ ${execution.calls === 1 ? "call" : "calls"} failed`
            + (execution.succeeded ? `; ${number(execution.succeeded)} succeeded` : "") : "";
        const outcome = failure || (execution.succeeded === execution.calls
            ? `${number(execution.succeeded)} recorded Work IQ ${execution.calls === 1 ? "call completed" : "calls completed"}`
            : "Recorded tool outcomes are incomplete");
        const cause = execution.causes.map(item => causes[item.cause] + (execution.failed > 1 ? ` (${number(item.count)})` : "")).join("; ");
        let quality;
        if (assessment.result === "assessed") quality = "AI quality results are recorded for this attempt.";
        else if (assessment.result === "partial") quality = "AI assessment produced some results; other checks have no quality verdict.";
        else if (assessment.result === "unassessed") quality = assessment.unavailableReason === "not-applicable"
            ? "AI assessment found no applicable quality checks." : assessment.unavailableReason === "missing-evidence"
                ? "AI assessment found insufficient recorded evidence; no quality verdict was produced."
                : "AI assessment produced no supported quality verdict.";
        else quality = ({
            none: "No saved AI review for this request.",
            pending: "An AI review is pending for this request.",
            failed: "Review could not finish. This is a review error, not a failed answer or tool-use verdict.",
            uncertain: "The AI review outcome is uncertain; no verdict is available.",
            unavailable: "No AI verdict was produced: the assessment's recorded evidence or approval was unavailable.",
            complete: "A prior AI quality result is no longer applicable to this attempt.",
            revoked: "AI assessment approval was withdrawn for this attempt.",
            "not-run": "This attempt was not reached by the recorded AI assessment run.",
            "not-current": "No AI quality result is applicable to the current evidence for this attempt.",
        })[assessment.latestAttempt];
        if (assessment.result !== "none" && assessment.latestAttempt === "failed") quality += " A later evaluator attempt failed; the applicable results remain shown.";
        if (assessment.result === "none" && assessment.latestAttempt === "none") {
            if (!assessment.inAutomaticScope) quality += " It is not included in the current automatic-scoring scope.";
            if (execution.failed) quality += " Reporting a failed lookup can still be correct.";
        }
        if (assessment.personalFeedback) quality += " Personal feedback is shown separately.";
        return {
            execution: `${outcome}.${cause ? ` ${cause}.` : ""}`, assessment: quality,
            nextAction: execution.causes.some(item => item.cause === "workiq-sign-in-required")
                ? "If sign-in is still needed, use the Work IQ/MCP sign-in flow in Copilot (/mcp auth workiq). WIRE does not retry this recorded call."
                : execution.failed ? "Inspect the recorded actions and Technical details below. Missing or screened error text is not recovered by this view." : "",
        };
    }
    function findingsFor(evidence, metrics, { singleInteraction, reviewStatus, reviewStatuses }) {
        const eligible = new Set(metrics.filter(metric => qualityDimensions.includes(metric.dimension)).flatMap(metric => metric.eligibleUnitRefs));
        const statuses = reviewStatus ? [reviewStatus] : [];
        if (reviewStatuses !== null) {
            if (!Array.isArray(reviewStatuses) || reviewStatus) throw new TypeError("Supply either one review status or selected review statuses.");
            const seen = new Set();
            for (const item of reviewStatuses) {
                if (!item || !eligible.has(item.interactionRef) || seen.has(item.interactionRef)) throw new TypeError("Review status outside selected requests or duplicated.");
                validateReviewStatus(item.reviewStatus);
                seen.add(item.interactionRef); statuses.push(item.reviewStatus);
            }
        }
        const operational = [], answers = [], causes = new Map();
        const execution = evidence.execution.find(row => row.kind === "execution");
        const reported = { calls: 0, succeeded: 0, failed: 0, other: 0 };
        const completeStatus = Boolean(reviewStatus) || reviewStatuses !== null && statuses.length === eligible.size;
        for (const status of statuses) for (const key of Object.keys(reported)) reported[key] += status.execution[key];
        for (const status of statuses) for (const { cause, count } of status.execution.causes) {
            causes.set(cause, (causes.get(cause) ?? 0) + count);
        }
        if (execution) {
            const { pass, fail, unassessed, evaluatorError } = execution.counts;
            const unqualified = unassessed + evaluatorError;
            const outsideContext = execution.eligible - reported.calls;
            if (outsideContext < 0 || completeStatus && outsideContext !== 0) {
                throw new TypeError("Review statuses do not match the full selected call population.");
            }
            // Qualified binary checks are a subset of reported outcomes, not the same evidence boundary.
            if (pass > reported.succeeded + outsideContext || fail > reported.failed + outsideContext
                || pass + fail > reported.succeeded + reported.failed + outsideContext
                || reported.succeeded + reported.failed - pass - fail > unqualified) {
                throw new TypeError("Qualified results conflict with reported outcomes in the full selected call population.");
            }
            const succeeded = completeStatus ? reported.succeeded : pass;
            const failed = completeStatus ? reported.failed : fail;
            const other = completeStatus ? reported.other : unqualified;
            const prefix = completeStatus ? "Reported outcomes: " : "Completion-evidence checks: ";
            const failedText = `${number(failed)} of ${units(execution.eligible, "recorded calls")} failed`;
            const parts = [
                { tone: "negative", text: failedText },
                ...(succeeded ? [{ tone: "positive", text: `${number(succeeded)} succeeded` }] : []),
                ...(other ? [{ tone: "neutral", text: `${number(other)} without ${completeStatus ? "a binary reported outcome" : "a qualified result"}` }] : []),
            ];
            operational.push({
                kind: "execution", tone: "neutral",
                boundary: completeStatus ? "reported-outcomes" : "completion-evidence",
                counts: { calls: execution.eligible, succeeded, failed, other },
                ...(failed ? { prefix, parts, suffix: "." } : {}),
                text: prefix + (failed ? parts.map(part => part.text).join("; ") + "."
                    : succeeded === execution.eligible && succeeded ? `${units(succeeded, "recorded calls")} succeeded.`
                        : `${number(succeeded)} of ${units(execution.eligible, "recorded calls")} succeeded; ${number(other)} without ${completeStatus ? "a binary reported outcome" : "a qualified result"}.`),
            });
            const gap = reported.succeeded + reported.failed - pass - fail;
            if (completeStatus && gap > 0) {
                const metric = metrics.find(metric => metric.origin === "automatic-local" && metric.checkId === "recorded-tool-success");
                const labels = {
                    "missing-completion": "completion event reference not retained",
                    "nonbinary-outcome": "no supported binary completion outcome",
                    "evaluator-failure": "execution-check error",
                };
                const reasons = new Set((metric.unassessedReasons ?? (unassessed ? [{ reason: null }] : []))
                    .map(item => item.reason === null ? "reason not retained" : labels[item.reason] ?? reasonLabels[item.reason]));
                if (evaluatorError) reasons.add("execution-check error");
                operational.push({
                    kind: "execution-gap", tone: "neutral", count: gap,
                    text: `${units(gap, "reported outcomes")} ${gap === 1 ? "lacks" : "lack"} a completion-qualified result. Unassessed-check reasons: ${[...reasons].join("; ")}.`,
                });
            }
        }
        if ([...causes.values()].reduce((sum, count) => sum + count, 0) !== reported.failed) throw new TypeError("Failure reasons do not match reported failures.");
        if (!reviewStatus && (reviewStatuses === null || statuses.length < eligible.size)) operational.push({
            kind: "unavailable", tone: "neutral", text: reviewStatuses === null
                ? "Detailed call-status context is unavailable in this saved summary."
                : `Reported outcome context covers ${number(statuses.length)} of ${units(eligible.size, "requests")}`
                    + (execution ? ` and ${number(reported.calls)} of ${units(execution.eligible, "calls")}` : "")
                    + `: ${number(reported.succeeded)} succeeded, ${number(reported.failed)} failed, ${number(reported.other)} other. Remaining reported outcomes and reasons are unavailable.`,
        });
        const causeLabels = {
            "workiq-sign-in-required": ["Work IQ sign-in required", "Work IQ sign-in was required for the recorded call"],
            "request-timeout": ["Tool request timed out", "The tool reported an MCP request timeout"],
            "access-denial": ["Recorded access denial", "The recorded error mentions access denial"],
            "message-screened": ["Error text screened out", "Error text was screened out; the cause is unavailable"],
            "message-too-large": ["Error text exceeded inspection limit", "Error text exceeded the inspection limit; the cause is unavailable"],
            "message-not-supplied": ["Error message not supplied", "The source supplied no typed error message"],
            "message-excluded": ["Error text excluded", "Error text was excluded; no specific cause signal was retained"],
            "unsupported-error-format": ["Unsupported error format", "The recorded error format is not supported"],
            "source-error-not-supplied": ["Error details not supplied", "The source supplied no supported structured error details"],
            unqualified: ["Cause not retained", "The cause was not retained; source omission and earlier collection cannot be distinguished"],
        };
        for (const [cause, count] of causes) operational.push({
            kind: "cause", cause, count, tone: "neutral",
            label: causeLabels[cause][0],
            text: `${causeLabels[cause][1]}${singleInteraction && count === 1 ? "" : ` (${units(count, "calls")})`}.`,
        });
        for (const dimension of qualityDimensions) {
            const group = evidence.quality[dimension];
            for (const row of group.rows) {
                const term = wording.resolve(row), origin = term.originLabel;
                const single = singleInteraction && row.eligible === 1;
                const parts = [];
                if (row.counts.pass) parts.push({ tone: "positive", text: `${term.pass}${single ? "" : ` (${units(row.counts.pass, "requests")})`}` });
                if (row.counts.fail) parts.push({ tone: "negative", text: `${term.fail}${single ? "" : ` (${units(row.counts.fail, "requests")})`}` });
                const reasons = row.unassessedReasons.filter(item => item.reason !== "no-assessed-units");
                if (row.counts.evaluatorError) reasons.push({ count: row.counts.evaluatorError, label: "Review could not finish, not a failed verdict" });
                const missing = reasons.map(item => `${item.label}${single ? "" : ` (${units(item.count, "requests")})`}`).join("; ");
                if (parts.length || missing) {
                    const prefix = `${origin} / ${term.known ? term.compactLabel : term.label}: `;
                    const suffix = parts.length && missing ? `. ${missing}.` : ".";
                    answers.push({
                        kind: parts.length ? "verdict" : "unassessed", dimension, metricRef: row.metricRef, provenance: row.provenance, tone: "neutral",
                        text: prefix + (parts.length ? parts.map(part => part.text).join("; ") + suffix : missing + "."),
                        ...(parts.length ? { prefix, parts, suffix } : {}),
                    });
                }
            }
        }
        const hasVerdicts = answers.some(item => item.kind === "verdict");
        if (!answers.length) answers.push({
            kind: "missing", tone: "neutral",
            text: eligible.size ? "No saved review. Tool completion alone does not establish answer quality."
                : "Review coverage was not supplied for this scope.",
        });
        const attempts = evidence.assessmentAttempts;
        const attemptRows = reviewStatus ? [{ state: reviewStatus.assessment.latestAttempt, count: 1 }] : attempts.rows;
        const attemptLabels = {
            failed: "Review could not finish; this is not a failed verdict",
            uncertain: "The review outcome is uncertain",
            unavailable: "Assessment evidence or approval was unavailable",
            pending: "An assessment attempt is pending",
            revoked: "Assessment approval was withdrawn",
            "not-run": "The recorded assessment run did not reach this request",
            "not-current": "The earlier assessment attempt does not apply to the current recorded evidence",
        };
        for (const row of attemptRows) if (attemptLabels[row.state]) answers.push({
            kind: "attempt", state: row.state, count: row.count, tone: "neutral",
            text: `${attemptLabels[row.state]}${singleInteraction ? "" : ` (${units(row.count, "requests")})`}.${hasVerdicts ? " Applicable saved verdicts remain shown." : ""}`,
        });
        return {
            version: 1, singleInteraction, operational, answers,
            recovery: causes.has("workiq-sign-in-required")
                ? "If still needed, sign in through /mcp auth workiq in Copilot. WIRE does not check current access or retry this call." : "",
            scope: singleInteraction ? "These verdicts belong to this original request group, not later changes."
                : "Full selected interaction groups, not only matching calls.",
            rationale: hasVerdicts ? "Specific reasons behind these saved verdicts were not retained." : "",
            qualification: (answers.some(item => item.provenance?.origin === "model-assessed") ? "AI judgments can be wrong. " : "")
                + (hasVerdicts && answers.some(item => wording.resolve(item).kind === "match")
                    ? "Matching the request is not proof of human permission." : ""),
        };
    }
    function summarize(metrics, { membershipStatus = "complete-retained", singleInteraction = false, reviewStatus = null, assessmentAttempts = null, reviewStatuses = null } = {}) {
        if (!Array.isArray(metrics)) throw new TypeError("Metrics must be supplied explicitly.");
        const slots = new Set();
        for (const metric of metrics) {
            const slot = metricSlotKey(metric);
            if (slots.has(slot)) throw new TypeError("Duplicate metric slot: the backend must supply one active pooled fact.");
            if (Object.keys(metric.basis).some(key => metrics[0].basis[key] !== metric.basis[key])) {
                throw new TypeError("Metrics do not share one current basis.");
            }
            slots.add(slot);
        }
        const rows = metrics.filter(metric => metric.dimension !== "cost").map(metric => present(metric, singleInteraction));
        const review = reviewStatus ? presentReviewStatus(reviewStatus) : null;
        const groups = Object.fromEntries(Object.keys(dimensionLabels).map(dimension => [
            dimension, rows.filter(row => row.dimension === dimension),
        ]));
        for (const dimension of Object.keys(groups)) if (!groups[dimension].length) groups[dimension].push(missing(dimension));
        const diagnostics = rows.filter(row => ["execution", "evidence"].includes(row.dimension));
        for (const dimension of ["accuracy", "answer-trust", "action-trust"]) {
            if (!groups[dimension].some(row => row.origin === "Model assessment")) continue;
            const local = groups[dimension].filter(row => row.origin === "Automatic local observation" && row.status === "unassessed");
            diagnostics.push(...local.map(row => ({ ...row, details: row.details.map(text => text.replace(row.qualification,
                "Local rules do not assess this dimension. The separately approved model result is shown above.")) })));
            groups[dimension] = groups[dimension].filter(row => !local.includes(row));
        }
        const failedTools = metrics.find(metric => metric.checkId === "recorded-tool-success" && metric.origin === "automatic-local");
        const personalAccuracy = metrics.find(metric => metric.dimension === "accuracy" && metric.origin === "user-personal" && metric.value !== null);
        const accuracyMeasured = metrics.some(metric => metric.dimension === "accuracy" && metric.value !== null);
        const trustMeasured = metrics.some(metric => ["answer-trust", "action-trust"].includes(metric.dimension) && metric.value !== null);
        const timed = metrics.some(metric => metric.dimension === "speed" && metric.value !== null);
        let takeaway;
        if (membershipStatus !== "complete-retained") takeaway = "Only some recorded actions can be linked to this request. These results cover that saved evidence.";
        else if (personalAccuracy?.counts.fail) takeaway = "Your feedback identifies an incorrect result; recorded tool outcomes remain separate.";
        else if (failedTools?.counts.fail) takeaway = `${number(failedTools.counts.fail)} of ${number(failedTools.denominator)} calls with a recorded success or failure failed. That does not tell us whether the answer was correct.`;
        else if (!accuracyMeasured && !trustMeasured) takeaway = metrics.some(metric =>
            qualityDimensions.includes(metric.dimension) && ["model-assessed", "user-personal"].includes(metric.origin))
            ? "Saved reviews have no pass or fail verdicts. Each check keeps its recorded reason."
            : timed ? "Timing is available. No saved review of the answer or tool use."
                : "No saved review of the answer or tool use. A missing result is not a failure.";
        else if (personalAccuracy) takeaway = "Your accuracy feedback is shown separately from automatic local observations.";
        else if (metrics.some(metric => metric.origin === "model-assessed")) takeaway = "AI checks use the recorded evidence. Read each result with the number of requests it covers; there is no overall grade.";
        else takeaway = "Recorded facts and your feedback are shown separately. There is no overall grade.";
        const modelChecks = metrics.filter(metric => metric.origin === "model-assessed" && ["accuracy", "answer-trust", "action-trust"].includes(metric.dimension));
        const sameUnits = (left, right) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
        const sharedRequests = modelChecks.length === 3 && new Set(modelChecks.map(metric => metric.dimension)).size === 3
            && modelChecks.every(metric => sameUnits(metric.eligibleUnitRefs, modelChecks[0].eligibleUnitRefs) && sameUnits(metric.coveredUnitRefs, modelChecks[0].coveredUnitRefs));
        const sharedCount = sharedRequests ? modelChecks[0].coverage.covered : 0;
        const readingNote = (sharedCount ? `The three AI checks cover the same ${number(sharedCount)} ${sharedCount === 1 ? "request" : "requests"}.`
            : "Read the request count for each check; they may cover different requests.") + " Missing results do not count as failed checks.";
        const evidence = evidenceSummary(metrics, assessmentAttempts);
        return { groups, diagnostics, takeaway, readingNote, readingWarning: membershipStatus !== "complete-retained" ? takeaway : "", reviewStatus: review,
            evidence, findings: findingsFor(evidence, metrics, { singleInteraction, reviewStatus, reviewStatuses }) };
    }
    return { format, singleDetail, summarize, wording };
}

export const assessmentPresentationStyles = `
#homeInsights,#activityInsights,.interaction-insights {display:flow-root;min-width:0;margin-block:var(--space-xl)}
#homeInsights>.assessment-summary,#activityInsights>.assessment-summary,.interaction-insights>.assessment-summary {margin-block:0}
.assessment-summary {margin-block:var(--space-xl);min-width:0;container:assessment-summary / inline-size}
.assessment-heading {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:var(--space-sm) var(--space-lg)}
.assessment-heading h2 {font-size:var(--type-section)}
.assessment-heading button {min-height:44px}
.assessment-findings {min-width:0;margin-block:var(--space-md);font-size:var(--type-reading);line-height:1.5;overflow-wrap:anywhere}
.assessment-findings h3 {font-size:var(--type-section);margin:0 0 var(--space-md)}
.assessment-finding-group {margin-block:var(--space-md)}
.assessment-finding-group h4 {font-weight:var(--weight-medium);margin:0 0 var(--space-xs)}
.assessment-finding-list {list-style:none;margin:0;padding:0;display:grid;gap:var(--space-xs)}
.assessment-compact-verdicts {list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:var(--space-xs) var(--space-lg)}
.assessment-compact-verdicts li {min-width:0}
.assessment-compact-verdicts strong {font-weight:var(--weight-medium)}
.assessment-finding-status {font-size:var(--type-small);line-height:1.5;margin:var(--space-xs) 0}
.assessment-findings .positive {color:var(--performance-teal)}
.assessment-findings .negative {color:var(--performance-red)}
.assessment-finding-limit,.assessment-finding-recovery {font-size:var(--type-small);margin:var(--space-sm) 0 0;max-width:85ch}
.assessment-finding-limit {color:var(--muted)}
.assessment-saved-details {margin-block:var(--space-md);min-width:0}
.assessment-saved-details>summary {min-height:44px;align-content:center;cursor:pointer;width:fit-content;font-size:var(--type-reading);font-weight:var(--weight-medium)}
.assessment-saved-details>summary:focus-visible {outline:2px solid var(--focus);outline-offset:2px}
.assessment-pass-share {font-size:var(--type-small);line-height:1.5;color:var(--muted);margin:var(--space-xs) 0 0}
.assessment-takeaway {margin-block:var(--space-xs) var(--space-lg);max-width:72ch;font-size:var(--type-small);color:var(--muted)}
.assessment-execution {margin-block:var(--space-lg) var(--space-xl);padding:var(--space-lg);background:var(--canvas);border-radius:var(--radius-small)}
.assessment-execution h3,.assessment-attempts h3 {font-size:var(--type-small);font-weight:var(--weight-strong);margin:0 0 var(--space-sm)}
.assessment-observed-fact {display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-sm) var(--space-2xl)}
.assessment-observed-fact h4 {font-size:var(--type-reading);font-weight:var(--weight-medium);margin:0}
.assessment-observed-fact .assessment-execution-note {flex-basis:100%}
.assessment-observed-fact+.assessment-observed-fact {margin-top:var(--space-md);padding-top:var(--space-md);border-top:1px solid var(--rule)}
.assessment-count-strip {display:flex;flex-wrap:wrap;gap:var(--space-lg) var(--space-2xl);margin:0;font-variant-numeric:tabular-nums}
.assessment-count-strip dd {margin:0;font-size:var(--type-data-value);font-weight:var(--weight-strong)}
.assessment-count-strip dt {font-size:var(--type-caption);color:var(--muted)}
.assessment-execution-note,.assessment-observation-result {font-size:var(--type-small);line-height:1.5;margin:var(--space-sm) 0 0;color:var(--muted)}
.assessment-observation-result {margin:0}
.assessment-attempts {margin-top:var(--space-lg);padding-top:var(--space-lg);border-top:1px solid var(--rule)}
.assessment-attempt-list {display:flex;flex-wrap:wrap;gap:var(--space-md) var(--space-2xl);list-style:none;padding:0;margin:0}
.assessment-attempt-list li {display:grid;gap:var(--space-xs);font-size:var(--type-small)}
.assessment-attempt-list span {color:var(--muted)}
.assessment-scoring-status {margin-block:var(--space-sm);font-size:var(--type-caption);line-height:1.5;color:var(--muted)}
.assessment-grid {display:grid;grid-template-columns:1fr;margin-top:var(--space-md)}
.assessment-quality-heading h3,.assessment-timing h3 {font-size:var(--type-section);margin:0}
.assessment-quality-heading .assessment-takeaway {margin-block:var(--space-xs) var(--space-lg)}
.assessment-scope {margin-block:var(--space-md) 0;padding-top:var(--space-md);border-top:1px solid var(--rule);max-width:none;font-size:var(--type-caption);line-height:1.5;color:var(--muted)}
.assessment-dimension {min-width:0;border-top:1px solid var(--rule)}
.assessment-dimension-heading {display:block;font-size:var(--type-reading);line-height:var(--leading-ui)}
.assessment-dimension-heading h3,.assessment-dimension-heading h4 {display:inline;margin:0}
.assessment-dimension-heading>.ux-help {margin-inline-start:var(--help-gap)}
.assessment-fact {display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-md) var(--space-xl);min-width:0;overflow-wrap:anywhere;padding-block:var(--space-lg)}
.assessment-fact + .assessment-fact {border-top:1px solid var(--rule)}
.assessment-fact-label {margin:0;font-size:var(--type-reading);line-height:var(--leading-ui);font-weight:var(--weight-strong);color:var(--ink)}
.assessment-value,.assessment-coverage {font-size:var(--type-reading);font-weight:var(--weight-strong);line-height:1.5;margin:0;font-variant-numeric:tabular-nums}
.assessment-missing {font-size:var(--type-small);font-weight:var(--weight-medium);line-height:1.5;margin:0}
.assessment-reasons {list-style:none;padding:0;margin:var(--space-sm) 0 0;display:grid;gap:var(--space-xs);font-size:var(--type-caption);line-height:1.5;color:var(--muted)}
.assessment-coverage-meter {display:block;width:100%;max-width:15rem;height:6px;margin-top:var(--space-sm);border:0;background:var(--rule);border-radius:3px}
.assessment-coverage-meter::-webkit-meter-bar {background:var(--rule);border:0;border-radius:3px}
.assessment-coverage-meter::-webkit-meter-optimum-value {background:var(--accent)}
.assessment-coverage-meter::-moz-meter-bar {background:var(--accent)}
.assessment-verdicts {display:flex;flex-wrap:wrap;gap:var(--space-xs) var(--space-lg)}
.assessment-verdicts span {white-space:nowrap}
.assessment-summary .positive {color:var(--performance-teal)}
.assessment-summary .negative {color:var(--performance-red)}
.assessment-overlap {font-size:var(--type-small);line-height:1.5;color:var(--muted);margin-block:0 var(--space-md)}
.assessment-cell {min-width:0}
.assessment-cell-label {display:block;font-size:var(--type-caption);line-height:1.5;color:var(--muted);margin-bottom:var(--space-xs)}
.assessment-timing {margin-block:var(--space-xl);padding-top:var(--space-lg);border-top:1px solid var(--rule)}
.assessment-timing .assessment-value {display:block;font-size:var(--type-data-value)}
.duration-primary {display:inline-block;white-space:nowrap;font:inherit;font-variant-numeric:tabular-nums}
.duration-equivalent {display:inline-block;white-space:nowrap;font-size:var(--type-small);font-weight:var(--weight-regular);color:var(--muted)}
.assessment-timing .assessment-heading>a {display:inline-flex;align-items:center;min-height:44px}
.recorded-timing-row {display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-sm) var(--space-xl);padding-block:var(--space-md);min-width:0;overflow-wrap:anywhere}
.recorded-timing-row+.recorded-timing-row {border-top:1px solid var(--rule)}
.timing-values {display:flex;flex-wrap:wrap;gap:var(--space-md) var(--space-xl)}
.timing-values>div {min-width:0}
#recordedTiming {container:recorded-timing / inline-size}
@container recorded-timing (min-width:42rem) {
 .assessment-timing .recorded-timing-row {grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
 .assessment-timing .recorded-timing-row:has(.timing-identity) {grid-template-columns:repeat(3,minmax(0,1fr))}
}
@container assessment-summary (min-width:42rem) {
 .assessment-timing .recorded-timing-row {grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
 .assessment-timing .recorded-timing-row:has(.timing-identity) {grid-template-columns:repeat(3,minmax(0,1fr))}
 .assessment-fact {grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) minmax(0,1.4fr)}
 .assessment-check {grid-template-columns:minmax(0,1.1fr) minmax(0,1.1fr) minmax(0,.8fr) minmax(0,1.3fr)}
 .assessment-check-title {align-self:center}
}
.assessment-origin,.assessment-origin-detail,.assessment-qualification,.assessment-unavailable-reason {font-size:var(--type-caption);line-height:1.5;color:var(--muted);margin:var(--space-xs) 0 0}
.assessment-origin {font-weight:var(--weight-medium)}
.assessment-reading-help {font-size:var(--type-small);color:var(--muted)}
.assessment-reading-help summary {min-height:44px;align-content:center;cursor:pointer;width:fit-content}
.assessment-reading-help p {max-width:80ch;line-height:1.5;margin-block:var(--space-sm)}
.assessment-review-status {margin-block:var(--space-md);font-size:var(--type-small);line-height:1.5}
.assessment-review-facts {margin:0;display:grid;gap:var(--space-md)}
.assessment-review-facts>div {display:grid;grid-template-columns:minmax(0,11rem) minmax(0,1fr);gap:var(--space-md)}
.assessment-review-facts dt {font-weight:var(--weight-strong)}
.assessment-review-facts dd {margin:0;min-width:0}
.assessment-review-facts p {margin:0;max-width:90ch;overflow-wrap:anywhere}
.assessment-review-facts .assessment-review-help {margin-top:var(--space-xs);color:var(--muted)}
@container assessment-summary (max-width:600px) {.assessment-review-facts>div {grid-template-columns:1fr;gap:var(--space-xs)}}
.assessment-fact-unavailable .assessment-value {color:var(--muted)}
.assessment-dialog {width:min(44rem,calc(100% - 24px));max-width:calc(100% - 24px);max-height:calc(100dvh - 24px);overflow:hidden;padding:0;scroll-padding:0}
.assessment-dialog[open] {display:flex;flex-direction:column}
.assessment-dialog>.dialog-head {flex:none;gap:var(--space-sm);padding:var(--space-lg) var(--space-xl);min-width:0}
.assessment-dialog>.dialog-head h2 {min-width:0;overflow-wrap:anywhere}
.assessment-dialog>.dialog-head button {flex:none;min-height:44px}
.assessment-feedback-dialog {container:assessment-feedback / inline-size}
@container assessment-feedback (max-width:30rem) {
 .assessment-feedback-dialog>.dialog-head {flex-wrap:wrap}
 .assessment-feedback-dialog>.dialog-head h2 {flex-basis:100%;overflow-wrap:normal}
}
.assessment-dialog-body {min-height:0;overflow:auto;overscroll-behavior:contain;padding:var(--space-lg) var(--space-xl)}
html:has(.assessment-dialog:modal) {overflow:hidden;scrollbar-gutter:stable}
.assessment-dialog h2 {font-size:var(--type-section)}
.assessment-dialog p {margin-block:var(--space-sm);font-size:var(--type-small)}
.assessment-dialog label {display:flex;flex-direction:column;gap:var(--space-sm);margin-block:var(--space-lg)}
.assessment-definition {padding-block:var(--space-md);border-bottom:1px solid var(--rule)}
.assessment-definition h3 {font-size:var(--type-small)}
.assessment-detail-facts {display:grid;gap:var(--space-sm);padding-left:var(--space-lg);font-size:var(--type-small);line-height:1.5}
.measure-glossary dt {font-size:var(--type-small);font-weight:var(--weight-strong)}
.measure-glossary dd {margin:var(--space-xs) 0 0;font-size:var(--type-small);line-height:1.5;color:var(--muted)}
.assessment-band-note,.assessment-unavailable,.assessment-loading {color:var(--muted);font-size:var(--type-small)}
.assessment-control-actions {display:flex;flex-wrap:wrap;gap:var(--space-sm);margin-block:var(--space-lg)}
.assessment-control-actions button {min-height:44px}
.assessment-applied {font-weight:var(--weight-strong)}
:is(#assessmentSetup,#intentionSetup) label {display:flex;align-items:center;gap:var(--space-sm);min-height:44px}
:is(#assessmentSetup,#intentionSetup) p {margin-block:var(--space-sm)}
.interaction-response {margin-block:var(--space-xl)}
.interaction-response>p {color:var(--muted);font-size:var(--type-small);margin-block:var(--space-sm)}
.comparison-selectors {display:flex;flex-wrap:wrap;gap:var(--space-lg);margin-block:var(--space-lg)}
.comparison-selectors>label {display:flex;flex:1 1 16rem;min-width:0;flex-direction:column;gap:var(--space-sm)}
.comparison-selectors>.select-field {flex:1 1 16rem;min-width:0}
.comparison-selectors select {width:100%;min-width:0}
.comparison-review {margin-top:var(--space-xl)}
.comparison-review fieldset {display:flex;flex-wrap:wrap;gap:var(--space-lg);border:0;padding:0}
.comparison-review label {display:flex;align-items:center;gap:var(--space-sm);min-height:44px}
.comparison-review>button {margin-block:var(--space-sm);margin-right:var(--space-sm)}
@media(max-width:600px) {
 .assessment-grid {gap:var(--space-lg)}
}
`;
