"use strict";

// Screens for courier and restaurant applications, the restaurant panel and administrator review.
window.FoodFlowPanelUI = (() => {
  const approval = { pending: "На рассмотрении", approved: "Одобрено", rejected: "Отклонено", suspended: "Приостановлено" };
  const orderStatus = { new: "Ожидает подтверждения", confirmed: "Подтверждён", preparing: "Готовится", ready: "Готов к выдаче", delivering: "Доставляется", delivered: "Доставлен", cancelled: "Отменён", rejected: "Отклонён" };
  const vehicles = { walking: "Пешком", bicycle: "Велосипед", car: "Автомобиль", scooter: "Скутер" };
  const weekdays = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
  const nextSteps = { new: [["confirmed", "Принять"], ["rejected", "Отклонить"]], confirmed: [["preparing", "Начать готовить"]], preparing: [["ready", "Готов к выдаче"]] };
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const link = (route, title) => `<a class="text-button" href="#/${route}" data-route="${route}">${esc(title)}</a>`;
  const field = (id, label, value = "", attributes = "") => `<div class="auth-field"><label for="${id}">${esc(label)}</label><input id="${id}" value="${esc(value)}" autocomplete="off" ${attributes}></div>`;
  const value = id => document.querySelector(`#${id}`)?.value ?? "";
  const number = id => { const text = value(id).trim().replace(",", "."); return text === "" ? NaN : Number(text); };
  const hhmm = text => /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$/.test(text);

  function create({ request }) {
    const liveUI = window.FoodFlowLiveUI;
    let live = null, courierTimer = null, routeSignal = null, restaurantPoint = null;
    const get = (path, signal) => request(path, { signal });
    const send = (path, method, body) => request(path, { method, body });

    function needLogin(ctx, title) {
      return ctx.screenHeader(title) + ctx.empty("Нужна сессия", "Войдите, чтобы продолжить.", "open-login", "Войти", "user");
    }

    async function applyCourier(ctx) {
      let current = null;
      try { current = await get("/courier/application", ctx.signal); } catch (error) { if (error.status !== 404) throw error; }
      const locked = current && ["approved", "suspended"].includes(current.approval_status);
      const status = current ? `<div class="info-note"><strong>Заявка: ${esc(approval[current.approval_status])}</strong>${current.review_note ? `<p>${esc(current.review_note)}</p>` : ""}</div>` : "";
      const options = Object.entries(vehicles).map(([key, name]) => `<option value="${key}"${current?.vehicle_type === key ? " selected" : ""}>${name}</option>`).join("");
      return ctx.screenHeader("Стать курьером") + status + (locked ? "" : `<p class="section-note">Заявку рассмотрит администратор. Данные документа нужны только для проверки.</p>
        ${field("ca-name", "ФИО по документу", current?.legal_full_name, 'maxlength="160"')}
        ${field("ca-birth", "Дата рождения", current?.birth_date, 'type="date"')}
        ${field("ca-document", "Номер документа", current?.document_number, 'maxlength="40"')}
        <div class="auth-field"><label for="ca-vehicle">Транспорт</label><select id="ca-vehicle" class="appearance-control">${options}</select></div>
        <button class="primary-button" type="button" data-action="courier-apply">${current ? "Отправить заново" : "Отправить заявку"}</button>`);
    }

    async function applyRestaurant(ctx) {
      const cuisines = await get("/restaurants/cuisines", ctx.signal);
      if (ctx.signal?.aborted) return null;
      restaurantPoint = null;
      const boxes = cuisines.map(item => `<label><input type="checkbox" name="ra-cuisine" value="${esc(item.key)}"> ${esc(item.name)}</label>`).join("<br>");
      return ctx.screenHeader("Подключить ресторан") + `<p class="section-note">Ресторан появится в каталоге после одобрения администратором и включения владельцем.</p>
        ${field("ra-name", "Название", "", 'maxlength="160"')}
        ${field("ra-slug", "Адрес страницы (латиницей, например my-cafe)", "", 'maxlength="100"')}
        ${field("ra-address", "Адрес ресторана", "", 'maxlength="500"')}
        <div class="order-actions"><button type="button" class="text-button" data-action="panel-find-address">Найти адрес</button><button type="button" class="text-button" data-action="panel-locate">Использовать моё местоположение</button></div>
        <p class="section-note" id="ra-location-note" role="status">Найдите адрес или определите местоположение, если вы в ресторане.</p><ul class="address-results" id="ra-location-results" hidden></ul>
        ${field("ra-min", "Доставка от, минут", "30", 'inputmode="numeric"')}
        ${field("ra-max", "Доставка до, минут", "50", 'inputmode="numeric"')}
        ${field("ra-radius", "Радиус доставки, км", "5", 'inputmode="decimal"')}
        ${field("ra-fee", "Цена доставки для клиента не выше, ₽ (разницу с тарифом доплачивает ресторан)", "100", 'inputmode="decimal"')}
        ${field("ra-threshold", "Доставку оплачивает ресторан от суммы заказа, ₽ (0 — не действует)", "0", 'inputmode="decimal"')}
        ${field("ra-description", "Описание", "", 'maxlength="2000"')}
        <div class="auth-field"><span>Кухня</span><br>${boxes}</div>
        <button class="primary-button" type="button" data-action="restaurant-apply">Отправить заявку</button>`;
    }

    async function manageList(ctx) {
      const rows = await get("/my/restaurants", ctx.signal);
      const cards = rows.map(row => `<li class="cart-item"><div class="cart-item__title"><h2>${esc(row.name)}</h2></div><p>${esc(approval[row.approval_status])} · ${row.is_active ? "в каталоге" : "скрыт"}</p>${link(`manage/${row.id}`, "Управление")}</li>`).join("");
      return ctx.screenHeader("Мои рестораны") + (cards ? `<ul class="cart-items">${cards}</ul>` : `<p class="info-note">У вас пока нет ресторанов.</p>`) + link("apply/restaurant", "Подключить ресторан");
    }

    async function manageHome(rid, ctx) {
      const row = (await get("/my/restaurants", ctx.signal)).find(item => item.id === rid);
      if (!row) throw Object.assign(new Error("Ресторан не найден."), { status: 404 });
      const approved = row.approval_status === "approved";
      const toggles = approved ? `<div class="order-actions">
        <button class="reset-button" type="button" data-action="restaurant-toggle" data-restaurant-id="${rid}" data-field="is_active" data-value="${!row.is_active}">${row.is_active ? "Скрыть из каталога" : "Показать в каталоге"}</button>
        <button class="reset-button" type="button" data-action="restaurant-toggle" data-restaurant-id="${rid}" data-field="accepts_orders" data-value="${!row.accepts_orders}">${row.accepts_orders ? "Приостановить приём заказов" : "Возобновить приём заказов"}</button></div>` : "";
      const resubmit = row.approval_status === "rejected" ? `<button class="primary-button" type="button" data-action="restaurant-resubmit" data-restaurant-id="${rid}">Подать заявку заново</button>` : "";
      const links = [["orders", "Заказы"], ["menu", "Меню"], ["hours", "Часы работы"], ["settings", "Настройки"]].map(([part, title]) => `<li class="cart-item">${link(`manage/${rid}/${part}`, title)}</li>`).join("");
      return ctx.screenHeader(row.name) + `<div class="info-note"><strong>${esc(approval[row.approval_status])}</strong>${row.review_note ? `<p>${esc(row.review_note)}</p>` : ""}<p>${row.is_active ? "Ресторан виден в каталоге." : "Ресторан скрыт из каталога."} ${row.accepts_orders ? "Заказы принимаются." : "Приём заказов приостановлен."}</p></div>${toggles}${resubmit}<ul class="cart-items">${links}</ul>`;
    }

    function ordersHtml(rid, rows) {
      if (!rows.length) return `<p class="info-note">Заказов пока нет.</p>`;
      return `<ul class="cart-items">${rows.map(order => {
        const steps = (nextSteps[order.status] || []).map(([status, title]) => `<button class="${status === "rejected" ? "reset-button" : "primary-button"}" type="button" data-action="order-status" data-restaurant-id="${rid}" data-order-id="${order.id}" data-status="${status}">${title}</button>`).join("");
        return `<li class="cart-item" data-key="order-${order.id}"><div class="cart-item__title"><h2>Заказ №${order.id}</h2><strong>${esc(order.total_amount)} ₽</strong></div><p>${esc(orderStatus[order.status] || order.status)} · ${esc(order.customer_name || "Клиент")}</p>${order.customer_note ? `<p>Комментарий: ${esc(order.customer_note)}</p>` : ""}${order.items.map(item => `<p>${esc(item.item_name_snapshot)} · ${Number(item.quantity)} шт.</p>`).join("")}${steps ? `<div class="order-actions">${steps}</div>` : ""}</li>`;
      }).join("")}</ul>`;
    }
    const orderQuery = "status=new&status=confirmed&status=preparing&status=ready";
    async function readOrders(rid, signal) {
      const rows = await get(`/my/restaurants/${rid}/orders?${orderQuery}`, signal);
      if (!Array.isArray(rows) || rows.some(order => !Number.isSafeInteger(order?.id) || !Array.isArray(order.items))) throw new Error("Сервер вернул некорректный список заказов.");
      return rows;
    }
    async function manageOrders(rid, ctx) {
      const rows = await readOrders(rid, ctx.signal);
      return ctx.screenHeader("Заказы ресторана") + liveUI.status("restaurant-refresh") + `<div id="manage-orders" data-restaurant-id="${rid}">${ordersHtml(rid, rows)}</div>`;
    }

    async function manageMenu(rid, ctx) {
      const menu = await get(`/my/restaurants/${rid}/menu`, ctx.signal);
      const sections = menu.categories.map(category => {
        const items = menu.items.filter(item => item.category_id === category.id);
        const rows = items.map(item => `<li class="cart-item"><div class="cart-item__title"><h2>${esc(item.name)}</h2><strong>${esc(item.price)} ₽</strong></div><p>${item.is_available ? "В наличии" : "Недоступно"}</p><div class="order-actions"><button class="reset-button" type="button" data-action="item-toggle" data-restaurant-id="${rid}" data-item-id="${item.id}" data-available="${!item.is_available}">${item.is_available ? "Убрать из меню" : "Вернуть в меню"}</button><button class="reset-button" type="button" data-action="item-delete" data-restaurant-id="${rid}" data-item-id="${item.id}">Удалить</button></div></li>`).join("");
        const remove = items.length ? "" : `<button class="reset-button" type="button" data-action="category-delete" data-restaurant-id="${rid}" data-category-id="${category.id}">Удалить категорию</button>`;
        return `<section><h2 class="section-note">${esc(category.name)}</h2>${rows ? `<ul class="cart-items">${rows}</ul>` : `<p class="info-note">В категории пока нет блюд.</p>`}${remove}</section>`;
      }).join("");
      const options = menu.categories.map(category => `<option value="${category.id}">${esc(category.name)}</option>`).join("");
      const addItem = menu.categories.length ? `<h2 class="section-note">Новое блюдо</h2><div class="auth-field"><label for="mi-category">Категория</label><select id="mi-category" class="appearance-control">${options}</select></div>${field("mi-name", "Название", "", 'maxlength="180"')}${field("mi-price", "Цена, ₽", "", 'inputmode="decimal"')}${field("mi-description", "Описание", "", 'maxlength="2000"')}<button class="primary-button" type="button" data-action="item-add" data-restaurant-id="${rid}">Добавить блюдо</button>` : "";
      return ctx.screenHeader("Меню") + (sections || `<p class="info-note">Меню пока пустое. Начните с категории.</p>`) + `<h2 class="section-note">Новая категория</h2>${field("mc-name", "Название", "", 'maxlength="120"')}${field("mc-slug", "Код латиницей (например, pizza)", "", 'maxlength="100"')}<button class="reset-button" type="button" data-action="category-add" data-restaurant-id="${rid}">Добавить категорию</button>${addItem}`;
    }

    function hoursRow(day = 1, opens = "10:00", closes = "22:00") {
      const options = weekdays.map((name, index) => `<option value="${index + 1}"${index + 1 === day ? " selected" : ""}>${name}</option>`).join("");
      return `<li class="cart-item hours-row" data-hours-row><select class="appearance-control" data-hours="day" aria-label="День недели">${options}</select><input data-hours="open" value="${esc(opens)}" aria-label="Открытие, чч:мм" maxlength="5" inputmode="numeric"><input data-hours="close" value="${esc(closes)}" aria-label="Закрытие, чч:мм" maxlength="5" inputmode="numeric"><button class="reset-button" type="button" data-action="hours-remove">Убрать</button></li>`;
    }
    async function manageHours(rid, ctx) {
      const rows = await get(`/my/restaurants/${rid}/working-hours`, ctx.signal);
      return ctx.screenHeader("Часы работы") + `<p class="section-note">Время по часовому поясу ресторана в формате чч:мм. Работу через полночь запишите двумя интервалами: до 24:00 и с 00:00.</p><ul class="cart-items" id="hours-list">${rows.map(row => hoursRow(row.day_of_week, row.open_time, row.close_time)).join("")}</ul><div class="order-actions"><button class="reset-button" type="button" data-action="hours-add">Добавить интервал</button><button class="primary-button" type="button" data-action="hours-save" data-restaurant-id="${rid}">Сохранить</button></div>`;
    }

    async function manageSettings(rid, ctx) {
      const row = (await get("/my/restaurants", ctx.signal)).find(item => item.id === rid);
      if (!row) throw Object.assign(new Error("Ресторан не найден."), { status: 404 });
      return ctx.screenHeader("Настройки") + `${field("rs-min", "Доставка от, минут", row.delivery_min_minutes, 'inputmode="numeric"')}${field("rs-max", "Доставка до, минут", row.delivery_max_minutes, 'inputmode="numeric"')}${field("rs-radius", "Радиус доставки, км", row.delivery_radius_km, 'inputmode="decimal"')}${field("rs-fee", "Цена доставки для клиента не выше, ₽ (разницу с тарифом доплачивает ресторан)", row.delivery_fee, 'inputmode="decimal"')}${field("rs-threshold", "Доставку оплачивает ресторан от суммы заказа, ₽ (0 — не действует)", row.free_delivery_threshold, 'inputmode="decimal"')}${field("rs-offset", "Не принимать заказы за … минут до закрытия", row.last_order_offset_minutes, 'inputmode="numeric"')}${field("rs-description", "Описание", row.description || "", 'maxlength="2000"')}<button class="primary-button" type="button" data-action="settings-save" data-restaurant-id="${rid}">Сохранить</button>`;
    }

    async function adminSettings(ctx) {
      if (!ctx.user || ctx.user.role !== "admin") return needLogin(ctx, "Тариф доставки");
      const row = await get("/admin/settings/delivery", ctx.signal);
      return ctx.screenHeader("Тариф доставки") + `<p class="section-note">Тариф = базовая плата + цена за км × расстояние по дорогам, но не меньше минимума. Курьер получает тариф за вычетом комиссии.</p>
        ${field("ds-base", "Базовая плата, ₽", row.base_fee, 'inputmode="decimal"')}
        ${field("ds-km", "Цена за километр, ₽", row.per_km, 'inputmode="decimal"')}
        ${field("ds-min", "Минимальный тариф, ₽", row.min_fee, 'inputmode="decimal"')}
        ${field("ds-commission", "Комиссия сервиса с доставки, %", row.commission_percent, 'inputmode="decimal"')}
        <button class="primary-button" type="button" data-action="delivery-settings-save">Сохранить</button>`;
    }

    async function adminApplications(ctx) {
      if (!ctx.user || ctx.user.role !== "admin") return needLogin(ctx, "Заявки");
      const [couriers, restaurants] = await Promise.all([get("/admin/courier-applications?status=pending", ctx.signal), get("/admin/restaurant-applications?status=pending", ctx.signal)]);
      const buttons = (kind, id) => `<div class="auth-field"><label for="note-${kind}-${id}">Комментарий</label><input id="note-${kind}-${id}" maxlength="1000" autocomplete="off"></div><div class="order-actions"><button class="primary-button" type="button" data-action="review" data-kind="${kind}" data-id="${id}" data-status="approved">Одобрить</button><button class="reset-button" type="button" data-action="review" data-kind="${kind}" data-id="${id}" data-status="rejected">Отклонить</button></div>`;
      const courierCards = couriers.map(row => `<li class="cart-item"><h2>${esc(row.legal_full_name)}</h2><p>Дата рождения: ${esc(row.birth_date)} · ${esc(vehicles[row.vehicle_type] || row.vehicle_type)}</p><p>Документ: ${esc(row.document_number)}</p>${buttons("courier", row.user_id)}</li>`).join("");
      const restaurantCards = restaurants.map(row => `<li class="cart-item"><h2>${esc(row.name)}</h2><p>${esc(row.address)} · код ${esc(row.slug)}</p>${buttons("restaurant", row.id)}</li>`).join("");
      const section = (title, cards) => `<section><h2 class="section-note">${title}</h2>${cards ? `<ul class="cart-items">${cards}</ul>` : `<p class="info-note">Заявок нет.</p>`}</section>`;
      return ctx.screenHeader("Заявки") + section("Курьеры", courierCards) + section("Рестораны", restaurantCards);
    }

    async function run(target, ctx, operation, success, preserveFocus = false) {
      if (preserveFocus) target.setAttribute("aria-disabled", "true");
      else target.disabled = true;
      try {
        await operation();
        if (success && !ctx.signal?.aborted) ctx.toast(success);
        return true;
      } catch (error) { if (!ctx.signal?.aborted && error.name !== "AbortError") ctx.toast(error.message); return true; }
      finally {
        if (preserveFocus) target.removeAttribute("aria-disabled");
        else target.disabled = false;
      }
    }
    const refreshUser = async ctx => { try { await ctx.auth.refreshProfile(ctx.signal); } catch { /* the profile is reloaded on the next sign-in */ } };

    const courierState = { online: false, current: null, offer: null, offerUntil: 0, locatedAt: 0, locationBlocked: false, position: null, zones: [] };
    let courierMap = null, detachCourierMap = null, lastMapData = "", locating = false;
    const insideZone = () => courierState.position && courierState.zones.some(zone => window.FoodFlowCourierMap.inZone(zone, courierState.position));
    const currentPosition = () => liveUI.locate({ maximumAge: 10000 });
    const orderLines = order => `<p>Забрать: ${esc(order.restaurant_name)}, ${esc(order.restaurant_address)}</p><p>Доставить: ${esc(order.delivery_address)}</p><p>Расстояние: ${order.distance_km ?? "—"} км</p>${Number(order.courier_fee) > 0 ? `<p>Оплата: ${esc(order.courier_fee)} ₽</p>` : ""}${order.customer_note ? `<p>Комментарий: ${esc(order.customer_note)}</p>` : ""}${order.items.map(item => `<p>${esc(item.item_name_snapshot)} · ${Number(item.quantity)} шт.</p>`).join("")}`;
    function courierHtml() {
      const state = courierState;
      const toggle = state.current ? "" : `<div class="order-actions" data-key="line"><button class="${state.online ? "reset-button" : "primary-button"}" type="button" data-key="line-toggle" data-action="courier-online" data-value="${!state.online}">${state.online ? "Уйти с линии" : "Выйти на линию"}</button></div>`;
      const outside = state.position && state.zones.length && !insideZone();
      const hint = state.online ? (outside ? "Вы вне зоны ресторанов: заказы не предлагаются. Вернитесь в зону, она отмечена на карте." : "Ищем заказ рядом. Оставьте экран открытым.")
        : outside ? "Чтобы выйти на линию, зайдите в зону любого ресторана. Штриховая линия показывает её границу." : "Вы не на линии: заказы не предлагаются.";
      let body = `<p class="info-note">${hint}</p>`;
      if (state.current) {
        const order = state.current, ready = order.status === "ready", delivering = order.status === "delivering";
        const step = delivering ? `<button class="primary-button" type="button" data-action="courier-status" data-order-id="${order.id}" data-status="delivered">Доставил</button>`
          : ready ? `<button class="primary-button" type="button" data-action="courier-status" data-order-id="${order.id}" data-status="delivering">Забрал заказ</button>` : `<p>Ресторан ещё готовит заказ: кнопка «Забрал заказ» появится, когда он будет готов.</p>`;
        const release = delivering ? "" : `<button class="reset-button" type="button" data-action="courier-release" data-order-id="${order.id}">Отказаться от заказа</button>`;
        body = `<ul class="cart-items"><li class="cart-item"><div class="cart-item__title"><h2>Заказ №${order.id}</h2></div><p>${esc(orderStatus[order.status] || order.status)}</p>${orderLines(order)}<div class="order-actions">${step}${release}</div></li></ul>`;
      } else if (state.offer) {
        const order = state.offer, seconds = Math.max(0, Math.ceil((state.offerUntil - Date.now()) / 1000));
        const expired = seconds === 0 ? ' aria-disabled="true"' : "";
        body = `<ul class="cart-items"><li class="cart-item" data-key="offer-${order.id}"><div class="cart-item__title"><h2>Новый заказ №${order.id}</h2></div>${orderLines(order)}<p id="courier-countdown">${seconds ? `Осталось ${seconds} с` : "Время ответа истекло."}</p><div class="order-actions"><button class="primary-button" type="button" data-action="offer-claim" data-order-id="${order.id}"${expired}>Принять</button><button class="reset-button" type="button" data-action="offer-decline" data-order-id="${order.id}"${expired}>Отказаться</button></div></li></ul>`;
      }
      return toggle + body;
    }
    function drawMap() {
      if (!courierMap) return;
      const { current: order, position, zones } = courierState;
      const pickup = Boolean(order) && order.status !== "delivering";
      const restaurant = pickup ? { latitude: order.restaurant_latitude, longitude: order.restaurant_longitude, name: order.restaurant_name } : null;
      const destination = order && !pickup ? { latitude: order.delivery_latitude, longitude: order.delivery_longitude } : null;
      const valid = window.FoodFlowCourierMap.valid;
      const data = {
        key: order ? `${order.id}:${pickup ? "pickup" : "delivery"}` : "zones",
        zones: order ? [] : zones,
        position, restaurant: valid(restaurant) ? restaurant : null, destination: valid(destination) ? destination : null,
        route: order ? window.FoodFlowTrackingMap.normalize(order).route : null
      };
      const signature = JSON.stringify(data);
      if (signature !== lastMapData) { lastMapData = signature; courierMap.update(data); }
    }
    function drawCourier() {
      const box = document.querySelector("#courier-box");
      if (box?.isConnected) liveUI.patchContent(box, courierHtml());
      drawMap();
    }
    function mountCourierMap() {
      const element = document.querySelector("#courier-map");
      if (!element) return;
      const note = document.querySelector("#courier-map-note");
      detachCourierMap = window.FoodFlowMapLoader.mount(element, onError => {
        courierMap = null;
        lastMapData = "";
        courierMap = window.FoodFlowCourierMap.mount(element, window.FOODFLOW_MAP_OPTIONS || {}, onError);
        drawMap();
        return courierMap;
      });
      const signal = routeSignal;
      get("/courier/zones", signal).then(zones => {
        if (signal?.aborted || !element.isConnected || !Array.isArray(zones)) return;
        courierState.zones = zones.filter(zone => window.FoodFlowCourierMap.valid(zone) && Number.isFinite(zone.radius_km) && zone.radius_km > 0);
        drawCourier();
      }).catch(() => { if (!signal?.aborted && note.isConnected) liveUI.text(note, "Не удалось загрузить зоны доставки."); });
    }
    async function sendLocation(manual = false) {
      const note = document.querySelector("#courier-location-note");
      const signal = routeSignal;
      if (!note || locating || !manual && (courierState.locationBlocked || !courierState.online && !courierState.current || Date.now() - courierState.locatedAt < 15000)) return;
      locating = true;
      courierState.locatedAt = Date.now();
      if (manual) liveUI.text(note, "Определяем местоположение…");
      try {
        const point = await currentPosition();
        if (signal?.aborted || !note.isConnected) return;
        courierState.locationBlocked = false;
        courierState.position = point;
        drawCourier();
        if (courierState.online || courierState.current) await request("/courier/location", { method: "PUT", body: point, signal });
        if (note.isConnected && !signal?.aborted) liveUI.text(note, manual ? "Местоположение обновлено." : "");
      } catch (error) {
        if (note.isConnected && !signal?.aborted) {
          courierState.locationBlocked = error.kind === "permission" || error.kind === "unsupported";
          if (!courierState.position || error.name !== "ApiError") { courierState.position = null; drawCourier(); }
          liveUI.text(note, error.message);
        }
      } finally {
        if (routeSignal === signal) locating = false;
      }
    }
    const validOrder = order => order === null || Number.isSafeInteger(order?.id) && Array.isArray(order.items);
    async function readCourier(signal, manual, offerOnly) {
      const [current, application] = await Promise.all([
        offerOnly ? null : get("/courier/orders/current", signal),
        manual ? get("/courier/application", signal) : null
      ]);
      if (!validOrder(current)) throw new Error("Сервер вернул некорректную доставку.");
      if (manual && typeof application?.is_online !== "boolean") throw new Error("Сервер вернул некорректные данные курьера.");
      const online = application?.is_online ?? courierState.online;
      const offer = current || !online ? null : await get("/courier/orders/available", signal);
      if (!validOrder(offer) || offer && !Number.isFinite(offer.offer_expires_in)) throw new Error("Сервер вернул некорректное предложение заказа.");
      return { current, offer, online };
    }
    function applyCourierOrders({ current, offer, online }) {
      const until = offer ? Date.now() + Math.max(0, offer.offer_expires_in) * 1000 : 0;
      if (offer && courierState.offer?.id === offer.id) courierState.offerUntil = Math.min(courierState.offerUntil, until);
      else courierState.offerUntil = until;
      Object.assign(courierState, { current, offer, online });
      drawCourier();
    }
    async function liveWrite(target, ctx, operation, success) {
      const mounted = live;
      if (!mounted?.beginWrite()) {
        if (mounted?.stale()) ctx.toast("Обновите данные перед выполнением действия.");
        return true;
      }
      await run(target, ctx, operation, success, true);
      if (mounted === live) {
        if (document.querySelector("#courier-box")) drawCourier();
        await mounted.endWrite();
      }
      return true;
    }
    async function courierScreen(ctx) {
      if (ctx.user.courier_status !== "approved") return ctx.screenHeader("Работа курьера") + `<p class="info-note">Работа курьера доступна после одобрения заявки. ${link("apply/courier", "Заявка курьера")}</p>`;
      const [application, current] = await Promise.all([get("/courier/application", ctx.signal), get("/courier/orders/current", ctx.signal)]);
      if (ctx.signal?.aborted) return null;
      if (typeof application?.is_online !== "boolean" || !validOrder(current)) throw new Error("Сервер вернул некорректные данные курьера.");
      Object.assign(courierState, { online: application.is_online, current, offer: null, offerUntil: 0, locatedAt: 0, locationBlocked: false, position: null, zones: [] });
      return ctx.screenHeader("Работа курьера") + `<p class="section-note">Выйти на линию можно в зоне работы ресторана. Заказ предлагается ближайшему свободному курьеру в зоне ресторана, на ответ есть минута. Экран должен быть открыт.</p>${liveUI.status("courier-refresh")}<div id="courier-box">${courierHtml()}</div><button type="button" class="text-button" data-action="courier-locate">Обновить местоположение</button><p class="section-note" id="courier-location-note" role="status"></p><div id="courier-map" class="tracking-map" aria-label="Карта курьера"></div>${window.FoodFlowMapAppearance.legend("restaurant", "destination", "position", "route", "zone")}<p class="section-note map-note" id="courier-map-note" role="status"></p>`;
    }

    const manageRoute = /^manage\/(\d+)(?:\/(orders|menu|hours|settings))?$/;
    return {
      profileSections(ctx) {
        const user = ctx.user;
        if (!user) return "";
        const row = (route, title, note) => `<a class="menu-row" href="#/${route}" data-route="${route}"><span class="menu-row__text"><strong>${esc(title)}</strong>${note ? `<small>${esc(note)}</small>` : ""}</span><svg class="icon menu-row__chevron" aria-hidden="true"><use href="#icon-chevron"/></svg></a>`;
        const info = (title, note) => `<div class="menu-row menu-row--static"><span class="menu-row__text"><strong>${esc(title)}</strong>${note ? `<small>${esc(note)}</small>` : ""}</span></div>`;
        const courier = {
          undefined: row("apply/courier", "Стать курьером", "Подайте заявку на доставку заказов"),
          null: row("apply/courier", "Стать курьером", "Подайте заявку на доставку заказов"),
          pending: info("Заявка курьера", "Заявка курьера на рассмотрении."),
          rejected: row("apply/courier", "Подать заново", "Заявка курьера отклонена."),
          approved: row("courier", "Работа курьера", "Вы одобрены как курьер."),
          suspended: info("Работа курьера", "Работа курьера приостановлена.")
        }[user.courier_status];
        const restaurants = (user.restaurants || []).map(item => row(`manage/${item.restaurant_id}`, item.name, "Управление рестораном")).join("");
        const admin = user.role === "admin" ? `<section class="profile-group"><h2 class="profile-group__title">Модерация</h2><div class="menu-list">${row("admin/applications", "Заявки на рассмотрении", "Курьеры и рестораны")}${row("admin/settings", "Тариф доставки", "Комиссии и стоимость")}</div></section>` : "";
        return `<section class="profile-group"><h2 class="profile-group__title">Курьер</h2><div class="menu-list">${courier}</div></section><section class="profile-group"><h2 class="profile-group__title">Рестораны</h2><div class="menu-list">${restaurants}${row("apply/restaurant", "Подключить ресторан", "Заявка на добавление в каталог")}</div></section>${admin}`;
      },
      async renderRoute(route, ctx) {
        const manage = route.match(manageRoute);
        const known = route === "apply/courier" || route === "apply/restaurant" || route === "courier" || route === "manage" || route === "admin/applications" || route === "admin/settings" || manage;
        if (!known) return null;
        if (!ctx.user) return needLogin(ctx, "Раздел");
        if (route === "apply/courier") return applyCourier(ctx);
        if (route === "apply/restaurant") return applyRestaurant(ctx);
        if (route === "courier") return courierScreen(ctx);
        if (route === "manage") return manageList(ctx);
        if (route === "admin/applications") return adminApplications(ctx);
        if (route === "admin/settings") return adminSettings(ctx);
        const rid = Number(manage[1]);
        return { undefined: manageHome, orders: manageOrders, menu: manageMenu, hours: manageHours, settings: manageSettings }[manage[2]](rid, ctx);
      },
      mounted(route, ctx) {
        routeSignal = ctx.signal;
        const current = ctx.isCurrent || (() => !ctx.signal?.aborted);
        const courierBox = document.querySelector("#courier-box");
        if (route === "courier" && courierBox) {
          mountCourierMap();
          let firstOffer = courierState.online && !courierState.current;
          live = liveUI.create({ box: courierBox, indicator: document.querySelector("#courier-refresh"), current,
            read(signal, manual) {
              const offerOnly = firstOffer && !manual;
              firstOffer = false;
              return readCourier(signal, manual, offerOnly);
            },
            apply(data) { applyCourierOrders(data); sendLocation(); }, interval: 5000 });
          if (firstOffer) live.refresh();
          if (courierState.online || courierState.current) sendLocation();
          courierTimer = setInterval(() => {
            if (document.hidden || !current() || !courierState.offer) return;
            const remaining = Math.max(0, Math.ceil((courierState.offerUntil - Date.now()) / 1000));
            liveUI.text(courierBox.querySelector("#courier-countdown"), remaining ? `Осталось ${remaining} с` : "Время ответа истекло.");
            courierBox.querySelectorAll('[data-action^="offer-"]').forEach(button => {
              if (!remaining) button.setAttribute("aria-disabled", "true");
            });
          }, 1000);
          return;
        }
        const box = document.querySelector("#manage-orders");
        if (box) {
          const rid = Number(box.dataset.restaurantId);
          live = liveUI.create({ box, indicator: document.querySelector("#restaurant-refresh"), current,
            read: signal => readOrders(rid, signal), apply: rows => liveUI.patchContent(box, ordersHtml(rid, rows)), interval: 10000 });
        }
      },
      unmount() {
        live?.destroy(); live = null;
        clearInterval(courierTimer); courierTimer = null;
        detachCourierMap?.(); detachCourierMap = null; courierMap = null;
        routeSignal = null; locating = false;
      },
      handleInput(target) {
        if (target.id !== "ra-address") return false;
        restaurantPoint = null;
        document.querySelector("#ra-location-results").hidden = true;
        liveUI.text(document.querySelector("#ra-location-note"), "Найдите новый адрес, чтобы подтвердить местоположение.");
        return true;
      },
      async handleAction(target, ctx) {
        const data = target.dataset;
        const current = () => target.isConnected && (ctx.isCurrent?.() ?? !ctx.signal?.aborted);
        const rerender = () => { if (current()) ctx.renderRoute(); };
        switch (data.action) {
          case "courier-refresh":
          case "restaurant-refresh":
            await live?.refresh(true);
            return true;
          case "courier-locate":
            await sendLocation(true);
            return true;
          case "panel-find-address":
          case "panel-locate": {
            const query = value("ra-address").trim();
            const note = document.querySelector("#ra-location-note");
            const list = document.querySelector("#ra-location-results");
            const locatingRestaurant = data.action === "panel-locate";
            if (query.length < 3 && !locatingRestaurant) { liveUI.text(note, "Введите улицу и номер дома."); return true; }
            if (note.dataset.busy) return true;
            note.dataset.busy = "1";
            list.replaceChildren();
            list.hidden = true;
            liveUI.text(note, locatingRestaurant ? "Определяем местоположение…" : "Ищем адрес…");
            try {
              if (locatingRestaurant) {
                const point = await currentPosition();
                if (current() && query === value("ra-address").trim()) {
                  restaurantPoint = { ...point, address: query };
                  liveUI.text(note, "Местоположение определено. Проверьте адрес ресторана.");
                }
              } else {
                const rows = await get(`/geocode/search?q=${encodeURIComponent(query)}`, ctx.signal);
                if (!current() || query !== value("ra-address").trim()) return true;
                if (!Array.isArray(rows)) throw new Error("Геокодер вернул некорректный ответ.");
                for (const item of rows) {
                  if (typeof item?.display_name !== "string" || !window.FoodFlowCourierMap.valid(item)) continue;
                  const entry = document.createElement("li"), button = document.createElement("button");
                  button.type = "button"; button.className = "address-result"; button.textContent = item.display_name;
                  button.addEventListener("click", () => {
                    const input = document.querySelector("#ra-address");
                    input.value = item.display_name;
                    restaurantPoint = { latitude: item.latitude, longitude: item.longitude, address: input.value.trim() };
                    list.hidden = true;
                    input.focus();
                    liveUI.text(note, "Адрес найден. Проверьте его перед отправкой.");
                  });
                  entry.append(button);
                  list.append(entry);
                }
                list.hidden = !list.children.length;
                liveUI.text(note, list.hidden ? "Адрес не найден. Уточните улицу и номер дома." : "Выберите адрес из результатов.");
              }
            } catch (error) { if (current()) liveUI.text(note, error.message); }
            finally {
              delete note.dataset.busy;
              if (current() && query !== value("ra-address").trim()) liveUI.text(note, "Найдите новый адрес, чтобы подтвердить местоположение.");
            }
            return true;
          }
          case "courier-online":
            return liveWrite(target, ctx, async () => {
              const goOnline = data.value === "true";
              const note = document.querySelector("#courier-location-note");
              let point;
              if (goOnline) {
                liveUI.text(note, "Определяем местоположение…");
                try { point = await currentPosition(); }
                catch (error) { if (current()) liveUI.text(note, error.message); return; }
                if (!current()) return;
                liveUI.text(note, "");
              }
              const result = await send("/courier/online", "PUT", { is_online: goOnline, ...point });
              if (!current()) return;
              if (typeof result?.is_online !== "boolean") throw new Error("Не удалось подтвердить режим работы курьера.");
              courierState.online = result.is_online;
              courierState.offer = null;
              if (goOnline) { courierState.position = point; courierState.locatedAt = Date.now(); courierState.locationBlocked = false; }
            });
          case "offer-claim":
            if (Date.now() >= courierState.offerUntil) return true;
            return liveWrite(target, ctx, async () => {
              const order = await send(`/courier/orders/${data.orderId}/claim`, "POST");
              if (current() && order && validOrder(order)) { courierState.current = order; courierState.offer = null; }
            });
          case "offer-decline":
            if (Date.now() >= courierState.offerUntil) return true;
            return liveWrite(target, ctx, async () => { await send(`/courier/orders/${data.orderId}/decline`, "POST"); if (current()) courierState.offer = null; });
          case "courier-status":
            return liveWrite(target, ctx, async () => {
              const order = await send(`/courier/orders/${data.orderId}/status`, "PATCH", { status: data.status });
              if (current() && order && validOrder(order)) courierState.current = order.status === "delivered" ? null : order;
            }, data.status === "delivered" ? "Заказ доставлен." : "");
          case "courier-release":
            if (!window.confirm("Отказаться от заказа? Он будет предложен другому курьеру.")) return true;
            return liveWrite(target, ctx, async () => {
              await send(`/courier/orders/${data.orderId}/release`, "POST");
              if (current()) courierState.current = null;
            });
          case "delivery-settings-save":
            return run(target, ctx, async () => {
              const body = { base_fee: number("ds-base"), per_km: number("ds-km"), min_fee: number("ds-min"), commission_percent: number("ds-commission") };
              if (!Object.values(body).every(item => Number.isFinite(item) && item >= 0) || body.commission_percent > 100) throw new Error("Проверьте значения: нужны числа, комиссия от 0 до 100.");
              await send("/admin/settings/delivery", "PUT", body);
            }, "Тариф сохранён.");
          case "courier-apply":
            return run(target, ctx, async () => {
              const body = { legal_full_name: value("ca-name").trim(), birth_date: value("ca-birth"), document_number: value("ca-document").trim(), vehicle_type: value("ca-vehicle") };
              if (!body.legal_full_name || !body.birth_date || !body.document_number) throw new Error("Заполните ФИО, дату рождения и номер документа.");
              await send("/courier/application", "POST", body);
              if (current()) await refreshUser(ctx);
              if (current()) ctx.navigate("profile");
            }, "Заявка отправлена.");
          case "restaurant-apply":
            return run(target, ctx, async () => {
              const body = {
                name: value("ra-name").trim(), slug: value("ra-slug").trim().toLowerCase(), address: value("ra-address").trim(),
                latitude: restaurantPoint?.latitude, longitude: restaurantPoint?.longitude, delivery_min_minutes: number("ra-min"), delivery_max_minutes: number("ra-max"),
                delivery_radius_km: number("ra-radius"), delivery_fee: number("ra-fee"), free_delivery_threshold: number("ra-threshold"),
                description: value("ra-description").trim() || null,
                cuisines: Array.from(document.querySelectorAll('input[name="ra-cuisine"]:checked')).map(input => input.value)
              };
              if (!body.name || !body.address || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(body.slug)) throw new Error("Укажите название, адрес и код страницы латиницей (буквы, цифры и дефисы).");
              if (restaurantPoint?.address !== body.address) throw new Error("Найдите адрес ресторана или подтвердите местоположение.");
              if (![body.delivery_min_minutes, body.delivery_max_minutes, body.delivery_radius_km, body.delivery_fee, body.free_delivery_threshold].every(Number.isFinite)) throw new Error("Проверьте время, радиус и стоимость: нужны числа.");
              const created = await send("/restaurants/applications", "POST", body);
              if (current()) await refreshUser(ctx);
              if (current()) ctx.navigate(`manage/${created.id}`);
            }, "Заявка отправлена на рассмотрение.");
          case "restaurant-toggle":
            return run(target, ctx, async () => { await send(`/my/restaurants/${data.restaurantId}`, "PATCH", { [data.field]: data.value === "true" }); rerender(); });
          case "restaurant-resubmit":
            return run(target, ctx, async () => { await send(`/my/restaurants/${data.restaurantId}/resubmit`, "POST"); rerender(); }, "Заявка отправлена заново.");
          case "settings-save":
            return run(target, ctx, async () => {
              const body = { delivery_min_minutes: number("rs-min"), delivery_max_minutes: number("rs-max"), delivery_radius_km: number("rs-radius"), delivery_fee: number("rs-fee"), free_delivery_threshold: number("rs-threshold"), last_order_offset_minutes: number("rs-offset"), description: value("rs-description").trim() || null };
              if (!Object.values(body).filter(item => item !== null).every(Number.isFinite)) throw new Error("Проверьте значения: нужны числа.");
              await send(`/my/restaurants/${data.restaurantId}`, "PATCH", body);
            }, "Настройки сохранены.");
          case "order-status":
            return liveWrite(target, ctx, async () => {
              await send(`/my/restaurants/${data.restaurantId}/orders/${data.orderId}/status`, "PATCH", { status: data.status });
            });
          case "category-add":
            return run(target, ctx, async () => {
              const body = { name: value("mc-name").trim(), slug: value("mc-slug").trim().toLowerCase(), sort_order: 0 };
              if (!body.name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(body.slug)) throw new Error("Укажите название и код латиницей (буквы, цифры и дефисы).");
              await send(`/my/restaurants/${data.restaurantId}/categories`, "POST", body);
              rerender();
            });
          case "category-delete":
            return run(target, ctx, async () => { await send(`/my/restaurants/${data.restaurantId}/categories/${data.categoryId}`, "DELETE"); rerender(); });
          case "item-add":
            return run(target, ctx, async () => {
              const body = { category_id: Number(value("mi-category")), name: value("mi-name").trim(), price: number("mi-price"), description: value("mi-description").trim() || null };
              if (!body.name || !Number.isFinite(body.price) || body.price < 0) throw new Error("Укажите название и цену.");
              await send(`/my/restaurants/${data.restaurantId}/items`, "POST", body);
              rerender();
            });
          case "item-toggle":
            return run(target, ctx, async () => { await send(`/my/restaurants/${data.restaurantId}/items/${data.itemId}`, "PATCH", { is_available: data.available === "true" }); rerender(); });
          case "item-delete":
            return run(target, ctx, async () => { await send(`/my/restaurants/${data.restaurantId}/items/${data.itemId}`, "DELETE"); rerender(); });
          case "hours-add":
            document.querySelector("#hours-list")?.insertAdjacentHTML("beforeend", hoursRow());
            return true;
          case "hours-remove":
            target.closest("[data-hours-row]")?.remove();
            return true;
          case "hours-save":
            return run(target, ctx, async () => {
              const intervals = Array.from(document.querySelectorAll("[data-hours-row]")).map(row => ({
                day_of_week: Number(row.querySelector('[data-hours="day"]').value),
                open_time: row.querySelector('[data-hours="open"]').value.trim(),
                close_time: row.querySelector('[data-hours="close"]').value.trim()
              }));
              if (!intervals.every(item => hhmm(item.open_time) && hhmm(item.close_time))) throw new Error("Время укажите в формате чч:мм, например 09:30.");
              await send(`/my/restaurants/${data.restaurantId}/working-hours`, "PUT", { intervals });
            }, "Часы работы сохранены.");
          case "review":
            return run(target, ctx, async () => {
              const path = data.kind === "courier" ? `/admin/courier-applications/${data.id}` : `/admin/restaurant-applications/${data.id}`;
              await send(path, "PATCH", { status: data.status, note: value(`note-${data.kind}-${data.id}`).trim() || null });
              rerender();
            }, "Решение сохранено.");
          default:
            return false;
        }
      }
    };
  }
  return { create };
})();
