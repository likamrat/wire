// Rendering only: all membership, counts, rates and timing arrive from the retained projection.
export function mountTrendsChart({ root, tooltip, color, authorIcon, onSelect, onInspect, onWindow, formatDate, formatAxisDate, weekContext, canInspect, missingTokens }) {
    const doc = root.ownerDocument, ns = "http://www.w3.org/2000/svg";
    let scene = null, active = null, frame = 0, closeTimer = 0, dismissed = null, restoringFocus = false, userScrolling = false;
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format;
    const milliseconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 20 }).format;
    const rate = value => value === null ? "Unavailable" : `${number(value)}%`;
    const svgNode = (tag, attrs = {}, text) => {
        const node = doc.createElementNS(ns, tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const element = (tag, cls, text) => {
        const node = doc.createElement(tag); node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const metric = (value, family, mode) => family.startsWith("pair-") ? value.amount : family === "timing" ? value.id === "p95" ? value.p95Ms : value.medianMs
        : family === "prompt-size" ? value[mode].median
        : family === "usage" ? value.total : family === "tools" && mode === "reach" ? value.reach : mode === "count" ? value.count : value.percent;
    const unitFor = (family, mode) => family === "usage" || family === "pair-tokens" ? "tokens" : mode === "reach" || ["authors", "models", "problems", "pair-interactions"].includes(family) ? "interactions" : "calls";
    const quantity = (n, plural) => `${number(n)} ${n === 1 ? plural.slice(0, -1) : plural}`;
    const reading = (amount, family, mode) => amount === null ? "Unavailable" : family === "timing" || family === "pair-ms" ? `${milliseconds(amount)} ms`
        : family === "prompt-size" ? mode === "characters" ? quantity(amount, "characters") : amount < 1000 ? quantity(amount, "bytes") : `${(amount / 1000).toFixed(1)} kB`
        : mode === "count" || unitFor(family, mode) === "tokens" ? quantity(amount, unitFor(family, mode)) : rate(amount);
    const plotted = (data, family, mode, options = {}) => Math.max(1, options.sharedMaximum ?? 0,
        ...data.days.map(day => Math.max(0, ...day.values[family].map(value => metric(value, family, mode) ?? 0))));
    // Durations use one unit per chart, as in the call reader: milliseconds below a second, seconds otherwise.
    // Exact readings keep the recorded milliseconds.
    const durationDivisor = (family, maximum) => (family === "timing" || family === "pair-ms") && maximum >= 1000 ? 1000 : 1;
    const seconds = [1, 3].map(digits => new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format);
    function durationUnit(data, family, mode, options) {
        return durationDivisor(family, plotted(data, family, mode, options)) === 1000 ? "seconds" : "milliseconds";
    }
    function erase(node) {
        const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) text.data = "";
        // Detach before blanking: an attached SVG geometry attribute set to "" is reparsed and logs an error.
        for (const child of node.querySelectorAll("*")) for (const attribute of [...child.attributes]) {
            child.removeAttributeNode(attribute); attribute.value = "";
        }
        node.replaceChildren();
    }
    function hide({ preserveDismissed = false } = {}) {
        cancelAnimationFrame(frame); clearTimeout(closeTimer); frame = 0;
        active?.point.node.removeAttribute("aria-describedby");
        active = null;
        if (tooltip.dataset.chart === root.id) {
            tooltip.hidden = true; tooltip.classList.remove("open");
            erase(tooltip); delete tooltip.dataset.chart;
        }
        root.querySelector(".trends-mark-focus")?.replaceChildren();
        root.querySelector("[data-trend-reading]")?.removeAttribute("data-trend-reading");
        emphasize(null);
        if (!preserveDismissed) dismissed = null;
    }
    function emphasize(id) {
        if (scene?.emphasized === id) return;
        const nodes = [...root.querySelectorAll("[data-trend-line],[data-trend-mark]")];
        if (!canInspect() || !nodes.some(node => node.dataset.series === id)) id = null;
        if (scene) scene.emphasized = id;
        for (const node of nodes) {
            // Reading recedes the other series; the read line keeps its exact width.
            node.style.opacity = id && node.dataset.series !== id ? ".22" : "1";
        }
    }
    function outline(point, stroke, weight) {
        return point.rect ? svgNode("rect", { ...point.rect, fill: "none", stroke, "stroke-width": weight })
            : svgNode("circle", { cx: point.x, cy: point.y, r: 6, fill: "none", stroke, "stroke-width": weight });
    }
    function select(selection) {
        if (!scene || !canInspect()) return;
        scene.selection = selection;
        const overlay = root.querySelector(".trends-mark-selection");
        if (!overlay) return;
        overlay.replaceChildren();
        root.querySelector('[data-trend-mark][aria-pressed=true]')?.setAttribute("aria-pressed", "false");
        const point = scene.points.find(point => point.id === selection?.id && scene.data.days[point.index].date === selection.date);
        if (!point) return;
        point.node.setAttribute("aria-pressed", "true");
        overlay.append(outline(point, "var(--ink)", 2));
    }
    function facts(parent, rows) {
        const list = element("dl", "trends-tip-facts");
        for (const [label, value] of rows) list.append(element("dt", "", label), element("dd", "", String(value)));
        parent.append(list);
    }
    // Lines can coincide; grouped columns share a single zero or missing marker.
    // Repeated taps at that coordinate still reach each underlying reading.
    function coincident(point) {
        return scene.chartType === "lines" || point.column < 0
            ? scene.points.filter(other => other.index === point.index && other.amount === point.amount && other.x === point.x) : [];
    }
    function show(point, { pinned = false } = {}) {
        if (!canInspect() || !scene || !point || root.hidden || !root.checkVisibility()) return;
        const day = scene.data.days[point.index], value = point.value;
        const key = `${day.date}:${point.id}`;
        if (dismissed === key) return;
        dismissed = null;
        clearTimeout(closeTimer);
        if (active?.identity === key && !pinned) return;
        active?.point.node.removeAttribute("aria-describedby");
        onInspect();
        active = { identity: key, point };
        tooltip.dataset.chart = root.id;
        erase(tooltip);
        const heading = element("div", "trends-tip-heading");
        const label = element("span", "trends-tip-series", value.label);
        if (["authors", "prompt-size"].includes(scene.family)) label.prepend(authorIcon(point.id));
        else {
            const sample = svgNode("svg", { class: "trends-sample", viewBox: "0 0 36 16", "aria-hidden": "true" });
            sample.append(svgNode("line", { x1: 1, x2: 35, y1: 8, y2: 8, stroke: color(point.id, scene.family), "stroke-width": 3 }));
            label.prepend(sample);
        }
        heading.append(label, element("span", "muted", formatDate(day.date)));
        tooltip.append(heading);
        const denominator = scene.family === "tools" && scene.mode === "reach" ? value.reachEligible : value.eligible;
        const numerator = scene.family === "tools" && scene.mode === "reach" ? value.interactions : value.count;
        const unit = unitFor(scene.family, scene.mode);
        tooltip.append(element("div", "trends-tip-value", point.missingLabel || reading(point.amount, scene.family, scene.mode)));
        // The mark already names its date, subject and value. Only its supporting facts describe it.
        const detail = element("div", "trends-tip-detail");
        detail.id = `${tooltip.id}-detail`; tooltip.append(detail);
        if (scene.family.startsWith("pair-")) {
            if (value.context !== point.missingLabel) detail.append(element("div", "trends-tip-caption", value.context));
        } else if (scene.family === "usage") {
            if (value.eligible) detail.append(element("div", "trends-tip-caption", `${value.metered} of ${quantity(value.eligible,"interactions")} metered`));
        } else if (scene.family === "prompt-size") {
            detail.append(element("div", "trends-tip-caption", `${number(value.measured)} of ${quantity(value.eligible, "prompts")} measured`));
            if (value.measured) facts(detail, [["Smaller", value[scene.mode].smaller], ["Larger", value[scene.mode].larger]]);
        }
        else if ((scene.family !== "rhythm" || scene.mode === "share") && !(scene.family === "timing" && !day.calls))
            detail.append(element("div", "trends-tip-caption", `${number(numerator)} of ${quantity(denominator, unit)}${scene.family === "timing" ? " timed" : ""}`));
        if (scene.family === "rhythm" && scene.mode === "share") {
            const week = weekContext(day);
            detail.append(element("div", "trends-tip-caption", `${week.label} · ${week.detail}`));
        }
        if (scene.family === "tools") {
            const rows = [];
            if (scene.mode !== "reach") rows.push(["Interaction reach", `${rate(value.reach)} (${value.interactions} of ${value.reachEligible} interactions)`]);
            if (scene.mode !== "share") rows.push(["Call share", `${rate(value.percent)} (${value.count} of ${value.eligible} calls)`]);
            rows.push(["Calls", number(value.calls)], ["Additional calls", number(value.calls - value.interactions)]);
            facts(detail, rows);
            if (scene.mode === "reach") detail.append(element("div", "trends-tip-caption", "Tools can reach the same interaction."));
        } else if (scene.family === "authors") facts(detail, [["Calls in these interactions", value.calls]]);
        else if (scene.family === "services") facts(detail, [["Also involve another service", value.also]]);
        else if (scene.family === "models") {
            facts(detail, [["Interactions without a verified model", value.missing], ["Also use another model", value.also]]);
            if (value.recordedAs) detail.append(element("div", "trends-tip-caption", `Recorded as ${value.recordedAs}`));
            else if (value.unrecognized) detail.append(element("div", "trends-tip-caption", "WIRE has no display name for this recorded ID."));
        }
        else if (scene.family === "problems") facts(detail, [["Failed tool calls", value.failedCalls], ["Calls with API errors", value.apiErrorCalls]]);
        else if (scene.family === "timing") {
            if (day.timedCalls) facts(detail, [[point.id === "p95" ? "Median" : "95th percentile",
                reading(point.id === "p95" ? value.medianMs : value.p95Ms, "timing", scene.mode)]]);
        }
        else if (!["usage", "prompt-size"].includes(scene.family) && !scene.family.startsWith("pair-")) facts(detail, [["Interactions", value.interactions]]);
        if (point.amount !== null && coincident(point).length > 1) detail.append(element("div", "trends-tip-caption", "Several series have this value. Select the point again to inspect the next series."));
        if (detail.childElementCount) point.node.setAttribute("aria-describedby", detail.id);
        const at = new DOMPoint(point.x, point.y).matrixTransform(point.node.getScreenCTM());
        const overlay = root.querySelector(".trends-mark-focus");
        const plot = scene.plot();
        overlay?.replaceChildren(...point.rect ? [] : [svgNode("line", { class: "trends-day-guide", x1: point.x, x2: point.x, y1: plot.top, y2: plot.bottom })],
            outline(point, "var(--ink)", 1.5));
        root.querySelector("[data-trend-reading]")?.removeAttribute("data-trend-reading");
        point.node.dataset.trendReading = "";
        emphasize(point.id);
        const left = Math.max(8, doc.getElementById("main").getBoundingClientRect().left + 8);
        const scale = parseFloat(getComputedStyle(doc.documentElement).fontSize) / 16;
        const top = doc.querySelector(".app-header").getBoundingClientRect().bottom + 8;
        tooltip.style.maxWidth = `${Math.min(330 * scale, innerWidth - left - 12)}px`;
        tooltip.style.maxHeight = `${Math.max(80, innerHeight - top - 12)}px`; tooltip.hidden = false;
        const box = tooltip.getBoundingClientRect(), gap = 12;
        // The reading never covers its own point or another control, such as View chart.
        const controls = [...doc.querySelectorAll("a[href],button,select,input,summary,[role=button]")]
            .filter(node => !root.contains(node) && !tooltip.contains(node) && node.checkVisibility())
            .map(node => node.getBoundingClientRect()).filter(rect => rect.width && rect.bottom > top && rect.top < innerHeight);
        const self = { left: at.x - gap, right: at.x + gap, top: at.y - gap, bottom: at.y + gap };
        const area = (p, rect) => Math.max(0, Math.min(p.left + box.width, rect.right) - Math.max(p.left, rect.left))
            * Math.max(0, Math.min(p.top + box.height, rect.bottom) - Math.max(p.top, rect.top));
        const clamp = p => ({ left: Math.max(left, Math.min(innerWidth - box.width - 10, p.left)), top: Math.max(top, Math.min(innerHeight - box.height - 10, p.top)) });
        const above = at.y - box.height - gap, below = at.y + gap, right = at.x + gap, before = at.x - box.width - gap;
        const placed = [{ left: right, top: above }, { left: before, top: above }, { left: right, top: below }, { left: before, top: below },
            { left: at.x - box.width / 2, top: above }, { left: at.x - box.width / 2, top: below },
            { left: right, top: at.y - box.height / 2 }, { left: before, top: at.y - box.height / 2 }].map(clamp)
            .map((p, index) => ({ ...p, index, own: area(p, self), covered: controls.reduce((sum, rect) => sum + area(p, rect), 0) }))
            .sort((a, b) => a.own - b.own || a.covered - b.covered || a.index - b.index)[0];
        tooltip.style.left = `${placed.left}px`;
        tooltip.style.top = `${placed.top}px`;
        tooltip.classList.add("open");
    }
    function hit(clientX, clientY, activate = false) {
        if (!canInspect() || !scene) return null;
        const box = root.getBoundingClientRect(), svg = root.querySelector("svg"), matrix = svg?.getScreenCTM();
        if (!matrix || clientX < box.left + scene.left || clientX > box.right || clientY < box.top || clientY > box.bottom) return null;
        const node = doc.elementFromPoint(clientX, clientY)?.closest("[data-trend-mark]");
        if (node && root.contains(node)) {
            const point = scene.points[Number(node.dataset.trendMark)];
            if (scene.lastPin?.index === point.index && scene.lastPin.amount === point.amount) {
                const ties = coincident(point), index = ties.indexOf(scene.lastPin);
                if (index >= 0) return ties[(index + Number(activate)) % ties.length];
            }
            return point;
        }
        if (scene.chartType !== "lines") return null;
        const at = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()), tolerance = 6 / Math.hypot(matrix.a, matrix.b), candidates = [];
        for (const { from, to } of scene.segments) {
            const dx = to.x - from.x, dy = to.y - from.y, length = dx * dx + dy * dy;
            const t = Math.max(0, Math.min(1, ((at.x - from.x) * dx + (at.y - from.y) * dy) / length));
            const distance = Math.hypot(at.x - from.x - t * dx, at.y - from.y - t * dy);
            if (distance <= tolerance) candidates.push({ point: t < .5 ? from : to, distance });
        }
        candidates.sort((a, b) => a.distance - b.distance);
        return candidates[0]?.point ?? null;
    }
    function render(data, family, mode, hidden, selection = null, chartType = "columns", indexed = false, options = {}) {
        if (!canInspect()) return;
        const key = `${data.from}:${data.to}:${data.window.offset}:${indexed}`;
        const previous = scene, savedReading = previous?.key === key ? previous.reading : null;
        const focused = root.contains(doc.activeElement) ? previous?.points[Number(doc.activeElement.dataset.trendMark)] : null;
        hide();
        const scale = parseFloat(getComputedStyle(doc.documentElement).fontSize) / 16;
        const labels = data.days.map(day => formatAxisDate(day.date));
        const context = doc.createElement("canvas").getContext("2d");
        context.font = `${14 * scale}px ${getComputedStyle(root).fontFamily}`;
        const definitions = data.definitions[family], series = definitions.filter(row => !hidden.has(row.id));
        const pair = family.startsWith("pair-"), bars = chartType !== "lines", shares = !["timing", "prompt-size", "pair-ms","usage","pair-tokens"].includes(family) && mode !== "count";
        const maximum = plotted(data, family, mode, options);
        const divisor = durationDivisor(family, maximum);
        const valueText = amount => shares ? rate(amount) : divisor === 1 ? number(amount) : seconds[amount < divisor ? 1 : 0](amount / divisor);
        const occupiesColumn = amount => amount > 0 || (family === "timing" || family === "prompt-size") && amount === 0;
        const valueWidth = amount => context.measureText(valueText(amount)).width;
        // Size the date window for actual columns, not empty legend slots.
        // Use the unfiltered series here so toggling a checkbox keeps dates in place.
        let columnsPerDay = 1, groupSpacing = (definitions.length === 1 ? 48 : 32) * scale;
        for (const day of data.days) {
            let columns = 0;
            for (const v of day.values[family]) {
                const amount = metric(v,family,mode);
                if (!occupiesColumn(amount)) continue;
                columns++;
                groupSpacing = Math.max(groupSpacing,valueWidth(amount) + 6 * scale);
            }
            columnsPerDay = Math.max(columnsPerDay,columns);
        }
        // Keep the day pitch independent of checkboxes and encoding so the same date stays in view.
        const compact = indexed && definitions.length === 1 && data.days.length > 14;
        const tickWidth = Math.max(...labels.map(label => context.measureText(label).width));
        // A token total can have many digits. Its value label may be omitted,
        // but it must not force the only measured day outside the initial view.
        const labelWidth = family === "usage" && compact ? 0 : context.measureText(shares ? "100%" : valueText(maximum)).width + 8 * scale;
        const dayWidth = pair ? Math.max(40 * scale, tickWidth + 12 * scale) : compact ? Math.max(24 * scale, labelWidth) : Math.max(tickWidth,
            columnsPerDay * 20 * scale) + 16 * scale;
        const magnitude = 10 ** Math.floor(Math.log10(maximum / 4));
        const step = Math.max(1, [1, 2, 5, 10].find(value => value * magnitude >= maximum / 4) * magnitude);
        const max = shares ? 100 : Math.ceil(maximum / step) * step;
        const axisText = value => family === "prompt-size" && mode === "bytes" ? `${milliseconds(value / 1000)} kB`
            : family === "pair-ms" ? `${milliseconds(value / divisor)} ${divisor === 1 ? "ms" : "s"}` : `${milliseconds(value / divisor)}${shares ? "%" : ""}`;
        const ticks = shares ? 4 : Math.round(max / step);
        const axisWidth = Math.max(...Array.from({length:ticks+1}, (_, i) => context.measureText(axisText(max*i/ticks)).width)) + 20*scale;
        const left = Math.max((pair || family === "timing" ? 78 : 56) * scale, axisWidth);
        // Native focus and scrollIntoView must treat the pinned scale as occluding the plot.
        root.style.scrollPaddingLeft = `${left}px`;
        const minimumWidth = data.days.length * dayWidth + left + 12 * scale, top = 26 * scale;
        let width = Math.max(root.clientWidth, minimumWidth), height = Math.max(1, root.clientHeight - 18);
        let bottom = height - 42 * scale, pitch = (width - left - 12 * scale) / data.days.length;
        scene = { data, family, mode, hidden, chartType, indexed, options, left, key, pitch, scale, viewportWidth: root.clientWidth, points: [], segments: [], emphasized: null,
            plot: () => ({ top, bottom }) };
        scene.maximum = max;
        if (!series.length) {
            // Keep the reading position for re-enabling a series; no axes or
            // dates describe a plot with nothing selected.
            scene.reading = savedReading;
            scene.resize = size => { scene.viewportWidth = size.width; };
            erase(root); root.append(element("p", "trends-chart-empty", definitions.length ? "Choose a series to show in the chart."
                : family === "models" ? "No recorded model names" : "No recorded service associations"));
            onWindow?.(null);
            return;
        }
        const placements = [];
        function place(node, geometry) {
            const update = () => {
                for (const [name, value] of Object.entries(geometry())) node.setAttribute(name, value);
            };
            placements.push(update); update(); return node;
        }
        const x = index => left + pitch * (index + .5), y = value => bottom - value * (bottom - top) / max;
        const tickStride = () => compact ? Math.ceil((tickWidth + 8 * scale) / pitch) : 1;
        const svg = place(svgNode("svg", { role: "group", "aria-label": `Daily ${bars ? "columns" : "lines"} · ${family === "prompt-size" ? "median prompt size in " + (mode === "bytes" ? "kilobytes" : "characters") : shares ? "percent" : ["timing", "pair-ms"].includes(family) ? divisor === 1 ? "milliseconds" : "seconds" : unitFor(family, mode)}`,
            "data-time-axis": family, "data-chart-type": bars ? "columns" : "lines" }),
            () => ({ viewBox: `0 0 ${width} ${height}`, width, height }));
        svg.style.width = `${width}px`; svg.style.height = `${height}px`;
        const weekStarts = new Set();
        if (family === "rhythm" && mode === "share" || options.weekly) {
            const weeks = new Map();
            data.days.forEach((day, index) => {
                const week = weekContext(day);
                if (!weeks.has(week.from)) weeks.set(week.from, { ...week, first: index, last: index });
                else weeks.get(week.from).last = index;
            });
            for (const week of weeks.values()) {
                if (week.partial) {
                    const band = place(svgNode("rect", { fill: "var(--screen-grid)", "pointer-events": "none", "data-partial-week": week.from }),
                        () => ({ x: left + pitch * week.first + 2 * scale, y: bottom + 17 * scale,
                            width: pitch * (week.last - week.first + 1) - 4 * scale, height: 2 * scale }));
                    band.append(svgNode("title", {}, `${week.label} · ${week.detail}`)); svg.append(band);
                }
                if (week.first) {
                    weekStarts.add(week.first);
                    svg.append(place(svgNode("line", { stroke: "var(--muted)", "stroke-width": 1,
                        "pointer-events": "none", "data-week-boundary": week.from }),
                        () => ({ x1: left + pitch * week.first, x2: left + pitch * week.first, y1: top, y2: bottom })));
                }
            }
        }
        const axis = svgNode("g", { class: "trends-y-axis", "pointer-events": "none" });
        axis.append(place(svgNode("rect", { x: 0, y: 0, width: left - 5 * scale, fill: "var(--paper)" }),
            () => ({ height })));
        for (let index = 0; index <= ticks; index++) {
            const value = max * index / ticks;
            if (!shares && !Number.isInteger(value)) continue;
            svg.append(place(svgNode("line", { x1: left, class: index ? "trends-grid" : "trends-grid trends-baseline" }),
                () => ({ x2: width - 16 * scale, y1: y(value), y2: y(value) })));
            axis.append(place(svgNode("text", { x: left - 14 * scale, "text-anchor": "end" }, axisText(value)),
                () => ({ y: y(value) + 4 * scale })));
        }
        const slotWidth = () => Math.min(groupSpacing, (pitch - (compact ? 4 : 12) * scale) / columnsPerDay);
        const barWidth = () => Math.min(44 * scale, slotWidth() - 4 * scale);
        function position(point) {
            const stride = slotWidth();
            point.x = x(point.index) + (bars && point.column >= 0 ? (point.column - (point.columns - 1) / 2) * stride : 0);
            point.y = point.amount === null ? bottom + 11 * scale : y(point.amount);
            if (point.rect) {
                const w = barWidth();
                Object.assign(point.rect, { x: point.x - w / 2, y: point.y, width: w, height: bottom - point.y });
                point.y += point.rect.height / 2;
            }
        }
        const paths = svgNode("g", { "aria-hidden": "true", "pointer-events": "none" });
        // Gridlines never cut a number: backings in the plot's own surface sit above the gridlines and below every mark.
        const knockouts = svgNode("g", { "aria-hidden": "true", "pointer-events": "none", "data-trend-knockouts": "" });
        svg.append(knockouts, paths);
        const last = new Map();
        for (const [index, day] of data.days.entries()) {
            const values = new Map(day.values[family].map(value => [value.id, value]));
            const grouped = bars && series.length > 1;
            const amounts = series.map(({id}) => metric(values.get(id),family,mode));
            const columnValues = amounts.filter(occupiesColumn);
            const columns = columnValues.length, allZero = grouped && amounts.every(amount => amount === 0);
            const columnWidths = columnValues.map(valueWidth);
            let nextColumn = 0, labeledMissing = false, labeledZero = false;
            const markedDayLabel = !columns && (allZero || amounts.every(amount => amount === null));
            for (const { id } of series) {
                const value = values.get(id), amount = metric(value, family, mode), ink = color(id, family);
                const column = !allZero && occupiesColumn(amount) ? nextColumn++ : -1;
                const point = { index, id, column, columns, value, amount, rect: bars && amount > 0 ? {} : null };
                const usageGap = amount === null && (family === "usage" || value.tokenGap);
                const timingGap = amount === null && (family === "timing" || family === "pair-ms");
                point.missingLabel = family === "prompt-size" && amount === null ? value.eligible ? "Not measured" : "No matching prompts" : usageGap ? (value.tokenGap || missingTokens?.(day,value))
                    : timingGap ? day.calls ? "No recorded duration" : "No matching calls" : null;
                position(point);
                const n = scene.points.push(point) - 1;
                const noActivity = options.distinguishEmpty && !day.calls;
                const node = point.node = svgNode("g", { "data-series": id, "data-trend-mark": n, tabindex: n ? -1 : 0,
                    role: "button", "aria-pressed": "false", "aria-label": `${formatDate(day.date)}: ${value.label}, ${point.missingLabel || reading(amount, family, mode)}${noActivity ? ", no matching dated calls" : ""}` });
                if (grouped && column < 0 && amount === 0 && columns && !allZero) node.setAttribute("pointer-events","none");
                const paint = svgNode("g", { "aria-hidden": "true", stroke: "none" }); node.append(paint); svg.append(node);
                if (bars && family === "prompt-size" && amount === 0) paint.append(place(svgNode("circle", { r: 3 * scale, fill: ink }),
                    () => ({ cx: point.x, cy: point.y })));
                if (point.rect) paint.append(place(svgNode("rect", { fill: ink, "data-trend-bar": "", "data-series": id }), () => point.rect));
                if (!bars && amount !== null) {
                    const from = last.get(id);
                    if (from && !weekStarts.has(index)) {
                        paths.append(place(svgNode("line", { stroke: ink, "stroke-width": 2.5, "stroke-linecap": "round", "data-series": id, "data-trend-line": "",
                            ...(pair && value.secondary ? { "stroke-dasharray": "6 4" } : {}) }),
                            () => ({ x1: from.x, y1: from.y, x2: point.x, y2: point.y })));
                        scene.segments.push({ from, to: point });
                    }
                    paint.append(noActivity
                        ? place(svgNode("path", {fill:"none",stroke:"var(--muted)","stroke-width":1.5}),
                            () => { const r=3.5*scale; return {d:`M${point.x-r},${point.y-r}l${2*r},${2*r}m0,${-2*r}l${-2*r},${2*r}`}; })
                        : pair && value.secondary
                        ? place(svgNode("rect", { width: 6 * scale, height: 6 * scale, fill: "var(--paper)", stroke: ink, "stroke-width": 2 }),
                            () => ({ x: point.x - 3 * scale, y: point.y - 3 * scale }))
                        : place(svgNode("circle", { r: 3 * scale, fill: "var(--paper)", stroke: ink, "stroke-width": 2, "data-trend-point": "" }),
                            () => ({ cx: point.x, cy: point.y })));
                }
                if (!bars) last.set(id, amount === null ? null : point);
                if (!point.rect) paint.append(place(svgNode("circle", { r: 8 * scale, fill: "transparent" }),
                    () => ({ cx: point.x, cy: point.y })));
                // Names belong in the legend and exact reading. A number never
                // drifts sideways to fit, and coincident gaps get just one dash.
                if (amount === null ? !labeledMissing && (!timingGap || day.calls) && (!usageGap || day.calls && (value.eligible || id === "usage" || value.tokenActivity))
                    : bars && (column >= 0 || !labeledZero && (!columns || allZero) && !compact)) {
                    const text = amount === null ? "—" : family === "prompt-size" && mode === "bytes" ? reading(amount, family, mode) : valueText(amount);
                    const ink = context.measureText(text), labelWidth = ink.width;
                    const anchor = () => {
                        const stride = slotWidth(), half = labelWidth / 2 + 2 * scale;
                        // Never push a label sideways onto another series. When
                        // numbers would collide, the pinned reading stays exact.
                        const fits = Math.abs(point.x-x(index)) + half <= pitch/2 && (column < 0 || columnValues.every((other,j) => {
                            if (j === column) return true;
                            const distance = Math.abs(j-column)*stride;
                            return (other <= amount || distance >= half + barWidth()/2)
                                && (Math.abs(y(other)-y(amount)) > 18 * scale || distance >= half + columnWidths[j]/2);
                        }));
                        return { x: point.x, y: amount === null ? point.y + 4 * scale : y(amount) - 5 * scale,
                            visibility: fits && (usageGap || !compact || !markedDayLabel || index % tickStride() === 0) ? "visible" : "hidden" };
                    };
                    if (amount !== null) knockouts.append(place(svgNode("rect", { fill: "var(--paper)" }), () => {
                        const at = anchor(), pad = 2 * scale;
                        return { x: at.x - labelWidth / 2 - pad, y: at.y - ink.actualBoundingBoxAscent - pad / 2, width: labelWidth + 2 * pad,
                            height: ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent + pad, visibility: at.visibility };
                    }));
                    paint.append(place(svgNode("text", { "text-anchor": "middle" }, text), anchor));
                    if (amount === null) labeledMissing = true;
                    if (amount === 0) labeledZero = true;
                }
            }
        }
        // A line marks only where a run ends or stands alone; reading a day reveals its own point.
        const continues = new Set(scene.segments.map(segment => segment.from));
        for (const point of scene.points) if (!point.rect && point.amount !== null && !continues.has(point)) point.node.dataset.trendEnd = "";
        for (const [index, day] of data.days.entries())
            svg.append(place(svgNode("text", { "text-anchor": "middle", "data-date-tick": day.date }, labels[index]),
                () => ({ x: x(index), y: bottom + 32 * scale,
                    visibility: index % tickStride() ? "hidden" : "visible" })));
        svg.append(svgNode("g", { class: "trends-mark-selection", "pointer-events": "none" }),
            axis, svgNode("g", { class: "trends-mark-focus", "pointer-events": "none" }));
        erase(root); root.append(svg);
        select(selection);
        root.scrollLeft = !savedReading || savedReading.end ? root.scrollWidth : savedReading.day * pitch;
        if (indexed && !savedReading && root.scrollLeft > 1) {
            const span = Math.max(1, Math.floor((root.clientWidth - left - 12 * scale) / pitch));
            let total = 0, best = -1, start = 0, metered = 0, bestMetered = -1;
            // Start with the most activity that fits. Prefer the latest equally populated span.
            for (let i = 0; i < data.days.length; i++) {
                total += data.days[i].calls;
                if (family === "usage") metered += Number(data.days[i].values.usage.some(v=>v.total !== null));
                if (i >= span) {
                    total -= data.days[i - span].calls;
                    if (family === "usage") metered -= Number(data.days[i-span].values.usage.some(v=>v.total !== null));
                }
                if (i >= span - 1 && (metered > bestMetered || metered === bestMetered && total >= best)) {
                    bestMetered = metered; best = total; start = i - span + 1;
                }
            }
            root.scrollLeft = start * pitch;
        }
        rememberReading();
        axis.setAttribute("transform", `translate(${root.scrollLeft} 0)`);
        // Width-only reflow repositions this scene; evidence and formatted text do not change.
        scene.resize = size => {
            const reading = scene.reading, nextWidth = Math.max(size.width, minimumWidth), nextHeight = Math.max(1, size.height - 18);
            hide(); scene.viewportWidth = size.width;
            if (width !== nextWidth || height !== nextHeight) {
                width = nextWidth; height = nextHeight; bottom = height - 42 * scale;
                pitch = (width - left - 12 * scale) / data.days.length; scene.pitch = pitch;
                for (const point of scene.points) position(point);
                for (const update of placements) update();
                svg.style.width = `${width}px`; svg.style.height = `${height}px`;
                select(scene.selection);
            }
            root.scrollLeft = reading.end ? root.scrollWidth : reading.day * pitch;
            axis.setAttribute("transform", `translate(${root.scrollLeft} 0)`);
            reportWindow();
        };
        const selected = scene.points.find(point => point.id === selection?.id && data.days[point.index].date === selection.date);
        if (selected) rove(selected.node);
        if (focused && previous.key === key) {
            const point = scene.points.find(point => point.id === focused.id && point.index === focused.index);
            if (point) {
                restoringFocus = true; rove(point.node); point.node.focus({ preventScroll: true }); restoringFocus = false;
            }
        }
    }
    function rove(node) {
        root.querySelector('[data-trend-mark][tabindex="0"]')?.setAttribute("tabindex", "-1");
        node.setAttribute("tabindex", "0");
    }
    function focus(point) {
        if (!point) return;
        const node = point.node; rove(node); node.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        if (point.x < root.scrollLeft + scene.left + 10) root.scrollLeft = Math.max(0, point.x - scene.left - 10);
        node.focus({ preventScroll: true }); dismissed = null; show(point);
        requestAnimationFrame(() => { if (node.isConnected && doc.activeElement === node) show(point); });
    }
    function leave() {
        clearTimeout(closeTimer);
        closeTimer = setTimeout(hide, 100);
    }
    root.addEventListener("pointermove", event => {
        if (event.pointerType === "touch") return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => { const point = hit(event.clientX, event.clientY); if (point) show(point); else leave(); });
    });
    root.addEventListener("pointerleave", event => {
        cancelAnimationFrame(frame);
        if (event.pointerType !== "touch" && !tooltip.contains(event.relatedTarget)) leave();
    });
    tooltip.addEventListener("pointerenter", () => clearTimeout(closeTimer));
    tooltip.addEventListener("pointerleave", () => { if (active) leave(); });
    root.addEventListener("focusin", event => {
        const index = event.target.dataset.trendMark;
        if (!scene || !canInspect() || index === undefined || restoringFocus) return;
        const node = event.target, point = scene.points[Number(index)];
        // Native focus can scroll a previously off-screen date after focusin.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (node.isConnected && doc.activeElement === node && scene.points.includes(point)) show(point);
        }));
    });
    root.addEventListener("focusout", event => {
        if (!root.contains(event.relatedTarget)) { userScrolling = false; hide(); }
    });
    function pin(point) {
        if (!point || !canInspect()) return;
        scene.lastPin = point;
        rove(point.node); point.node.focus({ preventScroll: true });
        dismissed = null;
        onSelect(scene.data.days[point.index].date, point.id);
        // Selection can reveal or resize the evidence button, even for an already-hovered point.
        if (point.node.isConnected) show(point, { pinned: true });
    }
    root.addEventListener("click", event => {
        const point = event.detail === 0 && event.target.dataset.trendMark !== undefined ? scene?.points[Number(event.target.dataset.trendMark)] : hit(event.clientX, event.clientY, true);
        pin(point);
    });
    root.addEventListener("keydown", event => {
        const point = scene?.points[Number(event.target.dataset.trendMark)];
        if (!point || !canInspect()) return;
        if (["Enter", " "].includes(event.key)) { event.preventDefault(); pin(point); return; }
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault(); userScrolling = true;
        const vertical = ["ArrowUp", "ArrowDown"].includes(event.key);
        const points = scene.points.filter(candidate => vertical ? candidate.index === point.index : candidate.id === point.id);
        const offset = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1, index = points.indexOf(point);
        focus(event.key === "Home" ? points[0] : event.key === "End" ? points.at(-1) : points[Math.max(0, Math.min(points.length - 1, index + offset))]);
    });
    doc.addEventListener("keydown", event => {
        if (event.key === "Escape" && active) { event.preventDefault(); dismissed = active.identity; hide({ preserveDismissed: true }); }
    });
    root.addEventListener("wheel", () => { userScrolling = true; }, { passive: true });
    root.addEventListener("scrollend", () => { userScrolling = false; });
    doc.addEventListener("pointerdown", event => {
        userScrolling = root.contains(event.target);
        if (!root.contains(event.target) && !tooltip.contains(event.target)) hide();
    });
    doc.addEventListener("scroll", event => {
        if (tooltip.contains(event.target)) return;
        hide();
        if (event.target === root) {
            root.querySelector(".trends-y-axis")?.setAttribute("transform", `translate(${root.scrollLeft} 0)`);
            // A reversal can clamp scrollLeft at a transient width before returning
            // to the same measured width. Only user scrolling replaces that anchor.
            const moving = doc.getElementById("sidebar")?.hasAttribute("data-navigation-moving");
            if (userScrolling || scene?.viewportWidth === root.clientWidth && !moving) rememberReading();
        }
    }, { capture: true, passive: true });
    function rememberReading() {
        if (scene?.points.length) { scene.reading = { end: root.scrollWidth - root.clientWidth - root.scrollLeft < 2, day: root.scrollLeft / scene.pitch }; reportWindow(); }
    }
    function reportWindow() {
        if (!onWindow || !scene?.indexed || !canInspect()) return;
        const days = scene.data.days;
        if (root.scrollWidth <= root.clientWidth + 1) { onWindow(null); return; }
        const first = Math.max(0, Math.min(days.length - 1, Math.ceil(root.scrollLeft / scene.pitch - .5)));
        const last = Math.min(days.length - 1, Math.max(first, Math.floor((root.scrollLeft + root.clientWidth - scene.left) / scene.pitch - .5)));
        if (first === 0 && last === days.length - 1) { onWindow(null); return; }
        onWindow(days[first].date, days[last].date, days.length);
    }
    function reveal(date) {
        if (!date || !scene) return;
        const point = scene.points.find(point => scene.data.days[point.index].date === date);
        if (!point) return;
        root.scrollLeft = Math.max(0, point.x - root.clientWidth / 2);
    }
    function barPercent(value) {
        if (!scene) return 0;
        const amount = metric(value, scene.family, scene.mode);
        return amount === null ? 0 : amount * 100 / scene.maximum;
    }
    function resize(size) {
        if (!scene || !canInspect()) return;
        const scale = parseFloat(getComputedStyle(doc.documentElement).fontSize) / 16;
        if (scale !== scene.scale) render(scene.data, scene.family, scene.mode, scene.hidden, scene.selection, scene.chartType, scene.indexed, scene.options);
        else scene.resize(size);
    }
    return { render, resize, select, metric, barPercent, emphasize, hide, reveal, durationUnit, withdrawAccess() { hide(); scene = null; userScrolling = false; erase(root); } };
}
