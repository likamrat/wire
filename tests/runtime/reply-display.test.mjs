import assert from "node:assert/strict";
import test from "node:test";
import { displayTurns } from "../../scripts/check-reply-display.mjs";

const line = (type, data, extra = {}) => JSON.stringify({ type, data, ...extra });
const asked = content => line("user.message", { content });
const relayed = content => line("user.message", { content, transformedContent: `<current_datetime>x</current_datetime>\n<cross_session_message>\nfrom_session_id: s2\n</cross_session_message>\n\n${content}` });
const handed = line("tool.execution_start", { toolName: "task", arguments: { agent_type: "wire:wire" } });
const nested = text => line("assistant.message", { content: text }, { agentId: "a1" });
const reply = text => line("assistant.message", { content: text });
const answer = "Not delivered to Work IQ: 44.4% (4 of 9) of failures. 7.1% (9 of 126 Work IQ tool calls) failed.";
const verdicts = events => displayTurns(events.join("\n")).map(turn => [turn.verdict, turn.passes]);

test("a saved chat record shows which WIRE answers reached the chat as one ordinary reply", () => {
    assert.deepEqual(verdicts([asked("Why do my Work IQ calls keep failing?"), handed, nested(answer), reply(answer),
        line("session.task_complete", { summary: "7.1% failed." })]), [["once", true]], "the chat's own message is the reply; the nested copy isn't another");
    assert.deepEqual(verdicts([asked("Why?"), handed, nested(answer), line("session.task_complete", { summary: answer })]), [["nested", false]]);
    assert.deepEqual(verdicts([asked("Why?"), line("tool.execution_start", { toolName: "wire_find_failures" }), line("session.task_complete", { summary: answer })]), [["summary", false]]);
    assert.deepEqual(verdicts([asked("Why?"), handed, reply(answer), relayed("Should I file a bug about this?"),
        line("tool.execution_start", { toolName: "send_session_message", arguments: { session_id: "s2" } })]), [["once", true], ["side", false]],
        "a follow-up answered only to the session that sent it never reached this chat");
    assert.deepEqual(verdicts([asked("Why?"), handed, reply(answer), reply(`**${answer}**`)]), [["repeated", false]]);
    // The stop hook's follow-up continues the same question, whichever wording its block gave.
    const reason = "Post the full WIRE answer once as an ordinary message in this chat.";
    assert.deepEqual(verdicts([asked("Why?"), handed, nested(answer), line("hook.end", { hookType: "agentStop", output: { decision: "block", reason } }),
        asked(reason), reply(answer)]), [["once", true]]);
    assert.deepEqual(verdicts([asked("What's git rebase?"), line("session.task_complete", { summary: "Explained." })]), [["summary", true]], "a chat WIRE took no part in isn't judged");
    // A reply that leaves out the ready text a WIRE result handed over (the prompts to try) shows only part of the answer.
    const promptsBlock = "**Try asking:**\n- \"How did my workiq-fetch calls go?\"\n- \"Why did my workiq-ask calls fail?\"";
    const prompts = [asked("What can you do?"), line("tool.execution_start", { toolName: "wire_suggest_prompts", toolCallId: "c1" }),
        line("tool.execution_complete", { toolCallId: "c1", result: { content: `${JSON.stringify({ promptsBlock })}\n\nSend the user nothing until you have the whole answer.` } })];
    assert.deepEqual(verdicts([...prompts, reply("I answer questions about your Work IQ activity.")]), [["incomplete", false]]);
    assert.deepEqual(verdicts([...prompts, reply(`I answer questions about your Work IQ activity.\n\n${promptsBlock}`)]), [["once", true]]);
    // Who answered: the WIRE agent handed the question (or a follow-up to it), the chat's own model with WIRE's tools, or the WIRE
    // agent picked for the chat; and for a direct answer, whether WIRE's answer rules reached it before the reply.
    const paths = events => displayTurns(events.join("\n")).map(turn => [turn.path, turn.guided]);
    const rules = "About answers from WIRE's tools in this chat: send no message before the answer.";
    const toolStep = (id, name, args = {}) => line("tool.execution_start", { toolName: name, toolCallId: id, arguments: args });
    assert.deepEqual(paths([asked("Why?"), toolStep("t1", "task", { agent_type: "wire:wire", name: "wire" }), reply(answer),
        asked("And then?"), toolStep("t2", "write_agent", { agent_id: "wire" }), reply("Not yet.")]), [["handoff", false], ["handoff", false]]);
    assert.deepEqual(paths([asked("Why?"), toolStep("t1", "wire_find_failures"), line("hook.end", { hookType: "postToolUse", output: { additionalContext: rules } }), reply(answer)]), [["direct", true]]);
    assert.deepEqual(paths([asked("Why?"), toolStep("t1", "wire_find_failures"), reply(answer), line("hook.end", { hookType: "userPromptSubmitted", output: { additionalContext: rules } }),
        line("user.message", { content: "", isAutopilotContinuation: true })]), [["direct", false]], "rules that arrive only after the reply don't count");
    assert.deepEqual(paths([line("subagent.selected", { agentName: "wire:wire" }), asked("Why?"), toolStep("t1", "wire_find_failures"), reply(answer)]), [["selected", false]]);
});
