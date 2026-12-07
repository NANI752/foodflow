"use strict";
// Tracking geometry is supplied by the data service; no route is inferred from points.
window.FoodFlowTrackingMap = (() => {
  const point = p => p && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 && Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180 ? [p.longitude, p.latitude] : null;
  function locationAge(location, now = Date.now()) {
    const timestamp = Date.parse(location?.updated_at);
    if (!Number.isFinite(timestamp) || timestamp > now) return "unknown";
    return now - timestamp > 120000 ? "stale" : "fresh";
  }
  function routePoint(route, progress) {
    const position = Math.max(0, Math.min(1, progress)) * (route.length - 1);
    const index = Math.min(route.length - 2, Math.floor(position));
    const fraction = position - index;
    return [route[index][0] + (route[index + 1][0] - route[index][0]) * fraction,
      route[index][1] + (route[index + 1][1] - route[index][1]) * fraction];
  }
  function normalize(data) {
    const points = [];
    for (const [kind, value] of [["restaurant", data.restaurant], ["destination", data.destination], ["courier", Number.isSafeInteger(data.courier_id) && data.courier_id > 0 ? data.coordinates : null]]) {
      const coords = point(value);
      if (coords) points.push({ kind, coords });
    }
    const route = Array.isArray(data.route) && data.route.length >= 2 && data.route.every(p => Array.isArray(p) && p.length >= 2 && point({longitude:p[0], latitude:p[1]})) ? data.route.map(p => [p[0], p[1]]) : null;
    return { points, route };
  }
  function mount(container, data, options = {}) {
    if (!window.maplibregl || !options.tiles) throw new Error("Карта пока не настроена.");
    if (typeof options.attribution !== "string" || !options.attribution.trim()) throw new Error("Не указана атрибуция картографического источника.");
    const style = { version: 8, sources: { base: { type: "raster", tiles: [options.tiles], tileSize: 256, attribution: options.attribution || "" } }, layers: [{ id: "base", type: "raster", source: "base" }] };
    const locale = { "Map.Title": "Карта", "NavigationControl.ZoomIn": "Увеличить масштаб", "NavigationControl.ZoomOut": "Уменьшить масштаб", "AttributionControl.ToggleAttribution": "Источники карты" };
    const initial = normalize(data);
    const center = initial.points[0]?.coords || initial.route?.[0] || [87.109, 53.757];
    const map = new window.maplibregl.Map({ container, style, center, zoom: 12, attributionControl: { compact: false }, locale,
      cooperativeGestures: options.cooperativeGestures === true });
    map.addControl(new window.maplibregl.NavigationControl({showCompass:false}), "top-right");
    const appearance = window.FoodFlowMapAppearance;
    const markers = new Map();
    const layoutMarkers = () => appearance.positionMarkers(map, markers.values());
    let fitted = false, userAdjusted = false, previousKinds = new Set(), latest = data, animation = null, courierProgress = null;
    map.on("movestart", event => { if (event.originalEvent) userAdjusted = true; });
    function fit(model, includeRoute = false) {
      const coordinates = model.points.map(point => point.coords);
      if (includeRoute && model.route) coordinates.push(...model.route);
      if (coordinates.length === 1) map.jumpTo({ center: coordinates[0], zoom: 14 });
      else if (coordinates.length > 1) {
        const bounds = new window.maplibregl.LngLatBounds();
        coordinates.forEach(coordinate => bounds.extend(coordinate));
        map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
      }
    }
    function update(next) {
      latest = next;
      const model = normalize(next);
      for (const [kind, marker] of markers) if (!model.points.some(p => p.kind === kind)) {
        if (kind === "courier") { if (animation) cancelAnimationFrame(animation); animation = null; courierProgress = null; }
        marker.remove(); markers.delete(kind);
      }
      for (const p of model.points) {
        if (!markers.has(p.kind)) {
          markers.set(p.kind, appearance.addMarker(map, p.kind, p.coords));
          if (p.kind === "courier") courierProgress = next.demo && model.route && Number.isFinite(next.route_progress) && next.route_progress >= 0 && next.route_progress <= 1 ? next.route_progress : null;
        } else if (p.kind === "courier") {
          if (animation) cancelAnimationFrame(animation);
          const marker = markers.get(p.kind);
          if (!next.demo || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
            animation = null;
            courierProgress = null;
            marker.setLngLat(p.coords);
            continue;
          }
          const start = marker.getLngLat(), began = performance.now();
          const followRoute = next.demo && model.route && courierProgress !== null && Number.isFinite(next.route_progress) && next.route_progress >= 0 && next.route_progress <= 1;
          const startProgress = courierProgress, endProgress = next.route_progress;
          if (followRoute && endProgress < startProgress) {
            courierProgress = endProgress;
            marker.setLngLat(routePoint(model.route, endProgress));
            animation = null;
            continue;
          }
          if (!followRoute) courierProgress = null;
          const animate = now => {
            const t = Math.min(1, (now - began) / 5000);
            if (followRoute) {
              courierProgress = startProgress + (endProgress - startProgress) * t;
              marker.setLngLat(routePoint(model.route, courierProgress));
            } else marker.setLngLat([start.lng + (p.coords[0] - start.lng) * t, start.lat + (p.coords[1] - start.lat) * t]);
            layoutMarkers();
            if (t < 1) animation = requestAnimationFrame(animate); else animation = null;
          };
          animation = requestAnimationFrame(animate);
        } else markers.get(p.kind).setLngLat(p.coords);
      }
      const currentKinds = new Set(model.points.map(p => p.kind));
      const hasNewPoint = model.points.some(p => !previousKinds.has(p.kind));
      if (!userAdjusted && (model.points.length || model.route) && (!fitted || hasNewPoint)) {
        fit(model, options.cooperativeGestures === true || !model.points.length);
        fitted = true;
      }
      previousKinds = currentKinds;
      layoutMarkers();
      if (map.isStyleLoaded()) {
        const source = map.getSource("tracking-route");
        const geometry = { type:"FeatureCollection", features:model.route ? [{ type:"Feature", properties:{}, geometry:{type:"LineString", coordinates:model.route} }] : [] };
        if (source) source.setData(geometry);
        else {
          map.addSource("tracking-route", {type:"geojson", data:geometry});
          appearance.addLine(map, "tracking-route", "route");
        }
      }
    }
    map.on("error", () => options.onError?.());
    map.on("moveend", layoutMarkers);
    map.on("load", () => update(latest));
    update(data);
    return {
      update,
      resize: () => map.resize(),
      recenter: () => fit(normalize(latest), true),
      destroy: () => { if (animation) cancelAnimationFrame(animation); map.remove(); }
    };
  }
  return { normalize, mount, locationAge, routePoint };
})();
