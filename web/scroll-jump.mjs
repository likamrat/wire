// The jump to the top or bottom of the Analyze home page. It appears in the direction someone scrolls, over a soft fade of
// the content edge, and never takes focus. Serialized with the shell, so it imports nothing.
export function mountScrollJump({ host, icon, label = { top: "Go to top", bottom: "Go to bottom" }, focusTop, win = window }) {
    const doc = win.document, reduced = win.matchMedia("(prefers-reduced-motion: reduce)");
    const edge = 8, controls = {};
    let active = false, direction = null, lastY = win.scrollY, frame = 0;
    for (const side of ["top", "bottom"]) {
        const dock = doc.createElement("div"), button = doc.createElement("button");
        dock.className = `scroll-jump scroll-jump-${side}`;
        dock.dataset.edge = side;
        dock.inert = true;
        button.type = "button";
        button.className = "scroll-jump-button icon-only";
        button.setAttribute("aria-label", label[side]);
        button.title = label[side];
        button.append(icon(side === "top" ? "scroll-top" : "scroll-bottom"));
        button.addEventListener("click", () => jump(side));
        dock.append(button);
        controls[side] = { dock, button };
    }
    host.prepend(controls.top.dock);
    host.append(controls.bottom.dock);
    const room = () => Math.max(0, doc.documentElement.scrollHeight - win.innerHeight);
    function show(side) {
        for (const [name, { dock }] of Object.entries(controls)) {
            const visible = active && name === side;
            if (dock.dataset.visible === String(visible)) continue;
            dock.dataset.visible = String(visible);
            // Hidden controls leave the tab order; a visible one waits for Tab and never takes focus itself.
            dock.inert = !visible;
        }
    }
    function update() {
        frame = 0;
        const y = win.scrollY, max = room();
        if (!active || max <= edge) direction = null;
        else if (y > lastY + 1) direction = "bottom";
        else if (y < lastY - 1) direction = "top";
        lastY = y;
        if (direction === "bottom" && y >= max - edge || direction === "top" && y <= edge) direction = null;
        show(direction);
    }
    function schedule() { if (!frame) frame = win.requestAnimationFrame(update); }
    function jump(side) {
        const target = side === "top" ? 0 : room();
        const focused = controls[side].dock.contains(doc.activeElement);
        win.scrollTo({ top: target, behavior: reduced.matches ? "instant" : "smooth" });
        // The control leaves once the page arrives; a keyboard user continues from where it went.
        if (!focused) return;
        if (side === "top") focusTop?.()?.focus({ preventScroll: true });
        else {
            const stops = [...host.querySelectorAll("a[href],button:not([disabled]),select,input,[tabindex='0']")]
                .filter(node => !node.closest(".scroll-jump") && node.checkVisibility());
            stops.at(-1)?.focus({ preventScroll: true });
        }
    }
    win.addEventListener("scroll", schedule, { passive: true });
    win.addEventListener("resize", schedule);
    return {
        // Shown only on Analyze's home; leaving it hides the control at once.
        present(on) {
            active = Boolean(on);
            if (!active) { direction = null; show(null); }
            lastY = win.scrollY;
        },
        dispose() {
            win.removeEventListener("scroll", schedule);
            win.removeEventListener("resize", schedule);
            if (frame) win.cancelAnimationFrame(frame);
            for (const { dock } of Object.values(controls)) dock.remove();
        },
    };
}
