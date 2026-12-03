const topics = [
    ["reports", "Prepare a report", `<p>A preview lets you check the included activity and text before you save any files.</p>
        <ol><li>In <strong>Reports</strong>, choose a report under <strong>New report</strong>, such as <strong>Errors &amp; failures</strong>. Its preview opens with your default dates, formats and text choice. Set the default dates and formats in <strong>Settings → Reports</strong>. To choose them for one report, select <strong>Custom report</strong>, then <strong>Prepare preview</strong>.</li>
        <li>In the preview, you can still change the dates, included activity, text and formats. <strong>Mask detected details</strong> is the default. You can also keep chat details or leave out prompts and replies.</li>
        <li>Read the finding and its examples, then select <strong>Save report</strong>. If you kept chat details, Save asks you to confirm.</li></ol>
        <h3>Report on chosen interactions</h3><p>In Analyze, choose <strong>Add to report</strong> on a card and pick or create a named draft. In <strong>Reports</strong>, choose that draft under <strong>Drafts</strong>, then select <strong>Prepare preview</strong>.</p>
        <h3>Where does it go?</h3><p>Save writes the files on this device. Open <strong>Reports → Saved library</strong> to find them again.</p>`],
    ["history", "Find missing activity", `<ol><li>In <strong>Analyze → Filters</strong>, choose <strong>All dates</strong> and clear other restrictions. This shows more saved activity without reading more history.</li>
        <li>Scroll across the time chart for more days. On long timelines, choose <strong>First dates</strong> to reach the earliest days.</li>
        <li>If you hid a card, open <strong>Hidden cards</strong> above the interaction list and choose <strong>Restore</strong> beside it.</li>
        <li>If the interaction is still missing, open <strong>Settings → Sources</strong>. Check the approved source and <strong>History to include</strong> under <strong>Schedule</strong>. <strong>Collection status</strong> shows which history is pending, blocked, missing or only partly checked.</li></ol>
        <h3>Missing text in Search</h3><p>Search looks in saved activity and reports. It can’t find reply text that wasn’t retained.</p>`],
    ["counts", "Understand activity counts", `<p>One interaction can include several calls. Not every saved call identifies the prompt that started it.</p>
        <h3>Example</h3><p>If the records link three matching calls to the same originating prompt, Analyze counts <strong>1 interaction</strong> and <strong>3 matching tool calls</strong>. The totals include matches across all pages.</p>
        <h3>Token usage</h3><p>The card shows what the prompt brought into the conversation and everything Copilot wrote, for example <strong>Input 3,600 · Output 950</strong>. Select it for the details, and see <a href="/help?topic=tokens" data-help-topic="tokens">How to read token numbers</a>. The Analyze total counts each matching interaction once, even if it used several tools. Interactions without a recorded token count stay out of the total.</p>
        <p><strong>Response in progress</strong> means WIRE saw Copilot writing the response when it last checked. WIRE checks the token count after the response ends. Finished tool calls don't end the response.</p>
        <p><strong>No count yet</strong> means a later check found nothing new for the response, and WIRE hasn't seen it end. It doesn't mean Copilot is still running or that a count will appear.</p>
        <p><strong>No verified token count for this prompt</strong> means WIRE has no verified count, and some counts stay that way. When the card says <strong>See why and what to check</strong>, select it, then <strong>Check this chat log</strong>. Checking saves nothing. Choose <strong>Save count</strong> to add the total.</p>
        <h3>Prompt size</h3><p>WIRE counts the characters and UTF-8 bytes in the original message, including spaces and Markdown. For example, “東京” is 2 characters (6 bytes). Attachments, instructions added by the host and tool results aren't part of the message.</p>
        <p><strong>At least</strong> means only part of the text was retained. <strong>Not measured</strong> means the original wasn't available. <strong>No new message</strong> means work continued without one. A recorded empty message counts as zero.</p>
        <p>Choose <strong>Largest prompt</strong> in <strong>Sort</strong> above the interaction list to see the largest measured prompts first.</p>
        <p>Reports show the original prompt length, even when you leave out the words or edit the report copy.</p>
        <h3>Reading a particular chart</h3><p>Use <strong>Guide</strong> in Analyze or Trends for the measure, its scope and a worked example.</p>`],
    ["tokens", "How to read token numbers", `<p>Copilot calls the model several times to answer one prompt. It plans, calls a tool, reads the result and finally writes the answer. Copilot records tokens for each call, and WIRE adds them up for the prompt.</p>
        <h3>Input</h3><p>What this prompt brought into the conversation, counted once: your message and what Copilot attached to it, the Work IQ and other tool results, and anything else that came in while Copilot worked. Every call sends the whole conversation again, so WIRE counts how much each call grew from the call before it. The details list the parts as <strong>Your message and what Copilot attached to it</strong>, one line per Work IQ tool such as <strong>workiq-fetch results</strong>, and <strong>Other tools and context</strong>.</p>
        <h3>Not counted</h3><p>The conversation each call re-reads, Copilot's setup and earlier conversation sent again when it couldn't reuse its cache, and Copilot's own replies read by its next call (they're in Output). When Copilot condenses a long conversation, the input shrinks and nothing is added. The details name each of these with its amount.</p>
        <h3>Output</h3><p>Everything Copilot wrote, including sub-agents: its working steps and the <strong>final answer</strong>. WIRE shows the final answer separately only when it can tell which call wrote it.</p>
        <h3>Example</h3><p>You ask a chat that already holds 20,000 tokens to list the open questions from a meeting. Call 1 sends those 20,000 plus your message and what Copilot attaches, 600 tokens, and asks Work IQ for the notes (150 out). Call 2 sends everything again plus its request and the 3,000-token result, and plans (200 out). Call 3 adds the plan and writes the answer (600 out).</p>
        <p>The card shows <strong>Input 3,600 · Output 950</strong>: 600 for your message and 3,000 for the Work IQ result. The request and the plan are already in Output. The final answer is 600 of the 950 output tokens.</p>
        <h3>Input unavailable</h3><p>WIRE needs the call before your prompt to tell your prompt's part from what came before. It shows <strong>unavailable</strong> when that call isn't recorded and the first call sent Copilot's setup and the conversation again, for example the first prompt in a chat, or when Copilot condensed the conversation just before the prompt. The details say which, with the amounts.</p>`],
    ["results", "Read tool results", `<p>A completed call means the tool reported success. It does not establish that the whole task finished or that the answer was correct.</p>
        <h3>If a call failed</h3><p>Open the interaction and expand the affected call to read the recorded reason, if available.</p>
        <h3>If a call has no result</h3><p><strong>No result recorded</strong> means WIRE saved the call but not its result. It doesn't mean the call failed. The card says what happened, for example that the request was stopped in the chat, and whether WIRE can look for the result again. To list these calls, choose <strong>No result recorded</strong> under <strong>Outcome</strong> in Analyze <strong>Filters</strong>.</p>
        <h3>Which app did Copilot use?</h3><p>Look for <strong>Target</strong> on the call. A prompt can mention Calendar without Copilot using it. <strong>Asked Copilot</strong> tells you there was a request. It doesn’t tell you which apps Copilot used.</p>
        <h3>Who sent the prompt?</h3><p>A <strong>Human prompt</strong> came from a person. An <strong>Agent prompt</strong> came from an agent. Every prompt is one or the other. If WIRE can't read who sent a prompt, the card says so as a WIRE problem, not a third kind of sender, and WIRE counts it as a defect to fix.</p>`],
    ["updates", "When an update stops", `<p>WIRE doesn’t restart while something is unfinished. Save or cancel any open edit, and check the result of a pending save or deletion where you started it. Then choose <strong>Settings → General → Update and restart</strong> again. If WIRE couldn’t confirm whether anything was unfinished, it also stops; that alone doesn’t mean you left an edit open.</p>
        <p>If you see <strong>Restart not confirmed</strong>, choose <strong>Check restart status</strong> instead of starting the update again.</p>`],
];

