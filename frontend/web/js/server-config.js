"use strict";

// Connects the interface to the FoodFlow server: authentication, favorites, orders, addresses and the restaurant panel.
// A configuration that was defined before this file (tests, a deployment) is kept.
(() => {
  window.FOODFLOW_MAP_OPTIONS ??= {
    tiles: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  };

  window.FOODFLOW_ERROR_MESSAGES ??= {
    "Email or phone is already registered": "Эта почта или телефон уже зарегистрированы.",
    "Invalid credentials": "Неверный логин или пароль.",
    "Invalid or expired token": "Сессия недействительна. Войдите снова.",
    "Invalid or expired refresh token": "Сессия недействительна. Войдите снова.",
    "Authentication required": "Для этого действия необходимо войти.",
    "Administrator rights required": "Недостаточно прав для этого действия.",
    "Address not found": "Адрес не найден.",
    "Restaurant not found": "Ресторан не найден.",
    "Order not found": "Заказ не найден.",
    "Category not found": "Категория не найдена.",
    "Item not found": "Блюдо не найдено.",
    "Courier application not found": "Заявка курьера не найдена.",
    "Restaurant is not accepting orders": "Ресторан сейчас не принимает заказы.",
    "Too many address lookups, try again in a minute": "Слишком много запросов адреса. Подождите минуту.",
    "Address search is busy, try again in a moment": "Поиск адреса занят. Повторите через несколько секунд.",
    "Address search is temporarily unavailable": "Поиск адреса сейчас недоступен. Повторите попытку позже.",
    "Address search is not configured": "Поиск адреса недоступен. Для адреса доставки можно выбрать точку на карте.",
    "You are outside every restaurant delivery zone": "Вы вне зоны работы ресторанов. Зайдите в зону, она отмечена на карте.",
    "You are outside the restaurant delivery zone": "Вы вне зоны этого ресторана. Вернитесь в зону, чтобы принять заказ.",
    "Location is required to go online": "Нужна геопозиция, чтобы выйти на линию.",
    "Order total has changed": "Сумма заказа изменилась. Проверьте корзину и новый итог.",
    "Restaurant location is not set": "У ресторана не указано местоположение, заказ невозможен.",
    "Delivery address is outside the delivery radius": "Адрес находится за пределами зоны доставки ресторана.",
    "Restaurant is closed for new orders": "Ресторан сейчас не принимает новые заказы: закрыт или скоро закроется.",
    "Some items do not belong to this restaurant": "Некоторые блюда не относятся к этому ресторану.",
    "Some items are not available": "Некоторые блюда сейчас недоступны. Обновите корзину.",
    "Quantity of one item cannot exceed 99": "Количество одного блюда не может превышать 99.",
    "Restaurant is not approved": "Ресторан ещё не одобрен администратором.",
    "Restaurant with this slug already exists": "Ресторан с таким кодом страницы уже существует.",
    "Unknown time zone": "Неизвестный часовой пояс.",
    "Unknown cuisine key": "Неизвестный вид кухни.",
    "Maximum delivery time cannot be less than minimum": "Максимальное время доставки не может быть меньше минимального.",
    "Only a rejected application can be submitted again": "Повторно можно подать только отклонённую заявку.",
    "Courier application is already approved or suspended": "Заявка курьера уже рассмотрена, подать её заново нельзя.",
    "Category with this slug already exists": "Категория с таким кодом уже существует.",
    "Category still contains items": "В категории остались блюда.",
    "Category does not belong to this restaurant": "Категория не относится к этому ресторану.",
    "Item is used in orders; mark it unavailable instead": "Блюдо есть в заказах: уберите его из меню вместо удаления.",
    "Closing time must be later than opening time; split overnight hours into two intervals": "Закрытие должно быть позже открытия. Работу через полночь запишите двумя интервалами.",
    "Working hours intervals overlap": "Интервалы часов работы пересекаются.",
    "Order status was changed concurrently": "Статус заказа уже изменён. Обновите список.",
    "Values violate data constraints": "Значения не прошли проверку.",
    "Default address was changed concurrently": "Адрес по умолчанию изменён в другом окне. Повторите действие.",
    "Support ticket not found": "Обращение не найдено или недоступно.",
    "Correct the delivery address before ordering": "Уточните адрес доставки перед заказом.",
    "validation": "Проверьте введённые данные."
  };

  window.FOODFLOW_AUTH_CODEC ??= {
    encodeLogin: ({ contact, password }) => ({ login: contact.trim(), password, device_label: /Android/i.test(navigator.userAgent) ? "android" : "web" }),
    decodeLogin: response => {
      if (typeof response?.access_token !== "string" || typeof response?.refresh_token !== "string") throw new Error("Сервер вернул некорректные данные сессии.");
      return { token: response.access_token, refreshToken: response.refresh_token };
    },
    decodeProfile: profile => ({
      id: profile?.id, full_name: profile?.full_name, email: profile?.email, phone: profile?.phone,
      role: profile?.is_admin === true ? "admin" : "client", is_active: true,
      courier_status: profile?.courier_status ?? null, restaurants: Array.isArray(profile?.restaurants) ? profile.restaurants : []
    }),
    encodeRegister: ({ name, contact, password }) => {
      const value = contact.trim();
      return { full_name: name.trim(), password, ...(value.includes("@") ? { email: value } : { phone: value }) };
    }
  };

  window.FOODFLOW_FAVORITES_CODEC ??= {
    decodeList: response => {
      if (!Array.isArray(response)) throw new Error("Сервер вернул некорректное избранное.");
      return response.map(restaurant => restaurant.id);
    }
  };

  window.FOODFLOW_ROLE_SERVICES ??= apiServices => {
    const request = (path, options) => apiServices.request(path, options);
    const optional = apiServices.optional?.({ support: {
      list: {path:"/support/tickets", decode:response=>response},
      get: {path:"/support/tickets/{id}", decode:response=>response},
      create: {path:"/support/tickets", encode:value=>value, decode:response=>response},
      reply: {path:"/support/tickets/{id}/messages", encode:body=>({body}), decode:response=>response},
      setStatus: {path:"/support/tickets/{id}", encode:status=>({status}), decode:response=>response}
    } }) || {};
    if (optional.support) optional.support.list = async signal => {
      const tickets = [];
      for (let offset = 0; ; offset += 100) {
        const page = await request(`/support/tickets?limit=100&offset=${offset}`, { signal });
        if (!Array.isArray(page)) throw new Error("Сервер вернул некорректный список обращений.");
        tickets.push(...page);
        if (page.length < 100) return tickets;
      }
    };
    return {
      ...optional,
      orders: {
        list: signal => apiServices.orders.mine(signal),
        get: (id, signal) => apiServices.orders.get(id, signal),
        async create(cart, addressId, signal, expectedTotal) {
          const order = await apiServices.createOrder(cart, addressId, signal, expectedTotal);
          if (!Number.isSafeInteger(order?.id) || order.id <= 0) throw new window.FoodFlowHttp.ApiError("Не удалось подтвердить результат отправки заказа.", 0, "invalid", true);
          return order;
        },
        quote: (cart, address, signal) => request("/delivery/quote", {
          method: "POST", signal,
          body: {
            restaurant_id: cart.restaurant.id, latitude: Number(address.latitude), longitude: Number(address.longitude),
            subtotal: cart.items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0) / 100
          }
        }),
        cancel: id => request(`/orders/${id}/cancel`, { method: "POST" }),
        tracking: (id, signal) => request(`/orders/${id}/tracking`, { signal })
      },
      addresses: {
        coordinates: true,
        search: (text, signal) => request(`/geocode/search?q=${encodeURIComponent(text)}`, { signal }),
        reverse: (latitude, longitude, signal) => request(`/geocode/reverse?latitude=${latitude}&longitude=${longitude}`, { signal }),
        list: signal => request("/addresses", { signal }),
        create: ({ full_address, latitude, longitude, label, is_default }) => request("/addresses", { method: "POST", body: { full_address: String(full_address ?? "").trim(), latitude, longitude, is_default: is_default === true, ...(label ? { label } : {}) } }),
        update: (id, fields) => request(`/addresses/${Number(id)}`, { method: "PATCH", body: { ...fields, ...(typeof fields.full_address === "string" ? { full_address: fields.full_address.trim() } : {}) } }),
        remove: id => request(`/addresses/${Number(id)}`, { method: "DELETE" })
      },
      extensions: [window.FoodFlowPanelUI.create({ request })],
      labels: {
        checkoutHeading: "Оформление заказа",
        checkoutNotice: "Заказ будет отправлен в ресторан. Оплата пока условная: деньги не списываются.",
        checkoutButton: "Оформить заказ",
        checkoutNote: "Цену и доставку окончательно рассчитывает сервер.",
        createOrder: "Заказать",
        newAddress: "Новый адрес доставки",
        addAddress: "Добавить адрес",
        headings: { client: "Заказы", courier: "Заказы", admin: "Заказы" },
        order: "Заказ",
        trackingHeading: "Состояние заказа",
        trackingNotice: "Состояние обновляется автоматически, пока экран открыт.",
        ordersNotice: "Ваши заказы и их статусы.",
        emptyOrders: "Заказов пока нет",
        emptyOrderDetail: "Выберите ресторан и оформите первый заказ.",
        session: "аккаунт FoodFlow",
        supportHeading: "Поддержка", supportNotice: "Обращения и переписка с администратором FoodFlow.", supportCreate: "Создать обращение"
      }
    };
  };
})();
