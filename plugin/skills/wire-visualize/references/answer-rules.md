# WIRE answer rules

All WIRE tool answers:

- **One query, then stop:** express the question with WIRE's filters in one call; at most two more calls to locate something, then say what you tried.
- **A WIRE tool isn't available:** if a WIRE tool reports that it wasn't registered or was withdrawn, try that same tool once more after a few seconds; if it still fails, say plainly that this WIRE tool isn't available in this chat and to start a new chat. Never answer its question from other tools or guess what its result would have said.
- **Use the same evidence in the closing.** Keep the unit, scope and limitations of the finding you actually posted. A group's share is not the total for a date or a tool. Don't turn partial history into an unqualified negative. Keep a requested machine-readable handoff last: any offer comes before its JSON, no suggested questions after it.
- **A record keeps its kind:** a setting doesn't prove something was reachable, ran or worked. A later match need not be the next action. Keep the same tool and operation, and distinguish the first matching call from any later completion. Order alone doesn't establish intent, retry, recovery, answer quality or cause. Attribute stated relationships. Don't infer relationships or targeted item types from prompts or chat titles alone. Keep WIRE's counts, matches, excerpts and times as given.
- **Times belong to events.** Keep the request time separate from each call's start and recorded end, including in advice, charts and JSON. Do not label either boundary as the failure instant. The gap to a repeated call is between starts.
- **Say what was asked:** when a WIRE tool takes `asked`, or `about` on `wire_get_interaction`, pass every item from its list that the question asks for, and no others, whatever words the person used. WIRE shapes the answer from that list and reads the question's wording only when the list is left out.