export const wireHelpMarkup = `<section id="wireHelpView" class="wire-help" aria-labelledby="pageTitle" hidden>
  <div class="wire-help-layout"><nav class="wire-help-topics" aria-label="Help topics"><h2>Help topics</h2>
    ${topics.map(([id, title]) => `<a href="/help?topic=${id}" data-help-topic="${id}">${title}</a>`).join("")}</nav>
    <div class="wire-help-reading">${topics.map(([id, title, content]) => `<article data-help-article="${id}" aria-labelledby="help-${id}" hidden><h2 id="help-${id}" tabindex="-1">${title}</h2>${content}</article>`).join("")}</div></div></section>`;

export const wireHelpStyles = `
.wire-help{max-width:64rem;padding:var(--space-xl);background:var(--paper);border-radius:var(--radius)}
.wire-help-layout{display:grid;grid-template-columns:minmax(11rem,15rem) minmax(0,1fr);gap:var(--space-2xl)}
.wire-help-topics{display:flex;flex-direction:column;align-self:start;gap:var(--space-xs);padding-inline-end:var(--space-lg);border-inline-end:1px solid var(--surface-divider)}
.wire-help-topics h2{margin:0;padding:0 10px var(--space-sm);font-size:var(--type-reading)}
.wire-help-topics a{display:flex;align-items:center;min-height:44px;padding:8px 10px;border-radius:8px;color:var(--muted);font-size:var(--type-control);line-height:var(--leading-control);text-decoration:none;transition:var(--control-paint-transition)}
.wire-help-topics a[aria-current=page]{background:var(--control-sheen),var(--accent-soft);box-shadow:var(--control-sheen-edge);color:var(--ink);font-weight:var(--weight-medium)}
.wire-help-topics a:hover{background:var(--hover);color:var(--ink);text-decoration:none}.wire-help-topics a:active{background:var(--pill-pressed)}
.wire-help-topics a:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
.wire-help-reading{min-width:0;max-width:64ch;font-size:var(--type-reading);line-height:var(--leading-reading)}
.wire-help-reading h2{font-size:var(--type-section);margin:0}.wire-help-reading h3{font-size:var(--type-reading);margin:var(--space-lg) 0 0}
.wire-help-reading p{margin:var(--space-sm) 0 0}.wire-help-reading ol{padding-inline-start:1.5em;margin:var(--space-lg) 0 0}.wire-help-reading li+li{margin-top:var(--space-sm)}
.wire-help[hidden]{display:none}
@media(max-width:52rem){.wire-help{padding:var(--space-lg)}.wire-help-layout{grid-template-columns:minmax(0,1fr);gap:var(--space-lg)}.wire-help-topics{border-inline-end:0;border-block-end:1px solid var(--surface-divider);padding:0 0 var(--space-md)}}
@media(forced-colors:active){.wire-help-topics a[aria-current=page]{outline:1px solid CanvasText}}`;
