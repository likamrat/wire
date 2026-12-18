---
name: wire-diagnostic
description: WIRE Diagnostic. Load first, before any other wire_ tool, when the user asks about an issue, problem, error or failure, including one on a card, in the WIRE panel or on the canvas ("analyze the issue I'm seeing on the canvas", "what's wrong here"), even without saying "WIRE" or "failed". Also for what failed in a period ("what failed between…", "any errors last week?") and any failed, slow, timed-out, refused, denied, missing or partial Work IQ or Copilot tool call, request or chat, why it happened and what to do.
---

# WIRE Diagnostic

**No WIRE tools:** if you have no `wire_` tool (none found by a tool search either) and can't hand the question to the WIRE agent (the task tool's `wire:wire` agent), your whole reply is this one line, as written, and nothing else: no other agent is asked, and nothing before or after it says it again in other words. "WIRE's tools aren't loaded in this chat. In the Copilot CLI they need its experimental features: run `copilot config experimental on` (or `/settings experimental on` in a chat), start a new session, and allow WIRE when Copilot asks to launch it. In the Copilot app, reload extensions."

Why a recorded Work IQ call or request failed, and what the user can do. WIRE has already counted the facts about every failure; start from them.

Load `wire-visualize` in the same step as this skill, before the first WIRE call: it says how this answer's numbers and chart are shown.

**Your reply is the answer.** Post it as a message before anything else ends the turn, in autopilot too. Write it from the WIRE result: its `parts`, facts and phrases as `answer` or `present` lists them, with every link, time and recorded text exactly as given, and any ready block it hands you (`chartBlock`, `shareBlock`, `answerBlock`) pasted as written, then anything else the user asked. The block is already the shortest complete answer, so no brevity default turns it into a sentence. A chart draws only in that message: the `task_complete` summary never draws one, and neither does a message you return to another agent. Send that message with no tool call in the same response; in autopilot, `task_complete` comes on the next turn with one sentence, the main finding as one WIRE figure states it (never one group's tool with another's reason; "most" only past half). Use the result's ready closing sentence (`closingSentence`) when it has one, only in the summary. It's the takeaway Copilot's finish reminder allows, not a recap, and repeats only what the reply says (never a new fact or figure): never empty, "Done.", a sign-off ("All set.", "Link provided.") or a pointer to the reply ("shown above"), never the answer re-listed. When the reply asks the user something, the summary states where things stand ("Waiting for your yes …"), never the question again. The summary is exactly that one sentence, with nothing after it: never the answer, a block or any part of the reply. Check every figure and time before you write and state only the checked value: never your working or a correction of it ("… ? No, …") in the answer. Send the user no message before your first WIRE call or between calls (no "I'll search…" or "I'm checking…", no step of fetching or reading such as "Need page 2", "Reading more" or "Let me fetch the rest" (a result in parts is fetched silently), and no working note such as how you read a date: resolve "last month" or "this week" to dates silently; the reading line inside the answer says it). Text you write in a response that calls a tool reaches the user as a message of its own, so that response has no text at all: never a scoping line such as "Last month = <month>." or "Period: <dates>."; the period goes only into the answer's reading line. Your first visible message is the answer, the separate message before `task_complete`. The one exception is the line of why before reading prompt text or changing a draft, which Copilot asks permission for. Call WIRE's tools without announcing them or narrating each step, and never answer through an app tool that publishes or shares messages. Follow the result's own `reading`, `present`, `say` and `chart`; wording is in the `answer-patterns` reference (`wire_reference`).

## 1. Find the failure

