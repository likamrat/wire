# WIRE trend measures

Definitions follow WIRE's own chart guide. Quote the unit with every number.

| Measure | WIRE label | Unit and meaning |
|---|---|---|
| `rhythm` | Tool calls | Matching Work IQ tool calls per day. |
| `problems` | Errors & failures | **Interactions** with a failed tool or an explicit application or API error, divided by all matching interactions. Unknown results aren't failures. Completion isn't answer correctness. |
| `tools` | Tool usage | Reach: interactions that used each tool (tools overlap). Call share: share of all matching calls. |
| `services` | Services | Share of matching calls per Microsoft 365 service. A call can involve several services. Discovery is preparation, not service execution. |
| `timing` | Call duration | Median and 95th percentile of tool start-to-completion time. Missing samples aren't zero. This isn't prompt-to-answer time. |
| `authors` | Prompt authors | Interactions by who sent the prompt (Human or Agent). The sender is who asked, not who ran the tool. |
| `prompt-size` | Prompt size | Daily median prompt size per author. Each prompt counts once, on its first matching call date. Only complete text counts. |
| `models` | Response models | Interactions per recorded model, including missing names. Models can overlap. |
| `usage` | Token usage | Tokens per interaction, counted once on its first matching call date. Days without a token count show no value. |

## Fields

- `measures.<id>.overall`: one entry per series with `count`, `eligible`, `percent`, and where relevant `calls` and `interactions`.
- `measures.<id>.daily`: `{ date, complete, values }`, where `values` has the same entries per day.
- `coverage`: history completeness. If `history` is `partial`, say that some chats couldn't be fully read and the numbers may undercount.
