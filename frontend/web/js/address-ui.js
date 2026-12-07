"use strict";

// Delivery addresses. One screen serves the profile ("addresses") and checkout ("addresses/select"):
// list, add, edit, delete and default address. In select mode a tap on a card picks it for the order.
window.FoodFlowAddressUI = (() => {
  const presets = ["Дом", "Работа"];
  const OTHER = "__other";
  const kindOf = label => (!label ? "" : presets.includes(label) ? label : OTHER);
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
  const el = id => document.querySelector(`#${id}`);
  const readable = value => typeof value === "string" && value.trim() !== "" && !/^(undefined|null|\[object Object\])$/i.test(value.trim());
  const coordinate = (value, limit) => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit;
  const validAddress = row => readable(row?.full_address) && coordinate(row.latitude, 90) && coordinate(row.longitude, 180);
  const validPlace = row => readable(row?.display_name) && coordinate(row.latitude, 90) && coordinate(row.longitude, 180);
  function create({ addresses, mapOptions }) {
    let mode = "manage", editing = null, picker = null, detachMap = null, results = [], pickRun = 0, searchRun = 0, selectedId = null, resolving = false;
    let point = null, editorSession = null, screenSignal = null;

    function current(rows) {
      const valid = rows.filter(validAddress);
      return valid.find(row => Number(row.id) === selectedId) || valid.find(row => row.is_default) || valid[0] || null;
    }

    function card(row, isCurrent, ctx) {
      const id = Number(row.id), text = ctx.textHTML;
      const valid = validAddress(row);
      const head = `<span class="address-card__head"><span class="address-chip">${text(row.label || "Адрес")}</span>${row.is_default ? '<span class="address-chip address-chip--accent">Основной</span>' : ""}</span><span class="address-card__text">${text(readable(row.full_address) ? row.full_address : "Уточните адрес")}</span>${valid ? "" : '<span class="section-note">Уточните адрес и точку на карте перед заказом.</span>'}`;
      const main = mode === "select" && valid
        ? `<button type="button" class="address-card__main" data-action="addr-use" data-id="${id}" aria-pressed="${isCurrent}"><span class="address-card__body">${head}</span><span class="address-card__radio" aria-hidden="true">${icon("check")}</span></button>`
        : `<div class="address-card__main"><span class="address-card__body">${head}</span></div>`;
      const makeDefault = row.is_default || !valid ? "" : `<button type="button" class="address-action" data-action="addr-default" data-id="${id}">${icon("star-outline")}Сделать основным</button>`;
      return `<li class="address-card${isCurrent ? " is-selected" : ""}">${main}<div class="address-card__actions">${makeDefault}<button type="button" class="address-action" data-action="addr-edit" data-id="${id}">${icon("edit")}Изменить</button><button type="button" class="address-action address-action--danger" data-action="addr-delete" data-id="${id}">${icon("trash")}Удалить</button></div></li>`;
    }

    async function render(next, ctx) {
      mode = next;
      const { screenHeader, empty, textHTML } = ctx;
      const title = mode === "select" ? "Адрес доставки" : "Мои адреса";
      const session = `${ctx.user?.id}:${ctx.user?.role}:${ctx.auth?.sessionRevision?.()}`;
      if (editorSession !== session) { editing = null; selectedId = null; editorSession = session; }
      if (!ctx.user) return screenHeader(title) + empty("Нужна сессия", "Войдите, чтобы управлять адресами.", "open-login", "Войти", "user");
      if (editing) return editor(ctx, title);
      const rows = await addresses.list(ctx.signal);
      if (ctx.signal?.aborted) return null;
      const chosen = mode === "select" ? current(rows) : null;
      const note = mode === "select" ? "Выберите, куда привезти заказ. Адреса можно менять и удалять." : "Здесь хранятся адреса доставки. Основной подставляется в заказ автоматически.";
      const list = rows.length
        ? `<ul class="address-list" aria-label="Адреса доставки">${rows.map(row => card(row, chosen && Number(row.id) === Number(chosen.id), ctx)).join("")}</ul>`
        : `<div class="empty-state">${icon("pin")}<h3>Адресов пока нет</h3><p>Добавьте первый адрес, чтобы быстро оформлять заказы.</p></div>`;
      return screenHeader(title) + `<p class="section-note">${textHTML(note)}</p>${list}<button type="button" class="primary-button address-add" data-action="addr-add">${icon("plus")}Добавить адрес</button>${mode === "select" && chosen ? `<button type="button" class="reset-button address-done" data-action="addr-done">Готово</button>` : ""}`;
    }

    function editor(ctx, title) {
      const a = editing, text = ctx.textHTML;
      const kind = kindOf(a.label);
      const kinds = [["", "Без названия"], ...presets.map(name => [name, name]), [OTHER, "Другое"]];
      const search = typeof addresses.search === "function"
        ? `<div class="auth-field"><label for="addr-query">Найти адрес</label><div class="address-search"><input id="addr-query" maxlength="200" autocomplete="off" placeholder="Улица и дом"><button type="button" class="reset-button" data-action="addr-search">Найти</button></div></div><ul class="address-results" id="addr-results" hidden></ul><div class="address-map" id="address-map" aria-label="Карта выбора адреса"></div>${window.FoodFlowMapAppearance.legend("destination")}`
        : "";
      const locate = addresses.coordinates ? `<button type="button" class="text-button" data-action="addr-locate">Определить по геолокации</button>` : "";
      const options = kinds.map(([value, name]) => `<option value="${text(value)}"${value === kind ? " selected" : ""}>${text(name)}</option>`).join("");
      return ctx.screenHeader(a.id ? "Изменить адрес" : "Новый адрес") + `<div class="address-form">
        <div class="auth-field"><label for="addr-kind">Название</label><select id="addr-kind" class="appearance-control">${options}</select></div>
        <div class="auth-field" id="addr-label-field"${kind === OTHER ? "" : " hidden"}><label for="addr-label">Своё название</label><input id="addr-label" maxlength="80" autocomplete="off" placeholder="Например, Дача" value="${text(kind === OTHER ? a.label : "")}"></div>
        ${search}${locate}<p class="section-note" id="address-note" role="status">Найдите адрес или отметьте точку на карте. Если вы на месте, можно использовать геолокацию.</p>
        <div class="auth-field"><label for="addr-full">Адрес доставки</label><input id="addr-full" maxlength="500" autocomplete="off" placeholder="Город, улица, дом, квартира" value="${text(a.full_address)}"></div>
        <label class="fswitch"><input type="checkbox" id="addr-default"${a.is_default ? " checked" : ""}><span class="fswitch__track" aria-hidden="true"></span><span>Использовать по умолчанию</span></label>
        <div class="form-actions"><button type="button" class="reset-button" data-action="addr-cancel">Отмена</button><button type="button" class="primary-button" data-action="addr-save">Сохранить</button></div>
      </div>`;
    }

    function mounted(ctx) {
      screenSignal = ctx?.signal;
      pickRun++; searchRun++; resolving = false;
      detachMap?.();
      detachMap = null;
      picker = null;
      point = validAddress(editing) ? { latitude: Number(editing.latitude), longitude: Number(editing.longitude) } : null;
      const element = el("address-map");
      if (!element) return;
      detachMap = window.FoodFlowMapLoader.mount(element, onError => {
        picker = null;
        picker = window.FoodFlowAddressPicker.mount(element, { mapOptions: mapOptions() || {}, onPick: pickPoint, onError });
        if (point) picker.setPoint(point.latitude, point.longitude);
        return picker;
      });
    }

    function setPoint(latitude, longitude) {
      if (!coordinate(latitude, 90) || !coordinate(longitude, 180)) return;
      point = { latitude: Number(latitude), longitude: Number(longitude) };
    }

    function describe(place) {
      return place.house_number ? "Адрес выбран. Проверьте его, при необходимости добавьте квартиру и сохраните." : "Номер дома не подтверждён геокодером. Уточните дом вручную перед сохранением.";
    }

    async function pickPoint(latitude, longitude, source) {
      searchRun++;
      results = [];
      if (el("addr-results")) el("addr-results").hidden = true;
      const fromDevice = source === "location";
      if (fromDevice) point = null;
      else setPoint(latitude, longitude);
      const address = el("addr-full");
      address.value = "";
      const run = ++pickRun, note = el("address-note");
      if (typeof addresses.reverse !== "function") {
        if (fromDevice && note) note.textContent = "Выберите точку на карте или найдите адрес.";
        return;
      }
      resolving = true;
      if (note) note.textContent = "Определяем адрес точки…";
      try {
        const place = await addresses.reverse(latitude, longitude, screenSignal);
        if (run !== pickRun || !note?.isConnected) return;
        if (!validPlace(place)) throw new Error("Геокодер вернул некорректный адрес. Уточните адрес вручную.");
        if (fromDevice) {
          setPoint(place.latitude, place.longitude);
          picker?.setPoint(point.latitude, point.longitude);
        }
        if (!address.value) address.value = place.display_name;
        note.textContent = describe(place);
      } catch (error) {
        if (run !== pickRun || !note?.isConnected) return;
        note.textContent = fromDevice ? "Не удалось найти адрес по местоположению. Повторите поиск или выберите точку на карте."
          : error.status === 404 ? "Для этой точки адрес не найден. Укажите улицу и дом." : error.message;
      } finally { if (run === pickRun) resolving = false; }
    }

    function sameUser(ctx, target) { return target.isConnected && (ctx.isCurrent?.() ?? (ctx.auth.currentUser()?.id === ctx.user?.id)); }

    function finishSelect(ctx) { if (ctx.back) ctx.back(); else ctx.navigate("checkout"); }

    async function save(target, ctx) {
      const full = el("addr-full").value.trim();
      if (!readable(full)) { ctx.toast("Укажите корректный адрес доставки."); return; }
      if (resolving) { ctx.toast("Дождитесь определения адреса точки."); return; }
      if (!point) { ctx.toast("Найдите адрес или выберите точку на карте."); return; }
      const { latitude, longitude } = point;
      const kind = el("addr-kind").value;
      const label = kind === OTHER ? el("addr-label").value.trim() : kind;
      if (kind === OTHER && !label) { ctx.toast("Введите название адреса."); return; }
      const payload = { label: label || null, full_address: full, latitude, longitude, is_default: el("addr-default").checked };
      const wasNew = !editing.id;
      target.disabled = true;
      try {
        const saved = wasNew ? await addresses.create(payload) : await addresses.update(editing.id, payload);
        if (!sameUser(ctx, target)) return;
        editing = null;
        if (mode === "select" && wasNew) { selectedId = Number(saved.id); ctx.toast("Адрес добавлен и выбран."); finishSelect(ctx); return; }
        ctx.toast(wasNew ? "Адрес добавлен." : "Адрес сохранён.");
        ctx.renderRoute();
      } catch (error) { if (sameUser(ctx, target)) ctx.toast(error.message); }
      finally { target.disabled = false; }
    }

    async function search(target, ctx) {
      const query = el("addr-query").value.trim();
      if (query.length < 3) { ctx.toast("Введите не меньше трёх символов адреса."); return; }
      target.disabled = true;
      const run = ++searchRun, list = el("addr-results");
      try {
        const found = await addresses.search(query, ctx.signal);
        if (run !== searchRun || !list?.isConnected) return;
        if (!Array.isArray(found) || found.some(place => !validPlace(place))) throw new Error("Геокодер вернул некорректные результаты. Повторите поиск.");
        results = found;
        list.innerHTML = results.length
          ? results.map((place, index) => `<li><button type="button" class="address-result" data-action="addr-pick" data-index="${index}">${icon("pin")}<span>${ctx.textHTML(place.display_name)}</span></button></li>`).join("")
          : `<li class="address-result address-result--empty">Ничего не найдено: уточните адрес или отметьте точку на карте.</li>`;
        list.hidden = false;
      } catch (error) { if (run === searchRun && list?.isConnected) { results = []; list.hidden = true; ctx.toast(error.message); } }
      finally { target.disabled = false; }
    }

    async function handleAction(target, ctx) {
      const name = target.dataset.action;
      if (!name?.startsWith("addr-") || !addresses) return false;
      const id = Number(target.dataset.id);
      if (name === "addr-add") {
        editing = { id: null, label: "", full_address: "", latitude: "", longitude: "", is_default: false };
        ctx.renderRoute();
      } else if (name === "addr-edit") {
        target.disabled = true;
        try {
          const row = (await addresses.list(ctx.signal)).find(item => Number(item.id) === id);
          if (!sameUser(ctx, target)) return true;
          if (!row) { ctx.toast("Адрес не найден."); ctx.renderRoute(); return true; }
          editing = { id, label: row.label || "", full_address: readable(row.full_address) ? row.full_address : "", latitude: row.latitude, longitude: row.longitude, is_default: row.is_default };
          if (sameUser(ctx, target)) ctx.renderRoute();
        } catch (error) { if (sameUser(ctx, target)) ctx.toast(error.message); }
        finally { target.disabled = false; }
      } else if (name === "addr-cancel") {
        editing = null;
        ctx.renderRoute();
      } else if (name === "addr-delete") {
        if (!await ctx.confirmAction("Адрес будет удалён из вашего списка. Уже созданные заказы не изменятся.", "Удалить", "Удалить адрес?")) return true;
        if (!sameUser(ctx, target)) return true;
        target.disabled = true;
        try {
          await addresses.remove(id);
          if (sameUser(ctx, target)) { if (selectedId === id) selectedId = null; ctx.toast("Адрес удалён."); ctx.renderRoute(); }
        } catch (error) { if (sameUser(ctx, target)) ctx.toast(error.message); }
        finally { target.disabled = false; }
      } else if (name === "addr-default") {
        target.disabled = true;
        try { await addresses.update(id, { is_default: true }); if (sameUser(ctx, target)) ctx.renderRoute(); }
        catch (error) { if (sameUser(ctx, target)) ctx.toast(error.message); }
        finally { target.disabled = false; }
      } else if (name === "addr-use") {
        const run = pickRun, session = ctx.auth.sessionRevision?.();
        target.disabled = true;
        try {
          const row = (await addresses.list(ctx.signal)).find(row => Number(row.id) === id);
          if (run !== pickRun || !sameUser(ctx, target) || session !== ctx.auth.sessionRevision?.()) return true;
          if (!validAddress(row)) { ctx.toast("Уточните адрес перед выбором."); return true; }
          selectedId = id;
          finishSelect(ctx);
        } catch (error) { if (sameUser(ctx, target)) ctx.toast(error.message); }
        finally { target.disabled = false; }
      } else if (name === "addr-done") {
        finishSelect(ctx);
      } else if (name === "addr-open-select") {
        ctx.navigate("addresses/select");
      } else if (name === "addr-save") {
        await save(target, ctx);
      } else if (name === "addr-search") {
        await search(target, ctx);
      } else if (name === "addr-pick") {
        const place = results[Number(target.dataset.index)];
        if (!validPlace(place)) return true;
        pickRun++; searchRun++; resolving = false;
        el("addr-full").value = place.display_name;
        setPoint(place.latitude, place.longitude);
        picker?.setPoint(place.latitude, place.longitude);
        el("addr-results").hidden = true;
        el("address-note").textContent = describe(place);
      } else if (name === "addr-locate") {
        target.disabled = true;
        const note = el("address-note"), run = ++pickRun;
        resolving = false;
        note.textContent = "Определяем местоположение…";
        try {
          const location = await window.FoodFlowLiveUI.locate({ enableHighAccuracy: true });
          if (run !== pickRun || !sameUser(ctx, target)) return true;
          picker?.setPoint(location.latitude, location.longitude);
          await pickPoint(location.latitude, location.longitude, "location");
        } catch (error) {
          if (run === pickRun && sameUser(ctx, target)) note.textContent = error.message;
        } finally {
          target.disabled = false;
        }
      } else return false;
      return true;
    }

    function handleChange(target) {
      if (target.id !== "addr-kind") return false;
      el("addr-label-field").hidden = target.value !== OTHER;
      return true;
    }
    function handleInput(target) {
      if (target.id !== "addr-query") return false;
      searchRun++;
      results = [];
      el("addr-results").hidden = true;
      return true;
    }

    return {
      render, mounted, handleAction, handleChange, handleInput, current,
      selected: () => selectedId,
      reset() { editing = null; pickRun++; searchRun++; resolving = false; },
      unmount() { pickRun++; searchRun++; resolving = false; detachMap?.(); detachMap = null; picker = null; }
    };
  }
  return { create, validAddress };
})();
