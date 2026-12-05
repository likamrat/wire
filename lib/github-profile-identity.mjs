export function unavailableIdentity(reason = "account-match-unavailable") {
    return { state: "unavailable", reason, host: null, login: null };
}
