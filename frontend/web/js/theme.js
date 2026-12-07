// Runs before CSS and first paint. Extends the existing foodflow.theme preference.
(() => {
  const key = 'foodflow.theme';
  const choices = ['system', 'light', 'dark'];
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let nativeDark = window.FoodFlowNativeTheme?.dark;
  function readPreference() {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      return choices.includes(saved) ? saved : 'system';
    } catch { return 'system'; }
  }
  let preference = choices.includes(window.FoodFlowNativeTheme?.preference)
    ? window.FoodFlowNativeTheme.preference : readPreference();
  function apply() {
    const theme = preference === 'system' ? ((nativeDark ?? system.matches) ? 'dark' : 'light') : preference;
    const background = theme === 'dark' ? '#191917' : '#fffaf3';
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    root.style.backgroundColor = background;
    document.querySelector('meta[name="theme-color"]').content = background;
    // Android exposes this message channel only to the local asset origin.
    window.FoodFlowAppearance?.postMessage(JSON.stringify({ preference, theme }));
    window.dispatchEvent(new CustomEvent('foodflow:themechange', { detail: { preference, theme } }));
  }
  window.FoodFlowTheme = {
    get preference() { return preference; },
    setPreference(value) {
      if (!choices.includes(value)) return false;
      preference = value;
      let saved = true;
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { saved = false; }
      apply();
      return saved;
    },
    updateSystemTheme(dark) { nativeDark = Boolean(dark); apply(); }
  };
  if (system.addEventListener) system.addEventListener('change', apply);
  else system.addListener(apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) { preference = readPreference(); apply(); }
  });
  apply();
})();
