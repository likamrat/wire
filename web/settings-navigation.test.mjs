import test from "node:test";
import assert from "node:assert/strict";
import { createSettingsNavigation } from "./settings-navigation.mjs";
import { createLocalSearch } from "./local-search.mjs";

test("settings canonical routes preserve legacy display/history/issues and explicit fallback", () => {
    const model = createSettingsNavigation(createLocalSearch());
    assert.deepEqual(model.resolve({}), { section: "general", setting: undefined, warning: "" });
    assert.equal(model.resolve({ section: "updates", setting: "automatic-updates" }).section, "general");
    assert.equal(model.find("Check for WIRE updates").find(row => row.id === "app-update").category, "General");
    for (const section of ["display","theme","themes"]) assert.equal(model.resolve({ section }).section, "themes");
    assert.equal(model.categories.find(category => category.id === "themes").title, "Themes");
    assert.equal(model.resolve({ section: "display", setting: "time-zone" }).section,"regional");
    assert.ok(model.find("Midnight").some(result => result.id === "palette" && result.section === "themes"));
    assert.equal(model.resolve({ section: "history" }).setting, "history-window");
    assert.deepEqual(model.resolve({ section: "display", issues: "1" }), { view: "collection-status", section: undefined, setting: "issues", warning: "" });
    assert.match(model.resolve({ section: "absent" }).warning, /Unknown.*Sources/);
    assert.equal(model.resolve({ section: "absent" }).section, "connection");
    assert.equal(model.resolve({ section: "display", setting: "cadence" }).section, "connection");
});

test("retired Microsoft and cross-source settings have no current entry or search result", () => {
    const model = createSettingsNavigation(createLocalSearch());
    assert.equal(model.entries.some(entry => entry.id.startsWith("microsoft-") || entry.id === "global-collection"), false);
    assert.deepEqual(model.find("Cowork"), []);
    assert.deepEqual(model.find("across sources"), []);
});

test("retired sidebar motion has no current setting, search result or deep-link destination", () => {
    const model = createSettingsNavigation(createLocalSearch());
    assert.equal(model.entries.some(entry => entry.id === "sidebar-motion"), false);
    assert.deepEqual(model.find("sidebar motion"), []);
    assert.deepEqual(model.find("glide"), []);
    assert.deepEqual(model.resolve({ section: "display", setting: "sidebar-motion" }), {
        section: "themes", setting: undefined, warning: "Unknown setting. Showing the category instead.",
    });
});

test("operational destinations leave Settings and preserve named legacy targets", () => {
    const model = createSettingsNavigation(createLocalSearch());
    for (const route of [{ section: "diagnostics" }, { setting: "issues" }, { setting: "advanced" }, { view: "collection-status" }]) {
        assert.equal(model.resolve(route).view, "collection-status");
        assert.equal(model.resolve(route).section, undefined);
    }
    assert.equal(model.resolve({ setting: "advanced" }).setting, "collection-details");
    assert.equal(model.find("missing history").find(entry => entry.id === "issues").view, "collection-status");
    assert.equal(model.find("status").find(entry => entry.id === "collection-details").category, "Collection status");
    assert.deepEqual(model.categories.map(row => row.title), ["General", "Sources", "Themes", "Regional", "Privacy & saved data", "Analyze", "Trends", "Reports", "Compare"]);
    assert.deepEqual(model.find("automatic scores"), []);
    assert.equal(model.resolve({ section: "ai", setting: "automatic-scores" }).section, "connection");
    assert.match(model.resolve({ section: "ai", setting: "automatic-scores" }).warning, /Unknown/);
});

test("settings search finds control descriptions and synonyms across categories without private paths", () => {
    const model = createSettingsNavigation(createLocalSearch());
    assert.ok(model.find("GitHub Copilot app").some(entry => entry.id === "source"));
    for (const [query, id] of [["TIME-zone", "time-zone"], ["city", "time-zone"], ["pause", "collection-state"], ["resume", "collection-state"], ["permission", "source"], ["cadence", "cadence"], ["window", "history-window"], ["missing history", "issues"], ["largest prompt", "analyze-sort"]]) {
        assert.ok(model.find(query).some(entry => entry.id === id), query);
    }
    assert.equal(model.find("").length, 0);
    assert.equal(model.find("not-a-real-setting <img>").length, 0);
    assert.equal(model.find("PRIVATE_SOURCE_PATH").length, 0);
    assert.equal(model.find("cadence").find(entry => entry.id === "cadence").category, "Sources");
    assert.equal(model.find("source access").find(entry => entry.id === "source").category, "Sources");
    assert.ok(model.find("token records").some(entry => entry.id === "token-records" && entry.target === "sourceUsageRecords"));
    assert.equal(model.find("display").find(entry => entry.id === "time-zone").category, "Regional");
});

