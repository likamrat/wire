// Reports prepared from Microsoft 365 retained activity are no longer supported.
// Their frozen files are refused, never read as GitHub Copilot reports.
export function refuseMicrosoftReportContent(...values) {
    if (values.some(value => value && (Object.hasOwn(value, "nativeEvidence") || Object.hasOwn(value, "nativeEvidenceHash")
        || value.records?.some(record => record?.recordKind === "native-conversation")
        || value.periodComparison?.schemaVersion === 2 || Object.hasOwn(value.periodComparison ?? {}, "nativePeriods")))) {
        throw new TypeError("Microsoft 365 report content is no longer supported.");
    }
}
