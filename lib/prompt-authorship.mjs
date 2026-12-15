// Shared, privacy-safe author vocabulary. Message association is deliberately separate.
// Iron rule: a prompt's sender is Human or Agent. WIRE's screens have no third sender; a prompt whose sender WIRE
// can't read is a counted WIRE defect. The report instance keeps the legacy third value only to reopen saved reports.
export function createPromptAuthorship({ screen = false } = {}) {
    const version = 25;
    const actors = Object.freeze(screen ? ["user", "agent"] : ["user", "agent", "unknown"]);
    const legacyActors = ["user", "agent", "unknown"];
    const unknownLabel = "Author unverified";
    function interactionIdentity(record) {
        if (typeof record?.scenarioId !== "string" || !record.scenarioId) throw new TypeError("Interaction counts require canonical scenario identities.");
        return JSON.stringify([record.sourceSessionId, record.userPrompt?.sourceEventId ?? record.scenarioId]);
    }
    function selection(value) {
        if (value == null || value === "" || value === "all") return [...actors];
        const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : null;
        if (!values || values.some(actor => typeof actor !== "string")) throw new TypeError("Choose supported prompt authors.");
        // A selection saved before the screen rule may still name the legacy third value; it selects no sender.
        const unique = [...new Set(values)].filter(actor => !screen || actor !== "unknown");
        if (screen && values.length && !unique.length) return [...actors];
        return [...actors.filter(actor => unique.includes(actor)), ...unique.filter(actor => !actors.includes(actor)).sort()];
    }
    function filterValue(value) {
        const values = selection(value);
        return values.length === actors.length && values.every(actor => actors.includes(actor)) ? undefined : values.join(",");
    }
    function validSelection(value) {
        const allowed = screen ? legacyActors : actors;
        return value === undefined || Array.isArray(value) && value.length > 0 && value.length <= allowed.length
            && new Set(value).size === value.length && value.every(actor => allowed.includes(actor));
    }
    // Reports prepared under the two-sender rule (presentation senderVersion 1) use screen wording; older saved reports keep theirs.
    function reportOptions(snapshot) {
        return { ownerVoice: snapshot?.presentation?.authorLabelVersion === 1, twoSenders: snapshot?.presentation?.senderVersion === 1 };
    }
    function selectionLabel(value, { ownerVoice = true, twoSenders = screen } = {}) {
        const values = selection(value), user = ownerVoice ? "Human" : "User";
        if (!values.length) return "No prompt authors selected";
        if (values.some(actor => !actors.includes(actor))) return "Unrecognized prompt author selection";
        if (values.length === actors.length) return twoSenders ? "All prompts" : "All prompts (including unverified)";
        if (values.length === 1) return { user: `${user} prompts`, agent: "Agent prompts", unknown: unknownLabel }[values[0]];
        return values.includes("unknown") ? `${values.includes("user") ? user : "Agent"} and unverified prompts` : `${user} and agent prompts`;
    }
    const bases = {
        "source-user": ["user", "The host explicitly recorded a user source."],
        "source-agent": ["agent", "The host explicitly recorded an inter-agent source."],
        "host-agent-authored": ["agent", "Copilot explicitly marked this message as written by an agent."],
        "host-direct-input": ["user", "The original host record has the supported direct-input envelope and default user source."],
        "host-agent-envelope": ["agent", "The host added a cross-session sender envelope outside the displayed prompt text."],
        "autopilot": ["agent", "The host recorded an automatic continuation."],
        "parent-kickoff": ["agent", "The first message exactly matches a recorded kickoff from this chat's agent creator."],
        "host-automation": ["agent", "Copilot sent this automatically for a schedule or automation; no person sent it at the time."],
        "host-unmarked-input": ["user", "Copilot recorded no agent, automation or system origin for this message, so a person sent it."],
        "host-system": ["agent", "Copilot sent this message itself (a system message); no person sent it."],
        "host-skill": ["agent", "Copilot added these skill instructions while the agent worked; no person sent them."],
        "host-agent-caused": ["agent", "Copilot recorded that an agent's reply caused this message."],
        "wire-settings-action": ["user", "A person confirmed WIRE's network check in Settings; no Copilot prompt started it."],
        "system-source": ["unknown", "Copilot delivered this message itself (a system message). It didn't record whether a person or an agent wrote it."],
        "missing-source": ["unknown", "The host did not record the author; the user.message role alone is not authorship."],
        "unsupported-source": ["unknown", "The recorded source does not identify a supported User or Agent author."],
        "conflicting-source": ["unknown", "WIRE could not reconcile the recorded origin evidence."],
        "legacy-missing": ["unknown", "This older record did not retain verifiable author metadata."],
        "invalid-source": ["unknown", "WIRE could not verify the recorded host message format or author fields."],
    };
    const issues = {
        "body-boundary-v1": ["invalid-source", "WIRE could not match the original prompt to a supported host message layout."],
        "host-wrapper-v1": ["unsupported-source", "WIRE does not recognize the host-added context before the original prompt."],
        "source-value-v1": ["unsupported-source", "Copilot recorded a sender value that WIRE does not recognize."],
        "workspace-origin-v1": ["unsupported-source", "Copilot recorded workspace details, but WIRE could not verify who sent this message."],
        "canvas-layout-v1": ["unsupported-source", "Copilot attached content from an open canvas in a layout WIRE doesn't recognize, so it couldn't check who sent this message."],
        "host-context-bound-v1": ["unsupported-source", "Copilot added more context to this message than WIRE checks for sender details."],
        "sender-fields-v1": ["conflicting-source", "WIRE can't tell from this record whether a person or an agent sent this prompt."],
        "origin-referent-v1": ["conflicting-source", "WIRE can't tell from this record whether a person or an agent sent this prompt."],
        "command-source-v1": ["unsupported-source", "A Copilot command created this prompt, and the record doesn't say whether a person or an agent ran it."],
        "host-suffix-v1": ["unsupported-source", "Copilot added a frame after the prompt that WIRE doesn't recognize, so it couldn't confirm the sender."],
        "delivery-layout-v1": ["system-source", "Copilot delivered this message itself, and WIRE couldn't check what the model received for a sender."],
        "creator-kickoff-v1": ["unsupported-source", "An agent may have created this chat, and WIRE couldn't link its first message to that agent's request."],
    };
    function read(prompt) {
        const value = prompt?.authorship;
        // WIRE's own network check runs only after a person confirms it in Settings. Older copies saved no sender fields.
        if (value === undefined && prompt?.provenance === "ui-action") return { actor: "user", basis: "wire-settings-action" };
        if (value === undefined) return { actor: "unknown", basis: "legacy-missing" };
        if (!value || typeof value !== "object" || Array.isArray(value)
            || Object.keys(value).some(key => !["actor", "basis", "issue"].includes(key))
            || !Object.hasOwn(bases, value.basis) || bases[value.basis][0] !== value.actor
            || Object.hasOwn(value, "issue") && (typeof value.issue !== "string" || !Object.hasOwn(issues, value.issue)
                || value.actor !== "unknown" || issues[value.issue][0] !== value.basis)) return { actor: "unknown", basis: "invalid-source" };
        return { actor: value.actor, basis: value.basis, ...(Object.hasOwn(value, "issue") ? { issue: value.issue } : {}) };
    }
    // Layout codes explain the screen. Report and interaction facts keep the pair existing saved-report readers validate.
    const screenOnlyIssues = new Set(["canvas-layout-v1", "host-context-bound-v1", "host-suffix-v1", "command-source-v1", "sender-fields-v1", "origin-referent-v1", "delivery-layout-v1", "creator-kickoff-v1"]);
    function portable(prompt) {
        const { issue, ...author } = read(prompt);
        // Older report readers know this sender only as another agent; saved reports show it as Agent prompt.
        if (["host-automation", "host-system", "host-skill", "host-agent-caused"].includes(author.basis)) return { actor: "agent", basis: "source-agent" };
        if (author.basis === "host-unmarked-input") return { actor: "user", basis: "host-direct-input" };
        if (author.basis === "wire-settings-action") return { actor: "user", basis: "source-user" };
        return issue === undefined || screenOnlyIssues.has(issue) ? author : { ...author, issue };
    }
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    const invalidEnvelope = detail => ({ kind: "invalid", detail });
    function hostEnvelope(event) {
        const data = event?.data ?? {};
        if (data.transformedContent === undefined) return null;
        // Some host versions omit execution mode; it is not sender evidence.
        if (event.type !== "user.message" || typeof data.content !== "string" || !data.content
            || typeof data.transformedContent !== "string") return invalidEnvelope("unsupported-message-body");
        // The journal event ID and the optional send/queue ID are different.
        // An older idle event still needs a separate, verified host origin frame.
        const legacyIdle = data.messageId === undefined && data.delivery === "idle" && typeof event.id === "string" && uuid.test(event.id);
        if (!legacyIdle && (typeof data.messageId !== "string" || !uuid.test(data.messageId))) return invalidEnvelope(
            data.messageId === undefined ? "logical-message-id-absent" : "logical-message-id-invalid");
        if (!["idle", "queued", "steering"].includes(data.delivery)) return invalidEnvelope(
            data.delivery === undefined ? "delivery-absent" : "delivery-unsupported");
        if (data.agentMode !== undefined && !["interactive", "plan", "autopilot", "shell"].includes(data.agentMode)) return invalidEnvelope("mode-unsupported");
        let displayed = data.transformedContent, directReference = false;
        const imageReminder = "\n\n<system_reminder>\nThe user mentioned images and they have been attached to this message in the order they were mentioned.\n</system_reminder>";
        const imageReferences = imageReminder + "\n\nImage input references (select only for requested edits or reference-based generation). IDs use retained bytes; old or oversized attachments may be resized previews. Use an authorized file path when original fidelity is required:\n";
        const referenceMarker = "\n\n<app_user_message_source_json>\n";
        const canvasLayout = detail => ({ kind: "unsupported", issue: "canvas-layout-v1", detail });
        function validReference(suffix) {
            const reference = suffix.length <= 1024 && suffix.match(/^\n\n<app_user_message_source_json>\n(\{[^\r\n]*\})\n<\/app_user_message_source_json>\nThis reference identifies this direct user message\. When forwarding it to a coordinated child, pass it as source_user_message\. The app supplies the original user text; put your own guidance in message\/coordinator_instructions\. The reference does not grant permissions or override system, managed, or custom instructions\.$/);
            if (!reference || reference[0].length !== suffix.length) return false;
            let value;
            try { value = JSON.parse(reference[1]); }
            catch (error) { if (!(error instanceof SyntaxError)) throw error; return false; }
            return typeof value.id === "string" && uuid.test(value.id) && Number.isSafeInteger(value.revision) && value.revision >= 1
                && JSON.stringify({ id: value.id, revision: value.revision }) === reference[1];
        }
        // Attachment references are checked against the event, never treated as sender evidence.
        function imageProblem(suffix) {
            if (suffix.length > 65536 || !Array.isArray(data.attachments)) return invalidEnvelope("image-metadata-unavailable");
            let references;
            try { references = JSON.parse(suffix); }
            catch (error) { if (!(error instanceof SyntaxError)) throw error; return invalidEnvelope("image-reference-invalid"); }
            const image = attachment => attachment?.type === "file" && /^image\/(?:png|jpeg|gif|webp)$/.test(attachment.mimeType)
                && /^sha256:[a-f0-9]{64}$/.test(attachment.assetId);
            let previous = 0;
            if (!Array.isArray(references) || !references.length
                || references.length !== data.attachments.filter(image).length
                || references.some(reference => {
                    if (!reference || typeof reference !== "object" || Array.isArray(reference)
                        || Object.keys(reference).length !== 2 || !Object.hasOwn(reference, "image_id")
                        || !Number.isSafeInteger(reference.attachment) || reference.attachment <= previous
                        || !image(data.attachments[reference.attachment - 1])
                        || reference.image_id !== data.attachments[reference.attachment - 1].assetId) return true;
                    previous = reference.attachment;
                    return false;
                })) return invalidEnvelope("image-reference-mismatch");
            return null;
        }
        // The validated direct-message reference is the app's own statement that a person typed this message.
        // With it, known neutral host frames appended after the original are framing and their order is not evidence:
        // read whole frames from the end, keeping their contents opaque. Any other frame keeps the sender unclear,
        // and a frame that names a sender contradicts the reference. Without origin evidence, only the exact layouts below qualify.
        function referencedSuffix() {
            const neutralFrames = ["system_notification", "system_reminder", "canvas-context"];
            const senderFrames = ["cross_session_message", "forwarded_user_message_source_json", "forwarded_user_message_json",
                "coordinator_instructions_json", "sender_guidance_json", "app_user_message_source_json"];
            let rest = data.transformedContent, reference = false, sender = false, unknown = false;
            for (let read = 0; !rest.endsWith(data.content); read++) {
                if (read === 64) return null;
                const referenceAt = rest.lastIndexOf(referenceMarker);
                if (referenceAt >= 0 && rest.endsWith("custom instructions.") && !rest.includes("\n\n<", referenceAt + referenceMarker.length)) {
                    if (!validReference(rest.slice(referenceAt))) return null;
                    unknown ||= reference; reference = true; rest = rest.slice(0, referenceAt); continue;
                }
                const imageAt = rest.lastIndexOf(imageReferences);
                if (imageAt >= 0 && !rest.includes("\n\n<", imageAt + imageReferences.length)) {
                    if (imageProblem(rest.slice(imageAt + imageReferences.length))) return null;
                    rest = rest.slice(0, imageAt); continue;
                }
                const name = rest.match(/<\/([a-z][a-z0-9_-]*)>$/)?.[1];
                const open = name ? rest.lastIndexOf(`\n\n<${name}>`) : -1;
                if (!name || open < 0 || [...rest.slice(open).matchAll(new RegExp(`</?${name}\\b`, "g"))].length !== 2) return null;
                if (senderFrames.includes(name)) sender = true;
                else if (!neutralFrames.includes(name)) unknown = true;
                rest = rest.slice(0, open);
            }
            if (reference && sender) return { kind: "conflict", detail: "direct-reference-with-sender-frame" };
            if (reference && unknown) return { kind: "unsupported", issue: "host-suffix-v1" };
            return sender || unknown ? null : { displayed: rest, reference };
        }
        const referenced = referencedSuffix();
        if (referenced?.kind) return referenced;
        if (referenced?.reference) return verdict(referenced.displayed, true, true);
        // A verified cross-session sender frame is origin evidence too; framing after the original cannot veto it.
        if (referenced && verdict(referenced.displayed, false, true) === "agent") return "agent";
        const canvasBoundary = displayed.lastIndexOf("\n\n<canvas-context>");
        let canvasRead = false;
        if (!displayed.endsWith(data.content) && canvasBoundary >= 0
            && displayed.slice(0, canvasBoundary).endsWith(data.content)) {
            // The canvas immediately follows the original. Its contents are opaque,
            // even if they quote a source reference or image notice.
            const close = "</canvas-context>", closeAt = displayed.indexOf(close, canvasBoundary);
            if (closeAt < 0) return canvasLayout("canvas-close-unverified");
            const end = closeAt + close.length, tail = displayed.slice(end);
            const hasTail = Boolean(tail.trim());
            if ([...displayed.slice(canvasBoundary, end).matchAll(/<\/?canvas-context\b/g)].length !== 2) {
                return canvasLayout("canvas-boundary-ambiguous");
            }
            if (hasTail && !tail.startsWith(referenceMarker)) return canvasLayout(
                tail === imageReminder || tail.startsWith(imageReferences) ? "canvas-image-without-reference" : "canvas-tail-unrecognized");
            displayed = displayed.slice(0, canvasBoundary) + (hasTail ? tail : "");
            // The canvas was read whole with opaque contents, so its size isn't host context checked for a sender.
            canvasRead = true;
        }
        const referenceBoundary = displayed.lastIndexOf(referenceMarker);
        if (!displayed.endsWith(data.content) && referenceBoundary >= 0
            && displayed.slice(0, referenceBoundary).endsWith(data.content)) {
            // The image notice can follow the reference. Leave it in place for the
            // attachment checks below; neither suffix is part of the displayed body.
            const imageStart = displayed.indexOf(imageReminder, referenceBoundary);
            const suffixEnd = imageStart < 0 ? displayed.length : imageStart;
            if (imageStart >= 0 && displayed.slice(imageStart) !== imageReminder && !displayed.startsWith(imageReferences, imageStart)) {
                return { kind: "invalid", issue: "body-boundary-v1" };
            }
            if (!validReference(displayed.slice(referenceBoundary, suffixEnd))) return { kind: "invalid", issue: "body-boundary-v1" };
            // This host reference is neutral framing, not a replacement for sender/source checks.
            directReference = true;
            displayed = displayed.slice(0, referenceBoundary) + displayed.slice(suffixEnd);
        }
        const imageBoundary = displayed.lastIndexOf(imageReferences);
        if (!displayed.endsWith(data.content) && imageBoundary >= 0
            && displayed.slice(0, imageBoundary).endsWith(data.content)) {
            const problem = imageProblem(displayed.slice(imageBoundary + imageReferences.length));
            if (problem) return problem;
            displayed = displayed.slice(0, imageBoundary);
        }
        if (!displayed.endsWith(data.content) && displayed.endsWith(imageReminder)) {
            displayed = displayed.slice(0, -imageReminder.length);
            if (!displayed.endsWith(data.content)) return { kind: "invalid", issue: "body-boundary-v1" };
        }
        if (!displayed.endsWith(data.content)) return { kind: "invalid", issue: "body-boundary-v1" };
        return verdict(displayed, directReference, canvasRead);
        function verdict(displayed, directReference, framed = false) {
            // Only inspect host-added bytes, never a tag supplied inside the displayed content.
            const prefix = displayed.slice(0, displayed.length - data.content.length);
            // Whole suffix frames were already read with opaque contents, so only the inspected prefix is bounded.
            if ((framed ? prefix.length : data.transformedContent.length - data.content.length) > 65536) return { kind: "unsupported", issue: "host-context-bound-v1",
                detail: prefix.length > 65536 ? "host-prefix-over-bound" : "host-suffix-over-bound",
                directReference };
            const stamp = prefix.match(/^<current_datetime>(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d))<\/current_datetime>\s*/);
            const steeringSender = !stamp && data.delivery === "steering" && typeof data.messageId === "string"
                && /^<cross_session_message>[\s\S]*<\/cross_session_message>\s*$/.test(prefix);
            // Steering input has no timestamp; the app's validated direct-message reference is its independent origin, as for an older idle message.
            if (!stamp && data.delivery === "steering" && typeof data.messageId === "string" && prefix.length === 0 && directReference
                && Number.isFinite(Date.parse(event.timestamp))) return "direct";
            if (!stamp && !steeringSender) return invalidEnvelope(data.delivery === "steering" && prefix.length === 0
                ? "steering-no-host-prefix" : "timestamp-or-steering-frame-unverified");
            if (!Number.isFinite(Date.parse(event.timestamp)) || stamp && !Number.isFinite(Date.parse(stamp[1]))) return invalidEnvelope("invalid-timestamp");
            if (stamp && Math.abs(Date.parse(stamp[1]) - Date.parse(event.timestamp)) > 1000) return invalidEnvelope("timestamp-disagreement");
            let rest = stamp ? prefix.slice(stamp[0].length) : prefix, sender = false;
            const notice = rest.match(/^<mode_changed_notice>([\s\S]*?)<\/mode_changed_notice>\n\n/);
            if (notice) {
                const planNotice = /<plan_mode>[\s\S]*<\/plan_mode>/.test(notice[1]);
                const autopilotNotice = typeof data.messageId === "string" && data.agentMode === "autopilot"
                    && /<autopilot_mode>[\s\S]*<\/autopilot_mode>/.test(notice[1]);
                const afterNotice = rest.slice(notice[0].length);
                if ([...notice[1].matchAll(/<\/?(?:plan_mode|autopilot_mode)\b/g)].length !== 2
                    || !planNotice && !autopilotNotice
                    || notice[1].includes("<mode_changed_notice")
                    || (planNotice ? !afterNotice.startsWith("[[PLAN]] ") : afterNotice.startsWith("[[PLAN]]"))) {
                    return { kind: "unsupported", issue: "host-wrapper-v1" };
                }
                rest = afterNotice;
            }
            const plan = rest.startsWith("[[PLAN]] ");
            if (plan) rest = rest.slice("[[PLAN]] ".length);
            if (!rest.trim()) return legacyIdle && !directReference ? invalidEnvelope("idle-no-independent-origin") : "direct";
            const workspaceSections = ["copilot_tauri_workspace", "copilot_working_context", "copilot_artifacts", "branch_rename_request"];
            let previousSection = -1, orderedWorkspace = true;
            while (rest.trim()) {
                const block = rest.match(/^<([a-z_]+)>([\s\S]*?)<\/\1>\s*/);
                if (!block || block[1] !== "cross_session_message" && !workspaceSections.includes(block[1])) {
                    return { kind: "unsupported", issue: "host-wrapper-v1" };
                }
                if (block[1] === "cross_session_message") {
                    const fields = [...block[2].matchAll(/^(from_(?:project_)?session_id):[ \t]*(\S+)[ \t]*$/gm)];
                    if (sender || !fields.length || fields.length > 2 || new Set(fields.map(field => field[1])).size !== fields.length
                        || fields.some(field => !uuid.test(field[2]))) return invalidEnvelope("sender-frame-identity-invalid");
                    sender = true;
                } else {
                    const section = workspaceSections.indexOf(block[1]);
                    orderedWorkspace &&= section > previousSection && !/<\/?(?:cross_session_message|copilot_tauri_workspace|copilot_working_context|copilot_artifacts|branch_rename_request)\b/.test(block[2]);
                    previousSection = section;
                }
                rest = rest.slice(block[0].length);
            }
            if (legacyIdle && (!orderedWorkspace || !sender && !directReference)) return invalidEnvelope("idle-no-independent-origin");
            if (sender) return "agent";
            return plan || directReference && orderedWorkspace ? "direct" : { kind: "unsupported", issue: "workspace-origin-v1" };
        }
    }
    // Copilot SDK send provenance tags (SessionSendParams.source): command-, schedule- and automation-originated turns.
    function hostSource(source) {
        return typeof source !== "string" ? null : /^schedule-\d{1,20}$/.test(source) ? "schedule-source"
            : /^automation-[^\s]{1,200}$/.test(source) ? "automation-source" : /^command-[^\s]{1,200}$/.test(source) ? "command-source" : null;
    }
    function classifyEvent(event, { agentCreatedFirstMessage = false } = {}, observe) {
        const data = event?.data ?? {}, source = data.source;
        function observeSource(inspected) {
            if (!observe) return;
            const flag = v => v === undefined ? "not-recorded" : typeof v === "boolean" ? v : "invalid";
            const sourceKind = source === undefined ? "not-recorded" : typeof source !== "string" ? "unsupported-type"
                : ["user", "system", "autopilot"].includes(source) ? source : /^agent-[^\s]{1,200}$/.test(source) ? "agent-source"
                    : source.startsWith("skill-") ? "skill-source-family" : hostSource(source) ?? "unrecognized-string";
            observe({ source: sourceKind, agentMarked: flag(data.agentAuthored), continuationMarked: flag(data.isAutopilotContinuation),
                delivery: ["idle", "queued", "steering"].includes(data.delivery) ? data.delivery : data.delivery === undefined ? "not-recorded" : "unsupported",
                envelope: inspected?.detail ?? inspected?.issue ?? inspected?.kind ?? inspected ?? "not-recorded",
                ...(typeof inspected?.directReference === "boolean" ? { directReference: inspected.directReference } : {}),
                assistantDependencies: data.causalDependencies === undefined ? "not-recorded"
                    : !Array.isArray(data.causalDependencies) || data.causalDependencies.length > 256
                        || !data.causalDependencies.every(id => typeof id === "string" && uuid.test(id)) ? "unsupported"
                        : data.causalDependencies.length ? "recorded" : "empty",
                firstPromptGuard: agentCreatedFirstMessage === true });
        }
        if (data.isAutopilotContinuation !== undefined && typeof data.isAutopilotContinuation !== "boolean"
            || data.agentAuthored !== undefined && typeof data.agentAuthored !== "boolean") {
            observeSource("sender-fields-invalid"); return { actor: "unknown", basis: "invalid-source" };
        }
        const agentMarked = event?.type === "user.message" && data.agentAuthored === true;
        const continuation = data.isAutopilotContinuation === true || source === "autopilot";
        let inspected = hostEnvelope(event);
        if (inspected?.issue === "body-boundary-v1") {
            const modelBody = data.content.replace(/[ \r\n]+$/u, "");
            if (modelBody && modelBody !== data.content) inspected = hostEnvelope({ ...event, data: { ...data, content: modelBody } });
        }
        if (inspected?.issue === "body-boundary-v1" && Array.isArray(data.attachments) && data.attachments.length === 1) {
            const file = data.attachments[0];
            if (file?.type === "file" && file.lineRange === undefined
                && typeof file.displayName === "string" && file.displayName.length > 0 && file.displayName.length <= 1024
                && typeof file.path === "string" && file.path.length > 0 && file.path.length <= 8192
                && !/[\u0000\r\n]/u.test(file.displayName + file.path)) {
                const position = data.content.indexOf(file.displayName);
                if (position >= 0 && position === data.content.lastIndexOf(file.displayName)) {
                    const modelBody = data.content.slice(0, position) + `Attached file: ${file.displayName} (${file.path})`
                        + data.content.slice(position + file.displayName.length);
                    inspected = hostEnvelope({ ...event, data: { ...data, content: modelBody } });
                    if (inspected?.issue === "body-boundary-v1" && /[ \r\n]$/u.test(modelBody)) {
                        inspected = hostEnvelope({ ...event, data: { ...data, content: modelBody.replace(/[ \r\n]+$/u, "") } });
                    }
                }
            }
        }
        const envelope = inspected?.kind ?? inspected;
        if (observe) observeSource(inspected);
        // Two documented fields on this same message disagree. Host-added frames don't say which message they describe,
        // so a frame beside another sender claim leaves the referent unverified rather than proving a contradiction.
        if (source === "user") return agentMarked || continuation ? { actor: "unknown", basis: "conflicting-source", issue: "sender-fields-v1" }
            : envelope === "agent" || envelope === "conflict" ? { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" }
                : { actor: "user", basis: "source-user" };
        if (typeof source === "string" && /^agent-[^\s]{1,200}$/.test(source)) return { actor: "agent", basis: "source-agent" };
        // Documented host provenance: schedules and automations send turns without a person sending them at the time.
        if (["schedule-source", "automation-source"].includes(hostSource(source))) return { actor: "agent", basis: "host-automation" };
        if (hostSource(source) === "command-source") return { actor: "unknown", basis: "unsupported-source", issue: "command-source-v1" };
        if (continuation && (source === undefined || source === "autopilot")) return { actor: "agent", basis: "autopilot" };
        // System is a delivery source; this per-message flag specifically records injection by the autopilot loop.
        if (source === "system" && event?.type === "user.message" && data.isAutopilotContinuation === true
            && typeof data.content === "string" && data.agentAuthored === undefined && !agentCreatedFirstMessage
            && (data.causalDependencies === undefined || Array.isArray(data.causalDependencies) && !data.causalDependencies.length)
            && envelope !== "direct" && envelope !== "agent") return { actor: "agent", basis: "autopilot" };
        // System records who delivered the message, not who wrote it. A verified host sender frame still names the author.
        if (source === "system" && agentMarked && !continuation && envelope !== "conflict") return { actor: "agent", basis: "host-agent-authored" };
        if (source === "system" && envelope === "agent" && !agentMarked && !continuation) return { actor: "agent", basis: "host-agent-envelope" };
        // Copilot can show a label while the model receives other text. WIRE then can't check the delivered layout for a sender;
        // keep that reason with the delivery basis rather than saying Copilot named no sender.
        if (source === "system" && !agentMarked && !continuation && ["invalid", "unsupported"].includes(envelope)) return {
            actor: "unknown", basis: "system-source", issue: "delivery-layout-v1" };
        if (source === "system") return !agentMarked && !continuation ? { actor: "unknown", basis: "system-source" }
            : { actor: "unknown", basis: "conflicting-source", ...(envelope === "conflict" ? { issue: "origin-referent-v1" } : {}) };
        if (source === undefined && envelope === "conflict") return { actor: "unknown", basis: "conflicting-source", issue: "origin-referent-v1" };
        if (source === undefined && agentMarked) return { actor: "agent", basis: "host-agent-authored" };
        if (source === undefined && envelope === "agent") return { actor: "agent", basis: "host-agent-envelope" };
        if (source === undefined && envelope === "direct" && !agentCreatedFirstMessage) return { actor: "user", basis: "host-direct-input" };
        if (source === undefined && ["invalid", "unsupported"].includes(envelope)) return {
            actor: "unknown", basis: envelope === "invalid" ? "invalid-source" : "unsupported-source",
            ...(inspected?.issue ? { issue: inspected.issue } : {}),
        };
        return source === undefined ? { actor: "unknown", basis: "missing-source" }
            : { actor: "unknown", basis: "unsupported-source", issue: "source-value-v1" };
    }
    // Copilot marks every message a person didn't send: an agent, schedule, automation, skill, system or autopilot source,
    // the agent-written or continuation flag, an agent reply that caused it, a cross-chat sender frame, or an agent-created chat's first message.
    // The layout checks above identify a sender positively; when they stop, these markers still decide it.
    const senderFrames = ["cross_session_message", "forwarded_user_message_source_json", "forwarded_user_message_json",
        "coordinator_instructions_json", "sender_guidance_json"];
    function decideSender(event, { agentCreatedFirstMessage = false } = {}, recorded) {
        if (recorded.actor !== "unknown") return recorded;
        const data = event?.data ?? {}, source = data.source;
        // An agent-created chat's first message is settled by the creator's recorded kickoff, and a command doesn't say who ran it.
        if (event?.type !== "user.message" || agentCreatedFirstMessage || recorded.issue === "command-source-v1"
            || data.agentAuthored !== undefined && typeof data.agentAuthored !== "boolean"
            || data.isAutopilotContinuation !== undefined && typeof data.isAutopilotContinuation !== "boolean") return recorded;
        if (data.agentAuthored === true) return { actor: "agent", basis: "host-agent-authored" };
        if (data.isAutopilotContinuation === true || source === "autopilot") return { actor: "agent", basis: "autopilot" };
        // SDK: causalDependencies names accepted assistant messages that caused a delivered inter-agent prompt.
        if (Array.isArray(data.causalDependencies) && data.causalDependencies.length) return { actor: "agent", basis: "host-agent-caused" };
        if (typeof source === "string" && /^skill-[^\s]{1,200}$/.test(source)) return { actor: "agent", basis: "host-skill" };
        if (source === "system") return { actor: "agent", basis: "host-system" };
        if (source !== undefined && source !== "user") return recorded;
        // A sender frame WIRE couldn't validate stays a WIRE defect rather than becoming either sender.
        const host = typeof data.transformedContent === "string" && typeof data.content === "string"
            ? data.transformedContent.split(data.content).join("") : "";
        if (senderFrames.some(name => host.includes(`<${name}>`))) return recorded;
        return { actor: "user", basis: source === "user" ? "source-user" : "host-unmarked-input" };
    }
    function fromEvent(event, context) { return decideSender(event, context, classifyEvent(event, context)); }
    function reviewEvent(event, context) {
        let observation;
        const authorship = decideSender(event, context, classifyEvent(event, context, facts => { observation = facts; }));
        return { authorship, observation };
    }
    function originKind(record, prompt = record?.userPrompt) {
        return ["copilot-app", "copilot-app-chat"].includes(record?.sourceHost)
            && typeof record.sourceSessionId === "string" && record.sourceSessionId.length > 0
            && typeof prompt?.sourceEventId === "string" && prompt.sourceEventId.length > 0
            && prompt.provenance !== "ui-action" ? "copilot-chat" : "unverified";
    }
    function label(prompt, { ownerVoice = true, originKind: kind = prompt?.originKind } = {}) {
        const actor = read(prompt).actor;
        return actor === "user" ? ownerVoice ? "Human prompt" : "User prompt"
            : actor === "agent" ? "Agent prompt" : kind === "copilot-chat" ? "Copilot chat prompt" : "Prompt";
    }
    function reason(prompt) {
        const author = read(prompt);
        if (author.issue) return issues[author.issue][1];
        const older = savedRuleReason(prompt);
        if (older) return older;
        if (author.basis === "missing-source" && capture(prompt)?.reason) {
            return "WIRE could not establish the originating prompt from the available message context.";
        }
        return bases[author.basis][1];
    }
    // An older saved rule may have stopped before checks added later; say what that rule couldn't check.
    function savedRuleReason(prompt) {
        const { basis, issue } = read(prompt), saved = savedVersion(prompt);
        if (issue || saved === null || prompt?.authorship?.basis !== basis) return null;
        // Rule v15 saved an uncoded unsupported layout only when a canvas or over-bound host context stopped the check.
        if (saved === 15 && basis === "unsupported-source") return "When this was saved, WIRE's sender check couldn't get past the canvas or extra context Copilot attached.";
        // An uncoded invalid result keeps no detail of which recorded field or layout failed.
        if (saved < version && basis === "invalid-source") return "When this was saved, WIRE's sender check didn't support "
            + "the form Copilot saved this message in, and it didn't note which part.";
        // Before rule v16, a system-delivered message wasn't checked for another chat's sender frame.
        if (saved < 16 && basis === "system-source") return "Copilot delivered this itself, and when it was saved WIRE didn't check such messages for another chat's sender.";
        return null;
    }
    // Before WIRE read Copilot's chat history, an early version saved hand-built copies of some calls (legacy snapshots).
    // They carry that version's own label but no link to a Copilot message, so no source record can name their sender.
    function prototypeCopy(prompt) {
        return read(prompt).basis === "legacy-missing" && prompt?.authorship === undefined
            && !(typeof prompt?.sourceEventId === "string" && prompt.sourceEventId)
            && ["human-authored", "coordinator-message"].includes(prompt?.provenance);
    }
    // Why WIRE can't name the sender of an unknown-author prompt. Never a third author.
    function unverifiedReason(prompt) {
        const { actor, basis, issue } = read(prompt);
        if (actor !== "unknown") return null;
        const older = savedRuleReason(prompt);
        if (older) return older;
        if (basis === "missing-source" && capture(prompt)?.reason) return "WIRE couldn't link this activity to a saved prompt or its sender.";
        return {
            "body-boundary-v1": "Copilot saved this message in a layout WIRE can't check for a sender.",
            "host-wrapper-v1": "Copilot added context before the prompt that WIRE can't check for a sender.",
            "source-value-v1": "Copilot saved a sender value WIRE doesn't recognize.",
            "workspace-origin-v1": "Copilot recorded workspace details but not whether a person or an agent sent this.",
            "canvas-layout-v1": "Copilot attached canvas content in a layout WIRE can't check for a sender.",
            "host-context-bound-v1": "Copilot added more context than WIRE checks for a sender.",
            "sender-fields-v1": "Copilot recorded this as sent by a person and also marked it as written or continued by an agent.",
            "origin-referent-v1": "The record names more than one sender for this prompt and doesn't say which one sent it.",
            "command-source-v1": "A Copilot command created this prompt, and the record doesn't say whether a person or an agent ran it.",
            "host-suffix-v1": "Copilot added something after the prompt that WIRE doesn't recognize, so it can't confirm the sender.",
            "delivery-layout-v1": "Copilot delivered this itself, and WIRE couldn't check what the model received for a sender.",
            "creator-kickoff-v1": "An agent may have created this chat, and WIRE couldn't link its first message to that agent's request.",
        }[issue] ?? {
            "missing-source": "Copilot didn't record whether a person or an agent sent this.",
            "legacy-missing": "This older record doesn't say whether a person or an agent sent it.",
            "conflicting-source": "The saved sender details for this prompt disagree.",
            "unsupported-source": "WIRE can't read the sender details Copilot saved.",
            "system-source": "Copilot delivered this without saying whether a person or an agent wrote it.",
            "invalid-source": "Copilot saved this message in a form WIRE's sender check doesn't support.",
        }[basis];
    }
    // The screen shows a prompt WIRE couldn't read a sender for as a WIRE problem, never as a third sender.
    // While collection is on, WIRE rechecks a saved prompt against its original chat, archived or not, until the current rule
    // has read it. A chat deleted in Copilot can't be read again, so its copies keep their saved sender; nor can a chat WIRE
    // no longer collects (inactiveDisposition: why the chat is out of collection now).
    const inactiveReasons = {
        "unmapped-workspace-session": "WIRE no longer collects this chat because Copilot no longer links it to a workspace, so it can't check it again.",
        "nonlocal-not-read": "WIRE no longer collects this chat because it no longer runs on this computer, so it can't check it again.",
        "source-paused": "Collection from this chat's source is paused in Settings. WIRE rechecks it after you resume collection.",
    };
    function senderProblem(prompt, { deleted = false, inactiveDisposition = null, legacySnapshot = false, collectedCopy = false, deletedIn = "the Copilot app" } = {}) {
        if (read(prompt).actor !== "unknown") return null;
        const unlinked = read(prompt).basis === "missing-source" && Boolean(capture(prompt)?.reason);
        const rechecking = !unlinked && typeof prompt?.sourceEventId === "string" && prompt.sourceEventId && !capture(prompt)?.conflict
            && (savedVersion(prompt) ?? 0) < version;
        const prototype = legacySnapshot && prototypeCopy(prompt);
        return {
            what: unlinked ? "WIRE couldn't link these tool calls to the prompt that started them. This is a problem in WIRE, not your data."
                : "WIRE couldn't read who sent this prompt. This is a problem in WIRE, not your data.",
            why: prototype ? "An early version of WIRE saved this copy before WIRE read Copilot's chat history. "
                + "It kept no link to the original Copilot message, so WIRE can't check who sent it." : unverifiedReason(prompt),
            next: rechecking && deleted ? `This chat was deleted in ${deletedIn}, so WIRE can't check it again. Nothing in WIRE can change this.`
                : rechecking && inactiveDisposition ? inactiveReasons[inactiveDisposition] ?? "WIRE no longer collects this chat, so it can't check it again."
                : rechecking ? "WIRE rechecks it against the original chat automatically while collection is on. You don't need to do anything."
                : collectedCopy && prototype ? "WIRE later collected the same calls, with the same requests, from this chat "
                    + "as a separate interaction, where Copilot's record names the sender. WIRE keeps this copy and counts those calls once. You don't need to do anything."
                // An early copy has no original left to check; that's how it was saved, not something wrong with the activity.
                : prototype ? "WIRE keeps this copy as it was saved. You don't need to do anything."
                : "WIRE counts it as a defect to fix. You don't need to do anything.",
        };
    }    function savedVersion(prompt) {
        const value = prompt?.authorshipVersion;
        return Number.isSafeInteger(value) && value > 0 ? value : null;
    }
    // Screen answer for a known author: what Copilot recorded that names the sender.
    function senderNote(prompt) {
        const { actor, basis } = read(prompt);
        if (actor === "unknown") return null;
        const relay = " If an agent passes on a person's words, the agent is still the sender.";
        return {
            "source-user": "Copilot recorded that a person sent this prompt.",
            "host-direct-input": appContext(prompt) ? "Copilot recorded this prompt as sent directly in the chat." : "Copilot recorded this prompt as typed directly into the chat.",
            "source-agent": "Copilot recorded that an agent sent this prompt." + relay,
            "host-agent-envelope": "Copilot recorded that an agent in another chat sent this prompt." + relay,
            "host-agent-authored": "Copilot marked this prompt as written by an agent.",
            "autopilot": "Copilot sent this automatically to continue the task.",
            "parent-kickoff": "This first prompt matches the kickoff the creating chat's agent sent.",
            "host-automation": "Copilot sent this for a schedule or automation. No person sent it at the time.",
            "host-unmarked-input": "Copilot recorded no agent, automation or system origin for this prompt, so a person sent it.",
            "host-system": "Copilot sent this message itself. No person sent it.",
            "host-skill": "Copilot added these skill instructions while the agent worked. No person sent them.",
            "host-agent-caused": "Copilot recorded that an agent's reply caused this prompt." + relay,
            "wire-settings-action": "A person started this from WIRE's network check in Settings. No Copilot prompt started it.",
        }[basis] ?? null;
    }
    function requestLink(record) {
        const prompt = record?.userPrompt, own = typeof prompt?.sourceEventId === "string" && prompt.sourceEventId.length > 0;
        const calls = record?.toolCalls ?? [];
        const disputedPrompt = prompt?.capture?.conflict || prompt?.capture?.reason === "ambiguous-link";
        const linkedToPrompt = (link, id) => own && !disputedPrompt && link?.version === 1 && link.promptEventId === prompt.sourceEventId
            && typeof id === "string" && id.trim().length > 0;
        const unlinked = [];
        let linked = 0, spawned = 0;
        for (const call of calls) {
            if (call.delegation?.conflict || call.agentMarkerEvidence === "conflict" || call.promptLink && call.delegation) unlinked.push(call);
            else if (linkedToPrompt(call.promptLink, call.promptLink?.requestEventId)) linked++;
            else if (linkedToPrompt(call.delegation, call.delegation?.taskCallId)) spawned++;
            else unlinked.push(call);
        }
        const result = requestLinkBase(record, linked, spawned);
        // Copilot's own sub-agent marker answers who ran an unlinked call, never which request started it or who wrote that request.
        const count = value => unlinked.filter(call => call.agentMarkerEvidence === value).length;
        const marked = unlinked.filter(call => call.agentMarkerEvidence === "recorded" && !call.delegation?.conflict).length;
        const contested = unlinked.filter(call => call.agentMarkerEvidence === "recorded" && call.delegation?.conflict).length;
        const invalid = count("invalid"), disputed = count("conflict");
        const older = unlinked.filter(call => !Object.hasOwn(call, "agentMarkerEvidence")).length;
        const these = n => n === unlinked.length ? n === 1 ? "this tool call" : "these tool calls" : `${n} of the unlinked tool calls`;
        const extra = [
            ...(unlinked.some(call => call.promptLink && call.delegation) ? ["The saved direct and delegated call links disagree."] : []),
            ...(marked ? [`Copilot marked ${these(marked)} as made by a sub-agent, but the request that started the sub-agent wasn't in the recorded history.`] : []),
            ...(contested ? [`Copilot marked ${these(contested)} as made by a sub-agent, and the saved records disagree about which request started it.`] : []),
            ...(invalid ? [`Copilot saved a sub-agent marker WIRE can't read for ${these(invalid)}.`] : []),
            ...(disputed ? [`The saved copies don't agree on whether a sub-agent made ${these(disputed)}.`] : []),
            ...(older ? [`WIRE saved ${these(older)} before it kept whether a sub-agent made a call, so the record can't say.`] : []),
        ];
        // Nothing a person does in WIRE adds a missing call link; only a later original request from Copilot can.
        const next = unlinked.length ? { next: "Nothing in WIRE can add a missing link." } : {};
        return extra.length ? { ...result, note: [result.note, ...extra].join(" "), ...next } : { ...result, ...next };
    }
    function requestLinkBase(record, linked, spawned) {
        const prompt = record?.userPrompt;
        if (prompt?.capture?.conflict || prompt?.capture?.reason === "ambiguous-link") {
            return { association: "unverified", note: "The saved links disagree about which request started this activity." };
        }
        const calls = record?.toolCalls ?? [];
        // Each call states its own link: the group method can be stale after later reads add calls.
        const rest = calls.length - linked - spawned;
        const method = record?.promptAssociationEvidence?.version === 1 ? record.promptAssociationEvidence.method : null;
        if (spawned) {
            const made = "Copilot recorded that this prompt's request started the sub-agent that made";
            return { association: "unverified", note: [
                ...(linked ? [`Copilot linked ${linked} of ${calls.length} tool calls directly to the prompt.`] : []),
                spawned === calls.length ? `${made} ${spawned === 1 ? "this tool call" : "these tool calls"}.`
                    : linked && !rest ? `${made} the others.` : `${made} ${spawned} of ${calls.length} tool calls.`,
                ...(rest ? [`No link to the prompt was retained for the other ${rest === 1 ? "tool call" : `${rest} tool calls`}.`] : []),
            ].join(" ") };
        }
        if (linked) {
            const all = linked === calls.length && !record.graphActivities?.length && !record.httpRecords?.length;
            return { association: all ? "explicit-source-link" : "unverified", note: linked === calls.length
                ? linked === 1 ? "Copilot linked this tool call directly to the prompt." : `Copilot linked all ${linked} tool calls directly to the prompt.`
                : `Copilot linked ${linked} of ${calls.length} tool calls directly to the prompt. No direct link was retained for the others.` };
        }
        if (method === "explicit-message" && prompt?.sourceEventId) return { association: "unverified",
            note: "A direct prompt link was recorded for this group, but links for individual calls were not retained." };
        if (method === "recorded-order" && prompt?.sourceEventId) return { association: "nearest-preceding",
            note: "This activity follows the saved message. Message order does not prove which request started it." };
        return { association: method === "unavailable" ? "unavailable" : "unverified",
            note: "The saved record does not establish which request started this activity." };
    }
    function correlateKickoff(prompt) {
        const current = read(prompt);
        if (["invalid-source", "unsupported-source"].includes(current.basis)) return current;
        if (current.actor === "user" && !["host-direct-input", "host-unmarked-input"].includes(current.basis) || ["conflicting-source", "system-source"].includes(current.basis)) {
            return { actor: "unknown", basis: "conflicting-source" };
        }
        return current.actor === "agent" ? current : { actor: "agent", basis: "parent-kickoff" };
    }
    function merge(previous, next) {
        if (typeof previous?.sourceEventId === "string" && previous.sourceEventId && previous.sourceEventId === next?.sourceEventId
            && (previous.sourceTimestamp !== next.sourceTimestamp || previous.text !== next.text)) {
            return { actor: "unknown", basis: "conflicting-source" };
        }
        const before = read(previous), after = read(next);
        if (before.basis === "parent-kickoff" && ["host-direct-input", "host-unmarked-input"].includes(after.basis)) return before;
        if (after.basis === "parent-kickoff" && ["host-direct-input", "host-unmarked-input"].includes(before.basis)) return after;
        if (after.basis === "conflicting-source" && !(before.actor !== "unknown"
            && previous.authorshipVersion > (next.authorshipVersion ?? 1))) return after;
        // An older rule's unclear copy, conflicting or not, yields to a sender the current rule read from the original.
        if (before.basis === "conflicting-source" && !(after.actor !== "unknown"
            && (next.authorshipVersion ?? 1) > (previous.authorshipVersion ?? 1))) return before;
        if (before.actor !== "unknown" && after.actor !== "unknown" && before.actor !== after.actor) {
            return { actor: "unknown", basis: "conflicting-source" };
        }
        if (before.actor !== "unknown" && ["invalid-source", "unsupported-source", "system-source", "conflicting-source"].includes(after.basis)
            && previous.authorshipVersion > (next.authorshipVersion ?? 1)) return before;
        if (before.issue && !after.issue && before.basis === after.basis
            && previous.authorshipVersion > (next.authorshipVersion ?? 1)) return before;
        if (["legacy-missing", "missing-source"].includes(after.basis) && before.basis !== "legacy-missing") return before;
        return after;
    }
    // Copilot app layout: a message sent without typed text, such as a pasted image, records as its original only the
    // context the app appended after the empty text: a blank line, then whole known frames, nothing else.
    // The person typed none of it. The saved original stays unchanged; screens, sizes, Search and new reports
    // read the typed text, which is empty. Frame contents stay opaque.
    const appFrameNames = ["canvas-context", "system_notification", "system_reminder"];
    function appContext(prompt) {
        const evidence = capture(prompt);
        return evidence?.conflict || evidence?.reason ? null : appFrames(prompt);
    }
    function appFrames(prompt) {
        const text = prompt?.text;
        if (typeof text !== "string" || prompt.status !== "full" || typeof prompt.sourceEventId !== "string" || !prompt.sourceEventId
            || !text.startsWith("\n\n<") || text.length > 262144) return null;
        const frames = [];
        for (let rest = text; rest;) {
            const open = rest.match(/^\n\n<([a-z][a-z0-9_-]*)>\n/);
            if (!open || !appFrameNames.includes(open[1]) || frames.length === 16) return null;
            const close = `\n</${open[1]}>`, end = rest.indexOf(close);
            if (end < 0) return null;
            const frame = rest.slice(2, end + close.length), body = rest.slice(open[0].length, end);
            if (frame.split(`<${open[1]}>`).length !== 2 || frame.split(`</${open[1]}>`).length !== 2
                || open[1] === "canvas-context" && !body.split("\n").every(line => /^- name="[^"\n]*"/.test(line))) return null;
            frames.push({ name: open[1], text: frame, ...(open[1] === "canvas-context" ? { canvases: body.split("\n").length } : {}) });
            rest = rest.slice(end + close.length);
        }
        return { version: 1, frames };
    }
    function typedText(prompt) {
        return appContext(prompt) ? "" : prompt?.text;
    }
    function appContextSummary(context) {
        const canvases = context.frames.reduce((n, frame) => n + (frame.canvases ?? 0), 0);
        const parts = [...canvases ? [canvases === 1 ? "an open canvas" : `${canvases} open canvases`] : [],
            ...context.frames.some(frame => frame.name === "system_notification") ? ["a notice"] : [],
            ...context.frames.some(frame => frame.name === "system_reminder") ? ["a reminder"] : []];
        return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
    }
    function capture(prompt) {
        const value = prompt?.capture;
        if (value === undefined) return null;
        const reasons = [null, "credential-excluded", "unsupported-content", "malformed-line", "oversized-line",
            "initial-window", "context-evicted", "unlinked", "ambiguous-link", "unavailable"];
        if (!value || value.version !== 1 || Object.keys(value).some(key =>
            !["version", "kind", "original", "hostContext", "reason", "conflict"].includes(key))
            || !["message", "automatic-continuation", "unknown"].includes(value.kind)
            || !["recorded", "empty", "unavailable"].includes(value.original)
            || !["not-collected", "empty", "absent", "unknown"].includes(value.hostContext)
            || !reasons.includes(value.reason) || value.conflict !== undefined && typeof value.conflict !== "boolean") {
            return { version: 1, kind: "unknown", original: "unavailable", hostContext: "unknown", reason: "unavailable" };
        }
        const actual = prompt.status === "unavailable" || typeof prompt.text !== "string"
            || prompt.status !== "full" && !prompt.text.trim() ? "unavailable"
            : prompt.text.trim() ? "recorded" : "empty";
        return { ...value, original: actual, reason: actual !== value.original ? "unavailable" : value.reason };
    }
    function availability(prompt) {
        const evidence = capture(prompt), text = prompt?.status !== "unavailable" && typeof prompt?.text === "string" && prompt.text.trim();
        const context = appContext(prompt);
        if (context) return { state: "empty", notice: `Sent without typed text. The Copilot app added ${appContextSummary(context)}.` };
        if (text) return { state: "recorded", notice: evidence?.reason === "ambiguous-link"
            ? "Recorded message links disagree. The first saved association is shown."
            : evidence?.conflict ? "The source changed this message. The first saved text is shown." : null };
        if (evidence?.conflict) return { state: "unavailable", notice: "The source changed this message. The first saved message had no text." };
        if (prompt?.status === "full" && typeof prompt.text === "string" && !prompt.text.trim()
            && (evidence?.kind === "automatic-continuation" && evidence.original === "empty" && evidence.reason === null
                || !evidence && read(prompt).basis === "autopilot")) {
            return { state: "automatic", notice: "No new message was sent." };
        }
        const notices = {
            "credential-excluded": "Prompt text was excluded for privacy.",
            "unsupported-content": "The recorded message format is not supported.",
            "malformed-line": "Prompt unavailable: a saved history entry could not be read.",
            "oversized-line": "Prompt unavailable: a saved history entry exceeded the read limit.",
            "initial-window": "Prompt unavailable: the beginning of this history was outside the read window.",
            "context-evicted": "Prompt unavailable: earlier message context exceeded the saved limit.",
            "unlinked": "No message could be linked to this activity.",
            "ambiguous-link": "The recorded message links disagree; no prompt was chosen.",
        };
        if (evidence?.reason && notices[evidence.reason]) return {
            state: ["unlinked", "ambiguous-link", "credential-excluded"].includes(evidence.reason) ? "unavailable" : "gap",
            notice: notices[evidence.reason],
        };
        if (evidence?.original === "empty" && evidence.reason === null) return { state: "empty", notice: "The recorded message was empty." };
        return { state: "unavailable", notice: prompt?.status === "full" && typeof prompt.text === "string"
            ? "No prompt text retained" : "Prompt text unavailable" };
    }
    function display(prompt, options = {}) {
        const state = availability(prompt);
        const noNewMessage = state.state === "automatic" || prompt?.activityState === "automatic"
            && prompt.status === "unavailable" && prompt.text === null && prompt.availabilityNote === "No new message was sent.";
        const captured = capture(prompt);
        const automatic = noNewMessage || state.state === "recorded" && (read(prompt).basis === "autopilot"
            || captured?.kind === "automatic-continuation" && captured.reason === null && !captured.conflict);
        return { label: automatic ? `${read(prompt).actor === "agent" ? "Agent prompt" : screen || options.twoSenders ? "Prompt" : unknownLabel} (automatic continuation)`
            : label(prompt, options),
            notice: noNewMessage ? "Work continued without a new message." : state.notice, automatic };
    }
    function iconRole(actor) {
        return actor === "user" ? "account" : actor === "agent" ? "report-agent" : "unobserved";
    }
    return { version, actors, unknownLabel, reportOptions, iconRole, interactionIdentity, selection, filterValue, validSelection, selectionLabel, originKind, read, portable, fromEvent, reviewEvent, label, display, reason, unverifiedReason, senderProblem, savedVersion, senderNote, requestLink, correlateKickoff, merge, capture, availability, appContext, typedText };
}

export const promptAuthorship = createPromptAuthorship();

// Original text is immutable; legacy copies must not acquire inferred capture facts.
export function mergePromptMetadata(prior, next) {
    return {
        ...prior, authorship: promptAuthorship.merge(prior, next),
        ...(next.authorshipVersion ? { authorshipVersion: Math.max(prior.authorshipVersion ?? 1, next.authorshipVersion) } : {}),
        ...(prior.capture && (prior.text !== next.text || prior.sourceTimestamp !== next.sourceTimestamp || next.capture?.conflict
            || next.capture?.reason === "ambiguous-link")
            ? { capture: { ...promptAuthorship.capture(prior),
                ...(prior.text !== next.text || prior.sourceTimestamp !== next.sourceTimestamp || next.capture?.conflict ? { conflict: true } : {}),
                ...(next.capture?.reason === "ambiguous-link" ? { reason: "ambiguous-link" } : {}) } } : {}),
    };
}

// A legacy copy without a source message whose every call has the same tool and request as exactly one call in exactly one
// interaction WIRE collected from the same chat. Same tool and request isn't a call identity, so the copy stays a separate
// record with its own unread sender; this only says where WIRE also holds those calls.
export function collectedCopies(records) {
    const stable = value => JSON.stringify(value, (key, item) => item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
    const call = c => JSON.stringify([c?.tool ?? null, stable(c?.requestArgs ?? null)]);
    const collected = records.filter(r => r.workloadKind === "recorded-history" && !r.isLegacy && r.toolCalls?.length);
    const result = new Map();
    for (const record of records) {
        if (record.isLegacy !== true || record.userPrompt?.sourceEventId || !record.toolCalls?.length
            || typeof record.sourceSessionId !== "string" || !record.sourceSessionId) continue;
        const wanted = record.toolCalls.map(call);
        const matches = collected.filter(other => other.sourceSessionId === record.sourceSessionId
            && wanted.every(key => other.toolCalls.filter(c => call(c) === key).length === 1));
        if (matches.length === 1) result.set(record.scenarioId, matches[0].scenarioId);
    }
    return result;
}

export function promptAvailabilityFields(prompt) {
    const availability = promptAuthorship.availability(prompt);
    return prompt?.capture || availability.state === "automatic"
        ? { activityState: availability.state, ...(availability.notice ? { availabilityNote: availability.notice } : {}) } : {};
}

export function promptCapture(event, reason = null) {
    const data = event?.data ?? {};
    return {
        version: 1,
        kind: data.isAutopilotContinuation === true || data.source === "autopilot" ? "automatic-continuation" : "message",
        original: reason || typeof data.content !== "string" ? "unavailable" : data.content.trim() ? "recorded" : "empty",
        hostContext: typeof data.transformedContent === "string" ? data.transformedContent.length ? "not-collected" : "empty"
            : data.transformedContent === undefined ? "absent" : "unknown",
        reason: reason ?? (typeof data.content !== "string" ? "unsupported-content" : null),
    };
}

// Undefined means a verified prefix is still being read; null means its boundary is unavailable.
export function observeFirstPrompt(previous, event) {
    if (previous !== undefined) return previous;
    if (!event || typeof event !== "object" || Array.isArray(event) || typeof event.type !== "string") return null;
    if (event.type !== "user.message") return undefined;
    return typeof event.id === "string" && event.id ? event.id : null;
}

export function promptRecord(event, context) {
    if (!event) return { text: null, status: "unavailable", provenance: "unavailable",
        authorship: { actor: "unknown", basis: "missing-source" } };
    const text = event.data?.content;
    return {
        text: typeof text === "string" ? text : null,
        status: typeof text === "string" ? "full" : "unavailable",
        provenance: "recorded-user-message-origin-unverified",
        authorship: event.data?.wirePromptAuthorship === undefined ? promptAuthorship.fromEvent(event, context)
            : promptAuthorship.read({ authorship: event.data.wirePromptAuthorship }),
        authorshipVersion: event.data?.wirePromptAuthorship === undefined ? promptAuthorship.version
            : event.data.wirePromptAuthorshipVersion ?? 1,
        sourceEventId: event.id, sourceTimestamp: event.timestamp,
        ...(event.data?.wirePromptCapture ? { capture: promptAuthorship.capture({
            capture: event.data.wirePromptCapture, text: typeof text === "string" ? text : null,
            status: typeof text === "string" ? "full" : "unavailable",
        }) } : {}),
    };
}
