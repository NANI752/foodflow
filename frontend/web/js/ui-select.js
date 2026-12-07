"use strict";

// Custom dropdown list. The native <select> stays in the DOM as the source of truth (value, change event, form logic);
// this layer only draws the button and the list of options in place of the system picker.
window.FoodFlowSelect = (() => {
  const CHEVRON = '<svg class="icon fselect__chevron" aria-hidden="true"><use href="#icon-chevron"/></svg>';
  const CHECK = '<svg class="icon fselect__check" aria-hidden="true"><use href="#icon-check"/></svg>';
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  let opened = null, serial = 0;

  function closeOpened() { opened?.close(); }

  function enhance(select) {
    if (select.dataset.enhanced || select.multiple) return;
    select.dataset.enhanced = "true";
    const id = `fselect-${++serial}`;
    const wrapper = document.createElement("div");
    wrapper.className = "fselect";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "fselect__button";
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    const list = document.createElement("ul");
    list.className = "fselect__list";
    list.id = `${id}-list`;
    list.setAttribute("role", "listbox");
    list.hidden = true;
    button.setAttribute("aria-controls", list.id);
    const label = select.id ? document.querySelector(`label[for="${select.id}"]`) : null;
    if (label) { label.id ||= `${id}-label`; button.setAttribute("aria-labelledby", label.id); }
    else if (select.getAttribute("aria-label")) button.setAttribute("aria-label", select.getAttribute("aria-label"));
    select.before(wrapper);
    wrapper.append(button, list, select);
    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");
    select.classList.add("fselect__native");
    label?.addEventListener("click", event => { event.preventDefault(); button.focus(); });

    let active = -1, typed = "", typedTimer = 0;
    const options = () => Array.from(select.options);
    const items = () => Array.from(list.children);

    function sync() {
      const current = select.selectedOptions[0];
      button.innerHTML = `<span class="fselect__value"></span>${CHEVRON}`;
      button.firstElementChild.textContent = current?.textContent.trim() || "";
      button.classList.toggle("is-placeholder", !current || current.value === "");
      button.disabled = select.disabled;
      items().forEach((item, index) => item.setAttribute("aria-selected", String(options()[index]?.selected === true)));
    }
    function build() {
      list.replaceChildren(...options().map((option, index) => {
        const item = document.createElement("li");
        item.setAttribute("role", "option");
        item.id = `${id}-option-${index}`;
        item.className = "fselect__option";
        item.dataset.index = String(index);
        if (option.disabled) item.setAttribute("aria-disabled", "true");
        const text = document.createElement("span");
        text.textContent = option.textContent.trim();
        item.append(text);
        item.insertAdjacentHTML("beforeend", CHECK);
        return item;
      }));
      sync();
    }
    function highlight(index, scroll = true) {
      const rows = items();
      if (!rows.length) return;
      active = Math.max(0, Math.min(rows.length - 1, index));
      rows.forEach((row, position) => row.classList.toggle("is-active", position === active));
      button.setAttribute("aria-activedescendant", rows[active].id);
      if (scroll) rows[active].scrollIntoView({ block: "nearest" });
    }
    function step(direction) {
      const all = options();
      let next = active;
      do { next += direction; } while (next >= 0 && next < all.length && all[next].disabled);
      if (next >= 0 && next < all.length) highlight(next);
    }
    function close(refocus = false) {
      if (list.hidden) return;
      list.hidden = true;
      wrapper.append(list);
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", reposition, true);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
      wrapper.classList.remove("is-open", "is-up");
      button.setAttribute("aria-expanded", "false");
      button.removeAttribute("aria-activedescendant");
      if (opened === api) opened = null;
      if (refocus) button.focus();
    }
    function reposition(event) { if (!list.contains(event.target)) position(); }
    function position() {
      if (list.hidden) return;
      if (!button.isConnected) { close(); return; }
      const rect = button.getBoundingClientRect(), viewport = window.visualViewport;
      const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
      const width = viewport?.width || window.innerWidth, height = viewport?.height || window.innerHeight;
      if (rect.bottom < top || rect.top > top + height) { close(); return; }
      const margin = 8, gap = 6;
      // Keep menus above the floating navigation/cart when those intersect the viewport.
      let bottom = top + height - margin;
      document.querySelectorAll(".bottom-nav, .cart-bar").forEach(chrome => {
        const r = chrome.getBoundingClientRect();
        if (r.width && r.height && r.top > rect.top && r.top < bottom) bottom = r.top - margin;
      });
      const below = Math.max(0, bottom - rect.bottom - gap), above = Math.max(0, rect.top - top - margin - gap);
      const up = below < Math.min(list.scrollHeight, 280) && above > below;
      list.style.maxHeight = `${Math.min(280, up ? above : below)}px`;
      list.style.minWidth = `${Math.min(rect.width, width - margin * 2)}px`;
      list.style.maxWidth = `${Math.max(0, width - margin * 2)}px`;
      const size = list.getBoundingClientRect();
      list.style.left = `${Math.max(left + margin, Math.min(rect.left, left + width - size.width - margin))}px`;
      list.style.top = `${up ? Math.max(top + margin, rect.top - gap - size.height) : rect.bottom + gap}px`;
      wrapper.classList.toggle("is-up", up);
    }
    function open() {
      if (!list.hidden || select.disabled) return;
      closeOpened();
      document.body.append(list);
      list.hidden = false;
      wrapper.classList.add("is-open");
      button.setAttribute("aria-expanded", "true");
      position();
      window.addEventListener("resize", position);
      document.addEventListener("scroll", reposition, true);
      window.visualViewport?.addEventListener("resize", position);
      window.visualViewport?.addEventListener("scroll", position);
      highlight(Math.max(0, select.selectedIndex));
      opened = api;
    }
    function choose(index) {
      const option = options()[index];
      if (!option || option.disabled) return;
      const changed = select.selectedIndex !== index;
      nativeValue.set.call(select, option.value);
      sync();
      close(true);
      if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const api = { close, sync, contains: target => wrapper.contains(target) || list.contains(target), connected: () => button.isConnected };

    // Programmatic `select.value = x` keeps the drawn button in step.
    Object.defineProperty(select, "value", { configurable: true, get() { return nativeValue.get.call(this); }, set(value) { nativeValue.set.call(this, value); sync(); } });

    button.addEventListener("click", () => (list.hidden ? open() : close()));
    list.addEventListener("pointerdown", event => event.preventDefault());
    list.addEventListener("click", event => { const item = event.target.closest(".fselect__option"); if (item) choose(Number(item.dataset.index)); });
    list.addEventListener("pointermove", event => { const item = event.target.closest(".fselect__option"); if (item && Number(item.dataset.index) !== active) highlight(Number(item.dataset.index), false); });
    button.addEventListener("blur", () => { setTimeout(() => { if (!wrapper.contains(document.activeElement)) close(); }, 0); });
    button.addEventListener("keydown", event => {
      const isOpen = !list.hidden;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!isOpen) open(); else step(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Home" && isOpen) { event.preventDefault(); highlight(0); }
      else if (event.key === "End" && isOpen) { event.preventDefault(); highlight(options().length - 1); }
      else if ((event.key === "Enter" || event.key === " ") && isOpen) { event.preventDefault(); choose(active); }
      else if (event.key === "Escape" && isOpen) { event.preventDefault(); event.stopPropagation(); close(true); }
      else if (event.key === "Tab") close();
      else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== " ") {
        typed += event.key.toLocaleLowerCase("ru-RU");
        clearTimeout(typedTimer);
        typedTimer = setTimeout(() => { typed = ""; }, 600);
        const found = options().findIndex(option => !option.disabled && option.textContent.trim().toLocaleLowerCase("ru-RU").startsWith(typed));
        if (found >= 0) { if (list.hidden) open(); highlight(found); }
      }
    });
    new MutationObserver(build).observe(select, { childList: true, characterData: true, subtree: true });
    new MutationObserver(sync).observe(select, { attributes: true, attributeFilter: ["disabled"] });
    select.addEventListener("change", sync);
    build();
  }

  function enhanceAll(root) { root.querySelectorAll("select:not([data-enhanced])").forEach(enhance); }

  // Screens are re-rendered from HTML strings, so every new <select> inside the container is picked up automatically.
  function observe(root) {
    enhanceAll(root);
    new MutationObserver(() => { if (opened && !opened.connected()) closeOpened(); enhanceAll(root); }).observe(root, { childList: true, subtree: true });
    document.addEventListener("pointerdown", event => { if (opened && !opened.contains(event.target)) closeOpened(); });
  }

  return { enhance, enhanceAll, observe };
})();
