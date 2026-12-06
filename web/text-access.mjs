// Presentation only: callers supply the authorized text, never a lookup for hidden originals.
export function createTextAccess(ux, presentation, authorship, metadata, messageText, problemNote) {
    const bindings = new WeakMap();
    const promptReveals = new WeakMap();
    function clearOwnedContent(owner, preserveRootId = false) {
        for (const element of [owner, ...owner.querySelectorAll("*")]) {
            messageText?.release(element);
            if (element.matches("button")) element.disabled = true;
            if (element.hasAttribute("tabindex")) element.tabIndex = -1;
            for (const name of ["aria-label", "title", "data-ux-tooltip", "data-view-key", "data-prompt-actor",
                "aria-controls", "aria-labelledby", "aria-describedby", "id", "href"]) {
                if (name === "id" && element === owner && preserveRootId) continue;
                const attribute = element.getAttributeNode(name);
                if (attribute) { attribute.value = ""; element.removeAttributeNode(attribute); }
            }
        }
        const contents = owner.ownerDocument.createTreeWalker(owner, NodeFilter.SHOW_TEXT);
        while (contents.nextNode()) contents.currentNode.data = "";
        owner.replaceChildren();
    }
    const caption = (source, options) => authorship?.display?.(source, options).label ?? authorship?.label(source, options) ?? "Prompt";
    function retained(source) {
        // Only what the person typed; context the Copilot app added is shown separately and never as their words.
        const text = authorship?.typedText ? authorship.typedText(source) : source?.text;
        return source?.status !== "unavailable" && typeof text === "string" && text.trim() ? text : null;
    }
    function describePrompt(source) {
        const availability = authorship?.availability?.(source);
        const display = authorship?.display?.(source);
        if (retained(source) !== null) return { hasText: true, label: caption(source), notice: availability?.notice ?? null,
            automatic: display?.automatic ?? false };
        if (authorship?.appContext?.(source)) return { hasText: false, automatic: false, appContext: true, label: caption(source), notice: availability.notice };
        const author = authorship?.read(source), empty = source?.status === "full"
            && typeof source.text === "string" && !source.text.trim();
        // What the collector recorded as an automatic continuation stays one, whatever whitespace the host kept.
        if (empty && source.text.length && availability?.state !== "automatic" && !authorship?.capture?.(source)?.reason && !source.capture?.conflict) {
            return { hasText: false, automatic: false, label: caption(source), notice: "The recorded prompt contains only whitespace." };
        }
        const automatic = availability ? availability.state === "automatic" : empty && author?.basis === "autopilot";
        return {
            hasText: false, automatic,
            label: automatic ? display?.label ?? `${author?.actor === "agent" ? "Agent prompt" : "Prompt"} (automatic continuation)`
                : author?.actor === "user" ? "Human activity" : author?.actor === "agent" ? "Agent activity" : "Activity",
            notice: automatic ? "Work continued without a new message." : availability?.notice ?? (empty ? "No prompt text retained" : "Prompt text unavailable"),
        };
    }
    function excerpt(source, limit = 170) {
        const retainedText = retained(source);
        if (retainedText === null) return authorship?.availability?.(source).state === "automatic" ? describePrompt(source).label
            : authorship?.appContext?.(source) ? "No typed text" : "Prompt not available";
        // Compact labels show what Markdown says, not its syntax; the exact text stays in the reader and Copy.
        const text = messageText?.project(retainedText) ?? retainedText;
        const compact = text.replace(/\s+/gu, " ").trim();
        if (limit === Infinity) return compact;
        const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(compact);
        let end = compact.length, count = 0;
        for (const part of graphemes) {
            if (count++ === limit) { end = part.index; break; }
        }
        if (end < compact.length && /\S/u.test(compact[end])) {
            const boundary = compact.slice(0, end).search(/\s+\S*$/u);
            if (boundary > 0) end = boundary;
        }
        if (end === compact.length) return compact;
        // Omission is display metadata, not punctuation belonging to the retained prompt.
        const prefix = compact.slice(0, end).trimEnd()
            .replace(/(?:\s+(?:[-=]+>|<[-=]+|[\u2190-\u21ff]))?[\s.,;:!?\u2026]*$/u, "");
        return (prefix || compact.slice(0, end).trimEnd()) + "\u00a0\u2026";
    }
    function renderExcerpt(source, limit = 170) {
        return exactFragment(excerpt(source, limit));
    }
    function exactFragment(text) {
        const fragment = document.createDocumentFragment();
        const identifiers = /(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![\p{L}\p{N}_-])/giu;
        let cursor = 0;
        for (const match of text.matchAll(identifiers)) {
            // Separate an adjacent prose word visually, not inside paths or longer opaque identifiers.
            if (!/(?:^|[\s(\[{"'\u2018\u201c])\p{L}+$/u.test(text.slice(0, match.index))) continue;
            const identifier = document.createElement("span");
            identifier.className = "text-preview-identifier";
            identifier.textContent = match[0];
            fragment.append(text.slice(cursor, match.index), identifier);
            cursor = match.index + match[0].length;
        }
        fragment.append(text.slice(cursor));
        return fragment;
    }
    function renderCardPreview(source, { openPrompt, home = false } = {}) {
        const node = document.createElement("div");
        node.className = "request-card-prompt";
        node.dataset.cardPreview = "";
        const original = retained(source) ?? "";
        const projected = original && messageText?.project(original);
        if (home) {
            const passage = document.createElement("span");
            passage.className = "card-excerpt";
            passage.append(exactFragment(projected ?? original));
            if (projected == null && messageText) messageText.preview(passage, original);
            node.append(passage);
            bindings.set(node, () => clearOwnedContent(node));
            return node;
        }
        if (projected) {
            const link = openPrompt ? openPrompt(original) : null;
            (link ?? node).replaceChildren(exactFragment(projected));
            if (link) node.append(link);
            bindings.set(node, () => clearOwnedContent(node));
            return node;
        }
        // Only a single blank-line-delimited block of explicitly quoted lines, between
        // ordinary passages. Don't interpret code, indentation or a partial record.
        const blocks = original.split(/(\r?\n[ \t]*\r?\n)/u);
        const quotes = blocks.filter((part, i) => !(i % 2) && /^> /u.test(part));
        const quoted = source?.status === "full" && openPrompt && quotes.length === 1
            && !/(?:```|~~~)|^(?: {4}|\t)/mu.test(original) && quotes[0].split(/\r?\n/u).every(line => line.startsWith("> "))
            ? blocks.indexOf(quotes[0]) : -1;
        if (quoted > 0 && quoted < blocks.length - 1 && blocks[0].trim() && blocks.at(-1).trim()) {
            const details = document.createElement("details"), summary = document.createElement("summary");
            summary.textContent = `Quoted passage (${quotes[0].split(/\r?\n/u).length} lines)`;
            details.className = "card-quotation";
            details.append(summary, document.createTextNode(quotes[0]));
            const link = openPrompt(blocks.slice(0, quoted - 1).join(""));
            link.replaceChildren(exactFragment(link.textContent));
            node.append(link, details, exactFragment(blocks.slice(quoted + 2).join("")));
        } else if (openPrompt) {
            const link = openPrompt(original);
            link.replaceChildren(exactFragment(original));
            messageText?.preview(link, original);
            node.append(link);
        } else node.append(exactFragment(original));
        bindings.set(node, () => clearOwnedContent(node));
        return node;
    }
    function render(source, { key, navigationNode, label, copyLabel, allowCopy = true, mode = "preview", notice, copyNoticeId, subject = "request", originKind, initialOpen, contentFirst = false, compactProvenance = false, inlinePreview = false, visibility, actionsHost, headingLabel, previewActions, scenario }) {
        if (typeof key !== "string" || !key) throw new TypeError("Text access needs a stable presentation key.");
        if (!["request", "response"].includes(subject)) throw new TypeError("Unsupported private text subject.");
        const promptLabel = caption(source, { originKind }), noun = subject === "response" ? "response" : "prompt";
        const complete = mode === "complete", partial = ["partial", "truncated"].includes(source?.status);
        const inline = inlinePreview && !complete;
        const initiallyOpen = initialOpen ?? (complete && (subject === "response" || retained(source)?.length <= 1200));
        label ??= "Read " + (complete ? "" : partial ? "retained " : "full ") + noun;
        copyLabel ??= "Copy " + noun;
        let text = retained(source), preview = text === null && subject === "response" ? "Original not available" : excerpt(source);
        let released = false, cleared = false, control = null, onToggle = null, unsubscribe = null, releasePreview = null;
        const authorNote = label => metadata.item(label, { helpLabel: "prompt author", help: authorship.unverifiedReason(source) });
        const authorGap = subject === "request" && authorship?.read(source).actor === "unknown" ? authorship.unverifiedReason(source) : null;
        const root = document.createElement("div");
        root.className = "full-text" + (complete ? " full-text-complete" : "") + (complete && contentFirst ? " full-text-content-first" : "");
        if (visibility) root.classList.add("reader-owned-text");
        root.dataset.textSubject = subject;
        root.dataset.viewKey = "text:" + key;
        const header = document.createElement("div");
        header.className = "full-text-header";
        const readerActions = document.createElement("div");
        readerActions.className = "full-text-reader-actions";
        const qualifiers = document.createElement("div");
        qualifiers.className = "full-text-qualifiers";
        const heading = document.createElement(visibility && subject === "response" && actionsHost ? "span"
            : subject === "response" && !contentFirst ? "h3" : "h2");
        heading.id = "text-heading-" + encodeURIComponent(key);
        heading.textContent = headingLabel ?? (subject === "response" ? contentFirst ? "Recorded response" : "Retained response text"
            : complete && text === null ? describePrompt(source).label : promptLabel);
        if (visibility && subject === "request" && authorship?.read(source).actor === "unknown"
            && !authorship?.display?.(source).automatic) heading.textContent = "Prompt";
        if (visibility && subject === "response" && actionsHost) heading.classList.add("visually-hidden");
        if (subject === "request") heading.dataset.promptActor = authorship?.read(source).actor ?? "unknown";
        if (complete) {
            header.append(heading);
            if (contentFirst) {
                if (allowCopy) {
                    if (actionsHost) actionsHost.append(readerActions);
                    else header.append(readerActions);
                }
                header.append(qualifiers);
            }
            root.append(header);
        }
        if (complete && subject === "request" && (authorship?.read(source).actor ?? "unknown") === "unknown") {
            if (contentFirst && authorship && problemNote) qualifiers.append(problemNote(source, scenario));
            else {
                const author = authorship && !contentFirst ? authorNote(authorGap) : document.createElement("span");
                author.classList.add("reader-state");
                if (contentFirst || !authorship) author.textContent = authorship ? authorGap : "WIRE couldn't read who sent this prompt.";
                (contentFirst ? qualifiers : header).append(author);
            }
        }
        const reading = document.createElement("p");
        reading.id = "text-excerpt-" + encodeURIComponent(key);
        reading.classList.add(complete ? "full-text-unavailable" : "full-text-preview");
        if (!complete && text !== null) reading.append(renderExcerpt(source));
        else reading.textContent = complete && text !== null ? `${noun === "prompt" ? "Prompt" : "Response"} text is hidden.`
            : complete && subject === "request" ? describePrompt(source).notice.replace(/\.?$/, ".") : preview;
        const passage = inline ? document.createElement("div") : root;
        if (inline) {
            passage.className = "full-text-passage";
            root.append(passage);
        }
        passage.append(reading);
        // The Copilot app's own additions stay readable but are never presented as the person's words.
        const added = complete && subject === "request" ? authorship?.appContext?.(source) : null;
        if (added) {
            const disclosure = document.createElement("details"), summary = document.createElement("summary");
            const addedText = document.createElement("pre");
            disclosure.className = "reader-app-context";
            summary.textContent = "Added by the Copilot app";
            addedText.className = "reader-app-context-text";
            addedText.textContent = added.frames.map(frame => frame.text).join("\n\n");
            disclosure.append(summary, addedText);
            passage.append(disclosure);
        }
        if (complete && subject === "request" && text !== null && describePrompt(source).notice) {
            const note = document.createElement("p");
            note.className = "full-text-availability";
            note.textContent = describePrompt(source).notice;
            root.append(note);
        }
        let previewState;
        if (!complete) {
            const provenance = document.createElement("div");
            provenance.className = "full-text-provenance";
            const unverified = subject === "request" && authorship?.read(source).actor === "unknown";
            const hint = unverified ? authorNote(compactProvenance ? "Prompt" : heading.textContent + " / " + authorGap) : document.createElement("span");
            hint.classList.add("full-text-preview-label");
            if (!unverified) hint.textContent = heading.textContent;
            hint.dataset.promptActor = authorship?.read(source).actor ?? "unknown";
            provenance.append(hint);
            root.prepend(provenance);
            if (!inline && text !== null && text !== preview) {
                previewState = document.createElement("p");
                previewState.className = "full-text-preview-state";
                previewState.textContent = partial ? "Preview / retained fragment" : `Preview / full retained ${noun} available`;
                root.append(previewState);
            }
        }
        if (source?.status === "partial" || source?.status === "truncated") {
            const note = document.createElement("p");
            note.className = complete ? "reader-state reader-state-partial" : "full-text-availability";
            note.textContent = complete ? "Partial text" : "Only part of the original was recorded. Missing text is not reconstructed.";
            if (complete) {
                (contentFirst ? qualifiers : header).append(note);
                const explanation = document.createElement("p");
                explanation.className = "full-text-availability";
                explanation.textContent = "Only part of the original was recorded. Missing text is not reconstructed.";
                if (!contentFirst) root.append(explanation);
            } else root.append(note);
        }
        if (complete && !contentFirst && allowCopy) header.append(readerActions);
        let details;
        if (complete && !contentFirst && (allowCopy || subject === "request" && authorship || notice)) {
            details = document.createElement("details");
            details.className = "reader-details";
            const summary = document.createElement("summary");
            summary.textContent = `About this ${noun}${allowCopy ? " & copying" : ""}`;
            details.append(summary);
            if (subject === "request" && authorship) {
                const reason = document.createElement("p");
                reason.textContent = authorship.reason(source);
                details.append(reason);
            }
            if (allowCopy || notice) {
                const explanation = document.createElement("p");
                explanation.textContent = !allowCopy ? notice : text === null ? `No ${noun} text is available to copy.` : notice
                    ?? `Copy includes the complete retained ${noun} text only, without masking. Other apps and clipboard history may access your system clipboard.`;
                details.append(explanation);
            }
            root.append(details);
        }
        const actions = document.createElement("div");
        actions.className = "full-text-actions";
        if (navigationNode) {
            navigationNode.classList.add("button-link");
            navigationNode.setAttribute("aria-describedby", reading.id);
            actions.append(navigationNode);
            root.append(actions);
        }
        bindings.set(root, () => {
            if (cleared) return;
            released = true;
            releasePreview?.();
            promptReveals.delete(root);
            source = text = preview = notice = label = copyLabel = headingLabel = null;
            control?.removeEventListener("click", onToggle);
            unsubscribe?.();
            unsubscribe = null;
            visibility = navigationNode = actionsHost = previewActions = null;
            for (const owner of [root, readerActions]) clearOwnedContent(owner, true);
            readerActions.remove();
            cleared = true;
        });
        if (text === null || !complete && text === preview) return root;
        control = document.createElement("button");
        control.type = "button";
        control.className = "full-text-toggle";
        control.id = "text-toggle-" + encodeURIComponent(key);
        const bodyId = "text-body-" + encodeURIComponent(key), stateKey = "text:" + key;
        control.setAttribute("aria-controls", bodyId);
        if (complete) {
            if (!visibility) readerActions.append(control);
            if (!allowCopy && readerActions.childElementCount) {
                if (contentFirst && actionsHost) actionsHost.append(readerActions);
                else header.append(readerActions);
            }
        }
        else if (inline) passage.append(document.createTextNode(" "), control);
        else {
            actions.append(control);
            if (!actions.parentNode) root.append(actions);
        }
        function previewPrompt(pre) {
            const stateKey = "prompt-preview:" + key;
            const toggle = document.createElement("button"), chevron = ux.icon("disclosure");
            pre.id = "text-content-" + encodeURIComponent(key);
            toggle.type = "button";
            toggle.className = "quiet prompt-preview-toggle";
            const caption = document.createElement("span");
            toggle.append(caption, chevron);
            toggle.setAttribute("aria-controls", pre.id);
            toggle.id = "prompt-preview-toggle-" + encodeURIComponent(key);
            let active = true;
            const current = () => active && !released && root.isConnected
                && (!visibility || visibility.isCurrent() && visibility.isOpen());
            function measure() {
                if (!current() || !pre.clientWidth) return;
                const overflow = pre.scrollHeight > parseFloat(getComputedStyle(pre).lineHeight) * 6 + 1;
                const open = presentation.isOpen(stateKey, false);
                const focused = document.activeElement === toggle;
                pre.classList.toggle("prompt-preview-clamped", overflow && !open);
                if (overflow) {
                    if (!toggle.parentNode) previewActions.prepend(toggle);
                    caption.textContent = open ? "Show less" : "Show full prompt";
                    toggle.setAttribute("aria-expanded", String(open));
                } else toggle.remove();
                if (!overflow && focused) pre.focus({ preventScroll: true });
            }
            function setExpanded(open, focus = false) {
                if (!current()) return;
                presentation.setOpen(stateKey, open);
                measure();
                if (focus) {
                    // Keep the one outer reader scroll owner; do not jump to the end of the expanded text.
                    const scroller = root.closest("#contextSidebarBody");
                    if (scroller) scroller.scrollTop = 0;
                    (toggle.isConnected ? toggle : pre).focus({ preventScroll: true });
                }
            }
            const onPreviewToggle = () => setExpanded(!presentation.isOpen(stateKey, false), true);
            toggle.addEventListener("click", onPreviewToggle);
            promptReveals.set(root, { reveal: () => setExpanded(true), measure });
            const observer = new ResizeObserver(measure);
            observer.observe(pre);
            document.fonts.ready.then(measure);
            document.fonts.addEventListener("loadingdone", measure);
            measure();
            return () => {
                active = false;
                observer.disconnect();
                document.fonts.removeEventListener("loadingdone", measure);
                promptReveals.delete(root);
                toggle.remove();
                toggle.removeEventListener("click", onPreviewToggle);
                clearOwnedContent(toggle);
            };
        }
        function paint(initial = false) {
            if (released || !initial && !root.isConnected || visibility?.isCurrent && !visibility.isCurrent()) return;
            releasePreview?.();
            releasePreview = null;
            const open = visibility ? visibility.isOpen() : presentation.isOpen(stateKey, initiallyOpen);
            control.setAttribute("aria-expanded", String(open));
            const actionLabel = inline ? open ? "Read less" : "Read more" : open ? "Hide " + noun : label;
            ux.utility(control, open ? "hide" : "read", actionLabel, open ? "Hide " + noun : "Read " + noun);
            reading.hidden = open;
            if (previewState) previewState.hidden = open;
            for (const previous of [root.querySelector(".full-text-body"),
                ...readerActions.querySelectorAll(".ux-copy,.ux-copy-status,.reader-copy-scope")]) {
                if (!previous) continue;
                clearOwnedContent(previous);
                previous.remove();
            }
            if (open) {
                const body = document.createElement("div");
                body.id = bodyId;
                body.className = "full-text-body";
                if (complete) {
                    body.setAttribute("role", "region");
                    body.setAttribute("aria-labelledby", heading.id);
                }
                const noticeId = "text-notice-" + encodeURIComponent(key);
                if (notice && (!complete || !allowCopy && contentFirst)) {
                    const privacy = document.createElement("p");
                    privacy.id = noticeId;
                    privacy.className = complete ? "full-text-privacy" : "context-help-note";
                    privacy.textContent = notice;
                    body.append(privacy);
                }
                if (complete || !allowCopy) {
                    // Message prose renders Markdown when it has structure; plain text stays exact. Copy always uses the original.
                    const pre = messageText ? messageText.render(text, { onFormat: () => { if (!released && root.isConnected) paint(); } })
                        : document.createElement("pre");
                    const formatted = pre.dataset.messageFormat === "markdown";
                    pre.classList.add("full-text-content");
                    pre.tabIndex = 0;
                    pre.setAttribute("aria-label", (formatted ? "Recorded " : "Exact recorded ") + noun + (formatted ? "" : " text"));
                    if (messageText) {
                        const releaseFormatted = releasePreview;
                        releasePreview = () => { messageText.release(pre); releaseFormatted?.(); };
                    } else pre.textContent = text;
                    if (allowCopy) {
                        const copy = ux.copyButton({ label: copyLabel,
                            getText: () => !released && root.isConnected && root.contains(pre) && pre.isConnected
                                && (!visibility || visibility.isCurrent() && visibility.isOpen()) ? messageText ? text : pre.textContent : null,
                            tooltip: "Copy original " + noun + " (unmasked)" });
                        const scope = document.createElement("span");
                        scope.id = noticeId;
                        scope.className = contentFirst ? "visually-hidden reader-copy-scope" : "reader-copy-scope";
                        scope.hidden = contentFirst;
                        scope.textContent = "Copies original text, unmasked.";
                        copy.setAttribute("aria-describedby", copyNoticeId ?? noticeId);
                        readerActions.append(copy);
                        if (!copyNoticeId) readerActions.append(scope);
                    }
                    body.append(pre);
                    if (previewActions && complete && subject === "request") {
                        const releaseFormatted = releasePreview, releaseClamp = previewPrompt(pre);
                        releasePreview = () => { releaseClamp(); releaseFormatted?.(); };
                    }
                } else {
                    body.append(ux.codeBlock(text, { label: subject === "response" ? "Exact retained text / local only" : promptLabel + " / local only", copyLabel, prose: true, ...(notice ? { tooltip: notice } : {}) }));
                }
                if (inline) passage.insertBefore(body, control);
                else if (complete && contentFirst) reading.after(body);
                else root.insertBefore(body, details ?? null);
            }
        }
        onToggle = event => {
            if (released || !root.isConnected || visibility?.isCurrent && !visibility.isCurrent()) return;
            event.preventDefault();
            event.stopPropagation();
            presentation.setOpen(stateKey, !presentation.isOpen(stateKey, initiallyOpen));
            paint();
        };
        control.addEventListener("click", onToggle);
        unsubscribe = visibility?.subscribe(() => paint());
        paint(true);
        return root;
    }
    return { excerpt, renderExcerpt, renderCardPreview, render, caption, describePrompt,
        formatReady: () => messageText?.ready() ?? Promise.resolve(),
        revealPrompt(root) { promptReveals.get(root)?.reveal(); },
        measurePrompt(root) { promptReveals.get(root)?.measure(); },
        release(root) { bindings.get(root)?.(); bindings.delete(root); },
        isOpen: (key, initial = true) => presentation.isOpen("text:" + key, initial),
        setOpen: (key, open) => presentation.setOpen("text:" + key, open) };
}