test("old optional-evidence links resolve to response saving in Privacy and saved data", () => {
    const model = createSettingsNavigation(createLocalSearch());
    assert.deepEqual(model.resolve({ section: "evidence" }), { section: "privacy", setting: "assessment-evidence", warning: "" });
    assert.deepEqual(model.resolve({ section: "evidence", setting: "assessment-evidence" }), { section: "privacy", setting: "assessment-evidence", warning: "" });
    assert.equal(model.find("response").find(entry => entry.id === "assessment-evidence").category, "Privacy & saved data");
    assert.equal(model.categories.some(category => category.id === "evidence"), false);
});

test("retained setting IDs and explicit category aliases keep their actual destinations", () => {
    const model = createSettingsNavigation(createLocalSearch());
    const old = {
        "assessment-evidence": ["privacy", "assessmentSetupTitle"],
        "delete-activity": ["privacy", "deleteActivity"], "recollect-activity": ["privacy", "recollectActivity"],
        "time-zone": ["regional", "displayTimeZone"], source: ["connection", "sourceDatabase"],
        "collection-state": ["connection", "pauseCollection"], "collect-now": ["connection", "checkActivity"],
        "source-paths": ["connection", "sourceDatabase"], "history-window": ["connection", "collectionWindow"],
        cadence: ["connection", "collectionCadence"], "save-preferences": ["connection", "saveCollection"],
        issues: ["collection-status", "collectionIssuesTitle"], "collection-details": ["collection-status", "collectionSetup"],
    };
    for (const [id, [destination, target]] of Object.entries(old)) {
        const entry = model.entries.find(value => value.id === id);
        assert.equal(entry.target, target, id);
        const resolved = model.resolve({ section: "collection", setting: id });
        assert.equal(resolved.view || resolved.section, destination, id);
        assert.equal(resolved.setting, id);
        assert.equal(resolved.warning, "");
    }
    assert.deepEqual(model.resolve({ section: "source-access", setting: "source-paths" }), { section: "connection", setting: "source-paths", warning: "" });
    for (const [section, expected] of Object.entries(model.sectionAliases)) {
        assert.deepEqual(model.resolve({ section }), { setting: undefined, ...expected, warning: "" });
    }
    assert.equal(new Set(model.entries.map(entry => entry.id)).size, model.entries.length);
    for (const entry of model.entries) {
        assert.ok(entry.view === "collection-status" || model.categories.some(row => row.id === entry.section));
        assert.ok(model.find(entry.title).some(row => row.id === entry.id), entry.id);
    }
});

test("humanized Settings names retain previous search phrases and destination IDs", () => {
    const model = createSettingsNavigation(createLocalSearch());
    for (const [id, queries] of [
        ["delete-activity", ["Delete collected activity", "Review deletion"]],
        ["recollect-activity", ["Recollect activity", "Recollect from approved sources", "Read history again", "Missing calls and results", "Choose chats"]],
        ["history-window", ["Initial history window", "History to include"]],
    ]) for (const query of queries) {
        assert.ok(model.find(query).some(entry => entry.id === id), `${query} finds ${id}`);
        assert.equal(model.resolve({ setting: id }).setting, id);
    }
});

test("old Help addresses open the corresponding topic, not a setting", () => {
    const model = createSettingsNavigation(createLocalSearch());
    for (const [setting, section] of [["activity-counts", "counts"], ["service-provenance", "results"], ["settings-search", "history"]]) {
        assert.deepEqual(model.resolve({ section: "troubleshooting", setting }), { view: "help", section, warning: "" });
    }
});

test("every Settings search result names a complete setting, not a phrase cut before its value", () => {
    const model = createSettingsNavigation(createLocalSearch());
    const description = "Save what each Work IQ call was for";
    const result = model.find(description).find(entry => entry.id === "tool-intentions");
    assert.equal(result?.title, description);
    assert.equal(result.target, "intentionSetupTitle");
    assert.deepEqual(model.resolve({ setting: result.id }), { section: "privacy", setting: "tool-intentions", warning: "" });

    // The switch names what the call was for. Other titles ending in "for" still need an object.
    const dangling = /\b(to|for|of|in|on|at|by|with|from|the|a|an|and|or)$/i;
    const complete = ({ id, title }) => id === "tool-intentions" ? title === description : !dangling.test(title.trim());
    for (const entry of model.entries) assert.ok(complete(entry), `${entry.id}: "${entry.title}"`);
    assert.equal(complete({ ...result, title: "Save what each Work IQ call" }), false);
    assert.equal(complete({ id: "history-window", title: "Keep history for " }), false);
    assert.equal(complete({ id: "guide-start", title: "Open Guide to" }), false);
    assert.ok(model.find("Open Guide to").some(entry => entry.id === "guide-start" && entry.title === "First Guide topic"));
});
