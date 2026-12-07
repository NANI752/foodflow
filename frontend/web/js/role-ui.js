"use strict";

// Role screens depend on injected auth/order/address services, not on their transport.
window.FoodFlowRoleUI = (() => {
  const statusNames = { new: "Ожидает подтверждения", confirmed: "Подтверждён", preparing: "Готовится", ready: "Готов к выдаче", delivering: "Доставляется", delivered: "Доставлен", cancelled: "Отменён", rejected: "Отклонён" };
  function adminPhoto(path) {
    const images = window.FoodFlowImages;
    const src = images.path(path);
    return src ? `<img ${images.attributes(src, "admin")} alt="" style="object-fit:cover;border-radius:12px">` : "";
  }
  function trackingMapNote(data) {
    const { points, route } = window.FoodFlowTrackingMap.normalize(data);
    if (!points.length) return "Координаты для карты недоступны.";
    return route ? "" : "Маршрут пока недоступен.";
  }
  function create({ auth, orders, addresses, courierProfile, support, adminDirectory, labels, extensions = [], ...configuration }) {
    const addressUI = window.FoodFlowAddressUI && typeof addresses?.list === "function" ? window.FoodFlowAddressUI.create({ addresses, mapOptions: () => configuration.mapOptions || window.FOODFLOW_MAP_OPTIONS }) : null;
    let checkoutAddresses = [], checkoutQuote = null, checkoutRun = 0, checkoutSnapshot = null, orderPending = false, adminStatusFilter = "all", trackingData = null, trackingMap = null, trackingTimer = null, trackingAbort = null;
    let demoDeadlines = [], demoTimers = [];
    let detachTrackingMap = null;
    let supportTimer = null, supportRefreshing = null, supportWriting = null, supportGeneration = 0, supportFilter = "unfinished";
    let trackingRefresh = null, ordersRefresh = null, ordersWriting = false, ordersDirty = false, ordersGeneration = 0;
    let checkoutHistoryChecked = null, quotingButton = null;
    let profileAddresses = null;
    const text = (element, value) => { if (element && element.textContent !== value) element.textContent = value; };
    const active = ctx => ctx?.isCurrent?.() ?? !ctx?.signal?.aborted;
    function readProfileAddresses(revision) {
      const user = auth.currentUser?.();
      const key = `${revision}:${user?.id}:${user?.role}`;
      if (profileAddresses?.key === key) return profileAddresses.promise;
      const promise = Promise.resolve(addresses.list()).finally(() => {
        if (profileAddresses?.promise === promise) profileAddresses = null;
      });
      profileAddresses = { key, promise };
      return promise;
    }
    const hasCourier = data => Number.isSafeInteger(data?.courier_id) && data.courier_id > 0;
    const courierPoint = data => {
      const point = data?.coordinates;
      return hasCourier(data) && Number.isFinite(point?.latitude) && Math.abs(point.latitude) <= 90 && Number.isFinite(point?.longitude) && Math.abs(point.longitude) <= 180 ? point : null;
    };
    const courierText = data => !hasCourier(data) ? "Курьер ещё не назначен." : data.courier_name ? `Курьер: ${data.courier_name}` : "Курьер назначен, имя недоступно.";
    const locationUpdateText = point => {
      if (!point) return "";
      const age = window.FoodFlowTrackingMap?.locationAge(point) || "unknown";
      if (age === "unknown") return "Время обновления координат неизвестно.";
      const time = new Date(point.updated_at).toLocaleString("ru-RU");
      return `${age === "stale" ? "Данные могут быть устаревшими. " : ""}Обновлено: ${time}`;
    };
    const action = (operation, id, label) => `<button type="button" class="reset-button" data-order-operation="${operation}" data-order-id="${id}">${label}</button>`;
    const clientOrders = window.FoodFlowClientOrders?.create({ statusNames, labels, orders, support, action });
    let clientSnapshot = null, detachClientUpdates = null, abortClientRead = null;

    async function readOrderList(ctx, signal = ctx.signal) {
      const attempt = ctx.checkoutStorage?.get();
      const rows = await orders.list(signal);
      if (!Array.isArray(rows) || rows.some(order => !Number.isSafeInteger(order?.id) || order.id <= 0 || !Array.isArray(order.items))) {
        throw new Error("Сервер вернул некорректный список заказов.");
      }
      if (active(ctx) && !signal?.aborted && attempt?.id && !orderPending && ctx.checkoutStorage.get()?.id === attempt.id) checkoutHistoryChecked = attempt.id;
      return rows;
    }

    async function readOrderDetail(id, signal) {
      const order = await orders.get(id, signal);
      if (order?.id !== id || typeof order.status !== "string" || !Array.isArray(order.items)) {
        throw new Error("Сервер вернул некорректные данные заказа.");
      }
      return order;
    }

    async function clientOrderPage(ctx, id) {
      const detail = id !== undefined;
      const title = detail ? "Детали заказа" : labels.headings.client;
      const refreshAction = detail ? "order-detail-refresh" : "order-history-refresh";
      const boxId = detail ? "client-order-detail" : "order-history";
      let data = null, error = null;
      try { data = detail ? await readOrderDetail(id, ctx.signal) : await readOrderList(ctx); }
      catch (failure) { if (failure.name === "AbortError") throw failure; error = failure; }
      if (!active(ctx)) return null;
      clientSnapshot = { data, error };
      const body = error ? ctx.empty(detail ? "Не удалось загрузить заказ" : "Не удалось загрузить заказы",
        error.message || "Повторите попытку.", "", "", "orders")
        : detail ? clientOrders.detail(data, ctx) : clientOrders.list(data, ctx);
      return ctx.screenHeader(title) + '<div class="client-orders' + (detail ? ' client-order-detail' : '') + '">' +
        clientOrders.updateBar(refreshAction, !error) + '<div id="' + boxId + '">' + body + '</div></div>';
    }

    function mountClientRefresh(root, ctx, { read, apply, interval, stale = false }) {
      const bar = root.querySelector(".client-order-sync");
      const button = bar.querySelector("button");
      let pending = null;
      const current = () => root.isConnected && active(ctx);
      function fail(message) {
        stale = true;
        clientOrders.updateConnection(bar, { success: false, message });
      }
      function abort() {
        pending?.abort();
        pending = null;
        button.removeAttribute("aria-disabled");
      }
      function offline() {
        abort();
        fail(bar.querySelector("time") ? "Нет соединения. Показаны последние полученные данные." : "Нет соединения. Данные пока недоступны.");
      }
      async function refresh(manual = false) {
        if (!current() || document.hidden && !manual || pending || ordersWriting) return;
        if (window.navigator.onLine === false) { offline(); return; }
        const controller = new AbortController();
        pending = controller;
        button.setAttribute("aria-disabled", "true");
        try {
          const data = await read(controller.signal);
          if (!controller.signal.aborted && current()) {
            if (apply(data) === false) {
              fail("Получен устаревший ответ. Показаны последние полученные данные.");
              return;
            }
            clientOrders.updateConnection(bar, { success: true, message: stale ? "Связь восстановлена. Данные обновлены." : manual ? "Данные обновлены." : "" });
            stale = false;
          }
        } catch (error) {
          if (!controller.signal.aborted && current() && error.name !== "AbortError") {
            fail(bar.querySelector("time") ? "Не удалось обновить данные. Показаны последние полученные данные." : error.message || "Не удалось загрузить данные.");
          }
        } finally {
          if (pending === controller) {
            pending = null;
            button.removeAttribute("aria-disabled");
          }
        }
      }
      const online = () => refresh(true);
      const visibility = () => { if (!document.hidden) refresh(); };
      const timer = interval && setInterval(refresh, interval);
      window.addEventListener("online", online);
      window.addEventListener("offline", offline);
      document.addEventListener("visibilitychange", visibility);
      if (window.navigator.onLine === false) offline();
      abortClientRead = abort;
      detachClientUpdates = () => {
        if (timer) clearInterval(timer);
        abort();
        window.removeEventListener("online", online);
        window.removeEventListener("offline", offline);
        document.removeEventListener("visibilitychange", visibility);
      };
      return refresh;
    }

    function clientTrackingView(data) {
      const position = courierPoint(data);
      const { points, route } = window.FoodFlowTrackingMap.normalize(data);
      return {
        courier: courierText(data),
        position: position ? "Положение курьера видно на карте." : "Координаты курьера недоступны.",
        positionUpdate: position ? locationUpdateText(position).replace("Обновлено: ", "Геопозиция · ") : "",
        hasMap: points.length > 0 || Boolean(route),
        mapNote: route ? "" : "Маршрут пока недоступен."
      };
    }

    function mountClientTracking(root, route, ctx) {
      const element = root.querySelector("#tracking-map");
      const recenter = root.querySelector('[data-action="tracking-recenter"]');
      let latest = trackingData, mapSignature;
      const updateMap = data => {
        const { points, route } = window.FoodFlowTrackingMap.normalize(data);
        const hasMap = points.length > 0 || Boolean(route);
        const wasHidden = element.hidden;
        element.hidden = !hasMap;
        root.querySelector(".delivery-map__empty").hidden = hasMap;
        root.querySelector("#tracking-map-legend").hidden = !hasMap;
        if (!hasMap) recenter.hidden = true;
        if (hasMap && !detachTrackingMap) {
          detachTrackingMap = window.FoodFlowMapLoader.mount(element, onError => {
            trackingMap = window.FoodFlowTrackingMap.mount(element, latest, {
              ...(configuration.mapOptions || window.FOODFLOW_MAP_OPTIONS || {}), onError, cooperativeGestures: true
            });
            recenter.hidden = element.hidden;
            return trackingMap;
          }, () => { recenter.hidden = true; });
        }
        const signature = JSON.stringify([points, route, data.route_progress]);
        if (signature !== mapSignature) {
          mapSignature = signature;
          if (!element.querySelector(".map-state")) recenter.hidden = !hasMap || !trackingMap;
          if (hasMap && wasHidden) trackingMap?.resize();
          trackingMap?.update(data);
        }
      };
      updateMap(latest);
      trackingRefresh = mountClientRefresh(root, ctx, {
        interval: 5000,
        read: signal => readTracking(Number(route.slice(6)), signal),
        apply(data) {
          const next = window.FoodFlowClientOrders.keepLatest(latest, data);
          if (next === latest && data !== latest) return false;
          latest = next;
          clientOrders.patchTracking(root, latest, clientTrackingView(latest), ctx);
          updateMap(latest);
        }
      });
    }
    const checkoutAttemptNotice = `<div id="checkout-attempt" class="info-note" hidden><p role="status"></p><div class="order-actions"><a class="text-button" href="#/orders" data-route="orders">Проверить историю заказов</a><button class="text-button" type="button" data-action="checkout-acknowledge" hidden>Я проверил историю. Оформить снова</button></div></div>`;
    function showCheckoutAttempt(ctx) {
      const box = document.querySelector("#checkout-attempt");
      if (!box?.querySelector || !ctx.checkoutStorage) return;
      const attempt = ctx.checkoutStorage.get(), status = attempt?.status;
      box.hidden = !status;
      const button = document.querySelector('[data-action="order-create"]');
      if (status) {
        const acknowledged = checkoutHistoryChecked === attempt.id;
        const message = status === "created" ? "Заказ создан. Проверьте историю заказов, прежде чем оформлять эту корзину снова."
          : status === "sending" && !acknowledged ? "Предыдущая отправка ещё не подтверждена. Дождитесь ответа или проверьте историю заказов."
            : "Не удалось подтвердить результат отправки. Проверьте историю заказов перед новой попыткой.";
        text(box.querySelector("[role=status]"), message);
        box.querySelector('[data-action="checkout-acknowledge"]').hidden = !acknowledged || orderPending;
        button.disabled = true;
        button.dataset.checkoutBlocked = "1";
      } else if (button.dataset.checkoutBlocked) {
        delete button.dataset.checkoutBlocked;
        button.disabled = orderPending || !checkoutSnapshot || typeof orders.quote === "function" && !checkoutQuote;
      }
    }
    function invalidateCheckout(message) {
      checkoutSnapshot = null;
      checkoutQuote = null;
      const note = document.querySelector("#checkout-note");
      const button = document.querySelector('[data-action="order-create"]');
      const review = document.querySelector('[data-action="checkout-review-cart"]');
      const retry = document.querySelector('[data-action="checkout-retry-quote"]');
      const quoteStatus = document.querySelector("#checkout-quote-status");
      if (quoteStatus) text(quoteStatus, "");
      if (note) { text(note, message); note.hidden = false; }
      if (button) { button.disabled = true; if (!orderPending) button.textContent = labels.createOrder; }
      if (review) review.hidden = false;
      if (retry) retry.hidden = true;
    }
    async function checkout(ctx) {
      const { state, user, screenHeader, empty, cartTotals, textHTML, money } = ctx;
      if (!user || user.role !== "client") return screenHeader(labels.checkoutHeading) + empty("Нужна сессия клиента", "Войдите как клиент, чтобы продолжить.", "open-login", "Войти", "user");
      if (!state.cart?.items.length || state.cartStatus !== "verified" || state.cart.restaurant.accepts_orders === false || state.cart.items.some(item => !item.is_available)) return screenHeader(labels.checkoutHeading) + empty("Проверьте корзину", "Нужна непустая корзина с доступными блюдами и проверенными ценами.", "open-cart", "Открыть корзину", "orders");
      const snapshot = JSON.stringify(state.cart);
      const choices = await addresses.list(ctx.signal);
      if (!active(ctx)) return null;
      if (snapshot !== JSON.stringify(state.cart) || state.cartStatus !== "verified") return screenHeader(labels.checkoutHeading) + empty("Корзина изменилась", "Проверьте состав и цены перед оформлением.", "open-cart", "Открыть корзину", "orders");
      const canManage = Boolean(addressUI && addresses.create);
      if (!choices.length && !canManage) return screenHeader(labels.checkoutHeading) + empty("Нет адреса доставки", "Добавьте адрес в профиле, чтобы продолжить.", "open-cart", "К корзине", "orders");
      checkoutSnapshot = snapshot;
      checkoutAddresses = choices;
      checkoutQuote = null;
      const totals = cartTotals(state.cart);
      const chosen = addressUI ? addressUI.current(choices) : choices.find(address => address.is_default) || choices[0] || null;
      const quoting = typeof orders.quote === "function" && Boolean(chosen);
      const chevron = '<svg class="icon" aria-hidden="true"><use href="#icon-chevron"/></svg>';
      const addressBody = chosen ? `<svg class="icon checkout-address__pin" aria-hidden="true"><use href="#icon-pin"/></svg><span class="address-card__body">${chosen.label ? `<span class="checkout-address__label">${textHTML(chosen.label)}</span>` : ""}<span class="address-card__text">${textHTML(chosen.full_address)}</span></span>` : "";
      const addressField = chosen
        ? `<input type="hidden" id="order-address" value="${Number(chosen.id)}">${canManage ? `<button type="button" class="address-current" data-action="addr-open-select">${addressBody}<span class="address-current__change">Сменить адрес${chevron}</span></button>` : `<div class="address-current">${addressBody}</div>`}`
        : `<div class="checkout-address__empty"><p>Добавьте адрес для расчёта доставки.</p><button type="button" class="reset-button" data-action="addr-open-select">Добавить адрес</button></div>`;
      const items = state.cart.items.map(item => `<li class="checkout-item"><div><h3>${textHTML(item.name)}</h3><p>${Number(item.quantity)} шт. · ${money(item.price)} за шт.</p></div><strong>${money(Math.round(item.price * 100) * item.quantity / 100)}</strong></li>`).join("");
      return screenHeader(labels.checkoutHeading) + `<div class="checkout order-layout">
        <div class="checkout-details">
          <section class="checkout-items" aria-labelledby="checkout-items-title">
            <div class="checkout-items__heading"><div><h2 id="checkout-items-title">${textHTML(state.cart.restaurant.name)}</h2></div><button class="text-button" type="button" data-action="open-cart">Изменить состав</button></div>
            <ul class="cart-items" aria-label="Состав заказа">${items}</ul>
          </section>
          <section class="checkout-address" aria-labelledby="checkout-address-title"><h2 id="checkout-address-title">Адрес доставки</h2>${addressField}</section>
        </div>
        <section class="cart-summary checkout-summary order-summary" aria-labelledby="checkout-summary-title">
          <h2 id="checkout-summary-title">Стоимость заказа</h2>
          <div><span>Товары · ${totals.count} шт.</span><span>${money(totals.subtotal)}</span></div>
          <div><span id="checkout-delivery-label">Доставка, предварительно</span><span id="checkout-delivery">${totals.delivery ? money(totals.delivery) : "Бесплатно"}</span></div>
          <div class="cart-summary__total"><strong id="checkout-total-label">Итого, предварительно</strong><strong id="checkout-total">${money(totals.total)}</strong></div>
          <footer class="order-summary__actions">
            <p id="checkout-quote-status" class="order-summary__progress" role="status">${quoting ? "Рассчитываем доставку по адресу…" : ""}</p>
            <p class="order-feedback" id="checkout-note" role="status" hidden></p>
            <button type="button" class="reset-button checkout-retry" data-action="checkout-retry-quote" hidden>Повторить расчёт доставки</button>
            ${checkoutAttemptNotice}
            <button type="button" class="reset-button" data-action="checkout-review-cart" hidden>Проверить корзину</button>
            <p class="checkout-notice">${textHTML(labels.checkoutNotice)}</p>
            <button type="button" class="primary-button checkout-button" data-action="order-create"${chosen && !quoting ? "" : " disabled"}>${textHTML(quoting ? "Считаем доставку…" : labels.createOrder)}</button>
          </footer>
        </section>
      </div>`;
    }
    async function quoteCheckout(ctx) {
      const button = document.querySelector('[data-action="order-create"]');
      const select = document.querySelector("#order-address");
      if (typeof orders.quote !== "function" || !button || !select || !ctx.state.cart || quotingButton === button) return;
      const run = ++checkoutRun, addressId = Number(select.value), note = document.querySelector("#checkout-note"), retry = document.querySelector('[data-action="checkout-retry-quote"]');
      const quoteStatus = document.querySelector("#checkout-quote-status");
      const address = checkoutAddresses.find(row => Number(row.id) === addressId);
      const snapshot = checkoutSnapshot, revision = ctx.auth.sessionRevision?.();
      const sameSession = () => ctx.auth.currentUser()?.id === ctx.user?.id && ctx.auth.sessionRevision?.() === revision;
      const stillCurrent = () => snapshot && checkoutSnapshot === snapshot && ctx.state.cartStatus === "verified" && JSON.stringify(ctx.state.cart) === snapshot && Number(select.value) === addressId;
      const showChanged = () => invalidateCheckout("Корзина или адрес изменились. Проверьте заказ перед оформлением.");
      checkoutQuote = null;
      button.disabled = true;
      button.textContent = "Считаем доставку…";
      note.hidden = true;
      if (retry) retry.hidden = true;
      if (!sameSession()) return;
      if (!stillCurrent()) { showChanged(); return; }
      quotingButton = button;
      text(quoteStatus, "Рассчитываем доставку по адресу…");
      try {
        const quote = await orders.quote(ctx.state.cart, address, ctx.signal);
        if (run !== checkoutRun || !button.isConnected || !sameSession()) return;
        if (!stillCurrent()) { showChanged(); return; }
        if (!Number.isFinite(quote?.client_fee) || quote.client_fee < 0 || !Number.isFinite(quote.distance_km) || quote.distance_km < 0) throw new Error("Сервер вернул некорректный расчёт доставки.");
        const subtotal = ctx.cartTotals(ctx.state.cart).subtotal, total = Math.round((subtotal + quote.client_fee) * 100) / 100;
        document.querySelector("#checkout-delivery-label").textContent = `Доставка · ${Number(quote.distance_km).toLocaleString("ru-RU")} км${quote.approximate ? " (примерно)" : ""}`;
        document.querySelector("#checkout-delivery").textContent = quote.client_fee === 0 ? "Бесплатно" : ctx.money(quote.client_fee);
        document.querySelector("#checkout-total-label").textContent = "Итого к оплате";
        document.querySelector("#checkout-total").textContent = ctx.money(total);
        checkoutQuote = { addressId, total };
        button.textContent = `Оплатить ${ctx.money(total)}`;
        button.disabled = Boolean(ctx.checkoutStorage?.get()) || orderPending;
      } catch (error) {
        if (run !== checkoutRun || !button.isConnected || !sameSession()) return;
        if (!stillCurrent()) { showChanged(); return; }
        note.textContent = error.message;
        note.hidden = false;
        if (retry) retry.hidden = false;
        button.textContent = labels.createOrder;
      } finally {
        text(quoteStatus, "");
        if (quotingButton === button) quotingButton = null;
      }
    }
    async function orderList(ctx) {
      const { user, screenHeader, textHTML, money, empty } = ctx;
      const heading = labels.headings[user.role];
      const rows = await readOrderList(ctx);
      if (!active(ctx)) return null;
      demoDeadlines = [];
      const renderCard = order => {
        let controls = "";
        if (user.role === "courier") controls = order.courier_id === null ? action("claim", order.id, "Принять доставку") : order.status === "ready" ? action("deliver", order.id, "Начать доставку") : order.status === "delivering" ? action("complete", order.id, "Завершить доставку") : "";
        if (user.role === "courier" && order.status === "delivering" && typeof orders.simulate === "function" && order.demo_map) {
          const simulation = order.simulation;
          const elapsed = simulation ? simulation.elapsed + (simulation.running ? Math.max(0, Date.now() - simulation.started) : 0) : 0;
          const finished = elapsed >= 60000;
          if (simulation?.running && !finished && Number.isFinite(elapsed)) demoDeadlines.push({ id: Number(order.id), delay: Math.max(0, 60000 - elapsed) });
          const state = finished ? "Демонстрация завершена" : simulation?.running ? "Демонстрация движется" : simulation && !simulation.reset ? "Демонстрация приостановлена" : "Демонстрация готова к запуску";
          const motion = finished ? "" : simulation?.running ? `<button class="reset-button" type="button" data-action="demo-motion" data-order-id="${Number(order.id)}" data-motion="pause">Остановить</button>` : `<button class="reset-button" type="button" data-action="demo-motion" data-order-id="${Number(order.id)}" data-motion="start">${simulation && !simulation.reset ? "Продолжить" : "Запустить"}</button>`;
          controls += `<div class="order-actions"><p data-demo-status="${Number(order.id)}">${state}</p>${motion}<button class="reset-button" type="button" data-action="demo-motion" data-order-id="${Number(order.id)}" data-motion="reset">Сбросить</button></div>`;
        }
        const payment = labels.payment?.[order.payment_status] ? `<p>${textHTML(labels.payment[order.payment_status])}</p>` : "";
        if (user.role === "client" && order.payment_status === "unpaid" && !["cancelled", "rejected", "delivered"].includes(order.status) && typeof orders.mockPay === "function" && labels.paymentAction) controls += `<p>${textHTML(labels.paymentNotice || "")}</p>` + action("mockPay", order.id, textHTML(labels.paymentAction));
        if (user.role === "client" && ["new", "confirmed"].includes(order.status) && typeof orders.cancel === "function") controls += action("cancel", order.id, "Отменить заказ");
        const trackingLink = (user.role === "client" || user.role === "courier" && order.courier_id === user.id) && typeof orders.tracking === "function" && labels.trackingHeading ? `<a class="text-button" href="#/order/${Number(order.id)}" data-route="order/${Number(order.id)}">Состояние заказа</a>` : "";
        const filtered = user.role === "admin" && adminStatusFilter !== "all" && order.status !== adminStatusFilter;
        return `<li class="cart-item" data-key="history-${Number(order.id)}" data-order-status="${textHTML(order.status)}"${filtered ? " hidden" : ""}><div class="cart-item__title"><h2>${textHTML(labels.order)} №${Number(order.id)}</h2><strong>${money(order.total_amount)}</strong></div><p>${textHTML(order.restaurant_name)} · ${textHTML(statusNames[order.status] || order.status)}</p><p>${textHTML(order.delivery_address)}</p>${order.items.map(item => `<p>${textHTML(item.item_name_snapshot)} · ${Number(item.quantity)} шт.</p>`).join("")}${payment}${controls}${trackingLink}</li>`;
      };
      if (user.role === "courier") {
        const profile = courierProfile?.get ? await courierProfile.get() : null;
        const activeStates = ["confirmed", "preparing", "ready", "delivering"];
        const active = rows.filter(order => order.courier_id === user.id && activeStates.includes(order.status));
        const unavailable = profile && profile.availability !== "available";
        const available = active.length || unavailable ? [] : rows.filter(order => order.courier_id === null && ["confirmed", "preparing", "ready"].includes(order.status));
        const history = rows.filter(order => order.courier_id === user.id && ["delivered", "cancelled", "rejected"].includes(order.status));
        const section = (title, entries, message) => `<section><h2 class="section-note">${title}</h2>${entries.length ? `<ul class="cart-items">${entries.map(renderCard).join("")}</ul>` : `<p class="info-note">${message}</p>`}</section>`;
        return screenHeader(heading) + `<p class="section-note">${textHTML(labels.ordersNotice)}</p><div id="order-history">` +
          section("Активная доставка", active, "Активной доставки пока нет.") +
          section("Доступные заказы", available, active.length ? "Сначала завершите активную доставку, чтобы принять следующий заказ." : unavailable ? "Включите доступность в профиле, чтобы принимать заказы." : "Доступных заказов пока нет.") +
          section("История доставок", history, "Завершённых доставок пока нет.") + "</div>";
      }
      const visible = user.role === "admin" && adminStatusFilter !== "all" ? rows.filter(order => order.status === adminStatusFilter) : rows;
      const cards = rows.map(renderCard).join("");
      const filter = user.role === "admin" ? `<div class="auth-field"><label for="admin-order-status">Статус заказа</label><select id="admin-order-status" class="appearance-control"><option value="all"${adminStatusFilter === "all" ? " selected" : ""}>Все статусы</option>${Object.entries(statusNames).map(([value, name]) => `<option value="${value}"${adminStatusFilter === value ? " selected" : ""}>${textHTML(name)}</option>`).join("")}</select></div>` : "";
      const filteredEmpty = user.role === "admin" && rows.length ? `<p id="admin-filter-empty" class="info-note"${visible.length ? " hidden" : ""}>Нет заказов с выбранным статусом. Выберите другой статус или покажите все заказы.</p>` : "";
      return screenHeader(heading) + `<p class="section-note">${textHTML(labels.ordersNotice)}</p>` + filter + `<div id="order-history">${filteredEmpty}${cards ? `<ul class="cart-items">${cards}</ul>` : empty(labels.emptyOrders, labels.emptyOrderDetail, user.role === "client" ? "go-home" : "", user.role === "client" ? "Выбрать ресторан" : "", "orders")}</div>`;
    }
    async function readTracking(id, signal) {
      const data = await orders.tracking(id, signal);
      if (typeof data?.status !== "string" || data.id !== undefined && data.id !== id || data.demo === true && !configuration.allowSimulatedTracking) {
        throw new Error("Сервер вернул некорректные данные заказа.");
      }
      return data;
    }
    async function tracking(id, ctx) {
      const { user, screenHeader, empty, textHTML } = ctx;
      if (!user || !["client", "courier"].includes(user.role)) return screenHeader(labels.trackingHeading) + empty("Нужна сессия", "Войдите, чтобы открыть свой заказ.", "open-login", "Войти", "user");
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Некорректный номер заказа.");
      const data = await readTracking(id, ctx.signal);
      if (!active(ctx)) return null;
      trackingData = data;
      if (user.role === "client" && clientOrders) return clientOrders.tracking(id, data, ctx, clientTrackingView(data));
      const point = courierPoint(data);
      const coordinates = point ? `Координаты курьера: ${point.latitude}, ${point.longitude}.` : "Координаты курьера недоступны.";
      const rows = Array.isArray(data.history) ? data.history : [];
      const history = `<section id="tracking-history"${rows.length ? "" : " hidden"}><h2 class="section-note">История статусов</h2><ol class="cart-items" aria-label="История статусов заказа">${rows.map(row => {
        const date = new Date(typeof row.changed_at === "string" && row.changed_at.trim() ? row.changed_at : NaN);
        const timestamp = Number.isFinite(date.getTime()) ? `<time datetime="${date.toISOString()}">${textHTML(date.toLocaleString("ru-RU"))}</time>` : "";
        return `<li class="cart-item"><strong>${textHTML(statusNames[row.status] || row.status)}</strong>${timestamp ? `<p>${timestamp}</p>` : ""}</li>`;
      }).join("")}</ol></section>`;
      return screenHeader(labels.trackingHeading) + `<p class="section-note">${textHTML(labels.trackingNotice)}</p>${data.demo ? `<p class="info-note">Учебные координаты и маршруты. Это не реальная геолокация.</p>` : ""}<div id="tracking-map" class="tracking-map" aria-label="Карта доставки"></div>${window.FoodFlowMapAppearance.legend("restaurant", "destination", "courier", "route")}<p class="section-note map-note" id="tracking-map-note" role="status">${trackingMapNote(data)}</p><div class="info-note tracking-details"><p><strong>Заказ №${id}</strong></p><p id="tracking-status" role="status">${textHTML(statusNames[data.status] || data.status)}</p><p>Ресторан: ${textHTML(data.restaurant_name)}</p><p>Адрес: ${textHTML(data.delivery_address)}</p><p id="tracking-courier">${hasCourier(data) && data.courier_name ? `Курьер: <span>${textHTML(data.courier_name)}</span>` : textHTML(courierText(data))}</p><p id="tracking-coordinates">${textHTML(coordinates)}</p><p id="tracking-updated">${textHTML(locationUpdateText(point))}</p></div>${history}<p class="section-note" id="tracking-connection" role="status"></p><button class="text-button" type="button" data-action="tracking-refresh">Обновить состояние</button>`;
    }
    const supportStatus = { open: "Открыто", in_progress: "В работе", resolved: "Решено" };
    const supportRole = { client:"Клиент", courier:"Курьер", restaurant:"Ресторан", admin:"Администратор" };
    const supportTime = (value, ctx) => {
      const date = new Date(typeof value === "string" && value.trim() ? value : NaN);
      return Number.isFinite(date.getTime()) ? `<time datetime="${date.toISOString()}">${ctx.textHTML(date.toLocaleString("ru-RU", {dateStyle:"short",timeStyle:"short"}))}</time>` : "";
    };
    async function supportList(ctx) {
      if (!ctx.user) return ctx.screenHeader(labels.supportHeading) + ctx.empty("Нужна сессия", "Войдите, чтобы открыть обращения.", "open-login", "Войти", "user");
      const tickets = await support.list(ctx.signal);
      const admin = ctx.user.role === "admin";
      const visible = tickets.filter(ticket => !admin || supportFilter === "all" || (supportFilter === "unfinished" ? ticket.status !== "resolved" : ticket.status === supportFilter));
      const entries = visible.map(ticket => `<li class="cart-item support-ticket" data-key="ticket-${Number(ticket.id)}"><a href="#/support/${Number(ticket.id)}" data-route="support/${Number(ticket.id)}">${ctx.textHTML(ticket.subject)}</a><span class="address-chip address-chip--accent">${ctx.textHTML(supportStatus[ticket.status] || ticket.status)}</span>${admin ? `<p>${ctx.textHTML(ticket.author_name || "Пользователь")} · ${ctx.textHTML(supportRole[ticket.author_role] || ticket.author_role || "Клиент")}</p>` : ""}<p class="section-note">№${Number(ticket.id)} · ${supportTime(ticket.created_at, ctx)}${ticket.order_id ? ` · Заказ №${Number(ticket.order_id)}` : ""}</p></li>`).join("");
      const filter = admin ? `<div class="auth-field"><label for="support-filter">Статус обращений</label><select id="support-filter">${Object.entries({unfinished:"Новые и незавершённые",all:"Все обращения",...supportStatus}).map(([key,title])=>`<option value="${key}"${key===supportFilter?" selected":""}>${title}</option>`).join("")}</select></div>` : "";
      const create = ctx.user.role === "admin" ? "" : `<div class="info-note"><div class="auth-field"><label for="support-subject">Тема обращения</label><input id="support-subject" maxlength="200"></div><div class="auth-field"><label for="support-body">Сообщение</label><textarea id="support-body" maxlength="4000" rows="4"></textarea></div><div class="auth-field"><label for="support-order">Номер заказа (необязательно)</label><input id="support-order" type="number" min="1" step="1"></div><button class="primary-button" type="button" data-action="support-create">${ctx.textHTML(labels.supportCreate)}</button></div>`;
      return ctx.screenHeader(admin ? "Обращения" : labels.supportHeading) + `<p class="section-note">${ctx.textHTML(labels.supportNotice)}</p><p id="support-connection" class="section-note" role="status" hidden></p>` + filter + `<div id="support-list">${entries ? `<ul class="cart-items">${entries}</ul>` : `<p class="info-note">${tickets.length ? "Обращений с таким статусом нет." : "Обращений пока нет."}</p>`}</div>` + create;
    }
    async function supportDetail(id, ctx) {
      if (!ctx.user) return ctx.screenHeader(labels.supportHeading) + ctx.empty("Нужна сессия", "Войдите, чтобы открыть обращение.", "open-login", "Войти", "user");
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Некорректный номер обращения.");
      const ticket = await support.get(id, ctx.signal);
      if (Number(ticket?.id) !== id || !Array.isArray(ticket.messages)) throw new Error("Сервер вернул некорректное обращение.");
      const messages = ticket.messages.map(message => `<li data-key="message-${Number(message.id)}" class="support-bubble${message.author_user_id === ctx.user.id ? " support-bubble--own" : ""}${message.is_admin ? " support-bubble--admin" : ""}"><div class="support-bubble__meta"><strong>${message.author_user_id === ctx.user.id ? "Вы" : message.is_admin ? "Поддержка FoodFlow" : ctx.textHTML(message.author_name || ticket.author_name || "Пользователь")}</strong>${supportTime(message.created_at,ctx)}</div><p class="support-message">${ctx.textHTML(message.body)}</p></li>`).join("");
      const buttons = ctx.user.role === "admin" && support.setStatus ? `<div class="order-actions">${Object.entries(supportStatus).filter(([value]) => value !== ticket.status).map(([value, title]) => `<button class="reset-button" type="button" data-action="support-status" data-ticket-id="${id}" data-status="${value}">${title}</button>`).join("")}</div>` : "";
      return ctx.screenHeader(ticket.subject) + `<p class="section-note">${ctx.textHTML(labels.supportNotice)}</p><p id="support-status" class="info-note">Статус: ${ctx.textHTML(supportStatus[ticket.status] || ticket.status)}</p><p id="support-connection" class="section-note" role="status" hidden></p>${ctx.user.role === "admin" ? `<p class="section-note">${ctx.textHTML(ticket.author_name || `Пользователь №${ticket.created_by_user_id}`)} · ${ctx.textHTML(supportRole[ticket.author_role] || ticket.author_role || "Клиент")}</p>` : ""}${ticket.order_id ? `<p class="section-note"><a href="#/order/${Number(ticket.order_id)}" data-route="order/${Number(ticket.order_id)}">Заказ №${Number(ticket.order_id)}</a></p>` : ""}<ul class="support-conversation" aria-label="Сообщения обращения" aria-live="polite">${messages}</ul><div id="support-actions">${buttons}</div><p class="section-note">Если вопрос остался, напишите снова: решённое обращение откроется повторно.</p><div class="auth-field"><label for="support-reply">Ответ</label><textarea id="support-reply" maxlength="4000" rows="4"></textarea><button class="primary-button" type="button" data-action="support-reply" data-ticket-id="${id}">Отправить ответ</button></div>`;
    }
    async function directory(kind, ctx) {
      const title = kind === "users" ? labels.adminUsers : kind === "couriers" ? labels.adminCouriers : labels.adminRestaurants;
      if (ctx.user?.role !== "admin") return ctx.screenHeader(title) + ctx.empty("Нужна сессия администратора", "Войдите с доступом администратора.", "open-login", "Войти", "user");
      if (kind === "restaurants" && configuration.catalogMode === "demo") await ctx.ensureDemoCatalog();
      const rows = await adminDirectory[kind]();
      const menus = kind === "restaurants" && adminDirectory.menu ? await Promise.all(rows.map(row => adminDirectory.menu(row.id))) : [];
      const roles = { client: "Клиент", courier: "Курьер", admin: "Администратор" };
      const vehicles = { walking: "пешком", bicycle: "велосипед", car: "автомобиль", scooter: "скутер" };
      const availability = { offline: "вне сети", available: "доступен", busy: "занят" };
      const cards = rows.map((row, index) => kind === "restaurants" ? `<li class="cart-item">${adminPhoto(row.image_path)}<h2>${ctx.textHTML(row.name)}</h2><p>Каталог: ${row.is_active ? "активен" : "скрыт"}</p><p>Заказы: ${row.accepts_orders ? "принимает" : "не принимает"}</p>${adminDirectory.setRestaurantActive ? `<button class="reset-button" type="button" data-action="admin-restaurant-active" data-restaurant-id="${Number(row.id)}" data-active="${!row.is_active}">${row.is_active ? "Скрыть ресторан" : "Показать ресторан"}</button>` : ""}${adminDirectory.menu ? `<details><summary>Управление блюдами</summary><ul class="cart-items">${menus[index].items.map(item => `<li class="cart-item">${adminPhoto(item.image_path)}<strong>${ctx.textHTML(item.name)}</strong><p>${ctx.textHTML(menus[index].categories.find(category => category.id === item.category_id)?.name || "Без категории")} · ${ctx.money(item.price)}</p><p>${item.is_available !== false ? "Доступно" : "Скрыто"}</p><button class="reset-button" type="button" data-action="admin-item-availability" data-item-id="${Number(item.id)}" data-available="${item.is_available === false}">${item.is_available === false ? "Показать блюдо" : "Скрыть блюдо"}</button></li>`).join("")}</ul></details>` : ""}${adminDirectory.setRestaurantOrders ? `<button class="reset-button" type="button" data-action="admin-restaurant-orders" data-restaurant-id="${Number(row.id)}" data-accepts="${!row.accepts_orders}">${row.accepts_orders ? "Приостановить приём заказов" : "Возобновить приём заказов"}</button>` : ""}</li>` : `<li class="cart-item" data-directory-user><h2>${ctx.textHTML(row.full_name)}</h2><p>${ctx.textHTML(row.email || row.phone || "Контакт не указан")}</p>${kind === "users" ? `<p>Роль: ${ctx.textHTML(roles[row.role] || row.role)}</p>` : `<p>Транспорт: ${ctx.textHTML(vehicles[row.vehicle_type] || row.vehicle_type)}</p><p>Доступность: ${ctx.textHTML(availability[row.availability] || row.availability)}</p>`}<p>Аккаунт: ${row.is_active ? "активен" : "отключён"}</p></li>`).join("");
      const search = kind === "users" ? `<div class="auth-field"><label for="admin-user-search">Поиск пользователей</label><input id="admin-user-search" type="search" autocomplete="off"></div><p class="info-note" id="admin-user-empty" hidden>Ничего не найдено</p>` : "";
      return ctx.screenHeader(title) + `<p class="section-note">${ctx.textHTML(labels.adminDirectoryNotice)}</p>` + search + (cards ? `<ul class="cart-items">${cards}</ul>` : `<p class="info-note">Записей пока нет.</p>`);
    }
    return {
      ...configuration, auth,
      unmount() {
        quotingButton = null;
        supportGeneration++; supportRefreshing?.abort(); supportRefreshing = null; supportWriting = null;
        clearInterval(supportTimer); supportTimer = null;
        extensions.forEach(extension => extension.unmount?.());
        demoTimers.forEach(clearTimeout); demoTimers = [];
        ordersRefresh = null; ordersGeneration++; ordersWriting = false; ordersDirty = false;
        detachClientUpdates?.(); detachClientUpdates = null; abortClientRead = null; clientSnapshot = null;
        clearInterval(trackingTimer); trackingTimer = null; trackingRefresh = null;
        trackingAbort?.abort(); trackingAbort = null; trackingData = null;
        addressUI?.unmount(); detachTrackingMap?.(); detachTrackingMap = null; trackingMap = null;
      },
      mounted(route, ctx) {
        if (support && ctx.user && (route === "support" || /^support\/\d+$/.test(route))) {
          supportTimer = setInterval(() => { if (!document.hidden) this.refreshSupport(route, ctx); }, 5000);
        }
        extensions.forEach(extension => extension.mounted?.(route, ctx));
        if (route === "checkout") { quoteCheckout(ctx); showCheckoutAttempt(ctx); }
        if (route === "addresses" || route === "addresses/select") addressUI?.mounted(ctx);
        const clientRoot = ctx?.user?.role === "client" && document.querySelector(".client-orders");
        if (clientRoot && clientSnapshot) {
          const detail = route.endsWith("/details");
          const box = clientRoot.querySelector(detail ? "#client-order-detail" : "#order-history");
          let previous = clientSnapshot.data;
          ordersRefresh = mountClientRefresh(clientRoot, ctx, {
            stale: Boolean(clientSnapshot.error),
            interval: detail ? 10000 : 0,
            read: signal => detail ? readOrderDetail(Number(route.split("/")[1]), signal) : readOrderList(ctx, signal),
            apply(data) {
              const keepLatest = window.FoodFlowClientOrders.keepLatest;
              if (detail) {
                const next = keepLatest(previous, data);
                if (next === previous && data !== previous) return false;
                data = next;
              }
              else if (previous) {
                const byId = new Map(previous.map(order => [order.id, order]));
                data = data.map(order => keepLatest(byId.get(order.id), order));
              }
              previous = data;
              window.FoodFlowLiveUI.patchContent(box, detail ? clientOrders.detail(data, ctx) : clientOrders.list(data, ctx));
            }
          });
          return;
        }
        if (clientRoot && clientRoot.classList.contains("client-tracking")) {
          mountClientTracking(clientRoot, route, ctx);
          return;
        }
        if (route === "orders") {
          const box = document.querySelector("#order-history");
          let pending = false;
          ordersRefresh = async () => {
            if (!box?.isConnected || !active(ctx)) return;
            if (pending || ordersWriting) { ordersDirty = true; return; }
            pending = true;
            ordersDirty = false;
            const generation = ordersGeneration;
            try {
              const html = await orderList(ctx);
              if (!box.isConnected || !active(ctx) || generation !== ordersGeneration) return;
              const template = document.createElement("template");
              template.innerHTML = html;
              const fresh = template.content.querySelector("#order-history");
              if (fresh) window.FoodFlowLiveUI.patchChildren(box, fresh);
            } catch (error) { if (active(ctx) && error.name !== "AbortError") ctx.toast(error.message); }
            finally {
              pending = false;
              if (active(ctx) && ordersDirty && !ordersWriting) ordersRefresh?.();
            }
          };
          demoTimers = demoDeadlines.map(({ id, delay }) => setTimeout(() => {
            const status = document.querySelector(`[data-demo-status="${id}"]`);
            if (!status?.isConnected) return;
            status.textContent = "Демонстрация завершена";
            document.querySelector(`[data-order-id="${id}"][data-motion="pause"]`)?.remove();
          }, delay));
        }
        const element = document.querySelector("#tracking-map");
        if (!element || !trackingData) return;
        const note = document.querySelector("#tracking-map-note");
        let latest = trackingData, mapSignature = "";
        const connection = document.querySelector("#tracking-connection");
        let stale = false;
        detachTrackingMap = window.FoodFlowMapLoader.mount(element, onError => {
          trackingMap = null;
          trackingMap = window.FoodFlowTrackingMap.mount(element, latest, { ...(configuration.mapOptions || window.FOODFLOW_MAP_OPTIONS || {}), onError });
          return trackingMap;
        });
        {
          const id = Number(route.slice(6));
          trackingAbort = new AbortController();
          const signal = trackingAbort.signal;
          let pending = false;
          let historyFingerprint = JSON.stringify(Array.isArray(trackingData.history) ? trackingData.history : []);
          trackingRefresh = async (manual = false) => {
            if (document.hidden && !manual || !element.isConnected || pending || !active(ctx)) return;
            pending = true;
            try {
              const data = await readTracking(id, signal);
              if (!signal.aborted && element.isConnected && active(ctx)) {
                latest = data;
                const point = courierPoint(data);
                const signature = JSON.stringify([data.restaurant, data.destination, data.route, data.route_progress, point?.latitude, point?.longitude]);
                if (mapSignature !== signature) { mapSignature = signature; trackingMap?.update(data); }
                text(note, trackingMapNote(data));
                text(document.querySelector("#tracking-status"), statusNames[data.status] || data.status);
                const courierLabel = document.querySelector("#tracking-courier");
                if (courierLabel?.textContent !== courierText(data)) text(courierLabel, courierText(data));
                text(document.querySelector("#tracking-coordinates"), point ? `Координаты курьера: ${point.latitude}, ${point.longitude}.` : "Координаты курьера недоступны.");
                text(document.querySelector("#tracking-updated"), locationUpdateText(point));
                if (stale || manual) text(connection, stale ? "Связь восстановлена. Состояние заказа обновлено." : "Состояние заказа обновлено.");
                stale = false;
                const history = Array.isArray(data.history) ? data.history : [];
                const fingerprint = JSON.stringify(history);
                const section = document.querySelector("#tracking-history");
                if (section && Array.isArray(data.history) && fingerprint !== historyFingerprint) {
                  const list = section.querySelector("ol");
                  const entries = history.map(row => {
                    const entry = document.createElement("li"); entry.className = "cart-item";
                    const status = document.createElement("strong"); status.textContent = statusNames[row.status] || String(row.status ?? ""); entry.append(status);
                    const date = new Date(typeof row.changed_at === "string" && row.changed_at.trim() ? row.changed_at : NaN);
                    if (Number.isFinite(date.getTime())) { const paragraph = document.createElement("p"), time = document.createElement("time"); time.dateTime = date.toISOString(); time.textContent = date.toLocaleString("ru-RU"); paragraph.append(time); entry.append(paragraph); }
                    return entry;
                  });
                  list.replaceChildren(...entries); section.hidden = history.length === 0; historyFingerprint = fingerprint;
                }
              }
            }
            catch (error) {
              if (!signal.aborted && element.isConnected && active(ctx) && error.name !== "AbortError") {
                stale = true;
                text(connection, "Не удалось обновить заказ. Показаны последние полученные данные.");
              }
            }
            finally { pending = false; }
          };
          trackingTimer = setInterval(trackingRefresh, 5000);
        }
      },
      async refreshSupport(route, ctx) {
        if (!support || !ctx.user || supportRefreshing || supportWriting) return;
        const run = new AbortController();
        supportRefreshing = run;
        const generation = supportGeneration;
        const current = () => !run.signal.aborted && generation === supportGeneration && ctx.state.route === route && active(ctx);
        try {
          const requestContext = { ...ctx, signal: run.signal };
          const html = route === "support" ? await supportList(requestContext) : await supportDetail(Number(route.slice(8)), requestContext);
          if (!current()) return;
          const fragment = document.createElement("div"); fragment.innerHTML = html;
          const selectors = route === "support" ? ["#support-list"] : ["#support-status", "[aria-label='Сообщения обращения']", "#support-actions"];
          for (const selector of selectors) {
            const existing = document.querySelector(`#screen ${selector}`), fresh = fragment.querySelector(selector);
            if (existing && fresh) {
              if (selector === "#support-status") text(existing, fresh.textContent);
              else window.FoodFlowLiveUI.patchChildren(existing, fresh);
            }
          }
          const note = document.querySelector("#support-connection");
          if (note?.dataset.stale) { delete note.dataset.stale; text(note, "Связь восстановлена. Переписка обновлена."); }
        } catch (error) {
          if (current() && error.name !== "AbortError") {
            const note = document.querySelector("#support-connection");
            if (note) { note.hidden = false; note.dataset.stale = "1"; text(note, "Не удалось обновить переписку. Черновик сохранён на экране."); }
          }
        } finally { if (supportRefreshing === run) supportRefreshing = null; }
      },
      refreshOrders() { return ordersRefresh?.(); },
      refreshCheckoutAttempt(ctx) { showCheckoutAttempt(ctx); },
      invalidateCheckout,
      checkoutLabel: user => user?.role === "client" ? labels.checkoutButton : "Продолжить к входу",
      checkoutNote: labels.checkoutNote,
      async deliveryAddress(revision) {
        if (!addressUI) return null;
        return addressUI.current(await readProfileAddresses(revision));
      },
      afterLogin: (user, state) => user.role === "client" && state.checkoutRequested ? "checkout" : user.role === "client" ? "profile" : "orders",
      handleChange(target, ctx) {
        if (target.id === "support-filter" && ctx.user?.role === "admin") {
          if (["unfinished","all",...Object.keys(supportStatus)].includes(target.value)) supportFilter = target.value;
          this.refreshSupport(ctx.state.route, ctx); return true;
        }
        if (extensions.some(extension => extension.handleChange?.(target, ctx))) return true;
        if (addressUI?.handleChange(target)) return true;
        if (target.id !== "admin-order-status" || ctx.user?.role !== "admin") return false;
        adminStatusFilter = target.value === "all" || Object.prototype.hasOwnProperty.call(statusNames, target.value) ? target.value : "all";
        const cards = Array.from(document.querySelectorAll("#screen [data-order-status]"));
        cards.forEach(card => { card.hidden = adminStatusFilter !== "all" && card.dataset.orderStatus !== adminStatusFilter; });
        const message = document.querySelector("#admin-filter-empty");
        if (message) message.hidden = cards.some(card => !card.hidden);
        return true;
      },
      handleInput(target, ctx) {
        if (extensions.some(extension => extension.handleInput?.(target, ctx))) return true;
        if (addressUI?.handleInput(target)) return true;
        if (target.id !== "admin-user-search" || ctx.user?.role !== "admin") return false;
        const term = target.value.trim().toLocaleLowerCase("ru-RU");
        const cards = Array.from(document.querySelectorAll("#screen [data-directory-user]"));
        cards.forEach(card => { card.hidden = !card.textContent.toLocaleLowerCase("ru-RU").includes(term); });
        const message = document.querySelector("#admin-user-empty");
        if (message) message.hidden = cards.some(card => !card.hidden);
        return true;
      },
      async renderRoute(route, ctx) {
        if (!route.startsWith("addresses")) addressUI?.reset();
        for (const extension of extensions) {
          const html = await extension.renderRoute?.(route, ctx);
          if (html != null) return html;
        }
        if (addressUI && (route === "addresses" || route === "addresses/select")) return addressUI.render(route === "addresses" ? "manage" : "select", ctx);
        if (route === "checkout") return checkout(ctx);
        if (route === "orders" && ctx.user) return clientOrders && ctx.user.role === "client" ? clientOrderPage(ctx) : orderList(ctx);
        if (/^order\/[1-9]\d*\/details$/.test(route) && clientOrders && typeof orders.get === "function") {
          if (!ctx.user) return ctx.screenHeader("Детали заказа") + ctx.empty("Нужна сессия", "Войдите, чтобы открыть свой заказ.", "open-login", "Войти", "user");
          const id = Number(route.split("/")[1]);
          if (ctx.user.role === "client" && Number.isSafeInteger(id)) return clientOrderPage(ctx, id);
        }
        if (/^order\/\d+$/.test(route) && typeof orders.tracking === "function" && labels.trackingHeading) return tracking(Number(route.slice(6)), ctx);
        if (support && labels.supportHeading && route === "support") return supportList(ctx);
        if (support && labels.supportHeading && /^support\/\d+$/.test(route)) return supportDetail(Number(route.slice(8)), ctx);
        if (adminDirectory?.users && route === "admin/users" && labels.adminUsers) return directory("users", ctx);
        if (adminDirectory?.couriers && route === "admin/couriers" && labels.adminCouriers) return directory("couriers", ctx);
        if (adminDirectory?.restaurants && route === "admin/restaurants" && labels.adminRestaurants) return directory("restaurants", ctx);
        if (route !== "profile" || !ctx.user) return null;
        const { textHTML } = ctx, user = ctx.user;
        const roleName = { client: "Клиент", courier: "Курьер", admin: "Администратор" }[user.role];
        const chevron = '<svg class="icon menu-row__chevron" aria-hidden="true"><use href="#icon-chevron"/></svg>';
        const row = (route, title, note) => `<a class="menu-row" href="#/${route}" data-route="${route}"><span class="menu-row__text"><strong>${textHTML(title)}</strong>${note ? `<small>${textHTML(note)}</small>` : ""}</span>${chevron}</a>`;
        const info = (title, note) => `<div class="menu-row menu-row--static"><span class="menu-row__text"><small>${textHTML(title)}</small><strong>${textHTML(note)}</strong></span></div>`;
        const group = (title, body) => body ? `<section class="profile-group">${title ? `<h2 class="profile-group__title">${textHTML(title)}</h2>` : ""}<div class="menu-list">${body}</div></section>` : "";
        const initials = String(user.full_name || "").trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0).toLocaleUpperCase("ru-RU")).join("") || "?";
        const roles = [roleName, user.courier_status === "approved" && user.role !== "courier" ? "Курьер" : ""].filter(Boolean).map((name, index) => `<span class="address-chip${index === 0 ? " address-chip--accent" : ""}">${textHTML(name)}</span>`).join("");
        const hero = `<section class="profile-hero"><div class="profile-avatar" aria-hidden="true">${textHTML(initials)}</div><div class="profile-hero__body"><h2 class="profile-hero__name">${textHTML(user.full_name)}</h2><div class="profile-hero__roles">${roles}</div></div></section>`;
        const contacts = group("Контакты", (user.email ? info("Почта", user.email) : "") + (user.phone ? info("Телефон", user.phone) : ""));
        let addressNote = "Адреса доставки и точка на карте";
        if (addressUI) {
          try {
            const rows = await readProfileAddresses(ctx.auth.sessionRevision?.()), main = addressUI.current(rows);
            addressNote = main ? `${main.label ? `${main.label} · ` : ""}${main.full_address}${rows.length > 1 ? ` · ещё ${rows.length - 1}` : ""}` : rows.length ? "Уточните сохранённые адреса перед заказом" : "Адресов пока нет, добавьте первый";
          } catch { /* the subtitle is optional */ }
        }
        const shortcuts = (addressUI ? row("addresses", "Адреса доставки", addressNote) : "") + row("orders", labels.headings?.[user.role] || "Заказы", labels.ordersNotice) + (user.role === "client" ? row("favorites", "Избранное", "Сохранённые рестораны") : "") + (support && labels.supportHeading ? row("support", user.role === "admin" ? "Обращения" : labels.supportHeading, labels.supportNotice) : "");
        let courierWork = "";
        if (user.role === "courier" && courierProfile?.get) {
          const profile = await courierProfile.get();
          const vehicles = { walking: "пешком", bicycle: "велосипед", car: "автомобиль", scooter: "скутер" };
          const availability = { offline: "вне сети", available: "доступен", busy: "занят" };
          const toggle = courierProfile.setAvailability && profile.availability !== "busy" ? `<button class="reset-button profile-toggle" type="button" data-action="courier-availability" data-availability="${profile.availability === "available" ? "offline" : "available"}">${profile.availability === "available" ? "Выйти из сети" : "Стать доступным"}</button>` : "";
          courierWork = group("Работа курьера", info("Транспорт", vehicles[profile.vehicle_type] || profile.vehicle_type) + info("Доступность", availability[profile.availability] || profile.availability)) + toggle;
        }
        const extraSections = (await Promise.all(extensions.map(extension => extension.profileSections?.(ctx) ?? ""))).join("");
        const adminLinks = group("Администрирование", [["users", labels.adminUsers], ["couriers", labels.adminCouriers], ["restaurants", labels.adminRestaurants]]
          .filter(([kind, title]) => user.role === "admin" && title && typeof adminDirectory?.[kind] === "function")
          .map(([kind, title]) => row(`admin/${kind}`, title)).join(""));
        const appearance = `<div class="menu-row menu-row--static menu-row--control"><label class="menu-row__text" for="theme-preference"><strong>Тема оформления</strong></label><select class="appearance-control" id="theme-preference"><option value="system">Системная</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></div>`;
        return ctx.screenHeader("Профиль") + `<div class="profile">${hero}${contacts}${group("Аккаунт", shortcuts)}${courierWork}${extraSections}${adminLinks}${group("Оформление", appearance)}<button class="logout-button" type="button" data-action="experience-logout">Выйти из аккаунта</button></div>`;
      },
      async handleAction(target, ctx) {
        const name = target.dataset.action;
        if (!active(ctx) || target.isConnected === false) return true;
        for (const extension of extensions) if (await extension.handleAction?.(target, ctx)) return true;
        if (addressUI && await addressUI.handleAction(target, ctx)) return true;
        if (!active(ctx) || target.isConnected === false) return true;
        if (name === "tracking-refresh") {
          await trackingRefresh?.(true);
        } else if (name === "tracking-recenter") {
          trackingMap?.recenter();
        } else if (name === "order-history-refresh" || name === "order-detail-refresh") {
          await ordersRefresh?.(true);
        } else if (name === "checkout-acknowledge") {
          const storage = ctx.checkoutStorage;
          if (storage && checkoutHistoryChecked && !orderPending) {
            const reset = lock => {
              if (!lock || !active(ctx) || storage.get()?.id !== checkoutHistoryChecked) return;
              storage.set(null);
              checkoutHistoryChecked = null;
              showCheckoutAttempt(ctx);
              document.querySelector('[data-action="order-create"]')?.focus();
            };
            if (window.navigator?.locks) await window.navigator.locks.request(storage.key, { ifAvailable: true }, reset);
            else reset(true);
          }
        } else if (name === "checkout-review-cart") {
          ctx.state.cartStatus = "";
          ctx.navigate("cart");
        } else if (name === "checkout-retry-quote") {
          await quoteCheckout(ctx);
        } else if (name === "experience-checkout") {
          if (!ctx.user) { ctx.state.checkoutRequested = true; ctx.navigate("login"); }
          else if (ctx.user.role === "client") ctx.navigate("checkout");
          else ctx.toast("Для оформления войдите как клиент.");
        } else if (name === "experience-logout") {
          ctx.auth.logout(); adminStatusFilter = "all"; ctx.state.checkoutRequested = false; ctx.renderRoute();
        } else if (name === "demo-motion" && typeof orders.simulate === "function") {
          target.disabled = true;
          const revision = ctx.auth.sessionRevision?.();
          try {
            await orders.simulate(Number(target.dataset.orderId), target.dataset.motion);
            if (target.isConnected && ctx.auth.currentUser()?.id === ctx.user?.id && ctx.auth.sessionRevision?.() === revision) ctx.renderRoute();
          }
          catch (error) { ctx.toast(error.message); }
          finally { target.disabled = false; }
        } else if (name === "courier-availability" && courierProfile?.setAvailability) {
          target.disabled = true;
          try { await courierProfile.setAvailability(target.dataset.availability); ctx.renderRoute(); }
          catch (error) { ctx.toast(error.message); }
          finally { target.disabled = false; }
        } else if ((name === "admin-restaurant-active" && adminDirectory?.setRestaurantActive) || (name === "admin-item-availability" && adminDirectory?.setMenuAvailability)) {
          target.disabled = true;
          try {
            if (name === "admin-restaurant-active") await adminDirectory.setRestaurantActive(Number(target.dataset.restaurantId), target.dataset.active === "true");
            else await adminDirectory.setMenuAvailability(Number(target.dataset.itemId), target.dataset.available === "true");
            if (target.isConnected) { ctx.refreshCatalog(); ctx.renderRoute(); }
          } catch (error) { if (target.isConnected) ctx.toast(error.message); }
          finally { target.disabled = false; }
        } else if (name === "admin-restaurant-orders" && adminDirectory?.setRestaurantOrders) {
          target.disabled = true;
          try {
            await adminDirectory.setRestaurantOrders(Number(target.dataset.restaurantId), target.dataset.accepts === "true");
            if (target.isConnected) { ctx.refreshCatalog(); ctx.renderRoute(); }
          } catch (error) { if (target.isConnected) ctx.toast(error.message); }
          finally { target.disabled = false; }
        } else if (["support-create", "support-reply", "support-status"].includes(name) && support) {
          if (supportWriting) return true;
          const write = {};
          supportWriting = write; supportGeneration++;
          supportRefreshing?.abort();
          supportRefreshing = null;
          const originalText = target.textContent;
          target.disabled = true;
          target.textContent = name === "support-status" ? "Сохраняем…" : "Отправляем…";
          try {
            if (name === "support-create") {
              const orderValue = document.querySelector("#support-order").value;
              const ticket = await support.create({ subject: document.querySelector("#support-subject").value, body: document.querySelector("#support-body").value, order_id: orderValue ? Number(orderValue) : null });
              if (target.isConnected && active(ctx)) ctx.navigate(`support/${Number(ticket.id)}`);
            } else if (name === "support-reply") {
              const reply = document.querySelector("#support-reply"), draft = reply.value;
              await support.reply(Number(target.dataset.ticketId), draft);
              if (reply.isConnected && active(ctx) && reply.value === draft) reply.value = "";
            } else {
              await support.setStatus(Number(target.dataset.ticketId), target.dataset.status);
            }
          } catch (error) { if (target.isConnected && active(ctx)) ctx.toast(error.message); }
          finally {
            if (supportWriting === write) { supportWriting = null; supportRefreshing = null; }
            target.disabled = false; target.textContent = originalText;
          }
          if (target.isConnected && active(ctx)) await this.refreshSupport(ctx.state.route, ctx);
        } else if (name === "order-create") {
          const storage = ctx.checkoutStorage;
          if (orderPending || storage?.get()) { showCheckoutAttempt(ctx); return true; }
          if (!ctx.user || ctx.user.role !== "client" || ctx.state.cartStatus !== "verified" || !checkoutSnapshot || checkoutSnapshot !== JSON.stringify(ctx.state.cart)) {
            ctx.toast("Корзина изменилась. Проверьте состав и цены перед оформлением.");
            ctx.navigate("cart");
            return true;
          }
          const quoted = typeof orders.quote === "function" ? checkoutQuote : null;
          const addressId = Number(document.querySelector("#order-address")?.value);
          if (typeof orders.quote === "function" && (!quoted || quoted.addressId !== addressId)) { ctx.toast("Дождитесь расчёта доставки."); return true; }
          const snapshot = checkoutSnapshot, sessionRevision = ctx.auth.sessionRevision?.();
          const sameSession = () => { const person = ctx.auth.currentUser(); return person?.id === ctx.user.id && person.role === ctx.user.role && ctx.auth.sessionRevision?.() === sessionRevision; };
          if (!sameSession()) return true;
          orderPending = true;
          const buttonLabel = target.textContent;
          let needsReview = false;
          try {
            if (quoted) {
              const paid = await ctx.confirmAction(`Платёжная система не подключена. Будет проведён не настоящий демо-платёж на сумму ${ctx.money(quoted.total)}: деньги не списываются. После оплаты заказ сразу уйдёт в ресторан.`, `Оплатить ${ctx.money(quoted.total)} (демо)`, "Оплата заказа");
              if (!paid || !sameSession() || !target.isConnected) return true;
              if (checkoutSnapshot !== snapshot || ctx.state.cartStatus !== "verified" || JSON.stringify(ctx.state.cart) !== snapshot || checkoutQuote !== quoted || Number(document.querySelector("#order-address")?.value) !== addressId) {
                ctx.toast("Корзина или адрес изменились. Проверьте заказ перед оформлением.");
                ctx.navigate("cart");
                return true;
              }
            }
            const submit = async lock => {
              if (!target.isConnected || !sameSession()) return;
              if (!lock || storage?.get()) { ctx.toast("Заказ уже оформляется в другой вкладке. Проверьте историю заказов."); showCheckoutAttempt(ctx); return; }
              if (ctx.state.cartStatus !== "verified" || JSON.stringify(ctx.state.cart) !== snapshot || ctx.cartMatches?.(snapshot) === false) {
                ctx.toast("Корзина изменилась. Проверьте её перед оформлением.");
                ctx.navigate("cart");
                return;
              }
              checkoutHistoryChecked = null;
              const attemptId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
              const setAttempt = status => {
                if (storage && (status === "sending" || storage.get()?.id === attemptId)) storage.set(status ? { id: attemptId, status } : null);
              };
              const note = document.querySelector("#checkout-note");
              if (note) note.hidden = true;
              target.disabled = true;
              target.textContent = "Оформляем заказ…";
              setAttempt("sending");
              try {
                await orders.create(ctx.state.cart, addressId, undefined, quoted?.total);
              } catch (error) {
                const uncertain = error.uncertain || error.name === "AbortError";
                setAttempt(uncertain ? "unknown" : null);
                if (uncertain && sameSession() && !target.isConnected) ctx.toast("Не удалось подтвердить заказ. Проверьте историю заказов.");
                throw error;
              }
              if (!sameSession()) { setAttempt("created"); return; }
              if (!target.isConnected) {
                setAttempt("created");
                ctx.toast("Заказ создан. Проверьте его в заказах; корзина сохранена.");
                return;
              }
              if (JSON.stringify(ctx.state.cart) === snapshot && ctx.cartMatches?.(snapshot) !== false) { ctx.state.cart = null; ctx.saveCart(); }
              else ctx.toast("Корзина изменилась во время оформления и сохранена.");
              setAttempt(null);
              if (quoted) ctx.toast("Оплата прошла (демо). Заказ отправлен в ресторан.");
              ctx.navigate("orders");
            };
            if (storage && window.navigator?.locks) await window.navigator.locks.request(storage.key, { ifAvailable: true }, submit);
            else await submit(true);
          }
          catch (error) {
            if (sameSession() && target.isConnected) {
              const note = document.querySelector("#checkout-note");
              if (!error.uncertain && error.name !== "AbortError") {
                if (note) { text(note, error.message); note.hidden = false; }
                else ctx.toast(error.message);
                needsReview = [404, 409, 422].includes(error.status);
                const review = document.querySelector('[data-action="checkout-review-cart"]');
                if (review) review.hidden = !needsReview;
                if (needsReview) checkoutQuote = null;
              }
            }
          } finally {
            target.disabled = needsReview || !checkoutSnapshot || Boolean(storage?.get()); target.textContent = buttonLabel; orderPending = false;
            if (sameSession() && ctx.state.route === "checkout") showCheckoutAttempt(ctx);
          }
        } else if (target.dataset.orderOperation) {
          const operation = target.dataset.orderOperation;
          if (["claim", "deliver", "complete", "mockPay", "cancel"].includes(operation) && typeof orders[operation] === "function") {
            if (ordersWriting || operation === "cancel" && !window.confirm("Отменить заказ?")) return true;
            ordersWriting = true;
            ordersGeneration++;
            abortClientRead?.();
            target.disabled = true;
            try {
              await orders[operation](Number(target.dataset.orderId));
            }
            catch (error) { if (active(ctx)) ctx.toast(error.message); }
            finally {
              target.disabled = false;
              if (active(ctx)) { ordersWriting = false; await ordersRefresh?.(); }
            }
          }
        } else return false;
        return true;
      }
    };
  }
  return { create };
})();
