"use strict";

// Only endpoints and request fields defined in docs/API.md belong here.
window.FoodFlowApiServices = (() => {
  function identifier(value) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError("Некорректный идентификатор.");
    return value;
  }
  function orderPayload(cart, addressId) {
    const restaurantId = identifier(cart?.restaurant?.id);
    const deliveryAddressId = identifier(addressId);
    if (cart.restaurant.accepts_orders === false) throw new Error("Ресторан сейчас не принимает заказы.");
    if (!Array.isArray(cart.items) || !cart.items.length) throw new Error("Корзина пуста.");
    const seen = new Set();
    const items = cart.items.map(item => {
      const id = identifier(item?.id);
      if (seen.has(id)) throw new Error("В корзине повторяется блюдо.");
      seen.add(id);
      if (item.is_available === false) throw new Error("В корзине есть недоступные блюда.");
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) throw new Error("Некорректное количество блюд.");
      return { menu_item_id: id, quantity: item.quantity };
    });
    return { restaurant_id: restaurantId, delivery_address_id: deliveryAddressId, items };
  }
  function create(client, { courierCodec } = {}) {
    let orderPending = false;
    const request = (path, options = {}) => client.request(path, { ...options, authenticated: true });
    const encodeCourier = (method, value) => {
      if (typeof courierCodec?.[method] !== "function") throw new Error("Не согласован формат запроса курьера.");
      const body = courierCodec[method](value);
      if (!body || typeof body !== "object" || Array.isArray(body) || ["user_id", "courier_id", "changed_by_user_id", "role"].some(key => Object.prototype.hasOwnProperty.call(body, key))) throw new Error("Некорректный формат запроса курьера.");
      return body;
    };
    return {
      request,
      optional: configuration => {
        if (!window.FoodFlowOptionalApi) throw new Error("Дополнительный API недоступен.");
        return window.FoodFlowOptionalApi.create(client, configuration);
      },
      async createOrder(cart, addressId, signal, expectedTotal) {
        if (orderPending) throw new Error("Заказ уже отправляется.");
        const body = orderPayload(cart, addressId);
        if (Number.isFinite(expectedTotal)) body.expected_total = expectedTotal;
        orderPending = true;
        try { return await request("/orders", { method: "POST", body, signal }); }
        finally { orderPending = false; }
      },
      favorites: {
        list: signal => request("/favorites", { signal }),
        add: (id, signal) => request(`/favorites/${identifier(id)}`, { method: "PUT", signal }),
        remove: (id, signal) => request(`/favorites/${identifier(id)}`, { method: "DELETE", signal })
      },
      orders: {
        mine: signal => request("/orders/me", { signal }),
        get: (id, signal) => request(`/orders/${identifier(id)}`, { signal }),
        tracking: (id, signal) => request(`/orders/${identifier(id)}/tracking`, { signal })
      },
      courier: {
        available: signal => request("/courier/orders/available", { signal }),
        async setStatus(id, status, signal) {
          const orderId = identifier(id);
          if (!["delivering", "delivered"].includes(status)) throw new Error("Недопустимый статус доставки.");
          const body = encodeCourier("encodeStatus", status);
          return request(`/courier/orders/${orderId}/status`, { method: "PATCH", body, signal });
        },
        async updateLocation(point, signal) {
          if (!Number.isFinite(point?.latitude) || Math.abs(point.latitude) > 90 || !Number.isFinite(point?.longitude) || Math.abs(point.longitude) > 180) throw new Error("Некорректные координаты.");
          const body = encodeCourier("encodeLocation", { latitude: point.latitude, longitude: point.longitude });
          return request("/courier/location", { method: "PUT", body, signal });
        },
        async claim(id, signal) {
          try { return await request(`/courier/orders/${identifier(id)}/claim`, { method: "POST", signal }); }
          catch (error) {
            if (error.status === 409) throw Object.assign(new Error("Заказ недоступен для принятия. Обновите список и проверьте активный заказ."), { status: 409 });
            throw error;
          }
        }
      }
    };
  }
  return { create };
})();
