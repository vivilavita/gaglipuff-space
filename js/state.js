// Shared state: the works list and which ones the visitor has discovered (kept in localStorage).
const KEY = 'dc_seen_v1';
let saved = [];
try { saved = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { /* private mode */ }

export const state = { works: [], scans: [], seen: new Set(saved), loading: 0 };
const listeners = [];

export const isSeen = id => state.seen.has(id);
export const onSeen = fn => listeners.push(fn);
export function markSeen(id) {
  if (state.seen.has(id)) return;
  state.seen.add(id);
  try { localStorage.setItem(KEY, JSON.stringify([...state.seen])); } catch { /* ignore */ }
  listeners.forEach(fn => fn(id));
}

/** Small seeded random generator, so the same work always has the same doors. */
export function rand(seed) {
  let a = (typeof seed === 'string' ? [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761), 7) : seed) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, seed) {
  const r = rand(seed), a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Text that decodes from random glyphs into the final string. */
export function scramble(el, text, ms = 1000) {
  const glyphs = '█▓▒░<>/\\|#%&@01ABCDEFXYZ';
  const start = performance.now();
  (function step() {
    const k = Math.min(1, (performance.now() - start) / ms);
    const n = Math.floor(text.length * k);
    el.textContent = text.slice(0, n) + [...text.slice(n)].map(c => (c === ' ' ? ' ' : glyphs[(Math.random() * glyphs.length) | 0])).join('');
    if (k < 1) requestAnimationFrame(step);
  })();
}

// ------------------------------------------------------------ series helpers
/** Series that have at least one work, in series.json order. */
export const leafSeries = () => (state.series || []).filter(s => state.works.some(w => w.series === s.id));
export const seriesById = id => (state.series || []).find(s => s.id === id);
/** Works of a series in their order in works.json. */
export const seriesWorks = id => state.works.filter(w => w.series === id);
/** Key image of a series: the chosen cover, else the first key work, else the first work. */
export function seriesCover(id) {
  const ws = seriesWorks(id);
  const s = seriesById(id);
  return ws.find(w => w.id === s?.cover) || ws.find(w => w.key) || ws[0];
}
/** Series that comes after this one (wraps around). */
export function nextSeries(id) {
  const all = leafSeries();
  const i = all.findIndex(s => s.id === id);
  return all[(i + 1) % all.length];
}

// ------------------------------------------------------------ decoded (scanned) paintings
const DKEY = 'dc_decoded_v1';
let decodedSaved = [];
try { decodedSaved = JSON.parse(localStorage.getItem(DKEY) || '[]'); } catch { /* private mode */ }
const decoded = new Set(decodedSaved);
export const isDecoded = id => decoded.has(id);
export function markDecoded(id) {
  if (decoded.has(id)) return;
  decoded.add(id);
  try { localStorage.setItem(DKEY, JSON.stringify([...decoded])); } catch { /* ignore */ }
  dispatchEvent(new CustomEvent('decoded', { detail: id }));
}
