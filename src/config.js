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
