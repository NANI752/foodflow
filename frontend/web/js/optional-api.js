"use strict";
// Optional server adapters are inert until a deployment explicitly supplies agreed paths and codecs.
window.FoodFlowOptionalApi = (() => {
  const definitions = {
    adminDirectory: {
      restaurants: {method:"GET"}, users: {method:"GET"}, couriers: {method:"GET"},
      menu: {method:"GET", id:true},
      setRestaurantActive: {method:"PATCH", id:true, value:"boolean"},
      setRestaurantOrders: {method:"PATCH", id:true, value:"boolean"},
      setMenuAvailability: {method:"PATCH", id:true, value:"boolean"}
    },
    support: {
      list: {method:"GET"}, get: {method:"GET", id:true},
      create: {method:"POST", value:"ticket"}, reply: {method:"POST", id:true, value:"message"},
      setStatus: {method:"PATCH", id:true, value:"status"}
    }
  };
  const forbiddenIdentity = new Set(["user_id", "courier_id", "author_user_id", "created_by_user_id", "changed_by_user_id", "role"]);
  function cleanBody(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Некорректный формат запроса.");
    const visit = value => {
      if (!value || typeof value !== "object") return;
      for (const key of Object.keys(value)) {
        if (forbiddenIdentity.has(key)) throw new Error("Идентификатор пользователя определяется сервером.");
        visit(value[key]);
      }
    };
    visit(body);
    return body;
  }
  function validateValue(kind, value) {
    if (kind === "boolean") {
      if (typeof value !== "boolean") throw new Error("Некорректное состояние.");
      return value;
    }
    if (kind === "status") {
      if (!["open", "in_progress", "resolved"].includes(value)) throw new Error("Недопустимый статус обращения.");
      return value;
    }
    if (kind === "message") {
      if (typeof value !== "string" || !value.trim() || value.trim().length > 4000) throw new Error("Введите текст сообщения.");
      return value.trim();
    }
    if (kind === "ticket") {
      const subject = typeof value?.subject === "string" ? value.subject.trim() : "";
      const body = typeof value?.body === "string" ? value.body.trim() : "";
      const orderId = value?.order_id ?? null;
      if (!subject || subject.length > 200 || !body || body.length > 4000 || (orderId !== null && (!Number.isSafeInteger(orderId) || orderId <= 0))) throw new Error("Проверьте обращение и номер заказа.");
      return { subject, body, order_id: orderId };
    }
    return undefined;
  }
  function create(client, configuration = {}) {
    const result = {};
    for (const [groupName, operations] of Object.entries(definitions)) {
      const group = {};
      for (const [name, definition] of Object.entries(operations)) {
        const spec = configuration[groupName]?.[name];
        if (!spec) continue;
        const validPath = typeof spec.path === "string" && /^\/(?:[A-Za-z0-9_-]+|\{id\})(?:\/(?:[A-Za-z0-9_-]+|\{id\}))*$/.test(spec.path);
        const idCount = (typeof spec.path === "string" ? spec.path.match(/\{id\}/g) : null)?.length || 0;
        if (!validPath || idCount !== (definition.id ? 1 : 0) || typeof spec.decode !== "function" || (definition.value && typeof spec.encode !== "function")) throw new Error("Не согласованы путь или формат дополнительного API.");
        group[name] = async (...args) => {
          let id;
          if (definition.id) {
            id = args.shift();
            if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Некорректный идентификатор.");
          }
          const path = definition.id ? spec.path.replace("{id}", String(id)) : spec.path;
          const options = { method: definition.method, authenticated:true };
          if (definition.value) options.body = cleanBody(spec.encode(validateValue(definition.value, args[0])));
          if (definition.method === "GET" && args[0]) options.signal = args[0];
          let response;
          try { response = await client.request(path, options); }
          catch (error) {
            if ([404, 405, 501].includes(error?.status)) error.message = "Функция или запрошенная запись недоступна на сервере.";
            throw error;
          }
          return spec.decode(response);
        };
      }
      if (groupName === "support" && !["list", "get", "create", "reply"].every(name => typeof group[name] === "function")) continue;
      if (Object.keys(group).length) result[groupName] = group;
    }
    return result;
  }
  return { create };
})();
