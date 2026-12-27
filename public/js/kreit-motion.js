/* KREIT motion layer: no data/auth mutations. All controls retain app.js handlers. */
(function () {
    "use strict";
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const root = document.documentElement;
    const hero = document.querySelector(".portal-hero");

    function updateVisibility() {
        root.classList.toggle("motion-paused", document.hidden || reduce.matches);
    }
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    if (reduce.addEventListener) reduce.addEventListener("change", updateVisibility);

    // Use a static nav layer, positioned on actual active controls. Rendering
    // the next data snapshot cannot restart this transition.
    const nav = document.querySelector(".tab-box-wrapper");
    if (nav) {
        const indicator = document.createElement("span");
        indicator.className = "motion-nav-indicator";
        indicator.setAttribute("aria-hidden", "true");
        nav.prepend(indicator);
        let last = "", frame = 0;
        nav.classList.add("motion-nav-initial");
        const position = () => {
            frame = 0;
            const active = nav.querySelector(".tab-btn.active");
            if (!active || !nav.clientWidth || !active.offsetWidth) return;
            const parent = nav.getBoundingClientRect();
            const button = active.getBoundingClientRect();
            // Ignore a pressed transform: offset measurements are layout-stable
            // even when the currently selected button is being clicked.
            const values = [active.offsetLeft, active.offsetTop, active.offsetWidth, active.offsetHeight];
            const key = values.join("/");
            if (key !== last && parent.width > 0 && button.width > 0) {
                last = key;
                ["--nav-x", "--nav-y", "--nav-w", "--nav-h"].forEach((name, i) =>
                    indicator.style.setProperty(name, values[i] + "px"));
            }
            if (!nav.classList.contains("motion-nav-ready")) {
                nav.classList.add("motion-nav-ready");
                requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.remove("motion-nav-initial")));
            }
        };
        function schedule() { if (!frame) frame = requestAnimationFrame(position); }
        schedule();
        if ("MutationObserver" in window) {
            // Observe only the tab buttons. The data poll may set aria-pressed
            // again; position() compares its dimensions before updating style.
            const observer = new MutationObserver(schedule);
            nav.querySelectorAll(".tab-btn").forEach(button => observer.observe(button, {
                attributes: true, attributeFilter: ["class", "aria-pressed"]
            }));
        } else {
            nav.addEventListener("click", schedule);
        }
        if ("ResizeObserver" in window) {
            const observer = new ResizeObserver(schedule);
            observer.observe(nav);
            nav.querySelectorAll(".tab-btn").forEach(button => observer.observe(button));
        } else {
            window.addEventListener("resize", schedule, { passive: true });
        }
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
    }

    // No JS is needed for normal visibility. If supported, animate a small set
    // of long-lived panel containers once when they arrive in the viewport.
    // Never observe the rows/cards rebuilt by the five-second API refresh.
    if (!reduce.matches) {
        if (hero) hero.classList.add("motion-intro");
        if ("IntersectionObserver" in window) {
            const blocks = document.querySelectorAll([
                ".stats-grid > .stat-card", "#view-leaderboard > .news-panel",
                "#view-leaderboard > .leader-filters", "#view-leaderboard > .podium-container",
                "#view-leaderboard > .section-panel:last-child", "#view-users > .section-panel",
                "#view-market > .section-panel", ".store-section", ".case-showcase"
            ].join(","));
            const reveal = new IntersectionObserver(entries => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue;
                    reveal.unobserve(entry.target);
                    if (reduce.matches) continue;
                    entry.target.classList.add("motion-reveal-once");
                    // Remove the animation rule after it runs so hover
                    // transforms and the layout remain independent afterward.
                    const target = entry.target;
                    const cleanup = event => {
                        if (event.target !== target || event.animationName !== "motion-arrival") return;
                        target.classList.remove("motion-reveal-once");
                        target.removeEventListener("animationend", cleanup);
                    };
                    target.addEventListener("animationend", cleanup);
                }
            }, { threshold: .12 });
            blocks.forEach(block => reveal.observe(block));
            document.querySelectorAll(".stats-grid > .stat-card").forEach((card, i) =>
                card.style.setProperty("--motion-delay", Math.min(i * 55,165) + "ms"));
        }
    }

    // Track a small optical highlight, not the layout. One compositor update
    // per input frame, and never during coarse-pointer touch or reduced motion.
    if (hero) {
        let pointerFrame = 0;
        let pendingX = 0, pendingY = 0;
        const light = hero.querySelector(".portal-refraction");
        function flush() {
            pointerFrame = 0;
            if (!light || reduce.matches || !finePointer.matches || document.hidden) return;
            const bounds = hero.getBoundingClientRect();
            light.style.setProperty("--light-x", Math.round(pendingX - bounds.left) + "px");
            light.style.setProperty("--light-y", Math.round(pendingY - bounds.top) + "px");
        }
        hero.addEventListener("pointermove", event => {
            if (!light || reduce.matches || !finePointer.matches || event.pointerType === "touch") return;
            pendingX = event.clientX;
            pendingY = event.clientY;
            hero.classList.add("motion-pointer");
            if (!pointerFrame) pointerFrame = requestAnimationFrame(flush);
        }, { passive: true });
        const clear = () => {
            hero.classList.remove("motion-pointer");
            if (pointerFrame) cancelAnimationFrame(pointerFrame);
            pointerFrame = 0;
        };
        hero.addEventListener("pointerleave", clear, { passive: true });
        document.addEventListener("visibilitychange", () => { if (document.hidden) clear(); });
        if (reduce.addEventListener) reduce.addEventListener("change", clear);
        if (finePointer.addEventListener) finePointer.addEventListener("change", clear);
    }
})();
