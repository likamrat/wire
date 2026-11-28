import { iconStrokeWidth } from "./icon-roles.mjs";

// Outline adaptations of the Lobe Icons product marks; see assets/lobe-icons-LICENSE.txt.
const products = [
    { key: "claudecode", name: "Claude Code", path: "M4 5.5h16v5.75h2v2.5h-2v3H4v-3H2v-2.5h2z M5.5 16.75v3m3-3v3m7-3v3m3-3v3 M7.25 8.75v2m9.5-2v2" },
    { key: "codex", name: "Codex", path: "M14.4 3a5.2 5.2 0 0 1 6.2 6.8 5.2 5.2 0 0 1-2.7 8.8 5.2 5.2 0 0 1-8.6 2.1 5.2 5.2 0 0 1-6.2-6.8 5.2 5.2 0 0 1 2.7-8.8A5.2 5.2 0 0 1 14.4 3z M7.8 9l2 3-2 3m5.3 0h4.1" },
];

export const upcomingSourceMarkup = products.map(({ key, name, path }) => `
      <section class="settings-group source-block source-upcoming" aria-labelledby="${key}SourceName">
        <div class="source-block-heading">
          <h3 id="${key}SourceName" class="source-block-title source-toggle-name">
            <svg data-icon-role="source-${key}" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${iconStrokeWidth}" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>${name}</h3>
          <p class="source-block-summary">Coming soon</p>
        </div>
      </section>`).join("");
