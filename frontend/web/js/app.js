"use strict";

const API_BASE = (() => {
  const configured = window.FOODFLOW_API_BASE ?? document.querySelector('meta[name="foodflow-api-base"]')?.content;
  const local = location.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  return (configured?.trim() || (local ? "http://127.0.0.1:8000/api/v1" : "/api/v1")).replace(/\/+$/, "");
})();
// An optional experience adapter supplies an authentication provider and screens.
let experience = location.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? window.FoodFlowExperience : null;
// Demo mode is opt-in and never replaces a failed API request.
const DEMO_MODE = experience?.catalogMode === "demo" || new URLSearchParams(location.search).get("source") === "demo";
const storageNamespace = experience?.storageNamespace || window.FOODFLOW_STORAGE_NAMESPACE;
const CART_KEY = storageNamespace ? `${storageNamespace}.cart` : DEMO_MODE ? "foodflow.demo.cart" : "foodflow.cart";
const FAVORITES_KEY = storageNamespace ? `${storageNamespace}.favorites` : DEMO_MODE ? "foodflow.demo.favorites" : "foodflow.favorites";
let demoSourcePromise;
function demoSource() {
  if (!demoSourcePromise) demoSourcePromise = fetch("data/demo-catalog.json", { credentials: "omit" })
    .then(response => { if (!response.ok) throw new Error(); return response.json(); })
    .then(data => { experience?.prepareDemoCatalog?.(data); return window.FoodFlowDemoCatalog(data); })
    .catch(() => { demoSourcePromise = null; throw new ApiError("Не удалось загрузить демонстрационный каталог."); });
  return demoSourcePromise;
}
const money = value => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);
const validId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const cents = value => Math.round(Number(value) * 100);
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const displayText = value => String(value ?? "").replace(/[\u2013\u2014]/g, "-");
const textHTML = value => escapeHTML(displayText(value));

