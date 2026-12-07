"use strict";

window.FoodFlowLiveUI = (() => {
  const text = (element, value) => { if (element && element.textContent !== value) element.textContent = value; };
  const status = id => `<div class="live-status" id="${id}"><p class="section-note"><time></time></p><p class="section-note" role="status"></p><button class="text-button" type="button" data-action="${id}">Обновить данные</button></div>`;

  // Generated list rows carry stable keys. Keep existing nodes when their content did not change.
  function patchContent(box, html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    patchChildren(box, template.content);
  }
  function patchChildren(box, source) {
    if (Array.from(source.childNodes).every((node, i) => node.isEqualNode(box.childNodes[i])) && source.childNodes.length === box.childNodes.length) return;
    const focused = document.activeElement;
    const hadFocus = box.contains(focused);
    const key = focused?.dataset ? JSON.stringify(focused.dataset) : "";
    patchRows(box, source);
    if (hadFocus && document.activeElement !== focused) {
      const replacement = focused.isConnected ? focused : Array.from(box.querySelectorAll("button, a")).find(node => JSON.stringify(node.dataset) === key || focused.dataset.key && node.dataset.key === focused.dataset.key);
      if (!replacement && !box.hasAttribute("tabindex")) box.tabIndex = -1;
      (replacement || box).focus({ preventScroll: true });
    }
  }
  function locate(options = {}) {
    return new Promise((resolve, reject) => {
      const fail = (message, kind) => reject(Object.assign(new Error(message), { kind }));
      if (!navigator.geolocation) { fail("Геолокация недоступна. Проверьте настройки устройства и браузера.", "unsupported"); return; }
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        const { latitude, longitude } = coords;
        if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
          fail("Устройство не вернуло местоположение. Проверьте настройки геолокации и повторите попытку.");
        } else resolve({ latitude, longitude });
      }, error => {
        if (error.code === 1) fail("Разрешите доступ к геолокации в настройках браузера и устройства, затем повторите попытку.", "permission");
        else if (error.code === 3) fail("Устройство долго определяет местоположение. Повторите попытку.", "timeout");
        else fail("Не удалось определить местоположение. Проверьте настройки геолокации и повторите попытку.", "position");
      }, { timeout: 10000, ...options });
    });
  }
  function patchRows(parent, source) {
    const previous = Array.from(parent.children);
    const keyed = new Map(previous.filter(node => node.dataset.key).map(node => [node.dataset.key, node]));
    const retained = new Set();
    let cursor = parent.firstElementChild;
    for (const fresh of Array.from(source.children)) {
      const old = fresh.dataset.key ? keyed.get(fresh.dataset.key) : cursor;
      let next = fresh;
      if (old && !retained.has(old) && old.tagName === fresh.tagName && old.dataset.key === fresh.dataset.key) {
        if (fresh.isEqualNode(old)) next = old;
        else if (fresh.attributes.length === old.attributes.length && Array.from(fresh.attributes).every(attr => old.getAttribute(attr.name) === attr.value)) {
          if (fresh.children.length && !Array.from(fresh.childNodes).some(node => node.nodeType === 3 && node.textContent.trim())) {
            patchRows(old, fresh);
            next = old;
          } else if (!fresh.children.length && !old.children.length && !/^(INPUT|TEXTAREA|SELECT)$/.test(old.tagName)) {
            text(old, fresh.textContent);
            next = old;
          }
        }
      }
      if (next !== cursor) parent.insertBefore(next, cursor);
      retained.add(next);
      cursor = next.nextElementSibling;
    }
    previous.forEach(node => { if (!retained.has(node)) node.remove(); });
  }

  function create({ box, indicator, current, read, apply, interval, initial = true }) {
    let pending = null, writing = false, stale = false, lastSuccess = 0;
    const time = indicator.querySelector("time");
    const clock = time.parentElement;
    const message = indicator.querySelector('[role="status"]');
    const retry = indicator.querySelector("button");
    const active = () => box.isConnected && current();
    function updateTime() {
      const now = new Date();
      lastSuccess = now.getTime();
      time.dateTime = now.toISOString();
      text(time, now.toLocaleTimeString("ru-RU"));
      clock.hidden = false;
    }
    clock.prepend("Обновлено ");
    clock.hidden = !initial;
    if (initial) updateTime();
    function setStale(value, error, manual) {
      const recovered = stale && !value;
      stale = value;
      if (value) text(message, `${error?.message || "Нет связи с сервером."} ${time.dateTime ? "Показаны последние полученные данные." : ""}`.trim());
      else if (recovered) text(message, "Связь восстановлена. Данные обновлены.");
      else if (manual) text(message, "Данные обновлены.");
      if (value) box.dataset.stale = "true";
      else delete box.dataset.stale;
    }
    async function refresh(manual = false) {
      if (!active() || document.hidden && !manual || writing || pending) return;
      const controller = new AbortController();
      pending = controller;
      retry.setAttribute("aria-disabled", "true");
      try {
        const data = await read(controller.signal, manual);
        if (!controller.signal.aborted && active()) {
          apply(data);
          updateTime();
          setStale(false, null, manual);
        }
      } catch (error) {
        if (!controller.signal.aborted && active() && error.name !== "AbortError") setStale(true, error);
      } finally {
        if (pending === controller) {
          pending = null;
          retry.removeAttribute("aria-disabled");
        }
      }
    }
    const timer = setInterval(refresh, interval);
    return {
      refresh,
      stale: () => stale,
      beginWrite() {
        if (lastSuccess && !stale && Date.now() - lastSuccess > interval + 12000) setStale(true, new Error("Данные давно не обновлялись."));
        if (!active() || writing || stale) return false;
        writing = true;
        pending?.abort();
        pending = null;
        retry.removeAttribute("aria-disabled");
        return true;
      },
      endWrite() {
        writing = false;
        return refresh();
      },
      destroy() { clearInterval(timer); pending?.abort(); }
    };
  }
  return { create, status, text, patchContent, patchChildren, locate };
})();
