"use strict";

window.FoodFlowClientOrders = (() => {
  const stages = ["new", "confirmed", "preparing", "ready", "delivering", "delivered"];
  const completed = status => ["delivered", "cancelled", "rejected"].includes(status);
  const stageIcons = { new: "clock", confirmed: "check", preparing: "map-restaurant", ready: "bag", delivering: "map-courier", delivered: "check", cancelled: "close", rejected: "close" };
  const nextLabels = { confirmed: "Подтверждение ресторана", preparing: "Приготовление", ready: "Готовность к выдаче", delivering: "Доставка по адресу", delivered: "Получение заказа" };
  const nextStage = status => {
    const index = stages.indexOf(status);
    const label = index >= 0 && nextLabels[stages[index + 1]];
    return label ? "Далее · " + label : "";
  };
  const icon = name => '<svg class="icon" aria-hidden="true" focusable="false"><use href="#icon-' + name + '"/></svg>';
  const dateValue = value => typeof value === "string" && value.trim() ? Date.parse(value) : NaN;
  const markupTime = (value, full = true) => {
    const timestamp = dateValue(value);
    if (!Number.isFinite(timestamp)) return "";
    const date = new Date(timestamp);
    const label = full
      ? date.toLocaleString("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
      : date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    return '<time datetime="' + date.toISOString() + '">' + label + '</time>';
  };
  const events = data => Array.isArray(data.history) ? data.history.filter(row => typeof row?.status === "string") : [];
  const lastEvent = data => events(data).reduce((latest, row) => {
    const timestamp = dateValue(row.changed_at);
    return Number.isFinite(timestamp) ? Math.max(latest, timestamp) : latest;
  }, -Infinity);

  function keepLatest(previous, incoming) {
    if (!previous) return incoming;
    const { status } = incoming;
    const oldStage = stages.indexOf(previous.status), newStage = stages.indexOf(status);
    const incomingTime = lastEvent(incoming);
    if ((completed(previous.status) && previous.status !== status) ||
        (newStage >= 0 && newStage < oldStage) ||
        (Number.isFinite(incomingTime) && incomingTime < lastEvent(previous))) return previous;
    let result = incoming;
    if (events(incoming).length < events(previous).length) result = { ...result, history: previous.history };
    const previousPosition = dateValue(previous.coordinates?.updated_at);
    const newPosition = dateValue(incoming.coordinates?.updated_at);
    if (incoming.courier_id === previous.courier_id && Number.isFinite(newPosition) && newPosition < previousPosition) {
      result = { ...result, coordinates: previous.coordinates, route_progress: previous.route_progress };
    }
    return result;
  }

  function timeline(data) {
    const recorded = new Map(events(data).map(row => [row.status, row]));
    const current = stages.indexOf(data.status);
    const wasStopped = current === -1;
    const sequence = wasStopped ? [...stages.filter(status => recorded.has(status)), data.status] : stages;
    return sequence.map((status, index) => ({
      status,
      state: status === data.status ? "current" : wasStopped || index < current ? "done" : "upcoming",
      recorded: recorded.has(status),
      changedAt: recorded.get(status)?.changed_at
    }));
  }

  function create({ statusNames, labels, orders, support, action }) {
    const canTrack = typeof orders.tracking === "function" && labels.trackingHeading;
    const canOpen = typeof orders.get === "function";
    const statusName = status => statusNames[status] || status;
    const tone = status => status === "cancelled" || status === "rejected" ? "stopped"
      : status === "delivered" ? "success" : status === "new" ? "waiting" : "active";
    const phaseIcon = status => icon(stageIcons[status] || "orders");
    const routeLink = (route, label, className = "client-order-link", glyph = "chevron", key = route) =>
      '<a class="' + className + '" data-key="' + key + '" href="#/' + route + '" data-route="' + route + '">' + label + icon(glyph) + '</a>';
    const moneyValue = (value, ctx) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? ctx.money(value) : "";
    const orderLink = (id, toDetails, className, key) => routeLink("order/" + id + (toDetails ? "/details" : ""), toDetails ? "Детали заказа" : "Отследить заказ", className, toDetails ? "orders" : "chevron", key);
    const chip = (order, ctx) => '<span class="client-status-chip" data-tone="' + tone(order.status) + '">' + phaseIcon(order.status) + ctx.textHTML(statusName(order.status)) + '</span>';
    const address = (value, ctx) => value ? '<p class="client-order-address">' + icon("pin") + '<span>' + ctx.textHTML(value) + '</span></p>' : "";
    const payment = (order, ctx) => labels.payment?.[order.payment_status] ? '<p class="client-order-note">' + ctx.textHTML(labels.payment[order.payment_status]) + '</p>' : "";
    const actions = (order, ctx) => {
      let html = "";
      if (order.payment_status === "unpaid" && !completed(order.status) && typeof orders.mockPay === "function" && labels.paymentAction) {
        html += (labels.paymentNotice ? '<p class="client-order-note">' + ctx.textHTML(labels.paymentNotice) + "</p>" : "") + action("mockPay", order.id, ctx.textHTML(labels.paymentAction));
      }
      if (["new", "confirmed"].includes(order.status) && typeof orders.cancel === "function") html += action("cancel", order.id, "Отменить заказ");
      return html;
    };
    const identity = order => '<p class="client-order-meta"><span>Заказ №' + order.id + '</span>' + markupTime(order.created_at) + '</p>';
    const names = (order, ctx) => order.items.map(item => ctx.textHTML(item.item_name_snapshot) + " × " + ctx.textHTML(item.quantity)).join(" · ");

    function list(rows, ctx) {
      if (!rows.length) return ctx.empty(labels.emptyOrders, labels.emptyOrderDetail, "go-home", "Выбрать ресторан", "orders");
      const sorted = [...rows].sort((a, b) => dateValue(b.created_at) - dateValue(a.created_at) || b.id - a.id);
      const card = order => {
        const finished = completed(order.status);
        const primaryDetails = finished && canOpen || !canTrack && canOpen;
        const links = canTrack || canOpen ? orderLink(order.id, primaryDetails, finished ? "client-order-link" : "primary-button client-order-link", "open-" + order.id) : "";
        const extra = canOpen && !primaryDetails ? orderLink(order.id, true) : "";
        const controls = actions(order, ctx);
        return '<li class="client-order-card" data-key="history-' + order.id + '" data-order-status="' + ctx.textHTML(order.status) + '"><div class="client-order-card__top">' +
          '<div>' + identity(order) + '<h3>' + ctx.textHTML(order.restaurant_name) + '</h3></div>' + chip(order, ctx) + '</div>' +
          address(order.delivery_address, ctx) + (order.items.length ? '<p class="client-order-card__items">' + names(order, ctx) + '</p>' : "") + payment(order, ctx) +
          '<div class="client-order-card__footer"><strong>' + moneyValue(order.total_amount, ctx) + '</strong><div class="client-order-actions">' + links + extra + controls + '</div></div></li>';
      };
      const group = (id, label, entries, emptyLabel) => '<section class="client-order-group" data-key="' + id + '" aria-labelledby="' + id + '"><h2 id="' + id + '">' + label + '</h2>' +
        (entries.length ? '<ul class="client-order-list" data-key="list">' + entries.map(card).join("") + '</ul>' : '<p class="client-order-group__empty">' + emptyLabel + '</p>') + '</section>';
      return group("active-orders", "Активные заказы", sorted.filter(order => !completed(order.status)), "Сейчас нет активных заказов.") +
        group("past-orders", "Завершённые заказы", sorted.filter(order => completed(order.status)), "Здесь появятся доставленные, отменённые и отклонённые заказы.");
    }

    const updateBar = (actionName, succeeded) =>
      '<div class="client-order-sync" data-stale="' + !succeeded + '"><div><p class="client-order-sync__time" data-order-clock>' +
      (succeeded ? "Обновлено " + markupTime(new Date().toISOString(), false) : "Данные ещё не загружены") +
      '</p><p class="client-order-sync__message" role="status" id="' + (actionName === "tracking-refresh" ? "tracking-connection" : actionName + "-message") +
      '"></p></div><button class="client-order-link" type="button" data-action="' + actionName + '"' +
      (actionName === "tracking-refresh" ? ' aria-label="Обновить состояние"' : "") + '>Обновить</button></div>';

    function updateConnection(bar, { success, message = "" }) {
      const clock = bar.querySelector("[data-order-clock]");
      const status = bar.querySelector('[role="status"]');
      if (success) clock.innerHTML = "Обновлено " + markupTime(new Date().toISOString(), false);
      bar.dataset.stale = String(!success);
      if (status.textContent !== message) status.textContent = message;
    }

    function steps(data, ctx) {
      return timeline(data).map(step =>
        '<li class="delivery-step" data-key="' + ctx.textHTML(step.status) + '" data-state="' + step.state + '"' +
        (step.recorded ? " data-recorded" : "") + (step.state === "current" ? ' aria-current="step"' : "") + '><span class="delivery-step__marker">' +
        phaseIcon(step.status) + '</span><span class="delivery-step__text"><strong>' + ctx.textHTML(statusName(step.status)) + '</strong>' +
        markupTime(step.changedAt) + '</span></li>').join("");
    }

    function tracking(id, data, ctx, { courier, position, positionUpdate, hasMap, mapNote }) {
      const next = nextStage(data.status);
      return ctx.screenHeader("Отслеживание доставки") + '<div class="client-orders client-tracking"><section class="delivery-summary" data-tone="' + tone(data.status) +
        '" aria-labelledby="tracking-status"><p class="client-order-meta">Заказ №' + id + '</p><div class="delivery-summary__status"><span class="delivery-summary__icon">' +
        phaseIcon(data.status) + '</span><h2><span id="tracking-status" role="status">' + ctx.textHTML(statusName(data.status)) + '</span></h2></div>' +
        '<p id="tracking-next" class="delivery-summary__next"' + (next ? "" : " hidden") + '>' + next + '</p>' +
        '<div class="delivery-summary__details"><div><p class="delivery-summary__restaurant" id="tracking-restaurant">' + ctx.textHTML(data.restaurant_name) +
        '</p><p class="client-order-address">' + icon("pin") + '<span id="tracking-address">' + ctx.textHTML(data.delivery_address) + '</span></p></div>' +
        '<div class="delivery-summary__courier"><p id="tracking-courier">' + ctx.textHTML(courier) + '</p><p class="client-order-note" id="tracking-coordinates">' +
        ctx.textHTML(position) + '</p><p class="client-order-note" id="tracking-updated">' + ctx.textHTML(positionUpdate) + '</p></div></div>' +
        '<div class="delivery-summary__footer">' + updateBar("tracking-refresh", true) +
        (canOpen ? orderLink(id, true) : "") + '</div></section><div class="delivery-layout">' +
        '<figure class="delivery-map" aria-label="Карта доставки"><div class="delivery-map__frame"><div id="tracking-map" class="tracking-map" aria-label="Карта доставки"' +
        (hasMap ? "" : " hidden") + '></div><div class="delivery-map__empty"' + (hasMap ? " hidden" : "") + '>' + icon("map-position") +
        '<p>Координаты для карты недоступны.</p></div><button class="delivery-map__recenter icon-button" type="button" data-action="tracking-recenter" aria-label="Вернуть обзор доставки" title="Вернуть обзор доставки" hidden>' +
        icon("map-position") + '</button></div><figcaption><div id="tracking-map-legend"' + (hasMap ? "" : " hidden") + '>' +
        window.FoodFlowMapAppearance.legend("restaurant", "destination", "courier", "route") + '</div><p class="client-order-note map-note" id="tracking-map-note" role="status">' +
        ctx.textHTML(hasMap ? mapNote : "") + '</p>' + (data.demo ? '<p class="client-order-note delivery-map__demo">Учебная карта · координаты для демонстрации</p>' : "") +
        '</figcaption></figure><section class="delivery-timeline" id="tracking-history" aria-labelledby="delivery-timeline-title"><h2 id="delivery-timeline-title">Этапы доставки</h2>' +
        '<ol aria-label="История статусов заказа">' + steps(data, ctx) + '</ol></section></div></div>';
    }

    function patchTracking(root, data, view, ctx) {
      const text = window.FoodFlowLiveUI.text;
      const summary = root.querySelector(".delivery-summary");
      const status = root.querySelector("#tracking-status");
      if (status.textContent !== statusName(data.status)) {
        summary.dataset.tone = tone(data.status);
        const marker = summary.querySelector(".delivery-summary__icon");
        marker.querySelector("use").setAttribute("href", "#icon-" + (stageIcons[data.status] || "orders"));
        text(status, statusName(data.status));
        if (!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
          marker.animate?.([{ opacity: 0.55, transform: "scale(.92)" }, { opacity: 1, transform: "scale(1)" }], { duration: 200, easing: "cubic-bezier(.23,1,.32,1)" });
        }
      }
      const next = root.querySelector("#tracking-next");
      const label = nextStage(data.status);
      text(next, label);
      next.hidden = !label;
      text(root.querySelector("#tracking-restaurant"), data.restaurant_name || "");
      text(root.querySelector("#tracking-address"), data.delivery_address || "");
      text(root.querySelector("#tracking-courier"), view.courier);
      text(root.querySelector("#tracking-coordinates"), view.position);
      text(root.querySelector("#tracking-updated"), view.positionUpdate);
      text(root.querySelector("#tracking-map-note"), view.hasMap ? view.mapNote : "");
      window.FoodFlowLiveUI.patchContent(root.querySelector("#tracking-history ol"), steps(data, ctx));
    }

    function detail(order, ctx) {
      const total = moneyValue(order.total_amount, ctx);
      const breakdown = [
        ["Товары", moneyValue(order.subtotal, ctx)],
        ["Доставка", moneyValue(order.delivery_fee, ctx)],
        ["Итого", total]
      ].filter(([, value]) => value).map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join("");
      const history = events(order);
      const receipt = '<section class="client-receipt" data-key="receipt" aria-labelledby="receipt-title"><h2 id="receipt-title">Состав заказа</h2>' +
        (order.items.length ? '<ul class="client-receipt__items">' + order.items.map(item => '<li><span><strong>' + ctx.textHTML(item.item_name_snapshot) + '</strong><small>' + ctx.textHTML(item.quantity) +
        ' шт.' + (moneyValue(item.unit_price, ctx) ? ' · ' + moneyValue(item.unit_price, ctx) + ' за шт.' : '') + '</small></span>' +
        (moneyValue(item.unit_price, ctx) && Number.isSafeInteger(item.quantity) ? '<strong>' + ctx.money(Math.round(Number(item.unit_price) * 100) * item.quantity / 100) + '</strong>' : '') +
        '</li>').join("") + '</ul>' : '<p class="client-order-note">Состав заказа недоступен.</p>') + (breakdown ? '<dl class="client-receipt__totals">' + breakdown + '</dl>' : "") +
        payment(order, ctx) + '</section>';
      const activity = '<div class="client-detail-side" data-key="side"><section aria-labelledby="detail-delivery-title"><h2 id="detail-delivery-title">Доставка</h2>' +
        (address(order.delivery_address, ctx) || '<p class="client-order-note">Адрес недоступен.</p>') +
        (order.customer_note ? '<p class="client-order-note client-detail-note">Комментарий: ' + ctx.textHTML(order.customer_note) + '</p>' : "") +
        '<div class="client-order-actions">' + (canTrack ? orderLink(order.id, false) : "") +
        (support && labels.supportHeading ? routeLink("support", "Поддержка") : "") + actions(order, ctx) + '</div></section>' +
        '<section aria-labelledby="detail-history-title"><h2 id="detail-history-title">История событий</h2>' +
        (history.length ? '<ol class="client-detail-events" aria-label="История событий заказа">' + history.map(row =>
          '<li>' + phaseIcon(row.status) + '<div><strong>' + ctx.textHTML(statusName(row.status)) + '</strong>' + markupTime(row.changed_at) +
          (row.note ? '<p class="client-order-note">' + ctx.textHTML(row.note) + '</p>' : "") + '</div></li>').join("") + '</ol>' : '<p class="client-order-note">События пока недоступны.</p>') +
        '</section></div>';
      return '<div class="client-detail-identity" data-key="identity"><div>' + identity(order) + '<h2>' + ctx.textHTML(order.restaurant_name) + '</h2></div>' + chip(order, ctx) +
        '</div><div class="client-detail-layout" data-key="detail-layout">' + receipt + activity + '</div>';
    }

    return { list, detail, tracking, updateBar, updateConnection, patchTracking };
  }

  return { create, keepLatest, timeline };
})();
