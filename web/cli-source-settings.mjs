import { uxIcons } from "./ux-icons.mjs";

// GitHub Copilot CLI sources sit beside the app as peers of the same Sources list. Each one is approved,
// paused and removed on its own; every one of those changes goes through the same confirmation.
const CLI = [
    { origin: "cli-windows", key: "cliWindows", name: "GitHub Copilot CLI (Windows)" },
    { origin: "cli-wsl", key: "cliWsl", name: "GitHub Copilot CLI (WSL)" },
];

// The Work IQ plugin a source's Copilot home names, as WIRE's collection checks recorded it; one panel per source.
export const workIqSourceMarkup = prefix => `<div id="${prefix}WorkIq" class="source-records source-workiq" hidden>
            <div class="source-records-heading"><div class="source-records-title"><h4>Work IQ plugin</h4><span id="${prefix}WorkIqSince" class="source-records-state"></span></div></div>
            <dl id="${prefix}WorkIqFacts" class="source-records-facts"></dl>
          </div>`;

function block({ key, origin, name }) {
    return `<section id="${key}Source" class="settings-group source-block" aria-labelledby="${key}SourceName" data-cli-source="${origin}">
        <div class="source-block-heading">
          <h3 class="source-block-title"><button id="${key}SourceToggle" type="button" class="source-toggle" aria-expanded="false" aria-controls="${key}SourceBody">
            <span class="source-toggle-chevron">${uxIcons.chevron}</span><span class="source-toggle-name">${uxIcons["source-github"]}<span id="${key}SourceName">${name}</span></span></button></h3>
          <p id="${key}SourceSummary" class="source-block-summary"></p>
        </div>
        <div id="${key}SourceBody" class="source-block-body" hidden>
        <div class="source-editor">
          <p id="${key}SourceMissing" class="settings-help" hidden>WIRE didn't find the Copilot CLI here. If it's installed somewhere else, choose its chat history folder.</p>
          <div class="settings-preferences source-path-fields">
            <div class="settings-field"><label for="${key}Sessions">Chat history folder</label><div class="source-path-choice">
              <input id="${key}Sessions" type="text" autocomplete="off" spellcheck="false">
              <button type="button" id="${key}SessionsBrowse" aria-label="Browse for chat history folder">Browse</button></div></div>
          </div>
          <p class="settings-help">Prompts are saved on this device. Turn on replies in Privacy &amp; saved data.</p>
          ${workIqSourceMarkup(key)}
          <div class="source-records">
            <div class="source-records-heading"><div class="source-records-title"><h4>Token records</h4><span class="source-records-state">From chat history</span></div></div>
            <dl class="source-records-facts"><dt>Reads</dt><dd>The token counts the CLI writes into each chat. Chats from older CLI versions have none, and show tokens as unavailable.</dd></dl>
            <a id="${key}Tokens" class="button-link quiet source-records-link" href="/?origins=${origin}" data-settings-link hidden>View token counts in Analyze ${uxIcons.forward}</a>
          </div>
          <div id="${key}ChatStates" class="source-records settings-chat-states" hidden>
            <div class="settings-task-row"><div class="settings-row-copy"><h4><label for="${key}DeletedChats">Include deleted chats</label></h4>
              <p id="${key}DeletedChatsHelp" class="settings-help">Marked Deleted chat, kept but hidden when off. The CLI has no archive.</p></div>
              <label class="settings-switch"><input id="${key}DeletedChats" type="checkbox" role="switch" aria-describedby="${key}DeletedChatsHelp"><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span></label></div>
          </div>
          <div class="settings-actions source-actions"><button id="${key}Approve" type="button" class="primary">Approve source</button><button id="${key}Cancel" type="button" class="quiet" hidden>Cancel changes</button><button id="${key}Remove" type="button" class="quiet source-remove" hidden>Remove source</button></div>
        </div>
        </div>
      </section>`;
}

export const cliSourceMarkup = CLI.map(block).join("") + `
      <dialog id="sourceChangeDialog" class="deletion-dialog decision-frame source-change-dialog" aria-labelledby="sourceChangeTitle" aria-describedby="sourceChangeBody">
        <div class="delete-heading"><span id="sourceChangeIcon" class="delete-warning-icon" aria-hidden="true"></span><h2 id="sourceChangeTitle"></h2></div>
        <div class="decision-body"><p id="sourceChangeBody"></p><ul id="sourceChangeScope" class="source-impact"></ul></div>
        <div class="delete-actions"><button id="sourceChangeDecline" type="button"></button><button id="sourceChangeConfirm" type="button" data-decision-action="commit"></button></div>
      </dialog>`;
