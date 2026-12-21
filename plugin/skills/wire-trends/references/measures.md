# WIRE trend measures

Definitions follow WIRE's own chart guide. Quote the unit with every number.

| Measure | WIRE label | Unit and meaning |
|---|---|---|
| `rhythm` | Tool calls | Matching Work IQ tool calls per day. |
| `problems` | Errors & failures | **Interactions** with a failed tool or an explicit application or API error, divided by all matching interactions. Unknown results aren't failures. Completion isn't answer correctness. |
| `tools` | Tool usage | Reach: interactions that used each tool (tools overlap). Call share: share of all matching calls. |
| `services` | Services | Share of matching calls per Microsoft 365 service. A call can involve several services. Discovery is preparation, not service execution. |
| `timing` | Call duration | Median and 95th percentile of tool start-to-completion time. Missing samples aren't zero. This isn't prompt-to-answer time. WIRE records how long calls took, not why: never explain a slow tool. |
| `authors` | Prompt authors | Interactions by who sent the prompt (Human or Agent). The sender is who asked, not who ran the tool. |
| `prompt-size` | Prompt size | Daily median prompt size per author. Each prompt counts once, on its first matching call date. Only complete text counts. |
| `models` | Response models | Interactions per recorded model, including missing names. Models can overlap. |
| `usage` | Token usage | Tokens per interaction, counted once on its first matching call date. Days without a token count show no value. |

## Fields

- `measures.<id>.overall`: one entry per series with `count`, `eligible`, `percent`, and where relevant `calls` and `interactions`.
- `measures.<id>.daily`: `{ date, complete, values }`, where `values` has the same entries per day.
- `tokens` (with `usage`): the period's `total`, how many `interactions` had a token count (`withTokens`), `input` (`inputParts`: Not cached, Re-read from cache, Written to cache) and `output`, and the `largest` interactions with time and link. An interaction's tokens are its whole model usage, not tokens Work IQ itself used. WIRE keeps no prices, so a cost question gets the token totals and that limit.
- `usageBy`: `overall` has one entry per model, prompt author or tool with its `total`. Tool entries cover interactions of 30,000 tokens or more and overlap, so they never add up to the total; `context` estimates the tokens each tool's returned text added.
- `promptSizes` (with `prompt-size`): the `largest` prompts (characters, author, tools, whether a call failed, time, link), the median size `withFailedCall` and `withoutFailedCall`, and `bySize`: how often prompts above and at or below the median size had a failed call. Whether bigger prompts failed more often comes from `bySize`, never from the medians alone, and it's a difference in this period, not a cause. An author WIRE didn't record stays "author not recorded".
- `unreadChats`: present only when chats WIRE couldn't fully read can change these numbers. Give it as written, once, after the answer; say nothing about unread chats when it's absent.

## Split trends (`splitBy`)

- `series[]`: one per value, with `label`, total `calls`, and `points` (`bucket`, `calls`, `succeeded`, `failed`, `interactions`). Calls neither succeeded nor failed have no recorded result or another outcome; `splitBy: "outcome"` names them.
- `bucket` is a day, a week starting Monday (the date of that Monday) or a calendar month (its first day). `bucketAsked` is present when the bucket asked for was too fine for the period.
- Counted from WIRE's call rows for the period: calls and failed calls are Work IQ tool calls; `interactions` counts interactions with a call in that series and bucket, so one interaction can count in several series.
- A bucket missing from a series had no calls of that kind.