function cartTotals(cart) {
  const subtotal = cart.items.reduce((sum, item) => sum + cents(item.price) * item.quantity, 0);
  const threshold = cents(cart.restaurant.free_delivery_threshold);
  const delivery = subtotal && !(threshold > 0 && subtotal >= threshold) ? cents(cart.restaurant.delivery_fee) : 0;
  return { count: cart.items.reduce((sum, item) => sum + item.quantity, 0), subtotal: subtotal / 100, delivery: delivery / 100, total: (subtotal + delivery) / 100 };
}
function readStored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function restoreCart(value) {
  if (!value || !validId(value.restaurant?.id) || typeof value.restaurant.name !== "string" || !Array.isArray(value.items)) return null;
  if (![value.restaurant.delivery_fee, value.restaurant.free_delivery_threshold].every(n => Number.isFinite(n) && n >= 0)) return null;
  const items = value.items.filter(item => item && validId(item.id) && typeof item.name === "string" && Number.isFinite(item.price) && item.price >= 0 && Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 99);
  const unique = Array.from(new Map(items.map(item => [Number(item.id), { ...item, id: Number(item.id) }])).values());
  return unique.length ? { restaurant: { ...value.restaurant, id: Number(value.restaurant.id) }, items: unique } : null;
}
const { ApiError } = window.FoodFlowHttp;
let authService, sessionNotice = "";
const refreshStorage = {
  get: () => localStorage.getItem("foodflow.refresh"),
  set: value => localStorage.setItem("foodflow.refresh", value),
  clear: () => localStorage.removeItem("foodflow.refresh")
};
const apiClient = window.FoodFlowHttp.createClient({ baseURL: API_BASE, storage: refreshStorage, onUnauthorized: () => {
  sessionNotice = "Сессия закончилась. Войдите снова, чтобы продолжить.";
  authService?.logout();
  state.checkoutRequested = history.state?.checkoutRequested === true || ["checkout", "addresses/select"].includes(state.route || currentRoute());
  if (currentRoute() !== "login") navigate("login");
  else {
    const status = document.querySelector("#auth-status");
    if (status) status.textContent = sessionNotice;
  }
} });
// Protected calls remain unused until the server provides verified sessions and addresses.
const apiServices = window.FoodFlowApiServices.create(apiClient, { courierCodec: window.FOODFLOW_COURIER_CODEC });
const serverAuth = !DEMO_MODE && window.FOODFLOW_AUTH_CODEC ? window.FoodFlowAuthService.createServer({ client: apiClient, codec: window.FOODFLOW_AUTH_CODEC }) : null;
if (!experience && serverAuth && window.FOODFLOW_ROLE_SERVICES) {
  const configuredServices = typeof window.FOODFLOW_ROLE_SERVICES === "function" ? window.FOODFLOW_ROLE_SERVICES(apiServices) : window.FOODFLOW_ROLE_SERVICES;
  experience = window.FoodFlowRoleUI.create({ ...configuredServices, auth: serverAuth });
}
authService = window.FoodFlowAuthService.create(experience?.auth || serverAuth);
async function apiGet(path, signal) {
  if (window.FOODFLOW_ANDROID_UNCONFIGURED) throw new ApiError("Адрес API для Android не настроен. Обратитесь к разработчику приложения.");
  try {
    return await apiClient.request(path, { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new ApiError("Ресторан не найден или больше не работает.", 404);
    throw error;
  }
}
function validateRestaurant(restaurant) {
  if (!restaurant || typeof restaurant.id !== "number" || !validId(restaurant.id) || typeof restaurant.name !== "string" || !Array.isArray(restaurant.cuisine_names) || !Array.isArray(restaurant.cuisine_keys) || ![restaurant.rating, restaurant.delivery_fee, restaurant.free_delivery_threshold, restaurant.delivery_min_minutes, restaurant.delivery_max_minutes].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0)) throw new ApiError("Данные ресторана не соответствуют формату API.");
  return restaurant;
}
async function getRestaurants(params = {}, signal) {
  if (DEMO_MODE) {
    const source = await demoSource();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return source.restaurants(params).map(validateRestaurant);
  }
  const query = new URLSearchParams(params).toString();
  const data = await apiGet(`/restaurants${query ? `?${query}` : ""}`, signal);
  if (!Array.isArray(data)) throw new ApiError("Сервер вернул некорректный список ресторанов.");
  return data.map(validateRestaurant);
}
async function getRestaurantMenu(id, signal) {
  if (!validId(id)) throw new ApiError("Некорректный адрес ресторана.", 404);
  let restaurant, menu;
  if (DEMO_MODE) {
    const source = await demoSource();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    restaurant = source.restaurant(id);
    menu = source.menu(id);
    if (!restaurant || !menu) throw new ApiError("Ресторан не найден или больше не работает.", 404);
  } else {
    [restaurant, menu] = await Promise.all([apiGet(`/restaurants/${id}`, signal), apiGet(`/restaurants/${id}/menu`, signal)]);
  }
  validateRestaurant(restaurant);
  if (restaurant.id !== Number(id) || menu?.restaurant_id !== Number(id) || !Array.isArray(menu.categories) || !Array.isArray(menu.items)) throw new ApiError("Сервер вернул неверный формат меню.");
  const ids = new Set(menu.categories.map(category => category?.id));
  if (!menu.categories.every(category => category && validId(category.id) && typeof category.name === "string" && Number.isFinite(category.sort_order)) || !menu.items.every(item => item && validId(item.id) && ids.has(item.category_id) && typeof item.name === "string" && Number.isFinite(item.price) && item.price >= 0 && typeof item.is_available === "boolean" && typeof item.is_popular === "boolean")) throw new ApiError("Данные меню не соответствуют формату API.");
  return { restaurant, menu };
}

const ui = {
  home: document.querySelector("#home-screen"), screen: document.querySelector("#screen"), list: document.querySelector("#restaurant-list"),
  status: document.querySelector("#catalog-status"), search: document.querySelector("#restaurant-search"), clear: document.querySelector("#clear-search"),
  restaurants: document.querySelector(".restaurants"), homeLoading: document.querySelector("#home-loading"),
  results: document.querySelector("#results-status"), showAll: document.querySelector("#show-all"),
  promotions: document.querySelector(".promotions"), track: document.querySelector("#promotions-track"), dots: document.querySelector("#promotion-dots"), promotionStatus: document.querySelector("#promotion-status"),
  promotionControls: document.querySelector("#promotion-controls"), promotionToggle: document.querySelector("#promotion-toggle"),
  cart: document.querySelector("#cart-bar"), toast: document.querySelector("#toast"), dialog: document.querySelector("#confirmation")
};
document.querySelector("#demo-notice").hidden = !DEMO_MODE;
if (experience?.notice) document.querySelector("#demo-notice").textContent = experience.notice;
const savedFavorites = readStored(FAVORITES_KEY, []);
const state = {
  route: "", category: "all", search: "", catalog: [], promotions: [], favoritesCatalog: [], restaurants: new Map(),
  favorites: new Set(Array.isArray(savedFavorites) ? savedFavorites.filter(validId).map(Number) : []),
  cart: restoreCart(readStored(CART_KEY, null)), detail: null, menu: null, menuCategory: "all", homeScroll: 0,
  cartStatus: "", cartError: "", busy: false, checkoutRequested: false
};
let favoritesStorageKey = FAVORITES_KEY;
let serverFavoritesScope = null, serverFavoritesStatus = "idle", serverFavoritesVersion = 0;
const pendingFavorites = new Set();
function syncFavoritesScope() {
  const user = authService.currentUser();
  const serverUser = serverAuth && user && typeof window.FOODFLOW_FAVORITES_CODEC?.decodeList === "function" ? user.id : null;
  if (serverUser !== serverFavoritesScope) {
    serverFavoritesScope = serverUser;
    serverFavoritesVersion++;
    pendingFavorites.clear();
    if (serverUser !== null) {
      state.favorites = new Set();
      serverFavoritesStatus = "loading";
      loadServerFavorites(serverUser, serverFavoritesVersion);
      updateFavoriteButtons();
      return;
    }
    favoritesStorageKey = "";
    serverFavoritesStatus = "idle";
  }
  if (serverFavoritesScope !== null) return;
  const scope = experience?.favoritesScope?.(user);
  const nextKey = scope ? `${FAVORITES_KEY}.${scope}` : FAVORITES_KEY;
  if (nextKey === favoritesStorageKey) return;
  favoritesStorageKey = nextKey;
  const stored = readStored(favoritesStorageKey, []);
  state.favorites = new Set(Array.isArray(stored) ? stored.filter(validId).map(Number) : []);
  updateFavoriteButtons();
}
async function loadServerFavorites(userId, version) {
  serverFavoritesStatus = "loading";
  updateFavoriteButtons();
  try {
    const response = await apiServices.favorites.list();
    const ids = await window.FOODFLOW_FAVORITES_CODEC.decodeList(response);
    if (!Array.isArray(ids) || !ids.every(id => typeof id === "number" && validId(id))) throw new Error("Сервер вернул некорректное избранное.");
    if (version !== serverFavoritesVersion || userId !== serverFavoritesScope) return;
    state.favorites = new Set(ids);
    serverFavoritesStatus = "ready";
  } catch (error) {
    if (version !== serverFavoritesVersion || userId !== serverFavoritesScope) return;
    serverFavoritesStatus = "error";
    toast("Не удалось загрузить избранное. Повторите попытку.");
  }
  updateFavoriteButtons();
  if (state.route === "favorites") renderRoute();
}
function updateFavoriteButtons() {
  document.querySelectorAll("[data-favorite]").forEach(button => {
    const id = Number(button.dataset.favorite), active = state.favorites.has(id), restaurant = state.restaurants.get(id);
    button.disabled = serverFavoritesScope !== null && (serverFavoritesStatus !== "ready" || pendingFavorites.has(id));
    button.setAttribute("aria-pressed", String(active));
    if (restaurant) button.setAttribute("aria-label", `${active ? "Убрать из избранного" : "Добавить в избранное"}: ${displayText(restaurant.name)}`);
  });
}
let catalogController, searchTimer, routeController, toastTimer, pendingConfirmation;
let catalogVersion = 0, routeVersion = 0, activePromotion = 0, promotionFrame = 0;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
function observeMedia(query, listener) {
  if (query.addEventListener) query.addEventListener("change", listener);
  else query.addListener(listener);
}
window.FoodFlowSelect?.observe(ui.screen);
function updateThemeControls() {
  const theme = document.documentElement.dataset.theme;
  const button = document.querySelector("#theme-toggle");
  button.setAttribute("aria-pressed", String(theme === "dark"));
  button.setAttribute("aria-label", `${theme === "dark" ? "Тёмная" : "Светлая"} тема. Включить ${theme === "dark" ? "светлую" : "тёмную"} тему`);
  button.title = theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему";
  const preference = document.querySelector("#theme-preference");
  if (preference) preference.value = window.FoodFlowTheme.preference;
}
document.addEventListener("change", event => {
  if (event.target.id === "theme-preference") {
    if (!window.FoodFlowTheme.setPreference(event.target.value)) toast("Не удалось сохранить тему. Выбор действует до закрытия страницы.");
  } else experience?.handleChange?.(event.target, experienceContext());
});
document.querySelector("#theme-toggle").addEventListener("click", () => {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  if (!window.FoodFlowTheme.setPreference(theme)) toast("Не удалось сохранить тему. Выбор действует до закрытия страницы.");
});
window.addEventListener("foodflow:themechange", updateThemeControls);
updateThemeControls();
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add("theme-ready")));
let promotionTimer = 0, promotionSettleTimer = 0, promotionNextAt = 0;
let promotionOffsets = [], promotionSlides = [], promotionObservedSlide = null;
let promotionPointer = null, promotionManualScroll = false, promotionDragged = false, promotionSuspended = false, promotionHover = false, promotionMoving = false, promotionFocus = false;
let promotionPaused = false;
const promotionInterval = 6000;
function promotionOffset() { return state.promotions.length > 1 ? 1 : 0; }
function promotionIndex(position) {
  const count = state.promotions.length;
  return count ? ((position - promotionOffset()) % count + count) % count : 0;
}
function nearestPromotion(left = ui.track.scrollLeft) {
  return promotionOffsets.reduce((nearest, offset, index) =>
    Math.abs(offset - left) < Math.abs(promotionOffsets[nearest] - left) ? index : nearest, 0);
}
function stopPromotionTimer() {
  clearTimeout(promotionTimer);
  promotionTimer = 0;
}
function schedulePromotion(reset = true) {
  stopPromotionTimer();
  if (state.route !== "home" || ui.promotions.hidden || document.hidden || promotionSuspended || promotionPaused || reducedMotion.matches || state.promotions.length < 2 || promotionPointer || promotionManualScroll || promotionHover || promotionFocus) {
    promotionNextAt = 0;
    return;
  }
  if (reset || !promotionNextAt) promotionNextAt = performance.now() + promotionInterval;
  promotionTimer = setTimeout(() => {
    promotionTimer = 0;
    promotionNextAt = performance.now() + promotionInterval;
    showPromotion(activePromotion + 1, true, false);
    schedulePromotion(false);
  }, Math.max(0, promotionNextAt - performance.now()));
}
function finishPromotionInteraction() {
  clearTimeout(promotionSettleTimer);
  promotionSettleTimer = setTimeout(() => {
    promotionSettleTimer = 0;
    if (promotionPointer || state.route !== "home" || ui.promotions.hidden || !promotionOffsets.length) return;
    const position = nearestPromotion();
    promotionMoving = false;
    activePromotion = promotionIndex(position);
    updatePromotionStatus(promotionManualScroll);
    prepareNearbyPromotions();
    if (promotionOffset() && (position === 0 || position === ui.track.children.length - 1)) showPromotion(activePromotion, false, false);
    const manual = promotionManualScroll;
    promotionManualScroll = false;
    schedulePromotion(manual);
  }, 180);
}
function icon(name) { return `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`; }
function toast(message) {
  ui.toast.textContent = displayText(message);
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 4500);
}
function persist(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { toast("Не удалось сохранить данные на устройстве. Они доступны до закрытия страницы."); }
}
function saveCart() {
  if (!state.cart?.items.length) state.cart = null;
  persist(CART_KEY, state.cart);
  updateCartBar();
}
const images = window.FoodFlowImages;
function image(path, name, className, kind, staged = false) {
  const src = images.path(path);
  const product = kind === "dish" || kind === "cart";
  return src ? `<img class="${className}" ${images.attributes(src, kind, staged)} alt="${product ? "" : textHTML(name)}">`
    : `<div class="${className} image-placeholder" ${product ? 'aria-hidden="true"' : 'role="img" aria-label="Изображение пока не добавлено"'}>${icon(product ? "dish" : "orders")}</div>`;
}
function restaurantTheme(restaurant) {
  return ({ "onegin-bar": "onegin", "masterskaya-muki": "muki", "vkusno-i-tochka": "vkusno", "hochu-puri": "puri" })[restaurant.slug] || "default";
}
function restaurantPhoto(restaurant, className) {
  const path = restaurant.image_path || restaurant.banner_path;
  return `<div class="${className}">${image(path, restaurant.name, "restaurant-photo", className === "restaurant-hero__media" ? "hero" : "card")}</div>`;
}
function meta(restaurant) {
  return `<span class="rating">${icon("star")}${restaurant.rating.toFixed(1)}</span><span class="delivery-time">${icon("clock")}${restaurant.delivery_min_minutes}-${restaurant.delivery_max_minutes} мин</span>`;
}
function favoriteButton(restaurant, className = "") {
  const active = state.favorites.has(restaurant.id);
  const disabled = serverFavoritesScope !== null && (serverFavoritesStatus !== "ready" || pendingFavorites.has(restaurant.id));
  return `<button class="icon-button favorite ${className}" type="button" data-favorite="${restaurant.id}" ${disabled ? "disabled" : ""} aria-pressed="${active}" aria-label="${active ? "Убрать из избранного" : "Добавить в избранное"}: ${textHTML(restaurant.name)}">${icon("heart")}</button>`;
}
function restaurantCards(restaurants, { catalog = false } = {}) {
  return restaurants.map(restaurant => {
    state.restaurants.set(restaurant.id, restaurant);
    if (catalog) {
      const photo = images.path(restaurant.image_path) || images.path(restaurant.banner_path);
      const cuisines = restaurant.cuisine_names.filter(name => typeof name === "string" && name.trim()).join(", ");
      const closed = restaurant.accepts_orders === false;
      const fee = restaurant.delivery_fee;
      const minimum = restaurant.delivery_min_minutes;
      const maximum = restaurant.delivery_max_minutes;
      const time = maximum ? `${minimum && minimum !== maximum ? `${minimum}–` : ""}${maximum} мин` : "";
      const delivery = closed ? "Не принимает заказы" : fee === 0 ? "Доставка бесплатно" : `Доставка ${money(fee)}`;
      const threshold = !closed && fee > 0 && restaurant.free_delivery_threshold > 0
        ? `<p class="restaurant__threshold">Бесплатно от ${money(restaurant.free_delivery_threshold)}</p>` : "";
      return `<li class="restaurant-item"><article class="restaurant" data-restaurant-theme="${restaurantTheme(restaurant)}">
        <a class="restaurant__link" href="#/restaurant/${restaurant.id}" data-route="restaurant/${restaurant.id}">
          <div class="restaurant__media">${image(photo, "", "restaurant-photo", "catalog")}</div>
          <div class="restaurant__body">
            <h2 class="restaurant__name">${textHTML(restaurant.name)}</h2>
            ${cuisines ? `<p class="restaurant__cuisine">${textHTML(cuisines)}</p>` : ""}
            <div class="restaurant__meta">
              ${restaurant.rating > 0 ? `<span class="rating">${icon("star")}<span class="visually-hidden">Оценка </span>${restaurant.rating.toFixed(1)}</span>` : ""}
              ${time && !closed ? `<span class="delivery-time">${icon("clock")}${time}</span>` : ""}
            </div>
            <p class="restaurant__delivery${closed ? " restaurant__delivery--closed" : ""}">${delivery}</p>
            ${threshold}
          </div>
        </a>
        ${favoriteButton(restaurant, "glass-clear")}
      </article></li>`;
    }
    return `<li class="restaurant-item"><article class="restaurant" data-restaurant-theme="${restaurantTheme(restaurant)}"><a class="restaurant__link" href="#/restaurant/${restaurant.id}" data-route="restaurant/${restaurant.id}">${restaurantPhoto(restaurant, "restaurant__media")}<div class="restaurant__body"><h3 class="restaurant__name">${textHTML(restaurant.name)}</h3><div class="restaurant__meta">${meta(restaurant)}</div><p class="restaurant__cuisine">${restaurant.cuisine_names.map(textHTML).join(" · ")}</p><p class="restaurant__delivery">${restaurant.accepts_orders === false ? "Сейчас не принимает заказы" : restaurant.delivery_fee === 0 ? "Доставка бесплатно" : `Доставка ${money(restaurant.delivery_fee)}`}</p></div></a>${favoriteButton(restaurant)}</article></li>`;
  }).join("");
}
function empty(title, message, action = "", label = "", symbol = "search") {
  return `<div class="empty-state">${icon(symbol)}<h3>${textHTML(title)}</h3><p>${textHTML(message)}</p>${action ? `<button class="reset-button" type="button" data-action="${action}">${textHTML(label)}</button>` : ""}</div>`;
}
function loading(message) { return `<div class="loading-state" role="status"><span class="spinner" aria-hidden="true"></span>${textHTML(message)}</div>`; }
function errorState(error, action = "retry-route") { return empty(error.status === 404 ? "Ресторан недоступен" : "Не удалось загрузить данные", error.message, action, "Повторить попытку"); }

const restaurantCountRule = new Intl.PluralRules("ru");
function hasCatalogFilters() { return state.search.trim() !== "" || state.category !== "all"; }

