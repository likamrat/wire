# Recorded failure reasons and next steps

Match the recorded signal, code, message or status in `failureFacts` to the right event. For delivery errors use the delivery row, not the status rows. Apply entry errors only to their entries. Quote the message and label any interpretation. Follow its conditions before generic advice. Retry means asking again in Copilot.

| Recorded evidence | Likely meaning | Suggest |
|---|---|---|
| Signal `workiq-sign-in-required`, or a message with "Re-authentication required" or "/mcp auth" | Sign-in required. | Re-authenticate the Work IQ connection, then retry. |
| Kind `delivery` | Copilot couldn't deliver the call to Work IQ. The transport status alone doesn't identify which component responded or why. A transport 404 says nothing about whether the requested item exists. | Retry the request. If it keeps failing, reconnect the Work IQ connection. Check whether other Work IQ tools failed within the same minutes. |
| HTTP 401 | Authentication required. | Check sign-in, then retry. |
| HTTP 403, "no permission", unavailable sharing link | Access refused or link unavailable, as recorded. | Check access and the link. Success elsewhere doesn't isolate the problem. |
| HTTP 404 recorded for the call's own result (not a transport error) | The requested item or path wasn't found. A returned entry's 404 applies to that entry. | Check that the link or ID is current. |
| HTTP 429, "throttled", "too many requests" | Rate limited. | Wait and retry; spread requests out. Check whether failures cluster in time. |
| "took too long to respond", MCP error 1004, timeout | No timely response. The code doesn't identify who set a deadline. | Retry later or narrow the request. |
| Work IQ service error with "could not be completed. Contact support" | Reported service error. | Contact support with the tool, operation, time, error and recorded Work IQ request IDs. Make this conditional on another failure only if the message does. |
| Call's own HTTP 5xx | Server error, not proof of its cause. | Retry later. |
| No message (`messageStatus`: `not-supplied`, `text-excluded`, `sensitive-excluded`, `size-excluded`) | WIRE has no usable reason text. | Say so. Rely on status, tool, operation and timing, and suggest reproducing while WIRE collects. |

`failure.code` is often the generic `failure`. Don't present it as a cause.
