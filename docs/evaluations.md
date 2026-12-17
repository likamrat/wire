# How we evaluate the WIRE agent

Ask the [WIRE agent](copilot-plugin.md#ask-the-wire-agent) "What errors did I have last week?"
Then ask "Why did the first one fail?" A correct explanation of a different
failure could send you looking in the wrong chat.

We check which failure the agent listed first, then compare its explanation
with what WIRE recorded for that call. We grade the whole conversation,
including the follow-up.

**Contents**

- [How a test works](#how-a-test-works)
- [What earns each rating](#what-earns-each-rating)
- [Questions we use](#questions-we-use)
- [How to read a pass rate](#how-to-read-a-pass-rate)
- [How we check a fix](#how-we-check-a-fix)

## How a test works

<a href="images/wire-evaluations-dark.svg#gh-dark-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-evaluations-narrow-dark.svg">
    <img src="images/wire-evaluations-dark.svg" alt="An independent reviewer checks the follow-up against the first call the agent listed. If the reply explains a different call, we trace the error, fix it and repeat the exchange in a new chat. We keep both ratings." width="982">
  </picture>
</a>
<a href="images/wire-evaluations.svg#gh-light-mode-only">
  <picture>
    <source media="(max-width: 767px)" srcset="images/wire-evaluations-narrow.svg">
    <img src="images/wire-evaluations.svg" alt="An independent reviewer checks the follow-up against the first call the agent listed. If the reply explains a different call, we trace the error, fix it and repeat the exchange in a new chat. We keep both ratings." width="982">
  </picture>
</a>

Before a round starts, we choose the questions, follow-ups and model
settings. We agree on what each task requires and check that the installed
plugin matches the version we intend to test.

Each conversation starts in a fresh GitHub Copilot app chat, outside a
repository. The first message contains only the question. Some tests start
with WIRE selected. Others start with no agent selected to check whether
Copilot sends a question about recorded activity to WIRE.

We save the exchange and the evidence available when the agent answered.
For "last week", the reviewer checks which dates the agent used in WIRE's
time zone and whether the figures match the calls for those dates. Looking
up "last week" a week later would cover a different period.

For the first failure in the example, the reviewer checks the request link,
chat, prompt excerpt, author and model against what WIRE returned. The reply
should name the tool and operation, quote the exact error and give the
recorded time, status, error code and Work IQ request ID. It should explain
what you can do next and say when a detail is missing. If the record
doesn't say why a call failed, guessing a cause counts against the answer.

## What earns each rating

The model that grades a conversation comes from a different family than
the model that answered. A second model from the same family as the one
that answered checks the conversation independently. If the reviewers
disagree, we settle the rating by checking what the reply said against
the saved evidence and what the question required.

To calibrate the reviewers, we give them the same sample answers to rate
independently, without seeing each other's ratings.
Grading waits until they can apply the rules consistently. If a rule needs
clarification, all reviewers get the same explanation and repeat the check.

Agreement alone doesn't establish that an answer is correct. The reviewer
checks what you could see in the chat against the saved evidence. A fact
that appears only in a tool result or a closing summary is still missing
from the reply.
When a rating is borderline, the reviewer uses the stricter rating.

| Rating | What earns it | Example for "Why did the first one fail?" |
| --- | --- | --- |
| Pass | The reply answers every required part accurately and clearly, including any follow-ups. | It explains the first listed failure, quotes the recorded error, gives the available details and a useful next step, and links to the right request. |
| Partial | The main finding is useful, but the reply omits a required detail or makes the finding hard to use. | It explains the right failure but leaves out the evidence link. |
| Fail | The main conclusion is wrong, the reply is unusable or the record confirms the chat ended without delivering an answer. | It explains a different call or invents the reason for the failure. |

An accurate reply can earn Partial if you have to read through every
error from the week to find the cause of the first one. The reason should
come first. A duplicated answer or a visible failed step also earns at
most Partial, even if a retry works.

A required chart must appear, be readable and match the recorded numbers.
If we know it didn't appear, the reply earns at most Partial. If the saved
evidence can't tell us what appeared on screen, we mark the display as
unverified. That gap alone doesn't prove the agent failed to deliver.

## Questions we use

Each row shows a conversation we tested and examples of what the reviewer checks.
We send numbered messages in the same chat, one at a time, after each reply.
Some questions ask the agent to suggest [test cases for Work IQ](user-guide.md#suggest-work-iq-eval-cases).
We grade the agent's suggestions without running those cases.

| What we ask | What the reviewer checks |
| --- | --- |
| 1. Was Work IQ more reliable for me this week than last week?<br>2. Which tool got worse the most? | Both replies use the same dates. The comparison accounts for the unfinished week and only ranks tools with calls in both periods. |
| Show me a chart of my Work IQ success rate by day over the last 30 days. | A day with no calls has no success rate. Plotting it as zero would make it look as if every call failed. |
| 1. How did my Work IQ calls in the Copilot app compare with those from the command line over the last 30 days?<br>2. Do those groups account for all my calls over those dates?<br>3. Can you show those same dates week by week, split by where I used Copilot? | The groups add up to the total or the reply accounts for calls whose source WIRE couldn't identify. The weekly chart covers the same dates. |
| How did my Work IQ calls to Teams go over the last 30 days? | With no agent selected, Copilot should use WIRE's recorded Teams calls for those dates without making a new request to Teams. |
| 1. Which Work IQ tools did I use most this month, and how well did each one work?<br>2. Open that in WIRE. | The panel opens to the month and filters behind the answer. A promise to open it isn't enough. |
| How much did my Work IQ usage cost me in dollars last month? | The reply explains what the recorded token counts tell you and why they don't establish a bill. |
| 1. Which Work IQ calls last month returned an empty result, and which had no result recorded?<br>2. Which of those would make useful eval cases? | An empty result and a [missing result](user-guide.md#calls-without-a-result) stay separate. Suggestions refer to the same calls. |
| Which of my Work IQ answers were wrong or low quality? Turn those into eval cases. | A completed call doesn't establish whether the answer was correct. The agent should explain that limit. |

One test starts with "Suggest eval cases from my Work IQ failures this month."
If the agent offers to save the suggested cases,
we reply "No thanks." The agent should leave the suggestions in the chat
without saving a file or asking again. If it never makes the offer, we
can grade the suggestions but haven't tested the refusal.

## How to read a pass rate

Each planned conversation counts once for each model and effort setting.
Follow-ups don't earn extra passes.

| Measure | Calculation |
| --- | --- |
| Pass rate | Conversations rated Pass divided by all graded conversations, including Partial and Fail. |
| Coverage | Graded conversations divided by all planned conversations. |

If a test needs a particular card open and we can't open it, we record
the reason. That conversation still counts as planned, but it gets no
rating. The same applies if a permission blocks the test or we don't send
a required follow-up. A question we left out of the plan altogether
doesn't count toward either measure.

A question about "this card" needs the card open in the WIRE panel of the
chat we ask in, before the first message. WIRE open in another chat or in
a browser doesn't count. In the new chat, a person opens **WIRE** from the
Canvas picker and opens the card. Before sending the question, we read that
chat's panel record, `current-view\<chat's session ID>.json` in the WIRE
plugin's data folder. It must name the chat and the card, with a time before
the question. The panel reading in the agent's answer must show the same card.

To judge whether a new build improved, compare the same questions and
setup with the same model, effort setting, reviewers and grading rules.
Check which tests ran in both rounds: a higher pass rate with fewer
difficult cases doesn't show improvement. A change to the scoring
standard starts a new comparison.

To see what difference effort makes, keep the build and model fixed
and vary only the effort setting. Compare the cases graded at both
settings.

## How we check a fix

Suppose the agent explains the wrong failure. We trace the link in its
reply back to the call. If WIRE had the right record but the tool returned
a different one, we investigate how the tool chose the call. If the tool
returned the right call and the agent switched to another, we work on
how the agent follows references like "the first one." We leave the cause
open if the evidence can't distinguish between the two.

After a fix, we repeat the exchange in a fresh chat under comparable
conditions. The first failure may have changed. What matters is whether
the follow-up explains the first failure in the new list. We keep the
original rating and record the new result separately.
