"use strict";

window.FoodFlowMapAppearance = (() => {
  const places = {
    restaurant: { icon: "map-restaurant", label: "Ресторан", offset: [-42, 0] },
    destination: { icon: "home", label: "Адрес доставки", offset: [42, 0] },
    courier: { icon: "map-courier", label: "Курьер", offset: [0, 42] },
    position: { icon: "map-position", label: "Вы", offset: [0, -42] }
  };
  const lines = {
    route: { label: "Маршрут", color: "#224f91", casing: "#f4f7ff", width: 4, outline: 8 },
    zone: { label: "Зона доставки", color: "#855309", casing: "#fff4dc", width: 2.5, outline: 5, dash: [2, 1.6] }
  };
  const alternatives = [[0, -42], [42, 0], [0, 42], [-42, 0], [31, -31], [31, 31], [-31, 31], [-31, -31]];
  const gap = 37;

  function badge(kind) {
    return `<span class="map-marker__badge map-marker__badge--${kind}" aria-hidden="true"><svg class="icon" focusable="false"><use href="#icon-${places[kind].icon}"/></svg></span>`;
  }

  function addMarker(map, kind, coords, { label = places[kind].label, draggable = false } = {}) {
    const element = document.createElement("div");
    element.className = `tracking-marker tracking-marker--${kind}${draggable ? " tracking-marker--draggable" : ""}`;
    element.dataset.kind = kind;
    element.innerHTML = badge(kind);
    const marker = new window.maplibregl.Marker({ element, draggable }).setLngLat(coords).addTo(map);
    element.title = label;
    element.setAttribute("role", "img");
    element.setAttribute("aria-label", label);
    return marker;
  }

  function positionMarkers(map, markers) {
    const entries = Array.from(markers, marker => {
      const { x, y } = map.project(marker.getLngLat());
      return { x, y, element: marker.getElement() };
    });
    const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < gap;
    const crowded = entries.map(entry => entries.some(other => other !== entry && near(entry, other)));
    const placed = entries.filter((_, index) => !crowded[index]);
    entries.forEach((entry, index) => {
      let offset = [0, 0];
      if (crowded[index]) {
        const choices = [places[entry.element.dataset.kind].offset, ...alternatives];
        offset = choices.find(([dx, dy]) => placed.every(other => !near({ x: entry.x + dx, y: entry.y + dy }, other))) || offset;
        placed.push({ x: entry.x + offset[0], y: entry.y + offset[1] });
      }
      const [dx, dy] = offset;
      const element = entry.element;
      const key = `${dx},${dy}`;
      if (element.dataset.offset === key) return;
      element.dataset.offset = key;
      element.classList.toggle("tracking-marker--offset", Boolean(dx || dy));
      element.style.setProperty("--marker-x", `${dx}px`);
      element.style.setProperty("--marker-y", `${dy}px`);
      element.style.setProperty("--marker-leader-length", `${Math.hypot(dx, dy)}px`);
      element.style.setProperty("--marker-leader-angle", `${Math.atan2(dy, dx)}rad`);
    });
  }

  function addLine(map, source, kind) {
    const { color, casing, width, outline, dash } = lines[kind];
    const layout = { "line-cap": "round", "line-join": "round" };
    map.addLayer({ id: `${source}-casing`, type: "line", source, layout, paint: { "line-color": casing, "line-width": outline } });
    const paint = { "line-color": color, "line-width": width };
    if (dash) paint["line-dasharray"] = dash;
    map.addLayer({ id: source, type: "line", source, layout, paint });
  }

  function legend(...kinds) {
    return `<ul class="map-legend" aria-label="Обозначения на карте">${kinds.map(kind => {
      const line = lines[kind];
      const symbol = line
        ? `<span class="map-legend__line${line.dash ? " map-legend__line--dashed" : ""}" style="--legend-line:${line.color};--legend-casing:${line.casing}" aria-hidden="true"></span>`
        : badge(kind);
      return `<li>${symbol}<span>${(line || places[kind]).label}</span></li>`;
    }).join("")}</ul>`;
  }

  return { addMarker, positionMarkers, addLine, legend };
})();
