"use strict";

// Map for choosing a delivery point: a click or a dragged marker reports the coordinates, the caller resolves the address.
window.FoodFlowAddressPicker = (() => {
  const valid = (latitude, longitude) => Number.isFinite(latitude) && Math.abs(latitude) <= 90 && Number.isFinite(longitude) && Math.abs(longitude) <= 180;

  function mount(container, { mapOptions = {}, center = [87.109, 53.757], onPick, onError } = {}) {
    if (!window.maplibregl || !mapOptions.tiles) throw new Error("Карта пока не настроена.");
    if (typeof mapOptions.attribution !== "string" || !mapOptions.attribution.trim()) throw new Error("Не указана атрибуция картографического источника.");
    const style = { version: 8, sources: { base: { type: "raster", tiles: [mapOptions.tiles], tileSize: 256, attribution: mapOptions.attribution } }, layers: [{ id: "base", type: "raster", source: "base" }] };
    const map = new window.maplibregl.Map({ container, style, center, zoom: 12, attributionControl: { compact: false } });
    map.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), "top-right");
    let marker = null;

    function place(latitude, longitude) {
      if (marker) { marker.setLngLat([longitude, latitude]); return; }
      marker = window.FoodFlowMapAppearance.addMarker(map, "destination", [longitude, latitude], { draggable: true });
      marker.on("dragend", () => { const point = marker.getLngLat(); onPick?.(point.lat, point.lng, "drag"); });
    }

    map.on("click", event => { place(event.lngLat.lat, event.lngLat.lng); onPick?.(event.lngLat.lat, event.lngLat.lng, "click"); });
    map.on("error", () => onError?.());
    return {
      setPoint(latitude, longitude) {
        if (!valid(latitude, longitude)) return;
        place(latitude, longitude);
        map.flyTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), 16), duration: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 400 });
      },
      destroy() { map.remove(); }
    };
  }
  return { mount, valid };
})();
