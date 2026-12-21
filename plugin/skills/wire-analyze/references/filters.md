# WIRE filter vocabulary

All filters combine with AND; values inside one filter combine with OR.

| User says | Filter | Values |
|---|---|---|
| GitHub Copilot | `sources` | `github-copilot` |
| app, desktop, CLI, terminal, Windows, WSL | `origins` | `app`, `cli-windows`, `cli-wsl` (GitHub Copilot only) |
| archived or deleted chats | `chatStates` | `active`, `archived`, `deleted` |
| a Work IQ tool | `tools` | for example `workiq-fetch`, `workiq-retrieve`, `workiq-ask`, `workiq-get_schema`, `workiq-search_paths` |
| Mail, Calendar, Files, Teams… | `workloads` | Mail, Calendar, Files, Teams, People, Tasks, Notes, Directory, Search, Discovery, Multiple workloads, Platform metadata, Copilot (calls that asked Copilot), Unknown. Results name each with WIRE's `label` (and `description`, `nextStep`); filter by these IDs |
| an API path | `endpoints` | the path as WIRE shows it, for example `/me/messages` |
| how each model did, by response model | `groupBy: "model"` (not a filter) | WIRE's per-model counts; an older WIRE answers with a rejection |
| failed, succeeded, no result | `outcomes` | `success`, `failure`, `unknown`, `partial`, `other`, `transport` |
| my prompts vs agent prompts | `promptAuthors` | `user`, `agent` |
| a project or chat | `projectIds`, `sourceSessionIds` | Use WIRE's exact filter key, not Copilot's raw session ID; `null` = no project |

For a matched request's own chat and day, use its bookmark in `wire_get_interaction` with `about: ["ids", "requestContext"]`. Copy `requestContext.chatDay` (dates and filters) into `wire_query`. Calls count by start on that local day. If the scope is absent or null, stop rather than widening it.

## Grouping (`groupBy`)

`tool`, `endpoint` (operation path), `workload` (Microsoft 365 service), `service` (WIRE's service category).

## Layer (`layer`)

| Layer | Counts |
|---|---|
| `tool` (default) | Work IQ tool calls |
| `reported-api` | API paths Work IQ reported it requested |
| `http`, `recorded-http`, `direct-request` | Owned or recorded HTTP activity, if collected |
| `code-reference` | Code references |

Results on non-tool layers have different units. Name the unit from `countUnit`.
