# Recorded failure reasons and next steps

Match on what WIRE recorded (`httpStatus`, `failure.signal`, `failure.code`, `failure.message`, or the same fields in `failureFacts`). Quote the message; don't paraphrase it into a different cause. "Likely meaning" is a starting point: check it against the request, the timing and similar calls before you rely on it. WIRE's supplied step comes first: it says when repeating isn't safe. A recorded "try again" is evidence, not permission.

| Recorded evidence | Likely meaning | Suggest |
|---|---|---|
| Signal `workiq-sign-in-required`, or a message with "Re-authentication required" or "/mcp auth" | The Work IQ connection's sign-in expired. | Re-authenticate the Work IQ connection. |
| Kind `delivery` | Copilot couldn't deliver the call to Work IQ. The transport status alone doesn't identify which component responded or why. A transport 404 says nothing about whether the requested item exists. | If it keeps failing, reconnect the Work IQ connection. Check whether other Work IQ tools failed within the same minutes. |
| HTTP 401 | Not signed in for that request. | Re-authenticate. |
| The call's own HTTP 403 (not transport), `accessDenied` or explicit denial of permission | No access to what the call asked for. | Check access to that item, link or lookup. |
| HTTP 404 recorded for the call's own result (not a transport error) | The requested item or path wasn't found. A returned entry's 404 applies to that entry. | Check that the link, ID or path is current. |
| HTTP 429, "throttled", "too many requests" | Rate limited. | Wait; spread requests out. Check whether failures cluster in time. |
| "took too long to respond", MCP error 1004, timeout | Work IQ didn't answer in time. | For a lookup, narrow the request. Check whether it clusters in time or affects several tools. |
| "could not be completed. Contact support" | Work IQ reported a service-side failure without detail. | Contact support with the tool, operation, time, error and any recorded Work IQ request IDs. Only make this conditional on another failure if the message says so. |
| HTTP 5xx | Server-side failure. | Note whether other tools failed at the same time. |
| No message from the call or its returned entries | WIRE has no usable reason text. | Say so. Rely on status, tool, operation and timing. |

`failure.code` is often the generic `failure`. Don't present it as a cause.
