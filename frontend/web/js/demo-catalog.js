"use strict";

// This source contains only the public catalog; it cannot authenticate or create orders.
window.FoodFlowDemoCatalog = data => {
  const active = () => data.restaurants.filter(restaurant => restaurant.is_active !== false);
  const restaurant = id => active().find(entry => entry.id === Number(id)) || null;
  return {
    restaurants({ search = "", category = "" } = {}) {
      const query = search.trim().toLocaleLowerCase("ru");
      return active().filter(entry => (!category || entry.cuisine_keys.includes(category)) &&
        (!query || entry.name.toLocaleLowerCase("ru").includes(query))).map(entry => ({ ...entry }));
    },
    restaurant(id) {
      const entry = restaurant(id);
      return entry ? { ...entry } : null;
    },
    menu(id) {
      if (!restaurant(id)) return null;
      const byOrder = (a, b) => a.sort_order - b.sort_order || a.id - b.id;
      return {
        restaurant_id: Number(id),
        categories: data.categories.filter(entry => entry.restaurant_id === Number(id)).sort(byOrder).map(entry => ({ ...entry })),
        items: data.items.filter(entry => entry.restaurant_id === Number(id) && entry.is_available !== false).sort(byOrder).map(entry => ({ ...entry }))
      };
    }
  };
};
