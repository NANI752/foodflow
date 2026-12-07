"use strict";

// The server adapter stays inactive until its request and response formats are agreed.
window.FoodFlowAuthService = (() => {
  function createServer({ client, codec }) {
    if (!codec || typeof codec.encodeLogin !== "function" || typeof codec.decodeLogin !== "function" || typeof codec.encodeRegister !== "function") throw new TypeError("Не согласован формат серверной авторизации.");
    let user = null, version = 0;
    const logout = () => {
      version++; user = null;
      const refreshToken = client.refreshToken?.();
      client.clearToken();
      if (refreshToken) client.request("/auth/logout", { method: "POST", body: { refresh_token: refreshToken } }).catch(() => {});
    };
    const accept = person => {
      if (!person || !Number.isSafeInteger(person.id) || person.id <= 0 || person.is_active !== true || !["client", "courier", "admin"].includes(person.role)) throw new Error("Сервер вернул некорректные данные сессии.");
      user = { id: person.id, full_name: person.full_name, email: person.email, phone: person.phone, role: person.role, is_active: true };
      for (const key of ["courier_status", "restaurants"]) if (person[key] !== undefined) user[key] = person[key];
      return { ...user };
    };
    const loadProfile = async signal => codec.decodeProfile(await client.request("/users/me", { authenticated: true, signal }));
    return {
      async login(credentials, signal) {
        const requestVersion = ++version;
        if (signal?.aborted) throw new Error("Вход отменён.");
        const response = await client.request("/auth/login", { method: "POST", body: codec.encodeLogin(credentials), signal });
        const session = await codec.decodeLogin(response);
        if (requestVersion !== version || signal?.aborted) throw new Error("Вход отменён.");
        if (typeof session?.token !== "string" || !session.token) throw new Error("Сервер вернул некорректные данные сессии.");
        if (typeof codec.decodeProfile !== "function") {
          const person = session.user;
          accept(person);
          client.setToken(session.token);
          return { ...user };
        }
        client.setToken(session.token, session.refreshToken);
        try {
          const person = await loadProfile(signal);
          if (requestVersion !== version || signal?.aborted) throw new Error("Вход отменён.");
          return accept(person);
        } catch (error) { if (requestVersion === version) client.clearToken(); throw error; }
      },
      async register(fields, signal) {
        const body = codec.encodeRegister(fields);
        if (!body || typeof body !== "object" || Object.prototype.hasOwnProperty.call(body, "role")) throw new Error("Некорректные данные регистрации.");
        return client.request("/auth/register", { method: "POST", body, signal });
      },
      async restore(signal) {
        if (typeof codec.decodeProfile !== "function" || user) return user ? { ...user } : null;
        const requestVersion = ++version;
        try {
          if (!(await client.restore())) return null;
          const person = await loadProfile(signal);
          return requestVersion === version ? accept(person) : null;
        } catch (error) { if (error?.status === 401) return null; throw error; }
      },
      async refreshProfile(signal) {
        if (!user || typeof codec.decodeProfile !== "function") return user ? { ...user } : null;
        const requestVersion = version;
        const person = await loadProfile(signal);
        return requestVersion === version && !signal?.aborted ? accept(person) : null;
      },
      currentUser: () => user ? { ...user } : null,
      logout
    };
  }
  function create(adapter) {
    let revision = 0;
    const provider = adapter || {
      async login() { throw new Error("Серверная авторизация ещё не подключена."); },
      async register() { throw new Error("Серверная регистрация ещё не подключена."); },
      currentUser() { return null; },
      logout() {}
    };
    return {
      available: Boolean(adapter),
      login: async (credentials, signal) => { const user = await provider.login(credentials, signal); revision++; return user; },
      register: (fields, signal) => provider.register ? provider.register(fields, signal) : Promise.reject(new Error("Регистрация недоступна.")),
      currentUser: () => provider.currentUser(),
      restore: signal => provider.restore ? provider.restore(signal).then(user => { revision++; return user; }) : Promise.resolve(null),
      refreshProfile: signal => provider.refreshProfile ? provider.refreshProfile(signal) : Promise.resolve(provider.currentUser()),
      logout: () => { revision++; return provider.logout(); },
      sessionRevision: () => revision
    };
  }
  return { create, createServer };
})();