function queueCatalog(delay = 0) {
  clearTimeout(searchTimer);
  catalogController?.abort();
  const version = ++catalogVersion;
  const filtered = hasCatalogFilters();
  // While banner availability is unknown, replace the pending region as a whole.
  // No heading, status or card stays mounted visibly below a collapsing slot.
  ui.restaurants.hidden = !filtered;
  ui.homeLoading.hidden = filtered;
  ui.results.textContent = "";
  ui.showAll.hidden = !filtered;
  syncPromotionVisibility();
  ui.list.replaceChildren();
  ui.list.setAttribute("aria-busy", "true");
  ui.status.innerHTML = filtered ? loading("Загружаем рестораны…") : "";
  ui.clear.hidden = !state.search;
  searchTimer = setTimeout(() => loadCatalog(version), delay);
}
async function loadCatalog(version) {
  catalogController = new AbortController();
  const params = {};
  const search = displayText(state.search.trim());
  const hasDash = search.includes("-");
  if (search) {
    const query = hasDash ? search.split("-").map(part => part.trim()).find(Boolean) : search;
    if (query) params.search = query;
  }
  if (state.category !== "all") params.category = state.category;
  try {
    const response = await getRestaurants(params, catalogController.signal);
    const restaurants = hasDash ? response.filter(restaurant => displayText(restaurant.name).toLocaleLowerCase("ru").includes(search.toLocaleLowerCase("ru"))) : response;
    if (version !== catalogVersion) return;
    state.catalog = restaurants;
    ui.list.innerHTML = restaurantCards(restaurants, { catalog: true });
    if (restaurants.length) {
      const noun = { one: "ресторан", few: "ресторана", many: "ресторанов" }[restaurantCountRule.select(restaurants.length)];
      ui.results.textContent = `${restaurants.length} ${noun}`;
    }
    const filtered = Boolean(search || params.category);
    ui.status.innerHTML = restaurants.length ? "" : filtered
      ? empty("Рестораны не найдены", "Измените запрос или выберите другую категорию.", "reset-filters", "Сбросить фильтры")
      : empty("Ресторанов пока нет", "Загляните позже или обновите каталог.", "retry-catalog", "Обновить каталог", "orders");
    ui.showAll.hidden = !filtered || !restaurants.length;
    if (!filtered) renderPromotions(restaurants);
  } catch (error) {
    if (version === catalogVersion && error.name !== "AbortError") {
      ui.status.innerHTML = empty("Не удалось загрузить рестораны", error.message, "retry-catalog", "Повторить попытку", "orders");
    }
  } finally {
    if (version === catalogVersion) {
      ui.list.setAttribute("aria-busy", "false");
      ui.homeLoading.hidden = true;
      ui.restaurants.hidden = false;
    }
  }
}
function resetFilters() {
  state.search = "";
  ui.search.value = "";
  ui.search.focus({ preventScroll: true });
  setCategory("all");
  queueCatalog();
}
// The home carousel uses the existing category keys and catalogue request path.
const categoryArc = document.querySelector(".category-arc");
const categoryButtons = [...categoryArc.querySelectorAll("[data-category]")];
let categoryFrame = 0, categorySettle = 0, categoryGesture = false;
function paintCategoryArc() {
  categoryFrame = 0;
  const selected = categoryButtons.find(button => button.dataset.category === state.category);
  const middle = categoryArc.scrollWidth > categoryArc.clientWidth + 1
    ? categoryArc.scrollLeft + categoryArc.clientWidth / 2
    : selected.offsetLeft + selected.offsetWidth / 2;
  const distances = categoryButtons.map(({ offsetLeft, offsetWidth }) =>
    Math.min(2.5, Math.abs((offsetLeft + offsetWidth / 2 - middle) / (offsetWidth + 8))));
  categoryButtons.forEach((button, index) => {
    const distance = distances[index];
    button.style.setProperty("--arc-y", `${Math.min(10, distance * distance * 2.4)}px`);
    button.style.setProperty("--arc-scale", String(1 - Math.min(.12, distance * .055)));
  });
}
function centerCategory(category, smooth = true) {
  const button = categoryButtons.find(item => item.dataset.category === category);
  if (!button || !categoryArc.clientWidth) return;
  categoryGesture = false;
  clearTimeout(categorySettle);
  if (!categoryFrame) categoryFrame = requestAnimationFrame(paintCategoryArc);
  if (categoryArc.scrollWidth <= categoryArc.clientWidth + 1) return;
  const left = button.offsetLeft + button.offsetWidth / 2 - categoryArc.clientWidth / 2;
  const animate = smooth && !reducedMotion.matches;
  categoryArc.scrollTo({ left, behavior: animate ? "smooth" : "auto" });
  // A tap elsewhere can interrupt WebView's smooth scroll before it reaches the snap point.
  const settle = retries => {
    if (!ui.home.hidden && state.category === category && Math.abs(categoryArc.scrollLeft - left) > 1) {
      categoryArc.scrollTo({ left, behavior: animate && retries ? "smooth" : "auto" });
      if (animate && retries) { categorySettle = setTimeout(() => settle(retries - 1), 450); return; }
    }
    paintCategoryArc();
  };
  categorySettle = setTimeout(() => settle(1), animate ? 450 : 30);
}
categoryArc.addEventListener("scroll", () => {
  if (!categoryFrame) categoryFrame = requestAnimationFrame(paintCategoryArc);
  if (!categoryGesture) return;
  clearTimeout(categorySettle);
  categorySettle = setTimeout(() => {
    const middle = categoryArc.scrollLeft + categoryArc.clientWidth / 2;
    const nearest = categoryButtons.reduce((best, item) =>
      !best || Math.abs(item.offsetLeft + item.offsetWidth / 2 - middle) < Math.abs(best.offsetLeft + best.offsetWidth / 2 - middle) ? item : best, null);
    categoryGesture = false;
    if (nearest && nearest.dataset.category !== state.category) { setCategory(nearest.dataset.category); queueCatalog(); }
  }, 140);
}, { passive: true });
categoryArc.addEventListener("pointerdown", () => { categoryGesture = true; clearTimeout(categorySettle); }, { passive: true });
categoryArc.addEventListener("wheel", event => { if (event.deltaX) categoryGesture = true; }, { passive: true });
categoryArc.addEventListener("focusin", event => { if (event.target.matches(":focus-visible")) categoryGesture = false; });
categoryArc.addEventListener("keydown", event => {
  const index = categoryButtons.indexOf(event.target);
  if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const last = categoryButtons.length - 1;
  const next = event.key === "Home" ? 0 : event.key === "End" ? last
    : Math.max(0, Math.min(index + (event.key === "ArrowLeft" ? -1 : 1), last));
  categoryButtons[next].focus({ preventScroll: true });
  if (next !== index) { setCategory(categoryButtons[next].dataset.category); queueCatalog(); }
});
window.addEventListener("resize", () => centerCategory(state.category, false));
requestAnimationFrame(() => centerCategory(state.category, false));
function setCategory(category) {
  state.category = category;
  categoryButtons.forEach(button => {
    const active = button.dataset.category === category;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  centerCategory(category);
}
function syncPromotionVisibility() {
  const wasHidden = ui.promotions.hidden;
  ui.promotions.hidden = !state.promotions.length || hasCatalogFilters();
  if (ui.promotions.hidden) promotionHover = promotionFocus = false;
  if (wasHidden && !ui.promotions.hidden) requestAnimationFrame(measurePromotions);
  schedulePromotion();
}

function renderPromotions(restaurants) {
  const promotions = restaurants.filter(restaurant => images.path(restaurant.banner_path));
  // Keep the current slide and its loaded images when a catalogue refresh returns the same artwork.
  if (promotions.length === state.promotions.length && promotions.every((item, index) => {
    const current = state.promotions[index];
    return item.id === current.id && item.name === current.name && item.banner_path === current.banner_path;
  })) return;
  stopPromotionTimer();
  clearTimeout(promotionSettleTimer);
  promotionPointer = null;
  promotionManualScroll = false;
  promotionDragged = false;
  promotionMoving = false;
  ui.track.classList.remove("is-dragging");
  state.promotions = promotions;
  activePromotion = 0;
  const slide = (index, copy = false) => {
    const restaurant = state.promotions[index];
    const preview = images.preview(restaurant.banner_path);
    const description = images.bannerDescription(restaurant.banner_path);
    return `<article class="promotion" ${copy ? 'data-loop-copy aria-hidden="true" inert' : `id="promotion-${restaurant.id}"`} role="group" aria-roledescription="слайд" aria-label="${index + 1} из ${state.promotions.length}. ${textHTML(restaurant.name)}">
      <a class="promotion__link${preview ? " promotion__link--preview" : ""}" ${preview ? `style="--promotion-preview:url('${preview}')"` : ""} href="#/restaurant/${restaurant.id}" data-route="restaurant/${restaurant.id}" aria-label="Открыть меню: ${textHTML(restaurant.name)}${description ? `. ${textHTML(description)}` : ""}" ${copy ? 'tabindex="-1"' : ""}>
        ${image(restaurant.banner_path, "", "promotion__image", "banner", copy || index !== 0)}
        <span class="promotion__placeholder" aria-hidden="true">${textHTML(restaurant.name)}</span>
      </a>
    </article>`;
  };
  const slides = state.promotions.map((_, index) => slide(index));
  if (promotionOffset()) {
    slides.unshift(slide(slides.length - 1, true));
    slides.push(slide(0, true));
  }
  ui.track.innerHTML = slides.join("");
  ui.dots.innerHTML = state.promotions.map((restaurant, index) => `<button class="promotion-dot" type="button" data-promotion="${index}" aria-label="Баннер ${index + 1}: ${textHTML(restaurant.name)}" aria-controls="promotion-${restaurant.id}" aria-pressed="${index === 0}"><span aria-hidden="true"></span></button>`).join("");
  ui.promotionControls.hidden = promotions.length < 2;
  ui.track.tabIndex = promotions.length > 1 ? 0 : -1;
  ui.track.setAttribute("aria-label", promotions.length > 1 ? "Баннеры ресторанов. Используйте свайп или стрелки" : "Баннер ресторана");
  ui.promotionStatus.textContent = "";
  promotionOffsets = [];
  promotionSlides = [...ui.track.children];
  updatePromotionStatus();
  if (promotionObservedSlide) promotionResizeObserver?.unobserve(promotionObservedSlide);
  promotionObservedSlide = ui.track.firstElementChild;
  if (promotionObservedSlide) promotionResizeObserver?.observe(promotionObservedSlide);
  if (!promotionResizeObserver) requestAnimationFrame(measurePromotions);
  const first = promotionSlides[promotionOffset()]?.querySelector("img");
  if (first) {
    const warmNeighbors = () => {
      if (first.isConnected) prepareNearbyPromotions();
    };
    if (first.decode) first.decode().then(warmNeighbors, warmNeighbors);
    else first.addEventListener("load", warmNeighbors, { once: true });
  }
  syncPromotionVisibility();
}

function preparePromotion(index, priority) {
  const offset = promotionOffset();
  const count = state.promotions.length;
  if (!count) return;
  const normalized = ((index % count) + count) % count;
  images.activate(promotionSlides[normalized + offset]?.querySelector("img"), priority);
  if (offset && normalized === 0) images.activate(promotionSlides[count + 1]?.querySelector("img"), "low");
  if (offset && normalized === count - 1) images.activate(promotionSlides[0]?.querySelector("img"), "low");
}

function prepareNearbyPromotions() {
  preparePromotion(activePromotion, "high");
  if (state.promotions.length < 2) return;
  preparePromotion(activePromotion - 1, "low");
  preparePromotion(activePromotion + 1, "low");
}

function measurePromotions() {
  if (state.route !== "home" || !promotionSlides.length || !ui.track.clientWidth) return;
  promotionOffsets = promotionSlides.map(slide => slide.offsetLeft);
  const left = promotionOffsets[activePromotion + promotionOffset()];
  if (Math.abs(ui.track.scrollLeft - left) > 1) ui.track.scrollTo({ left, behavior: "auto" });
}

function showPromotion(index, smooth = true, manual = true) {
  if (!promotionOffsets.length) return;
  const count = state.promotions.length;
  const target = Math.max(-1, Math.min(index, count));
  activePromotion = ((target % count) + count) % count;
  const animate = smooth && !reducedMotion.matches;
  promotionMoving = animate;
  const position = animate && promotionOffset() ? target + 1 : activePromotion + promotionOffset();
  ui.track.scrollTo({ left: promotionOffsets[position], behavior: animate ? "smooth" : "auto" });
  prepareNearbyPromotions();
  updatePromotionStatus(manual);
  if (manual) {
    stopPromotionTimer();
    promotionManualScroll = true;
    finishPromotionInteraction();
  }
}
function updatePromotionStatus(announce = false) {
  ui.dots.querySelectorAll("button").forEach((dot, index) => {
    const pressed = String(index === activePromotion);
    if (dot.getAttribute("aria-pressed") !== pressed) dot.setAttribute("aria-pressed", pressed);
  });
  promotionSlides.slice(promotionOffset(), promotionOffset() + state.promotions.length).forEach((slide, index) => {
    slide.inert = index !== activePromotion;
    slide.firstElementChild.tabIndex = index === activePromotion ? 0 : -1;
  });
  const restaurant = state.promotions[activePromotion];
  if (announce) ui.promotionStatus.textContent = restaurant ? `Баннер ${activePromotion + 1} из ${state.promotions.length}: ${displayText(restaurant.name)}` : "";
}
function currentRoute() { return location.hash.replace(/^#\/?/, "") || "home"; }
function orderScreenTitle(route) {
  if (/^order\/\d+\/details$/.test(route)) return "Детали заказа";
  if (/^order\/\d+$/.test(route)) return authService.currentUser()?.role === "client" ? "Отслеживание доставки" : "Состояние заказа";
}
function isAuthRoute(route) { return route === "login" || route === "register"; }
function navigationTab(route, checkoutRequested) {
  if (isAuthRoute(route)) return checkoutRequested ? "home" : "profile";
  if (route === "addresses/select") return "home";
  const [section] = route.split("/");
  switch (section) {
    case "home": case "restaurant": case "cart": case "checkout": return "home";
    case "orders": case "order": return "orders";
    case "favorites": return "favorites";
    case "profile": case "addresses": case "support": case "courier":
    case "apply": case "manage": case "admin": return "profile";
    default: return "";
  }
}
function syncNavigationTab(route) {
  const tab = navigationTab(route, history.state?.checkoutRequested === true);
  document.querySelectorAll(".nav-item").forEach(link => {
    const active = link.dataset.route === tab;
    link.classList.toggle("nav-item--active", active);
    if (active) link.setAttribute("aria-current", route === tab ? "page" : "location"); else link.removeAttribute("aria-current");
  });
  window.FoodFlowGlass?.syncNavigation();
}
function saveScroll() { history.replaceState({ ...history.state, foodflow: true, scroll: window.scrollY }, ""); }
function navigate(route) {
  if (route === state.route) return;
  saveScroll();
  const entry = { foodflow: true, internal: true, scroll: route === "home" ? state.homeScroll : 0 };
  if (isAuthRoute(route) && state.checkoutRequested) entry.checkoutRequested = true;
  history.pushState(entry, "", `#/${route}`);
  renderRoute();
}
function back() { if (history.state?.internal) history.back(); else navigate("home"); }
function handleNativeBack() {
  if (ui.dialog.open) { finishConfirmation(false); return true; }
  if (history.state?.internal) { back(); return true; }
  if (state.route && state.route !== "home") { navigate("home"); return true; }
  return false;
}
function screenHeader(title) {
  return `<div class="screen-heading"><button class="icon-button back-button" type="button" data-action="back" aria-label="Назад">${icon("back")}</button><h1>${textHTML(title)}</h1></div>`;
}
window.FoodFlowNavigation = { handleBack: handleNativeBack };
const unsavedCheckoutAttempts = new Map();
function experienceContext() {
  const user = authService.currentUser(), revision = authService.sessionRevision(), signal = routeController?.signal;
  const isCurrent = () => {
    const current = authService.currentUser();
    return !signal?.aborted && revision === authService.sessionRevision() && current?.id === user?.id && current?.role === user?.role;
  };
  const checkoutKey = `foodflow.checkout-attempt:${CART_KEY}:${user?.id}`;
  const checkoutStorage = {
    key: checkoutKey,
    get() {
      const attempt = unsavedCheckoutAttempts.has(checkoutKey) ? unsavedCheckoutAttempts.get(checkoutKey) : readStored(checkoutKey, null);
      return typeof attempt?.id === "string" && ["sending", "unknown", "created"].includes(attempt.status) ? attempt : null;
    },
    set(value) {
      try {
        if (value) localStorage.setItem(checkoutKey, JSON.stringify(value));
        else localStorage.removeItem(checkoutKey);
        unsavedCheckoutAttempts.delete(checkoutKey);
      } catch { unsavedCheckoutAttempts.set(checkoutKey, value); }
    }
  };
  const cartMatches = snapshot => {
    try {
      const stored = localStorage.getItem(CART_KEY);
      return stored === null || JSON.stringify(restoreCart(JSON.parse(stored))) === snapshot;
    } catch { return true; }
  };
  return { state, user, auth: authService, signal, isCurrent, checkoutStorage, cartMatches, back, screenHeader, empty, cartTotals, textHTML, money, saveCart, navigate, renderRoute, toast, confirmAction, ensureDemoCatalog: demoSource, refreshCatalog: queueCatalog };
}
let homeAddressVersion = 0, homeAddressSession = null;
async function updateHomeAddress() {
  const label = document.querySelector("#home-address");
  const user = authService.currentUser();
  const revision = authService.sessionRevision?.();
  const version = ++homeAddressVersion;
  label.textContent = "Указать адрес доставки";
  label.title = "";
  if (!user || user.role !== "client" || !experience?.deliveryAddress) return;
  try {
    const address = await experience.deliveryAddress(revision);
    if (version !== homeAddressVersion || authService.currentUser()?.id !== user.id || authService.sessionRevision?.() !== revision) return;
    label.textContent = address?.full_address || "Указать адрес доставки";
    label.title = address?.full_address || "";
  } catch {
    if (version === homeAddressVersion && authService.currentUser()?.id === user.id && authService.sessionRevision?.() === revision) label.textContent = "Адрес доставки";
  }
}
function syncHomeAddress(route, previousRoute) {
  const user = authService.currentUser();
  const session = `${authService.sessionRevision?.() ?? ""}:${user?.id ?? ""}:${user?.role ?? ""}`;
  if (route !== "home" && !previousRoute.startsWith("addresses") && session === homeAddressSession) return;
  homeAddressSession = session;
  return updateHomeAddress();
}
async function renderRoute() {
  syncFavoritesScope();
  if (state.route === "home") state.homeScroll = window.scrollY;
  const previousRoute = state.route;
  const route = currentRoute();
  const version = ++routeVersion;
  if (route !== previousRoute && ui.dialog.open) finishConfirmation(false);
  experience?.unmount?.();
  routeController?.abort();
  routeController = new AbortController();
  state.route = route;
  state.checkoutRequested = isAuthRoute(route) && history.state?.checkoutRequested === true;
  syncHomeAddress(route, previousRoute);
  const app = document.querySelector(".app");
  app.classList.toggle("app--restaurant", route.startsWith("restaurant/"));
  app.classList.toggle("app--home", route === "home");
  delete ui.screen.dataset.restaurantTheme;
  ui.home.hidden = route !== "home";
  ui.screen.hidden = route === "home";
  clearTimeout(promotionSettleTimer);
  promotionPointer = null;
  promotionManualScroll = false;
  promotionDragged = false;
  promotionMoving = false;
  ui.track.classList.remove("is-dragging");
  if (route === "home") {
    if (!promotionResizeObserver) requestAnimationFrame(measurePromotions);
    requestAnimationFrame(() => { if (state.route === "home") centerCategory(state.category, false); });
  }
  schedulePromotion();
  syncNavigationTab(route);
  updateCartBar();
  if (route !== "home") ui.screen.innerHTML = screenHeader(route.startsWith("restaurant/") ? "Ресторан" : orderScreenTitle(route) || ({ favorites: "Избранное", cart: "Корзина", orders: "Заказы", profile: "Профиль", support: "Поддержка", addresses: "Мои адреса", "addresses/select": "Адрес доставки", login: "Вход", register: "Регистрация" })[route] || "Страница") + loading("Загружаем…");
  const scroll = history.state?.scroll || 0;
  requestAnimationFrame(() => { if (version === routeVersion) { window.scrollTo(0, scroll); if (route !== "home") ui.screen.focus({ preventScroll: true }); } });
  try {
    if (route === "checkout" && authService.currentUser()?.role === "client" && state.cart && state.cartStatus !== "verified") {
      await refreshCart(routeController.signal);
      if (version !== routeVersion) return;
    }
    const adapted = experience ? await experience.renderRoute(route, experienceContext()) : null;
    if (version !== routeVersion) return;
    if (adapted != null) {
      ui.screen.innerHTML = adapted;
      experience?.mounted?.(route, experienceContext());
      if (route === "profile") updateThemeControls();
    } else if (route === "home") {
      document.title = "FoodFlow - доставка еды";
      if (!ui.list.children.length) queueCatalog();
    } else if (route.startsWith("restaurant/")) {
      state.detail = null;
      state.menu = null;
      const data = await getRestaurantMenu(route.slice("restaurant/".length), routeController.signal);
      if (version !== routeVersion) return;
      state.detail = data.restaurant;
      state.menu = data.menu;
      state.menuCategory = "all";
      state.restaurants.set(data.restaurant.id, data.restaurant);
      if (state.cart?.restaurant.id === data.restaurant.id) reconcileCart(data);
      renderRestaurant();
    } else if (route === "favorites") {
      if (!state.favorites.size) renderFavorites();
      else {
        const restaurants = await getRestaurants({}, routeController.signal);
        if (version !== routeVersion) return;
        state.favoritesCatalog = restaurants;
        renderFavorites();
      }
    } else if (route === "cart") {
      renderCart();
      await refreshCart(routeController.signal);
    } else if (route === "orders") {
      ui.screen.innerHTML = screenHeader("Заказы") + empty("Здесь будут ваши заказы", "История, статусы и отслеживание появятся после подключения авторизации и сервиса заказов.", "go-home", "Выбрать ресторан", "orders");
    } else if (route === "profile") {
      const user = authService.currentUser();
      const roleName = { client: "Клиент", courier: "Курьер", admin: "Администратор" };
      const account = user ? `<div class="info-note"><strong>${textHTML(user.full_name)}</strong><p>${textHTML(roleName[user.role])} · серверная сессия</p><p>${textHTML(user.email || user.phone || "")}</p></div><button class="primary-button" type="button" data-action="auth-logout">Выйти из сессии</button>` : empty("Вы просматриваете каталог как гость", serverAuth ? "Войдите в аккаунт или зарегистрируйтесь." : "Вход и регистрация станут доступны после подключения серверной авторизации.", "open-login", "Перейти к входу", "user");
      const storageNotice = serverFavoritesScope !== null ? "Корзина сохраняется в этом браузере; избранное загружается для вашего аккаунта." : "Корзина и избранное сохраняются только в этом браузере. Синхронизация между устройствами пока недоступна.";
      ui.screen.innerHTML = screenHeader("Профиль") + account + `<div class="info-note appearance-setting"><label for="theme-preference">Тема оформления</label><select class="appearance-control" id="theme-preference"><option value="system">Системная</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></div><div class="info-note">${textHTML(storageNotice)}</div>`;
      updateThemeControls();
    } else if (route === "login" || route === "register") {
      renderAuth(route);
    } else {
      ui.screen.innerHTML = screenHeader("Страница не найдена") + empty("Такой страницы нет", "Вернитесь к выбору ресторанов.", "go-home", "На главную");
    }
  } catch (error) {
    if (version === routeVersion && error.name !== "AbortError") ui.screen.innerHTML = screenHeader("Не удалось открыть раздел") + errorState(error);
  }
  if (version === routeVersion && route !== "home" && !route.startsWith("restaurant/")) document.title = `${orderScreenTitle(route) || (/^support\/\d+$/.test(route) ? "Обращение" : ({ favorites: "Избранное", cart: "Корзина", checkout: "Оформление заказа", orders: "Заказы", profile: "Профиль", support: "Поддержка", addresses: "Мои адреса", "addresses/select": "Адрес доставки", login: "Вход", register: "Регистрация" })[route] || "FoodFlow")} - FoodFlow`;
  if (version === routeVersion && route !== "home" && scroll) requestAnimationFrame(() => { if (version === routeVersion) window.scrollTo(0, scroll); });
  if (version === routeVersion) window.FoodFlowGlass?.enter(route === "home" ? ui.home : ui.screen, route === "cart");
}
function renderAuth(route) {
  const registration = route === "register";
  if (registration && experience?.registrationAvailable === false) {
    ui.screen.innerHTML = screenHeader("Регистрация") + empty("Регистрация недоступна", experience.registrationNotice, "open-login", "Ко входу", "user");
    return;
  }
  const field = (name, label, type, autocomplete) => `<div class="auth-field"><label for="auth-${name}">${label}</label><input id="auth-${name}" name="${name}" type="${type}" autocomplete="${autocomplete}" aria-describedby="auth-${name}-error"><p id="auth-${name}-error" class="auth-error"></p></div>`;
  const notice = !registration && experience?.loginNotice ? experience.loginNotice : serverAuth ? "Данные отправляются на сервер FoodFlow." : "Серверный вход и регистрация ещё не подключены. Поля можно проверить, но данные не отправляются и аккаунт не создаётся.";
  ui.screen.innerHTML = screenHeader(registration ? "Регистрация" : "Вход") + `<div class="auth-panel"><p class="info-note">${textHTML(notice)}</p>
    <form id="auth-form" novalidate>${registration ? field("name", "Имя", "text", "name") : ""}${field("contact", "Почта или телефон с кодом страны", "text", "username")}${field("password", "Пароль", "password", registration ? "new-password" : "current-password")}${registration ? field("confirmation", "Повторите пароль", "password", "new-password") : ""}
    <button type="button" class="text-button auth-password-toggle" data-action="toggle-password" aria-pressed="false">Показать пароль</button>
    <button type="submit" class="primary-button auth-submit">${!registration && experience?.loginLabel ? textHTML(experience.loginLabel) : serverAuth ? registration ? "Зарегистрироваться" : "Войти" : "Проверить поля"}</button><p id="auth-status" class="section-note" role="status" aria-live="polite"></p></form>
    ${experience?.registrationAvailable === false ? "" : `<button type="button" class="text-button auth-switch" data-route="${registration ? "login" : "register"}">${registration ? "Уже есть аккаунт? Вход" : "Нет аккаунта? Регистрация"}</button>`}</div>`;
  if (!registration && sessionNotice) ui.screen.querySelector("#auth-status").textContent = sessionNotice;
}
function renderRestaurant() {
  const restaurant = state.detail;
  document.title = `${displayText(restaurant.name)} - FoodFlow`;
  const categories = [...state.menu.categories].sort((a, b) => a.sort_order - b.sort_order);
  ui.screen.dataset.restaurantTheme = restaurantTheme(restaurant);
  const closed = restaurant.accepts_orders === false;
  const deliveryTime = restaurant.delivery_min_minutes === restaurant.delivery_max_minutes
    ? restaurant.delivery_min_minutes : `${restaurant.delivery_min_minutes}–${restaurant.delivery_max_minutes}`;
  ui.screen.innerHTML = `<div class="restaurant-overview">
    <div class="restaurant-hero">${restaurantPhoto(restaurant, "restaurant-hero__media")}<div class="restaurant-hero__toolbar"><button class="icon-button back-button" type="button" data-action="back" aria-label="Назад">${icon("back")}</button>${favoriteButton(restaurant, "hero-favorite")}</div></div>
    <div class="restaurant-intro">
      <h1>${textHTML(restaurant.name)}</h1>
      <div class="restaurant-intro__details">${restaurant.cuisine_names.length ? `<p class="restaurant-intro__cuisine">${restaurant.cuisine_names.map(textHTML).join(" · ")}</p>` : ""}${typeof restaurant.accepts_orders === "boolean" ? `<p class="restaurant-status${closed ? " restaurant-status--closed" : ""}">${closed ? "Ресторан сейчас не принимает заказы." : "Принимает заказы"}</p>` : ""}</div>
      <dl class="restaurant-facts">
        <div><dt>Рейтинг</dt><dd class="rating">${icon("star")}${restaurant.rating.toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</dd></div>
        <div><dt>В пути</dt><dd><svg class="icon fact-icon" aria-hidden="true"><use href="#icon-clock"/></svg>${deliveryTime} мин</dd></div>
        <div><dt>Доставка</dt><dd><svg class="icon fact-icon" aria-hidden="true"><use href="#icon-truck"/></svg>${restaurant.delivery_fee === 0 ? "Бесплатно" : money(restaurant.delivery_fee)}</dd></div>
      </dl>
      ${restaurant.delivery_fee > 0 ? `<p class="restaurant-intro__threshold">Бесплатная доставка от ${money(restaurant.free_delivery_threshold)}</p>` : ""}
      ${restaurant.description ? `<p class="restaurant-intro__description">${textHTML(restaurant.description)}</p>` : ""}
    </div></div>
    <section class="restaurant-menu" aria-labelledby="menu-title">
      <div class="menu-heading"><h2 id="menu-title">Меню</h2><span id="menu-count" role="status" aria-live="polite"></span></div>
      ${state.menu.items.length ? `<div class="menu-rail"><div class="menu-categories categories" role="group" aria-label="Категории блюд"><button type="button" class="category" data-menu-category="all" aria-controls="menu-items">Все блюда</button>${state.menu.items.some(item => item.is_popular) ? '<button type="button" class="category" data-menu-category="popular" aria-controls="menu-items">Популярное</button>' : ""}${categories.map(category => `<button type="button" class="category" data-menu-category="${category.id}" aria-controls="menu-items">${textHTML(category.name)}</button>`).join("")}</div></div>` : ""}
      <div id="menu-items" class="menu-items"></div>
    </section>`;
  renderMenu();
}
function quantityControl(item, locationName) {
  const quantity = state.cart?.restaurant.id === state.detail?.id || locationName === "cart" ? state.cart?.items.find(row => row.id === item.id)?.quantity || 0 : 0;
  const available = item.is_available && (locationName === "cart" ? state.cart.restaurant.accepts_orders !== false : state.detail.accepts_orders !== false);
  if (!quantity && locationName !== "cart") return `<button class="add-button" type="button" data-add="${item.id}" ${!available || state.busy ? "disabled" : ""} aria-label="${available ? "Добавить" : "Недоступно"}: ${textHTML(item.name)}">${icon("plus")}</button>`;
  return `<div class="quantity-control" aria-label="Количество: ${textHTML(item.name)}"><button type="button" data-decrease="${item.id}" aria-label="Уменьшить: ${textHTML(item.name)}" ${state.busy ? "disabled" : ""}>−</button><span>${quantity}</span><button type="button" data-increase="${item.id}" aria-label="Увеличить: ${textHTML(item.name)}" ${!available || state.busy || quantity >= 99 ? "disabled" : ""}>+</button></div>`;
}
function renderMenu() {
  if (!state.menu || !state.detail || !state.route.startsWith("restaurant/")) return;
  const items = state.menu.items.filter(item => state.menuCategory === "all" || state.menuCategory === "popular" && item.is_popular || String(item.category_id) === state.menuCategory);
  ui.screen.querySelector("#menu-count").textContent = `Позиций: ${items.length}`;
  ui.screen.querySelectorAll("[data-menu-category]").forEach(button => {
    const active = button.dataset.menuCategory === state.menuCategory;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const dishList = (rows, grouped = false) => `<ul class="dish-list">${rows.map(item => {
    const heading = grouped ? "h4" : "h3";
    return `<li class="dish ${item.is_available ? "" : "dish--unavailable"}">${image(item.image_path, item.name, "dish__image", "dish")}<div class="dish__body"><${heading}>${textHTML(item.name)}</${heading}>${item.description ? `<p>${textHTML(item.description)}</p>` : ""}${!item.is_available ? '<span class="unavailable-label">Сейчас недоступно</span>' : ""}<div class="dish__bottom"><strong>${money(item.price)}</strong>${quantityControl(item, "menu")}</div></div></li>`;
  }).join("")}</ul>`;
  const groups = state.menuCategory === "all" ? [...state.menu.categories].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id).map(category => {
    const rows = items.filter(item => item.category_id === category.id);
    return rows.length ? `<section class="menu-section"><h3 class="menu-section__title">${textHTML(category.name)}</h3>${dishList(rows, true)}</section>` : "";
  }).join("") : "";
  ui.screen.querySelector("#menu-items").innerHTML = items.length ? (state.menuCategory === "all" ? groups : dishList(items)) : state.menu.items.length ? empty("В этой категории пока нет блюд", "Выберите другую категорию меню.") : empty("Меню пока не опубликовано", "Когда ресторан добавит блюда, они появятся здесь.", "back", "К списку ресторанов", "orders");
}
function renderFavorites() {
  if (serverFavoritesScope !== null && serverFavoritesStatus !== "ready") {
    ui.screen.innerHTML = screenHeader("Избранное") + (serverFavoritesStatus === "loading" ? loading("Загружаем избранное…") : `<div class="info-note">Не удалось загрузить избранное с сервера. <button class="text-button" type="button" data-action="retry-favorites">Повторить</button></div>`);
    return;
  }
  const restaurants = state.favoritesCatalog.filter(restaurant => state.favorites.has(restaurant.id));
  ui.screen.innerHTML = screenHeader("Избранное") + `<p class="section-note">${serverFavoritesScope !== null ? "Избранное вашего аккаунта." : "Сохраняется только на этом устройстве."}</p>` + (restaurants.length ? `<ul class="restaurant-list">${restaurantCards(restaurants)}</ul>` : empty("Пока нет избранных ресторанов", "Нажмите на сердечко рядом с рестораном, чтобы сохранить его здесь.", "go-home", "Выбрать ресторан", "heart"));
  if (state.favorites.size > restaurants.length) ui.screen.insertAdjacentHTML("beforeend", '<p class="section-note">Некоторые сохранённые рестораны сейчас недоступны в каталоге.</p>');
}
async function toggleFavorite(id) {
  const restaurant = state.restaurants.get(id);
  if (!restaurant) return;
  if (serverFavoritesScope !== null) {
    if (serverFavoritesStatus !== "ready" || pendingFavorites.has(id)) return;
    const version = serverFavoritesVersion, wasActive = state.favorites.has(id);
    pendingFavorites.add(id); updateFavoriteButtons();
    try {
      await (wasActive ? apiServices.favorites.remove(id) : apiServices.favorites.add(id));
      if (version !== serverFavoritesVersion) return;
      if (wasActive) state.favorites.delete(id); else state.favorites.add(id);
    } catch (error) {
      if (version === serverFavoritesVersion) toast("Не удалось изменить избранное. Повторите попытку.");
    } finally {
      if (version === serverFavoritesVersion) {
        pendingFavorites.delete(id); updateFavoriteButtons();
        if (state.route === "favorites") renderFavorites();
      }
    }
    return;
  }
  if (state.favorites.has(id)) state.favorites.delete(id); else state.favorites.add(id);
  persist(favoritesStorageKey, [...state.favorites]);
  document.querySelectorAll(`[data-favorite="${id}"]`).forEach(button => {
    const active = state.favorites.has(id);
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", `${active ? "Убрать из избранного" : "Добавить в избранное"}: ${displayText(restaurant.name)}`);
  });
  if (state.route === "favorites") renderFavorites();
}

function confirmAction(message, label, title = "Подтверждение") {
  if (pendingConfirmation) return Promise.resolve(false);
  if (typeof ui.dialog.showModal !== "function") return Promise.resolve(window.confirm(displayText(message)));
  document.querySelector("#confirmation-title").textContent = displayText(title);
  document.querySelector("#confirmation-message").textContent = displayText(message);
  document.querySelector("#confirmation-accept").textContent = displayText(label);
  ui.dialog.showModal();
  document.body.classList.add("has-modal");
  document.querySelector("#confirmation-cancel").focus();
  return new Promise(resolve => { pendingConfirmation = resolve; });
}
async function finishConfirmation(result) {
  if (!ui.dialog.open || ui.dialog.classList.contains("is-closing")) return;
  if (!reducedMotion.matches) {
    ui.dialog.classList.add("is-closing");
    // Keep native focus trapping until the sheet has finished exiting.
    await Promise.all(ui.dialog.getAnimations().map(animation => animation.finished.catch(() => {})));
  }
  const resolve = pendingConfirmation;
  pendingConfirmation = null;
  ui.dialog.close();
  ui.dialog.classList.remove("is-closing");
  document.body.classList.remove("has-modal");
  resolve?.(result);
}
let cartRefreshVersion = 0;
function reconcileCart({ restaurant, menu }) {
  if (state.cart?.restaurant.id !== restaurant.id) return;
  let changed = false;
  state.cart.restaurant = restaurant;
  state.cart.items = state.cart.items.map(old => {
    const fresh = menu.items.find(item => item.id === old.id);
    const updated = fresh ? { ...fresh, quantity: old.quantity } : { ...old, is_available: false };
    if (old.price !== updated.price || old.is_available !== updated.is_available) changed = true;
    return updated;
  });
  state.cartStatus = "verified";
  state.cartError = "";
  if (state.cart.items.length) saveCart();
  if (changed) toast("Корзина обновлена: проверьте актуальные цены и доступность блюд.");
}
async function refreshCart(signal) {
  if (!state.cart) return;
  const id = state.cart.restaurant.id;
  const version = ++cartRefreshVersion;
  state.cartStatus = "loading";
  state.cartError = "";
  if (state.route === "cart") renderCart();
  try {
    const data = await getRestaurantMenu(id, signal);
    if (signal?.aborted || version !== cartRefreshVersion || state.cart?.restaurant.id !== id) return;
    reconcileCart(data);
  } catch (error) {
    if (error.name === "AbortError" || version !== cartRefreshVersion) return;
    if (state.cart?.restaurant.id !== id) return;
    state.cartStatus = "error";
    state.cartError = error.message;
    if (error.status === 404) {
      state.cart.restaurant.accepts_orders = false;
      state.cart.items.forEach(item => { item.is_available = false; });
      saveCart();
    }
  }
  if (state.route === "cart") renderCart();
}
async function addItem(id) {
  if (state.busy) return;
  const restaurantId = state.route === "cart" ? state.cart?.restaurant.id : state.detail?.id;
  if (!restaurantId) return;
  state.busy = true;
  let version = ++cartRefreshVersion;
  updateQuantityViews();
  try {
    let data = await getRestaurantMenu(restaurantId);
    if (version !== cartRefreshVersion) { toast("Меню обновилось. Повторите добавление блюда."); return; }
    let item = data.menu.items.find(row => row.id === id);
    if (!item?.is_available || data.restaurant.accepts_orders === false) {
      reconcileCart(data);
      if (state.detail?.id === restaurantId) { state.detail = data.restaurant; state.menu = data.menu; }
      toast("Блюдо сейчас недоступно. Меню обновлено.");
      return;
    }
    if (state.cart && state.cart.restaurant.id !== restaurantId) {
      const confirmed = await confirmAction(`В корзине блюда из «${state.cart.restaurant.name}». Очистить её и добавить блюдо из «${data.restaurant.name}»?`, "Начать новую корзину");
      if (!confirmed) return;
      if (version !== cartRefreshVersion) { toast("Корзина изменилась. Проверьте её и повторите добавление."); return; }
      version = ++cartRefreshVersion;
      data = await getRestaurantMenu(restaurantId);
      if (version !== cartRefreshVersion) { toast("Меню обновилось. Повторите добавление блюда."); return; }
      item = data.menu.items.find(row => row.id === id);
      if (!item?.is_available || data.restaurant.accepts_orders === false) { toast("Блюдо сейчас недоступно. Старая корзина сохранена."); return; }
      state.cart = null;
    }
    if (!state.cart) state.cart = { restaurant: data.restaurant, items: [] };
    reconcileCart(data);
    const row = state.cart.items.find(entry => entry.id === id);
    if (row && row.quantity >= 99) { toast("В одной позиции может быть не больше 99 блюд."); return; }
    if (row) row.quantity += 1; else state.cart.items.push({ ...item, quantity: 1 });
    state.cartStatus = "verified";
    saveCart();
    if (state.detail?.id === restaurantId) { state.detail = data.restaurant; state.menu = data.menu; }
  } catch (error) {
    if (state.cart && state.cartStatus === "loading" && version === cartRefreshVersion) {
      state.cartStatus = "error";
      state.cartError = error.message;
    }
    toast(error.message);
  } finally {
    state.busy = false;
    updateQuantityViews();
  }
}
function decreaseItem(id, remove = false) {
  if (!state.cart || state.busy) return;
  state.cart.items = state.cart.items.filter(item => {
    if (item.id !== id) return true;
    if (!remove) item.quantity -= 1;
    return !remove && item.quantity > 0;
  });
  saveCart();
  updateQuantityViews();
}
let quantityFocus = null;
function updateQuantityViews() {
  const active = document.activeElement;
  const attributes = ["data-add", "data-increase", "data-decrease", "data-remove"];
  const attribute = attributes.find(name => active?.hasAttribute(name));
  if (attribute && ui.screen.contains(active)) quantityFocus = { route: state.route, attribute, id: active.getAttribute(attribute) };
  if (state.route === "cart") renderCart(); else renderMenu();
  if (state.busy || !quantityFocus) return;
  if (quantityFocus.route === state.route && (active === document.body || ui.screen.contains(active) || attribute)) {
    const { attribute: previous, id } = quantityFocus;
    const next = ui.screen.querySelector(`[${previous}="${id}"]:not(:disabled)`) || ui.screen.querySelector(`[data-increase="${id}"]:not(:disabled), [data-add="${id}"]:not(:disabled)`) || ui.screen.querySelector("[data-action='back']");
    next?.focus({ preventScroll: true });
  }
  quantityFocus = null;
}
function updateCartBar() {
  const visible = Boolean(state.cart?.items.length) && !["cart", "checkout", "login", "register"].includes(state.route);
  ui.cart.hidden = !visible;
  document.body.classList.toggle("has-cart-bar", visible);
  if (state.cart) {
    const totals = cartTotals(state.cart);
    const count = document.querySelector("#cart-count");
    if (count.textContent !== String(totals.count)) {
      const increased = totals.count > Number(count.textContent || 0);
      count.textContent = totals.count;
      count.classList.remove("is-updated");
      if (!reducedMotion.matches) requestAnimationFrame(() => count.classList.add("is-updated"));
      if (increased && visible && !reducedMotion.matches) {
        ui.cart.classList.remove("is-added");
        requestAnimationFrame(() => ui.cart.classList.add("is-added"));
      }
    }
    document.querySelector("#cart-amount").textContent = money(totals.subtotal);
    ui.cart.classList.toggle("cart-bar--long-amount", money(totals.subtotal).length > 10);
    ui.cart.setAttribute("aria-label", `Открыть корзину: ${totals.count} шт., товары ${money(totals.subtotal)}`);
  }
}
function renderCart() {
  updateCartBar();
  if (!state.cart) {
    ui.screen.innerHTML = screenHeader("Корзина") + `<div class="cart-empty">${empty("В корзине пока пусто", "Добавьте блюда из меню ресторана.", "go-home", "Выбрать ресторан", "bag")}</div>`;
    return;
  }
  const { restaurant, items } = state.cart;
  const totals = cartTotals(state.cart);
  const unavailable = items.some(item => !item.is_available) || restaurant.accepts_orders === false;
  const validation = state.cartStatus === "loading" ? loading("Проверяем цены и доступность…") : state.cartError
    ? `<p>${textHTML(state.cartError)} Цены и доступность пока не подтверждены.</p><button class="text-button" type="button" data-action="refresh-cart">Повторить проверку</button>`
    : state.cartStatus !== "verified" ? '<p>Сохранённая корзина. Цены и доступность требуют проверки.</p>' : "";
  ui.screen.innerHTML = screenHeader("Корзина") + `<div class="order-layout cart-layout">
    <section class="cart-basket" aria-label="Блюда в корзине">
      <div class="cart-restaurant"><a href="#/restaurant/${restaurant.id}" data-route="restaurant/${restaurant.id}">${icon("dish")}<span>${textHTML(restaurant.name)}</span>${icon("chevron")}</a><button class="text-button" type="button" data-action="clear-cart" ${state.busy ? "disabled" : ""}>Очистить</button></div>
      <div id="cart-validation" role="status"${validation ? "" : " hidden"}>${validation}</div>
      <ul class="cart-items">${items.map(item => `<li class="cart-item cart-product">${image(item.image_path, item.name, "cart-product__image", "cart")}<div class="cart-product__body"><div class="cart-item__title"><h2>${textHTML(item.name)}</h2><button class="icon-button" type="button" data-remove="${item.id}" aria-label="Удалить: ${textHTML(item.name)}" ${state.busy ? "disabled" : ""}>${icon("trash")}</button></div><p>${money(item.price)} за шт.${item.is_available ? "" : ' · <span class="unavailable-label">Недоступно</span>'}</p><div class="cart-item__bottom"><strong>${money(cents(item.price) * item.quantity / 100)}</strong>${quantityControl(item, "cart")}</div></div></li>`).join("")}</ul>
    </section>
    <section class="cart-summary order-summary" aria-labelledby="cart-summary-title">
      <h2 id="cart-summary-title">Стоимость заказа</h2>
      <div><span>Товары · ${totals.count} шт.</span><span id="cart-subtotal">${money(totals.subtotal)}</span></div>
      <div><span>Доставка, предварительно</span><span id="cart-delivery">${totals.delivery ? money(totals.delivery) : "Бесплатно"}</span></div>
      ${totals.delivery ? `<p>Бесплатная доставка от ${money(restaurant.free_delivery_threshold)}</p>` : ""}
      <div class="cart-summary__total"><strong>Итого, предварительно</strong><strong id="cart-total">${money(totals.total)}</strong></div>
      <footer class="order-summary__actions">
        ${unavailable ? `<p class="order-feedback">${restaurant.accepts_orders === false ? "Ресторан сейчас не принимает заказы." : "Удалите недоступные блюда, чтобы продолжить."}</p>` : ""}
        <button class="primary-button checkout-button" type="button" data-action="${experience ? "experience-checkout" : "open-login"}" ${unavailable || state.busy || state.cartStatus !== "verified" ? "disabled" : ""}>${textHTML(experience?.checkoutLabel(authService.currentUser()) || "Продолжить к входу")}</button>
        <p class="order-summary__note">${textHTML(experience?.checkoutNote || "Для оформления понадобится вход. Авторизация и отправка заказа пока не подключены; корзина сохранится.")}</p>
      </footer>
    </section>
  </div>`;
}

document.addEventListener("submit", async event => {
  if (event.target.id !== "auth-form") return;
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  const fields = Object.fromEntries(new FormData(form));
  const errors = state.route === "register" ? window.FoodFlowAuthValidation.validateRegistration(fields) : window.FoodFlowAuthValidation.validateLogin(fields);
  for (const input of form.querySelectorAll("input")) {
    const message = errors[input.name] || "";
    input.setAttribute("aria-invalid", String(Boolean(message)));
    form.querySelector(`#auth-${input.name}-error`).textContent = message;
  }
  const first = form.querySelector('[aria-invalid="true"]');
  document.querySelector("#auth-status").textContent = first ? "Проверьте отмеченные поля." : "Поля проверены локально. Вход и регистрация пока недоступны, данные не отправлены.";
  first?.focus();
  if (!first && authService.available && (state.route === "login" || state.route === "register" && serverAuth)) {
    const signal = routeController.signal;
    const formRoute = state.route;
    submit.disabled = true;
    form.querySelector("#auth-status").textContent = formRoute === "register" ? "Создаём аккаунт…" : "Входим…";
    try {
      if (formRoute === "register") {
        await authService.register(fields, signal);
        form.elements.password.value = "";
        form.elements.confirmation.value = "";
        if (!signal.aborted && form.isConnected) form.querySelector("#auth-status").textContent = "Регистрация завершена. Войдите в аккаунт.";
        return;
      }
      const user = await authService.login(fields, signal);
      form.elements.password.value = "";
      if (signal.aborted || !form.isConnected) return;
      sessionNotice = "";
      const target = experience ? experience.afterLogin(user, state) : "profile";
      state.checkoutRequested = false;
      if (history.state?.checkoutRequested) history.replaceState({ ...history.state, checkoutRequested: false }, "");
      navigate(target);
    } catch (error) {
      if (!signal.aborted && form.isConnected) form.querySelector("#auth-status").textContent = error.message;
      form.elements.password.value = "";
      if (form.elements.confirmation) form.elements.confirmation.value = "";
    } finally { submit.disabled = false; }
  }
});
ui.search.addEventListener("input", () => { state.search = ui.search.value; queueCatalog(280); });
document.addEventListener("input", event => experience?.handleInput?.(event.target, experienceContext()));
function clearSearch() {
  state.search = "";
  ui.search.value = "";
  ui.search.focus();
  queueCatalog();
}
ui.search.addEventListener("keydown", event => {
  if (event.isComposing) return;
  if (event.key === "Escape" && state.search) { event.preventDefault(); clearSearch(); }
  if (event.key === "Enter") {
    event.preventDefault();
    queueCatalog();
    if (window.matchMedia("(pointer: coarse)").matches) ui.search.blur();
  }
});
ui.clear.addEventListener("click", clearSearch);
document.addEventListener("error", event => {
  const target = event.target;
  if (!(target instanceof HTMLImageElement) || images.retryOriginal(target)) return;
  if (target.matches(".promotion__image")) {
    target.parentElement.classList.remove("promotion__link--preview");
    target.parentElement.style.removeProperty("--promotion-preview");
    target.remove();
    return;
  }
  if (!target.matches(".restaurant-photo, .dish__image, .cart-product__image")) return;
  const placeholder = document.createElement("div");
    const product = target.matches(".dish__image, .cart-product__image");
    placeholder.className = `${target.className} image-placeholder image-placeholder--failed`;
    if (product) placeholder.setAttribute("aria-hidden", "true");
    else {
      placeholder.setAttribute("role", "img");
      placeholder.setAttribute("aria-label", "Фотография пока недоступна");
    }
    placeholder.innerHTML = icon(product ? "dish" : "orders");
  target.replaceWith(placeholder);
}, true);
ui.showAll.addEventListener("click", resetFilters);
document.addEventListener("click", async event => {
  const target = event.target.closest("button, a");
  if (!target || target.disabled || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if (target.getAttribute("aria-disabled") === "true") { event.preventDefault(); return; }
  if (target.dataset.route) { event.preventDefault(); navigate(target.dataset.route); }
  else if (target.dataset.favorite) await toggleFavorite(Number(target.dataset.favorite));
  else if (target.dataset.category) { setCategory(target.dataset.category); queueCatalog(); }
  else if (target.dataset.menuCategory && target.dataset.menuCategory !== state.menuCategory) {
    const menu = target.closest(".restaurant-menu");
    state.menuCategory = target.dataset.menuCategory;
    if (menu.getBoundingClientRect().top < 0) menu.scrollIntoView({ block: "start" });
    renderMenu();
  }
  else if (target.dataset.promotion !== undefined) showPromotion(Number(target.dataset.promotion));
  else if (target.dataset.add || target.dataset.increase) await addItem(Number(target.dataset.add || target.dataset.increase));
  else if (target.dataset.decrease || target.dataset.remove) decreaseItem(Number(target.dataset.decrease || target.dataset.remove), Boolean(target.dataset.remove));
  else if (target.dataset.action === "back") back();
  else if (target.dataset.action === "go-home") navigate("home");
  else if (target.dataset.action === "open-login") {
    state.checkoutRequested = state.route === "checkout" || state.route === "addresses/select";
    navigate("login");
  }
  else if (target.dataset.action === "open-cart") navigate("cart");
  else if (target.dataset.action === "auth-logout") { authService.logout(); state.checkoutRequested = false; renderRoute(); }
  else if (experience && await experience.handleAction(target, experienceContext())) { /* Adapter handled this action. */ }
  else if (target.dataset.action === "toggle-password") {
    const visible = target.getAttribute("aria-pressed") !== "true";
    ui.screen.querySelectorAll('#auth-password, #auth-confirmation').forEach(input => { input.type = visible ? "text" : "password"; });
    target.setAttribute("aria-pressed", String(visible));
    target.textContent = visible ? "Скрыть пароль" : "Показать пароль";
  }
  else if (target.dataset.action === "reset-filters") resetFilters();
  else if (target.dataset.action === "retry-catalog") queueCatalog();
  else if (target.dataset.action === "retry-route") renderRoute();
  else if (target.dataset.action === "retry-favorites" && serverFavoritesScope !== null) { loadServerFavorites(serverFavoritesScope, serverFavoritesVersion); renderFavorites(); }
  else if (target.dataset.action === "refresh-cart") await refreshCart(routeController.signal);
  else if (target.dataset.action === "clear-cart") {
    const version = cartRefreshVersion;
    if (await confirmAction("Удалить все блюда из корзины?", "Очистить корзину")) {
      if (version !== cartRefreshVersion) { toast("Корзина изменилась. Проверьте её перед очисткой."); return; }
      cartRefreshVersion++;
      state.cart = null; saveCart(); renderCart();
    }
  }
});
document.querySelector("#confirmation-cancel").addEventListener("click", () => finishConfirmation(false));
document.querySelector("#confirmation-dismiss").addEventListener("click", () => finishConfirmation(false));
document.querySelector("#confirmation-accept").addEventListener("click", () => finishConfirmation(true));
document.querySelector("#cart-count").addEventListener("animationend", event => event.currentTarget.classList.remove("is-updated"));
ui.dialog.addEventListener("cancel", event => { event.preventDefault(); finishConfirmation(false); });
ui.cart.addEventListener("animationend", event => {
  if (event.target === ui.cart) ui.cart.classList.remove("is-added");
});
ui.dialog.addEventListener("close", () => {
  document.body.classList.remove("has-modal");
  if (pendingConfirmation) { pendingConfirmation(false); pendingConfirmation = null; }
});
// Dismiss only from the dedicated handle; scrolling the sheet remains native.
const sheetHandle = document.querySelector("#confirmation-dismiss");
let sheetPointer = null;
sheetHandle.addEventListener("pointerdown", event => {
  if (!event.isPrimary || event.button !== 0) return;
  sheetPointer = { id: event.pointerId, y: event.clientY };
  sheetHandle.setPointerCapture(event.pointerId);
});
sheetHandle.addEventListener("pointerup", event => {
  if (sheetPointer?.id === event.pointerId && event.clientY - sheetPointer.y > 45) finishConfirmation(false);
  sheetPointer = null;
});
sheetHandle.addEventListener("pointercancel", () => { sheetPointer = null; });
ui.track.addEventListener("scroll", () => {
  // Native scroll snapping also fires on resize, when offsets can still be stale.
  if (ui.home.hidden || (!promotionManualScroll && !promotionMoving)) return;
  stopPromotionTimer();
  finishPromotionInteraction();
  if (promotionFrame) return;
  promotionFrame = requestAnimationFrame(() => {
    promotionFrame = 0;
    if (ui.home.hidden) return;
    if (!promotionOffsets.length) return;
    if (promotionMoving) return;
    activePromotion = promotionIndex(nearestPromotion());
    preparePromotion(activePromotion, "high");
    updatePromotionStatus(promotionManualScroll);
  });
}, { passive: true });
ui.track.addEventListener("keydown", event => {
  const destinations = { ArrowLeft: activePromotion - 1, ArrowRight: activePromotion + 1, Home: 0, End: state.promotions.length - 1 };
  if (state.promotions.length > 1 && event.key in destinations) {
    event.preventDefault();
    ui.track.focus({ preventScroll: true });
    showPromotion(destinations[event.key]);
  }
});
document.querySelector("#promotion-previous").addEventListener("click", () => showPromotion(activePromotion - 1));
document.querySelector("#promotion-next").addEventListener("click", () => showPromotion(activePromotion + 1));
function updatePromotionToggle() {
  ui.promotionToggle.hidden = reducedMotion.matches;
  ui.promotionToggle.setAttribute("aria-label", promotionPaused ? "Запустить автопрокрутку" : "Остановить автопрокрутку");
  ui.promotionToggle.querySelector("use").setAttribute("href", promotionPaused ? "#icon-play" : "#icon-pause");
}
ui.promotionToggle.addEventListener("click", () => {
  promotionPaused = !promotionPaused;
  updatePromotionToggle();
  schedulePromotion();
});
updatePromotionToggle();
ui.track.addEventListener("pointerdown", event => {
  if (!event.isPrimary || event.button !== 0) return;
  stopPromotionTimer();
  clearTimeout(promotionSettleTimer);
  promotionPointer = { id: event.pointerId, x: event.clientX, y: event.clientY, left: ui.track.scrollLeft, type: event.pointerType };
  promotionManualScroll = true;
  promotionDragged = false;
  promotionMoving = false;
});
ui.track.addEventListener("pointermove", event => {
  if (!promotionPointer || promotionPointer.id !== event.pointerId) return;
  const dx = event.clientX - promotionPointer.x;
  if (promotionPointer.type !== "mouse") {
    if (Math.abs(dx) > 8) promotionDragged = true;
    return;
  }
  if (!promotionDragged && (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(event.clientY - promotionPointer.y))) return;
  if (!promotionDragged) {
    promotionDragged = true;
    ui.track.classList.add("is-dragging");
    ui.track.setPointerCapture(event.pointerId);
  }
  event.preventDefault();
  ui.track.scrollLeft = promotionPointer.left - dx;
});
function releasePromotion(event) {
  if (!promotionPointer || promotionPointer.id !== event.pointerId) return;
  const dragged = promotionDragged;
  const start = promotionPointer;
  promotionPointer = null;
  ui.track.classList.remove("is-dragging");
  if (ui.track.hasPointerCapture(event.pointerId)) ui.track.releasePointerCapture(event.pointerId);
  if (dragged && start.type === "mouse" && event.type !== "pointercancel") {
    const distance = start.x - event.clientX;
    const initial = nearestPromotion(start.left);
    showPromotion(initial - promotionOffset() + (Math.abs(distance) > 35 ? Math.sign(distance) : 0), true, false);
  }
  finishPromotionInteraction();
}
window.addEventListener("pointerup", releasePromotion);
window.addEventListener("pointercancel", releasePromotion);
ui.track.addEventListener("lostpointercapture", event => { if (promotionPointer?.id === event.pointerId) releasePromotion(event); });
ui.track.addEventListener("click", event => {
  if (!promotionDragged) return;
  event.preventDefault();
  event.stopPropagation();
  promotionDragged = false;
}, true);
ui.track.addEventListener("wheel", () => {
  stopPromotionTimer();
  promotionManualScroll = true;
  finishPromotionInteraction();
}, { passive: true });
ui.promotions.addEventListener("pointerenter", event => {
  if (event.pointerType !== "mouse") return;
  promotionHover = true;
  stopPromotionTimer();
});
ui.promotions.addEventListener("pointerleave", event => {
  if (event.pointerType !== "mouse") return;
  promotionHover = false;
  schedulePromotion();
});
ui.promotions.addEventListener("pointerdown", () => { promotionFocus = false; });
ui.promotions.addEventListener("focusin", event => {
  promotionFocus = event.target.matches(":focus-visible");
  if (promotionFocus) stopPromotionTimer();
});
ui.promotions.addEventListener("keydown", () => { promotionFocus = true; stopPromotionTimer(); });
ui.promotions.addEventListener("focusout", () => requestAnimationFrame(() => {
  promotionFocus = ui.promotions.contains(document.activeElement) && document.activeElement.matches(":focus-visible");
  schedulePromotion();
}));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    promotionPointer = null;
    promotionManualScroll = false;
    promotionDragged = false;
    promotionHover = false;
    clearTimeout(promotionSettleTimer);
    ui.track.classList.remove("is-dragging");
  }
  schedulePromotion();
});
observeMedia(reducedMotion, () => {
  updatePromotionToggle();
  showPromotion(activePromotion, false, false);
  schedulePromotion();
});
const promotionResizeObserver = "ResizeObserver" in window ? new ResizeObserver(measurePromotions) : null;
if (!promotionResizeObserver) window.addEventListener("resize", measurePromotions);
const navigation = document.querySelector(".bottom-nav");
const navItem = navigation.querySelector(".nav-item");
let navHeight = 60, cartHeight = 48;
function measureNavigation() {
  const largeText = parseFloat(getComputedStyle(navItem).fontSize) > 16 && navigation.clientWidth < 600;
  const nextNavHeight = Math.ceil(navigation.getBoundingClientRect().height);
  const nextCartHeight = ui.cart.hidden ? cartHeight : Math.ceil(ui.cart.getBoundingClientRect().height);
  navigation.classList.toggle("is-large-text", largeText);
  if (navHeight !== nextNavHeight) {
    navHeight = nextNavHeight;
    document.documentElement.style.setProperty("--nav-height", `${navHeight}px`);
  }
  if (cartHeight !== nextCartHeight) {
    cartHeight = nextCartHeight;
    document.documentElement.style.setProperty("--cart-height", `${cartHeight}px`);
  }
  window.FoodFlowGlass?.syncNavigation();
}
if ("ResizeObserver" in window) {
  const floatingControlsObserver = new ResizeObserver(measureNavigation);
  floatingControlsObserver.observe(navigation);
  floatingControlsObserver.observe(ui.cart);
} else {
  window.addEventListener("resize", measureNavigation);
  document.fonts?.ready.then(measureNavigation);
  requestAnimationFrame(measureNavigation);
}
window.addEventListener("foodflow:supportchange", () => { if (state.route === "support" || state.route.startsWith("support/")) experience?.refreshSupport?.(state.route, experienceContext()); });
window.addEventListener("foodflow:orderschange", () => {
  if (state.route === "orders" || /^order\/\d+\/details$/.test(state.route)) experience?.refreshOrders?.();
});
window.addEventListener("foodflow:catalogchange", async () => {
  queueCatalog();
  if (state.route === "cart") refreshCart(routeController?.signal);
  else if (state.route === "checkout") {
    const signal = routeController?.signal;
    const before = JSON.stringify(state.cart);
    await refreshCart(signal);
    if (!signal?.aborted && state.route === "checkout" && (state.cartStatus !== "verified" || before !== JSON.stringify(state.cart))) {
      experience?.invalidateCheckout?.("Данные корзины изменились. Проверьте цены и доступность блюд.");
    }
  } else if (state.route.startsWith("restaurant/")) renderRoute();
});
window.addEventListener("popstate", renderRoute);
window.addEventListener("hashchange", () => { if (currentRoute() !== state.route) renderRoute(); });
window.addEventListener("pagehide", () => {
  saveScroll();
  promotionSuspended = true;
  stopPromotionTimer();
  clearTimeout(promotionSettleTimer);
});
window.addEventListener("pageshow", () => { promotionSuspended = false; schedulePromotion(); });
window.addEventListener("storage", event => {
  if (event.key === CART_KEY || event.key === null) {
    cartRefreshVersion++;
    state.cart = restoreCart(readStored(CART_KEY, null));
    state.cartStatus = "";
    state.cartError = "";
    updateCartBar();
    if (state.route === "cart") {
      renderCart();
      if (state.cart) refreshCart(routeController?.signal);
    } else if (state.route === "checkout") {
      experience?.invalidateCheckout?.("Корзина изменилась в другой вкладке. Проверьте состав и цены.");
    } else if (state.route.startsWith("restaurant/")) renderMenu();
  }
  if (state.route === "checkout") {
    const ctx = experienceContext();
    if (event.key === ctx.checkoutStorage.key) experience?.refreshCheckoutAttempt?.(ctx);
  }
  if (serverFavoritesScope === null && (event.key === favoritesStorageKey || event.key === null)) {
    const stored = readStored(favoritesStorageKey, []);
    state.favorites = new Set(Array.isArray(stored) ? stored.filter(validId).map(Number) : []);
    document.querySelectorAll("[data-favorite]").forEach(button => {
      const active = state.favorites.has(Number(button.dataset.favorite));
      button.setAttribute("aria-pressed", String(active));
      const restaurant = state.restaurants.get(Number(button.dataset.favorite));
      if (restaurant) button.setAttribute("aria-label", `${active ? "Убрать из избранного" : "Добавить в избранное"}: ${displayText(restaurant.name)}`);
    });
    if (state.route === "favorites") renderRoute();
  }
});
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
history.replaceState({ ...history.state, foodflow: true, scroll: history.state?.scroll || 0 }, "");
syncNavigationTab(currentRoute());
const sessionRestored = serverAuth && apiClient.refreshToken() ? authService.restore().catch(() => {
  sessionNotice = "Не удалось восстановить сессию. Проверьте подключение или войдите снова.";
  if (!isAuthRoute(currentRoute()) && currentRoute() !== "home") toast(sessionNotice);
}) : Promise.resolve();
sessionRestored.finally(() => {
  if (!state.route) renderRoute();
  if (state.route !== "home") queueCatalog();
});
