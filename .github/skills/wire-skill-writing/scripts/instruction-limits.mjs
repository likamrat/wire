// Whitespace words including frontmatter. Reference budgets are shared only
// within a skill. New paths and higher limits require the user's decision.
export const agent = "plugin/com.github.copilot/agents/wire.agent.md";
export const developmentLimit = 12044;
export const limits = new Map([[agent, 5620], [".github/skills/README.md", 381]]);
export const scopes = new Map();

function skill(root, name, entry, references = 0, names = "") {
    const folder = `${root}/skills/wire-${name}`;
    limits.set(`${folder}/SKILL.md`, entry);
    if (references) scopes.set(`${folder}/references`, {
        limit: references, files: names.split(" ").map(name => `${folder}/references/${name}.md`),
    });
}

skill(".github", "coordination", 893, 5579, "eval-results eval-rounds nomination quick-test takeover");
skill(".github", "docs-writing", 494);
skill(".github", "end-to-end-delivery", 736, 2637, "build-delivery release-notes release");
skill(".github", "review", 190);
skill(".github", "evidence-semantics", 471);
skill(".github", "local-search", 420);
skill(".github", "report-integrity", 546);
skill(".github", "safe-recovery", 501);
skill(".github", "skill-writing", 347);
skill(".github", "source-integration", 693);
skill(".github", "ux-finish", 1077);
skill("plugin", "analyze", 1913, 333, "filters");
skill("plugin", "collection", 1522, 391, "collection-status");
skill("plugin", "compare", 1480, 585, "reading-comparisons");
skill("plugin", "diagnostic", 2328, 1163, "failure-reasons wire-facts");
skill("plugin", "evals", 2731, 1893, "eval-case-format generalizing");
skill("plugin", "findings-deck", 1449);
skill("plugin", "interaction", 1461, 1186, "reading-an-interaction");
skill("plugin", "reports", 1216, 1657, "engineering-report report-formats save-and-consent");
skill("plugin", "search", 1238, 295, "search-rules");
skill("plugin", "trends", 1872, 617, "measures");
skill("plugin", "visualize", 1680, 2279, "answer-patterns answer-rules chart-format chart-recipes");

// One exact line per path: calendar examples, quoted errors and user vocabulary.
export const wording = new Map([
    ["plugin/skills/wire-compare/references/reading-comparisons.md", "04731176b2654dbfb16606cd"],
    ["plugin/skills/wire-compare/SKILL.md", "7e3fb8bb0adb04c1748a0b0b"],
    ["plugin/skills/wire-diagnostic/references/failure-reasons.md", "01af2a217d22982888d91ebd"],
    ["plugin/skills/wire-evals/references/generalizing.md", "252b85e0fcd0337bbbd4d54d"],
    ["plugin/skills/wire-trends/SKILL.md", "e9075e995d7aa76ec972b9e1"],
    [agent, "9e92c42abfd7b878374ba657"],
]);

// A run of overlapping 24-word matches: first window, length, whole run,
// permitted entries (once each). Split where the set of paths changes.
const reply = "analyze collection compare diagnostic evals interaction reports search trends";
const tools = `${reply} findings-deck`;
export const repeats = new Map([
    ["0ee83db3bb80b1207a74a98b", [85, "a667f8f0ae6807c9a7001158", `${tools} visualize`]],
    ["7da8883ee760e8df087ea98c", [49, "d5e79640eca062bd13c5f74e", `${tools} visualize agent`]],
    ["4db49c874d6f234520284a02", [26, "8041dca9c3b788bbd6b38321", "analyze compare diagnostic evals reports trends"]],
    ["ca611f4814ef56d4e8796091", [46, "6dd90f6feb3febd976e2aad3", "analyze compare diagnostic evals"]],
    ["1bb6a824c60bcf9a43632660", [48, "20c7def6934d9205be7d0c5b", reply]],
    ["f0332e19dac1888d7e6e33bb", [34, "fceaab10fd8c9c4202a85894", `${reply} agent`]],
    ["e9f71b72f3322e4eecbdba8a", [93, "7a31ff9fdb3106babcf7e387", reply]],
    ["da36e120d738f4e5425dd254", [24, "da36e120d738f4e5425dd254", tools]],
    ["f04bcdd6ad7f384f8ef2a2fe", [67, "51f506c80f1fa66ac25cb9e4", reply]],
    ["6b759794a975f2e7c6ffcd9a", [107, "83055fbc96a94a84ef371057", tools]],
    ["7f6cb96c148ce5f0e33f1e35", [249, "d582904c3b346c8fd62e1aff", reply]],
    ["ff4670b246bb8af308fa8401", [24, "ff4670b246bb8af308fa8401", "analyze collection compare diagnostic evals interaction reports search"]],
    ["9b0fd29936dc3f4ac8218f88", [25, "35cd00430b0b26cabb05cd6a", "analyze diagnostic evals interaction"]],
    ["775e31b7bd45db0e574fd330", [164, "3ffde3024ffcb2a9678935c5", "collection agent"]],
    ["a2fa67b0b77363e0c05a6bb0", [26, "cb978860adf191d2429918bf", "compare trends"]],
    ["5545f2c3d97f04540ca6b1b8", [24, "5545f2c3d97f04540ca6b1b8", "diagnostic agent"]],
    ["03b06058644eed50705b6e1c", [36, "0d082802330e509ef471b399", "trends agent"]],
    ["f1c584cf24dbfd99708374bd", [40, "2fa405c3ea570d5d5f969ca6", "visualize agent"]],
]);
