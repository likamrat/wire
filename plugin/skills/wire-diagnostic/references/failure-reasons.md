# Recorded failure reasons and next steps

Match on what WIRE recorded (`httpStatus`, `failure.signal`, `failure.code`, `failure.message`, or the same fields in `failureFacts`). Quote the message; don't paraphrase it into a different cause. "Likely meaning" is a starting point: check it against the request, the timing and similar calls before you rely on it. "Retry" in Suggest means asking again in Copilot, where the call ran; WIRE only records calls and can't retry them.

| Recorded evidence | Likely meaning | Suggest |
|---|---|---|
| Signal `workiq-sign-in-required`, or a message with "Re-authentication required" or "/mcp auth" | The Work IQ connection's sign-in expired. | Re-authenticate the Work IQ connection, then retry. |
| Kind `delivery`, or a message starting "MCP request failed: Transport send error" (with any HTTP status, such as 404) | Copilot couldn't deliver the call: the address Copilot uses for the Work IQ connector answered with that status, so Work IQ never ran the tool. WIRE doesn't record why the address refused it. It says nothing about the item asked for. | Retry the request. If it keeps failing, reconnect the Work IQ connection. Check whether other Work IQ tools failed within the same minutes. |
| HTTP 401 | Not signed in for that request. | Re-authenticate, then retry. |
| HTTP 403, "no permission", "sharing link no longer exists" | No access to that specific item or link. | Check access to that item. If the same operation succeeds elsewhere, the operation works and the item is the problem. |
| HTTP 404 recorded for the call's own result (not a transport error) | The item or path doesn't exist (anymore). | Check that the link or ID is current. |
| HTTP 429, "throttled", "too many requests" | Rate limited. | Wait and retry; spread requests out. Check whether failures cluster in time. |
| "took too long to respond", MCP error 1004, timeout | Work IQ didn't answer in time. | Retry later or narrow the request. Check whether it clusters in time or affects several tools. |
| "could not be completed. Contact support" | Work IQ reported a service-side failure without detail. | Contact support with the tool, operation, time, error and any recorded Work IQ request IDs. Only make this conditional on another failure if the message says so. |
| HTTP 5xx | Server-side failure. | Retry later; note whether other tools failed at the same time. |
| No message (`messageStatus`: `not-supplied`, `text-excluded`, `sensitive-excluded`, `size-excluded`) | WIRE has no usable reason text. | Say so. Rely on status, tool, operation and timing, and suggest reproducing while WIRE collects. |

`failure.code` is often the generic `failure`. Don't present it as a cause.
