"use strict";

window.FoodFlowHttp = (() => {
  class ApiError extends Error {
    constructor(message, status = 0, kind = "", uncertain = false) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.kind = kind;
      this.uncertain = uncertain;
    }
  }
  const statusMessages = {
    403: "Недостаточно прав для этого действия.",
    404: "Запрошенная запись или раздел недоступны.",
    408: "Сервер не ответил вовремя. Попробуйте ещё раз.",
    409: "Данные изменились. Обновите их и проверьте действие.",
    422: "Проверьте введённые данные.",
    429: "Слишком много запросов. Подождите и попробуйте снова."
  };
  const invalidResponse = "Сервер вернул некорректный ответ. Попробуйте ещё раз.";
  function createClient({ baseURL, fetchImpl = fetch, timeoutMs = 12000, onUnauthorized = () => {}, storage = null }) {
    const base = new URL(baseURL.replace(/\/+$/, "") + "/", window.location.href);
    if (!/^https?:$/.test(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error("Некорректный адрес API.");
    const secureTransport = base.protocol === "https:" || (base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname));
    let token = null, refreshToken = null, sessionVersion = 0, refreshing = null;
    const validToken = value => typeof value === "string" && value && !/\s/.test(value);
    try { const saved = storage?.get(); if (validToken(saved)) refreshToken = saved; } catch { /* storage may be unavailable */ }
    function saveRefresh(value) {
      refreshToken = value;
      try { if (value) storage?.set(value); else storage?.clear(); } catch { /* keep the in-memory session */ }
    }
    function clearToken() { token = null; saveRefresh(null); sessionVersion++; }
    function setToken(value, refresh) {
      if (!validToken(value)) throw new TypeError("Некорректный токен.");
      if (refresh !== undefined && !validToken(refresh)) throw new TypeError("Некорректный токен.");
      token = value;
      if (refresh !== undefined) saveRefresh(refresh);
      sessionVersion++;
    }
    function refreshSession() {
      const version = sessionVersion;
      if (refreshing?.version === version) return refreshing.promise;
      const promise = (async () => {
        try {
          const data = await request("/auth/refresh", { method: "POST", body: { refresh_token: refreshToken } });
          if (version !== sessionVersion) return false;
          if (!validToken(data?.access_token) || !validToken(data?.refresh_token)) throw new ApiError(invalidResponse, 0, "invalid");
          token = data.access_token;
          saveRefresh(data.refresh_token);
          return true;
        } catch (error) {
          if (version !== sessionVersion || error instanceof ApiError && (error.kind === "invalid" || [401, 403, 422].includes(error.status))) return false;
          throw error;
        } finally { if (refreshing?.version === version) refreshing = null; }
      })();
      refreshing = { version, promise };
      return promise;
    }
    async function restore() {
      if (token || !refreshToken) return Boolean(token);
      const version = sessionVersion;
      const restored = await refreshSession();
      if (version !== sessionVersion) return false;
      if (!restored) { clearToken(); onUnauthorized(); }
      return restored;
    }
    async function request(path, { method = "GET", body, authenticated = false, signal, retried = false } = {}) {
      if (typeof path !== "string" || !/^\/(?!\/)/.test(path) || path.includes("#") || path.includes("\\")) throw new ApiError("Некорректный путь API.");
      const url = new URL(path.slice(1), base);
      if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new ApiError("Некорректный путь API.");
      method = method.toUpperCase();
      if (authenticated && !token) throw new ApiError("Для этого действия необходимо войти.", 401);
      if ((authenticated || method !== "GET") && !secureTransport) throw new ApiError("Для защищённого запроса требуется HTTPS.");
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const version = sessionVersion;
      const sentToken = token;
      const read = method === "GET" || method === "HEAD";
      const checkActive = (checkSession = true) => {
        if (timedOut) throw new ApiError("Сервер не ответил вовремя. Попробуйте ещё раз.", 0, "timeout", !read);
        if (signal?.aborted || checkSession && authenticated && version !== sessionVersion) throw new DOMException("Aborted", "AbortError");
      };
      const headers = { Accept: "application/json" };
      if (authenticated) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const controller = new AbortController();
      let timedOut = false;
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      try {
        const response = await fetchImpl(url.href, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, credentials: "omit", redirect: "error" });
        checkActive(response.ok);
        if (!response.ok) {
          if (response.status === 401 && authenticated && version === sessionVersion) {
            if (!retried && (sentToken !== token || refreshToken)) {
              // Refresh has its own timeout and can be shared by unrelated requests.
              clearTimeout(timeout);
              let restored;
              try { restored = sentToken !== token || await refreshSession(); }
              catch (error) {
                checkActive();
                throw new ApiError(error.message, error.status || 0, "refresh", false);
              }
              if (restored) {
                checkActive();
                if (read) return request(path, { method, body, authenticated, signal, retried: true });
                throw new ApiError("Сессия обновлена. Проверьте действие и повторите его.", 401, "refreshed");
              }
            }
            if (version === sessionVersion) { clearToken(); onUnauthorized(); }
          }
          let detail = null;
          try { const payload = await response.json(); detail = typeof payload?.detail === "string" ? payload.detail : Array.isArray(payload?.detail) ? "validation" : null; } catch { /* the error body is optional */ }
          const known = detail && window.FOODFLOW_ERROR_MESSAGES?.[detail];
          checkActive(false);
          const message = known || (response.status === 401 ? (authenticated ? "Сессия недействительна. Войдите снова." : "Неверный логин или пароль.") : statusMessages[response.status] || (response.status >= 500 ? "Сервис временно недоступен. Попробуйте ещё раз." : "Не удалось выполнить запрос."));
          throw new ApiError(message, response.status, "http", !read && (response.status === 408 || response.status >= 500));
        }
        if (response.status === 204) return null;
        let data;
        try { data = await response.json(); }
        catch { checkActive(); throw new ApiError(invalidResponse, 0, "invalid", !read); }
        checkActive();
        return data;
      } catch (error) {
        if (error instanceof ApiError) throw error;
        checkActive();
        if (error.name === "AbortError") throw error;
        throw new ApiError("Не удалось связаться с сервером. Проверьте подключение и повторите попытку.", 0, "network", !read);
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
      }
    }
    return { request, setToken, clearToken, restore, hasToken: () => Boolean(token), refreshToken: () => refreshToken };
  }
  return { ApiError, createClient };
})();