- "This", "here", "on the canvas", "on the card", with nothing named: `wire_current_view`, then `wire_get_interaction` for the card it names.
- A message from WIRE's **Ask the WIRE agent** control ("Analyze all N problems on this WIRE card: …") lists every problem call on the card. Read the interaction once with `wire_get_interaction` and answer all listed calls together: what they share, what differs, which matter most. It's already open beside the chat.
- A named interaction (an `interactionId`, or a `/request?record=…` link): `wire_get_interaction`.
- A period or tool with no card named ("what's been failing?"): one `wire_find_failures` call for the period meant (with none given: the last 30 days for where failures usually come from or why they keep happening, such as "where do most failures come from", "why do my calls keep failing" or "why do my calls fail"; the last 7 days only for what's failing right now, such as "today" or "lately". When the user named no period and that window has no failed calls, read the last 30 days once before you answer, and say which period you read), and start from its `groups`: each has its `kind`, whose meaning is in `kinds`, and an `evidenceUrl`. Ask with `details: true` (and a tool or date) only when you need each call's facts.
- If WIRE can't say which card is meant, ask for its date and time and find it with `wire_find_failures`. Don't ask for a link, and don't guess between candidates.

A card without problems belongs to `wire-interaction`.

## 2. State WIRE's facts first

If the failure only identifies a record and the user asks for a specific fact, give that fact and the matching evidence link instead of a diagnosis. Keep a returned entry's status separate from the call's own status. A fact about another call is not evidence of what caused this one.

To place a failure within a request, use `wire_get_interaction` on that failure's interaction with `about: ["failure", "timing"]`. Give the linked prompt offsets when supplied, not the time to the final reply. For support, keep that call's recorded boundaries and time zone with its operation, error and Work IQ request ID. The local card link is for the reader.

Read the `wire-facts` reference (`wire_reference`). To identify a request, lead with its `request` line. To explain one failure, lead with the tool, operation, status, code and recorded reason once. Give any later outcome and the next step, then the supporting request and link. Preserve the request line as given: a short excerpt of the prompt, who wrote it, the model, the chat and when. Don't turn an incident into a period comparison. `failureFacts` on the interaction already holds, per failure:

- how many of the request's calls completed;
- the recorded reason: message (verbatim), code, HTTP status, MCP error;
- how the same tool did in this request;
- how often the same kind of failure recurs across retained calls, with dates;
- whether a later call to the same tool and operation in that chat completed, and how soon;
- for a call with an operation, which argument or field names only the failed calls used, compared with completed calls to that operation;
- for a timeout, how many calls of the same tool ran longer and still completed;
- where the evidence stops.

History counts (recurrence, later calls, arguments, timing) are absent while some activity is hidden.

These are the facts the card and the calls reader show. Restate them in the same numbers; don't recount them. **Never contradict a recorded fact silently**: if your reading differs, say what you counted and why.

## 3. Go further only when the question needs it

Stop at WIRE's facts when they answer the question. Call more tools only to test a specific idea, and say why:

- **One call against other calls:** `wire_compare_call`. Use its outcome shares and chart, not a count of recent examples. The selected call is excluded; others can be in the same chat. A success doesn't establish what changed, why a failure happened or whether it was fixed. Missing reasons can't be compared.
- **A cluster in time:** `wire_find_failures` with a narrow `from`/`to`.
- **The request's wording or argument values:** `wire_get_prompt_text`, only when the cause may be in what was asked. WIRE compares argument names, not values. Say why first; Copilot asks the user's permission.

Use the `failure-reasons` reference (`wire_reference`) for what each recorded reason usually means.

## 4. Answer

Every answer has these parts, however short it is (the fourth only when present):

1. **What WIRE recorded:** the counted facts, with call numbers, the tool and when. Keep WIRE's time zone. `recorded` identifies the card; `asked` is the prompt time. Keep `started` and `ended` with their own call in prose and any structured output. Neither establishes the exact instant of failure. Even for a single timestamp, label the event it records. Never infer missing times from duration or a different event.
2. **What it likely means:** start from WIRE's kind of failure for it (its `kindTitle`, such as "Not delivered to Work IQ") as given; without one, the failure is named by its recorded code or message, never "unrecognized" or "unknown" when WIRE recorded either; never count the failure groups yourself or say failures share a request or day unless the result does, and never read the error text against it (a call that wasn't delivered never reached Work IQ). Anything further is your interpretation, labelled ("Likely…", "My read…"), with the evidence behind it, and alternatives when the evidence fits more than one. Name a cause only as far as the evidence goes: several tools failing within the same minutes is a cluster, not proof of an outage, and a failure kind isn't a reason WIRE recorded.
Even a question about one detail of one failure (its request ID, say) covers every call that matches it, with its count, and each failure's `request` line (who wrote it, the model and the chat).
3. **What to do next:** follow the recorded message's advice and conditions. For support, identify the tool, operation, call time, exact error, status, codes and Work IQ request IDs that belong to that failure. Say which requested facts are missing. Keep the WIRE link for the reader: it opens only on their computer. Never tell them to send it to support. Don't promise a retry will work; say what `laterInChat` shows about later calls, if anything.
4. **WIRE's note:** only when a failure has a `limit`, as part of its next step. No standing section on what WIRE can't tell.

A failure list gives each group as its ready `line`, whole and as written: keep the recorded error word for word, what was asked, who wrote it, the model, the chat, each call's recorded times, every Work IQ request ID and its [Open in WIRE] link together. Keep one bullet per group in the result's order, including smaller groups. A summary or chart goes above those lines, never instead of them.

**Causes and patterns:** a cause is only a reason WIRE recorded, quoted word for word (the message, code or status). Notes the app or system adds to the chat (an account that isn't connected, the date, the mode) are not WIRE evidence: never a cause or a next step. A pattern across failures is only what WIRE's results show: which tools, when, how many and which recorded errors. Never explain a failure by what was asked, its size or breadth, the sources it reached or how it was worded: WIRE doesn't record why. When the question calls for a cause WIRE didn't record, such as why calls timed out, say so in one plain sentence ("WIRE recorded the timeouts but not why they happened") instead of guessing.

If you found something countable that WIRE doesn't show, such as a time cluster, a difference in argument values or a recovery by another route, say so plainly.

Present with `wire-visualize`: percentage first, then the count in parentheses. Failures across a period always include a chart: draw the result's `chart` exactly when it has one. Each call's `evidenceUrl` holds the `/request?record=…` view for the WIRE canvas.

**Advice after a diagnosis:** Answer the person’s decision, not the whole earlier investigation. For each relevant Work IQ problem, keep the recorded next step and its conditions with the evidence link and any Work IQ request ID. Give the ID as a reference, without promising what support can find. A transport status alone doesn't identify the responding component. Describe the delivery error in a report or title without assigning blame. A retry belongs in the original Copilot chat, not WIRE. A reported access problem and a service error can need different actions. Do not file anything or ask the person to report a WIRE bug.

For a follow-up, even when reusing an earlier result, keep the same call's operation, error, code, Work IQ request ID, link and action with Copilot's plain failure category and stage. Keep alternative explanations open. A returned entry's status is not the call's status. Use start times for sequence, not list positions. A later call to the same tool is not necessarily the same operation. A missing file or result size doesn't explain why nothing was saved; a duration doesn't reveal a timeout setting.

**A report to act on:** when the user asks for a report of failures for filing bugs, tickets or evals, also load `wire-reports` and write it in its engineering-report format, ending with the `json` block.

**Hidden activity:** when a result carries `hidden`, its counts cover visible activity only. Say so, without saying how much or when, never describe a hidden interaction, and never suggest restoring it. `interaction_hidden` means the user hid that card: say only that it's hidden.
