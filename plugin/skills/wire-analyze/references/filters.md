# WIRE filter vocabulary

All filters combine with AND; values inside one filter combine with OR.

| User says | Filter | Values |
|---|---|---|
| Copilot vs Microsoft 365 Copilot Chat vs Cowork | `sources` | `github-copilot`, `microsoft-365-chat`, `microsoft-365-cowork` |
| app, desktop, CLI, terminal, Windows, WSL | `origins` | `app`, `cli-windows`, `cli-wsl` (GitHub Copilot only) |
| archived or deleted chats | `chatStates` | `active`, `archived`, `deleted` |
| a Work IQ tool | `tools` | for example `workiq-fetch`, `workiq-retrieve`, `workiq-ask`, `workiq-get_schema`, `workiq-search_paths` |
| Mail, Calendar, Files, Teams… | `workloads` | Mail, Calendar, Files, Teams, People, Tasks, Notes, Directory, Search, Discovery, Multiple workloads, Platform metadata, Unknown |
| an API path | `endpoints` | the path as WIRE shows it, for example `/me/messages` |
| failed, succeeded, no result | `outcomes` | `success`, `failure`, `unknown`, `partial`, `other`, `transport` |
| my prompts vs agent prompts | `promptAuthors` | `user`, `agent` |
| a project or chat | `projectIds`, `sourceSessionIds` | IDs from earlier results; `null` = no project |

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
