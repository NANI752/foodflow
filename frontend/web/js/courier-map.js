"use strict";

// Courier map: delivery zones of restaurants while there is no order, then the route to the restaurant and, after pickup, to the customer.
window.FoodFlowCourierMap = (() => {
  const EARTH_KM = 6371;
  const valid = point => Boolean(point) && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
  const lngLat = point => [point.longitude, point.latitude];

  function distanceKm(a, b) {
    const rad = Math.PI / 180, dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
  }

  const inZone = (zone, point) => valid(point) && distanceKm(zone, point) <= zone.radius_km;

  function circle(zone, steps = 64) {
    const lat = zone.latitude * Math.PI / 180, angular = zone.radius_km / EARTH_KM, ring = [];
    for (let i = 0; i <= steps; i++) {
      const bearing = (i % steps) / steps * 2 * Math.PI;
      const latitude = Math.asin(Math.sin(lat) * Math.cos(angular) + Math.cos(lat) * Math.sin(angular) * Math.cos(bearing));
      const longitude = zone.longitude * Math.PI / 180 + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(lat), Math.cos(angular) - Math.sin(lat) * Math.sin(latitude));
      ring.push([longitude * 180 / Math.PI, latitude * 180 / Math.PI]);
    }
    return ring;
  }

  function mount(container, mapOptions = {}, onError) {
    if (!window.maplibregl || !mapOptions.tiles) throw new Error("Карта пока не настроена.");
    if (typeof mapOptions.attribution !== "string" || !mapOptions.attribution.trim()) throw new Error("Не указана атрибуция картографического источника.");
    const style = { version: 8, sources: { base: { type: "raster", tiles: [mapOptions.tiles], tileSize: 256, attribution: mapOptions.attribution } }, layers: [{ id: "base", type: "raster", source: "base" }] };
    const map = new window.maplibregl.Map({ container, style, center: [87.109, 53.757], zoom: 11, attributionControl: { compact: false }, locale: { "Map.Title": "Карта", "NavigationControl.ZoomIn": "Увеличить масштаб", "NavigationControl.ZoomOut": "Уменьшить масштаб" } });
    map.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const appearance = window.FoodFlowMapAppearance;
    const markers = new Map();
    const layoutMarkers = () => appearance.positionMarkers(map, markers.values());
    let ready = false, latest = null, fittedKey = null;

    function marker(id, point, kind, label) {
      let item = markers.get(id);
      if (item) item.setLngLat(lngLat(point));
      else markers.set(id, appearance.addMarker(map, kind, lngLat(point), { label }));
    }

    function fit(data, zones) {
      const bounds = new window.maplibregl.LngLatBounds();
      let count = 0;
      const extend = coords => { bounds.extend(coords); count++; };
      if (valid(data.position)) extend(lngLat(data.position));
      if (data.route) data.route.forEach(extend);
      else if (valid(data.restaurant)) extend(lngLat(data.restaurant));
      if (valid(data.destination)) extend(lngLat(data.destination));
      if (!data.restaurant && !data.destination) zones.forEach(zone => circle(zone, 16).forEach(extend));
      if (count) map.fitBounds(bounds, { padding: 50, maxZoom: 15, duration: 0 });
    }

    function render() {
      if (!ready || !latest) return;
      const data = latest, zones = (data.zones || []).filter(valid);
      const wanted = new Set();
      zones.forEach(zone => { wanted.add(`zone-${zone.restaurant_id}`); marker(`zone-${zone.restaurant_id}`, zone, "restaurant", `${zone.name}, зона доставки ${zone.radius_km} км`); });
      if (valid(data.restaurant)) { wanted.add("restaurant"); marker("restaurant", data.restaurant, "restaurant", data.restaurant.name || undefined); }
      if (valid(data.destination)) { wanted.add("destination"); marker("destination", data.destination, "destination"); }
      if (valid(data.position)) { wanted.add("position"); marker("position", data.position, "position"); }
      for (const [id, item] of markers) if (!wanted.has(id)) { item.remove(); markers.delete(id); }
      map.getSource("zones").setData({ type: "FeatureCollection", features: zones.map(zone => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circle(zone)] } })) });
      map.getSource("route").setData({ type: "FeatureCollection", features: data.route ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: data.route } }] : [] });
      layoutMarkers();
      const fitKey = `${data.key}:${valid(data.position)}:${Boolean(data.route)}:${zones.length}`;
      if (fitKey === fittedKey) return;
      fittedKey = fitKey;
      fit(data, zones);
    }

    map.on("load", () => {
      map.addSource("zones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: { "fill-color": "#b46c08", "fill-opacity": 0.14 } });
      appearance.addLine(map, "zones", "zone");
      map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      appearance.addLine(map, "route", "route");
      ready = true;
      render();
    });
    map.on("error", () => onError?.());
    map.on("moveend", layoutMarkers);
    return {
      update(data) { latest = data; render(); },
      destroy() { map.remove(); }
    };
  }
  return { mount, inZone, distanceKm, circle, valid };
})();
