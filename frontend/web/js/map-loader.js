"use strict";

window.FoodFlowMapLoader = (() => {
  const vendor = new URL("../vendor/maplibre/", document.currentScript.src);
  const assets = new Map();

  function loadAsset(tag, file) {
    if (assets.has(file)) return assets.get(file);
    const pending = new Promise((resolve, reject) => {
      const element = document.createElement(tag);
      const url = new URL(file, vendor).href;
      if (tag === "link") {
        element.rel = "stylesheet";
        element.href = url;
      } else element.src = url;

      const finish = success => {
        clearTimeout(timeout);
        element.onload = element.onerror = null;
        if (success) resolve();
        else {
          element.remove();
          reject(new Error("Не удалось загрузить библиотеку карты."));
        }
      };
      const timeout = setTimeout(() => finish(false), 15000);
      element.onload = () => finish(tag === "link" || typeof window.maplibregl?.Map === "function");
      element.onerror = () => finish(false);
      document.head.append(element);
    }).catch(error => {
      assets.delete(file);
      throw error;
    });
    assets.set(file, pending);
    return pending;
  }

  function mount(container, createMap, onUnavailable) {
    let active = true;
    let map;
    let loading = false;
    const status = document.createElement("div");
    status.className = "map-state";
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    status.append(message);
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "reset-button";
    retry.textContent = "Повторить загрузку карты";
    retry.addEventListener("click", start);
    status.append(retry);

    function showError(messageText) {
      if (!active || !container.isConnected) return;
      message.textContent = messageText;
      retry.hidden = false;
      if (!status.isConnected) container.append(status);
      onUnavailable?.();
    }
    async function start() {
      if (!active || loading) return;
      loading = true;
      retry.hidden = true;
      message.textContent = "Загружаем карту…";
      map?.destroy();
      map = null;
      container.replaceChildren(status);
      try {
        await Promise.all([
          loadAsset("link", "maplibre-gl.css"),
          window.maplibregl?.Map || loadAsset("script", "maplibre-gl.js")
        ]);
        if (!active || !container.isConnected) return;
        status.remove();
        map = createMap(() => showError("Не удалось загрузить часть карты. Проверьте соединение и повторите загрузку."));
      } catch (error) {
        showError(error.message || "Не удалось открыть карту.");
      } finally {
        loading = false;
      }
    }

    start();
    return () => {
      active = false;
      retry.removeEventListener("click", start);
      status.remove();
      map?.destroy();
      map = null;
    };
  }

  return { mount };
})();
