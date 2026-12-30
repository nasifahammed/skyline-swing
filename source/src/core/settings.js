/** Player preferences, kept in localStorage when the browser allows it. */
const KEY = 'skyline-swing';
export const DEFAULTS = { quality: 'auto', adaptive: true, time: 'golden', motion: !matchMedia('(prefers-reduced-motion: reduce)').matches, shake: !matchMedia('(prefers-reduced-motion: reduce)').matches, sensitivity: 1, invert: false, volume: 0.8, guide: true, best: 0, learned: false };

export function loadSettings() {
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* private mode */ }
  const s = { ...DEFAULTS }; for (const k in s) if (typeof saved[k] === typeof s[k]) s[k] = saved[k];
  return s;
}
export function saveSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } }
