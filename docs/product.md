# What WIRE is for

Synthetic tests are essential, but they have a blind spot: how people really
work with AI. Each person asks in their own words, about work that keeps
changing, then changes direction and follows up. Those choices shape the
Work IQ calls Copilot makes and can expose failures no one thought to test.

WIRE puts each request beside the calls GitHub Copilot recorded for it and how
they ended, without calling Work IQ. People explore them in WIRE or ask the
WIRE agent in Copilot.

Seeing how an answer was made can be enough. The larger purpose is to improve
Work IQ with evidence people choose to share:

- A [report](reporting.md) of what failed.
- [Request IDs](copilot-plugin.md#contact-work-iq-support) for Work IQ support.
- [Suggested test cases](user-guide.md#suggest-work-iq-eval-cases) that make a
  recurring failure repeatable, alongside synthetic ones.
  [Testing the WIRE agent](evaluations.md) is separate.

WIRE prepares these. [Saving a report](copilot-plugin.md#what-it-asks-first),
sharing and filing an issue stay with the person.

WIRE doesn't:

- Show every call, only [what Copilot recorded](architecture.md#evidence-boundaries)
  and WIRE may read.
- Rerun or retry Work IQ calls.
- Judge whether an answer was right, or give a cause the record doesn't show.
- [Keep the mail, files, chats or meetings](collection.md#what-wire-keeps) Work IQ returned.
- Copy activity to a cloud service when it collects. The agent's answers do
  become [part of your Copilot chat](collection.md#what-wire-saves-and-where).

## What a finished answer needs

Suppose someone asks why a call failed. They need to know which call it was,
the recorded error and time, what the record leaves out and what to do next.
They should be able to open the request it came from.

They judge what they see: the whole reply with its closing and links, or the
whole [screen](design.md). A wrong time in the reply is wrong even when WIRE has
the right one, and could send Work IQ support to the wrong call.

In our tests of the WIRE agent, an accurate answer with something missing earns
Partial. [One false or unsupported claim earns Fail](evaluations.md#what-earns-each-rating).
