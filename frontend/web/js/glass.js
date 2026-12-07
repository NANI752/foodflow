/* Local, event-driven motion. No render loop, dependencies or cloned backgrounds. */
(() => {
  "use strict";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const nav = document.querySelector(".bottom-nav");
  const lens = nav.querySelector(".nav-lens");
  const animations = new WeakMap();
  let navigationFrame = 0;

  function syncNavigation() {
    if (navigationFrame) return;
    navigationFrame = requestAnimationFrame(() => {
      navigationFrame = 0;
      const selected = nav.querySelector(".nav-item[aria-current]");
      if (selected) {
        // Offsets remain stable while the selected link's press transform runs.
        const { offsetWidth, offsetHeight, offsetLeft, offsetTop } = selected;
        lens.style.width = `${offsetWidth}px`;
        lens.style.height = `${offsetHeight}px`;
        lens.style.transform = `translate(${offsetLeft}px, ${offsetTop}px)`;
      }
      lens.classList.toggle("is-visible", Boolean(selected));
    });
  }

  function enter(element, sheet = false) {
    if (!element || reduced.matches || !element.animate) return;
    animations.get(element)?.cancel();
    const animation = element.animate([
      { opacity: .65, transform: `translateY(${sheet ? 24 : 7}px)` },
      { opacity: 1, transform: "translateY(0)" }
    ], { duration: sheet ? 360 : 260, easing: "cubic-bezier(.16,1,.3,1)" });
    animations.set(element, animation);
  }

  let scrolled = false;
  function syncScroll() {
    const next = window.scrollY > 12;
    if (next === scrolled) return;
    scrolled = next;
    document.documentElement.classList.toggle("is-scrolled", next);
  }
  window.addEventListener("scroll", syncScroll, { passive: true });
  window.FoodFlowGlass = { syncNavigation, enter };
})();
