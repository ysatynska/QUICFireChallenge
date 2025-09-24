export const vizConfig = (() => {
  const p = new URLSearchParams(window.location.search);
  return {
    scenario: p.get('scenario') || 'rx_fire',
    fidelity: p.get('fidelity') || 'low',
    includeWind: p.has('include_wind'),
  };
})();

// also expose globally
if (typeof window !== 'undefined') {
  window.VIZ_CONFIG = vizConfig;
}

if ( (window.VIZ_CONFIG.fidelity === "low"  || window.VIZ_CONFIG.fidelity === "low") && typeof document !== 'undefined') {
  const onReady = (fn) => // wait for page to load
    document.readyState === 'loading'
      ? document.addEventListener('DOMContentLoaded', fn)
      : fn();

  onReady(() => {
    // list of selectors you want removed
    ['#plumes', '#winds'].forEach((sel) => {
      document.querySelectorAll(sel).forEach(
        (el) => el.remove()
      );
    });
    document.getElementById("toggle-smoke").disabled = true;
    document.getElementById("toggle-arrows").disabled = true;
    document.getElementById("toggle-arrows").checked = false;
  });
}
