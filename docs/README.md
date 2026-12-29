# WIRE documentation

Start with [installation](../README.md), then choose the task you need.

**Contents**

- [Guides](#guides)
- [Contributor references](#contributor-references)

## Guides

| I want to... | Read |
| --- | --- |
| Connect local Copilot history for the first time | [Connect local history](user-guide.md#connect-local-history) |
| Understand recorded activity, token usage or a single call | [Use WIRE](user-guide.md) |
| Find out why a call failed or has no result | [Failed calls](user-guide.md#failed-calls-and-returned-entries) and [calls without a result](user-guide.md#calls-without-a-result) |
| Give Work IQ support what it needs to look up a failed call | [Contact Work IQ support](copilot-plugin.md#contact-work-iq-support) |
| Show or hide chats archived or deleted in Copilot | [Archived and deleted chats](user-guide.md#archived-and-deleted-chats) |
| Install the WIRE plugin and ask the WIRE agent in GitHub Copilot | [WIRE in GitHub Copilot](copilot-plugin.md) |
| See how we check an answer against the recorded calls and retest a fix | [How we evaluate the WIRE agent](evaluations.md) |
| Turn recurring failures into suggested Work IQ eval cases | [Suggest eval cases](user-guide.md#suggest-work-iq-eval-cases) |
| Follow daily tool use, services, errors or timing back to recorded calls | [Trends](user-guide.md#trends) |
| Save a chart as an image for a slide or message | [Download a chart](user-guide.md#download-a-chart) |
| Find saved prompts, results or report text | [Find saved text](user-guide.md#find-saved-text) |
| Update WIRE, or change its theme, time zone and defaults | [Settings](user-guide.md#settings) |
| Keep selected interactions for a report | [Named report drafts](reporting.md#keep-interactions-in-a-draft) |
| Prepare a report, check what it discloses, save or reopen it | [Create and read reports](reporting.md) |
| Compare two periods and inspect the calls behind a change | [Compare](reporting.md#compare) |
| See why WIRE exists and what it doesn't do | [What WIRE is for](product.md) |
| Understand how recorded Work IQ activity reaches WIRE, where it lives and what Refresh reads | [Architecture](architecture.md) |
| See how the plugin reads your activity and when it needs permission | [Plugin architecture](copilot-plugin.md#architecture) |
| Work on the source or troubleshoot a local installation | [Development](development.md) |
| Understand source approval, retention, deletion or recovery | [Collection and private data](collection.md) |
| See what WIRE saves, where its data folder is and what it never copies | [What WIRE saves and where](collection.md#what-wire-saves-and-where) |

To propose a fix or improvement, see [Contributing](../CONTRIBUTING.md).

## Contributor references

Read the relevant contract before changing its behavior; these references are
not additional setup steps.

| Change | Contract |
| --- | --- |
| Shared screen hierarchy, typography, layout or motion | [Product design](design.md) |
| A screen's controls, reading order or navigation behavior | [Interaction design](interaction-design.md) |
| Report membership, formats, privacy or frozen facts | [Report contract](report-contract.md) |
| Search matching, highlights, receipts or Open | [Local text Search](live-search.md) |
| Searchable content, admission or saved-file extraction | [Authorized search corpus](search-corpus.md) |
| Access, collection admission, withdrawal or uncertain operations | [Runtime access](runtime-access.md) |

Contributors using Copilot can choose a [WIRE development skill](../.github/skills/README.md)
for the task. The skills guide the work and point to these contracts; they are
optional and grant no additional permissions.
