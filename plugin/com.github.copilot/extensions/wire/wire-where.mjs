// Where WIRE runs, in the same words in the WIRE panel and in the CLI's setup question.
export const WHERE = {
    question: "Where should WIRE run?",
    windows: { name: "Windows", tag: "Recommended", detail: "Reads your Copilot app and CLI history." },
    // The full name where WSL first appears; WSL after that.
    wsl: { name: "Windows Subsystem for Linux (WSL)", short: "WSL", detail: "For people who work mainly in the Copilot CLI inside WSL." },
    useWsl: "Use Windows Subsystem for Linux (WSL) instead",
    differenceLink: "What's the difference?",
    difference: "WIRE on Windows also reads a Copilot CLI in WSL while WSL is running, and starts whenever you open it. "
        + "WIRE in WSL stops when WSL shuts down, and setup adds Node.js to Windows so it can read your Copilot app history.",
    wslMissing: "WSL isn't installed on this computer.",
};

// The CLI's choices, each a full line, so a picker without descriptions still explains them.
export const cliChoices = ({ wslAvailable = true } = {}) => [
    `${WHERE.windows.name} (${WHERE.windows.tag.toLowerCase()}): ${WHERE.windows.detail}`,
    ...(wslAvailable ? [`${WHERE.wsl.name}: ${WHERE.wsl.detail}`] : []),
    "Not now",
];
export const choiceTarget = answer => answer?.startsWith(`${WHERE.windows.name} (`) ? "windows" : answer?.startsWith(`${WHERE.wsl.name}:`) ? "wsl" : null;
