// Hidden paintings. Some works open as ASCII and the visitor has to recover them:
//  - ascii:    scan over it; the letter tiles ripple and shake around the scanner and fall away
//  - modulate: the signal is out of phase; move to tune it, click to lock it into the picture
// Until a visitor has decoded a work, its thumbnails everywhere are ASCII too.
import { rand, isDecoded, markDecoded } from './state.js';

export const MODES = ['ascii', 'modulate'];
const DONE_AT = 0.4;           // scan mode finishes by itself after this much
const LOCK_AT = 0.86;          // modulate mode: a click locks when the signal is this close
const RAMP = ' .,:;-=+*#%@';
const GLYPHS = '#%@&$*+=-:;01<>/\\|?!';
const BLACK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** The mode for a work: its own choice from the tagging page, else a stable random one (about half get none). */
export function pickEffect(w) {
  if (w.effect === 'none') return null;
  if (MODES.includes(w.effect)) return w.effect;
  const r = rand(`fx2-${w.id}`);
  if (r() < 0.45) return null;
  return r() < 0.55 ? 'ascii' : 'modulate';
}
export const isCovered = w => !!pickEffect(w) && !isDecoded(w.id);

// ------------------------------------------------------------ static ASCII pictures (thumbs, transitions)
const loadImg = src => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });

function sampleGrid(img, cols) {
  const rows = Math.max(1, Math.round(cols * img.naturalHeight / img.naturalWidth));
  const c = document.createElement('canvas'); c.width = cols; c.height = rows;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, cols, rows);
  const d = x.getImageData(0, 0, cols, rows).data;
  const cells = [];
  for (let i = 0; i < cols * rows; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    cells.push({ ch: RAMP[Math.min(RAMP.length - 1, Math.floor(lum * 1.6 * RAMP.length))], col: `rgb(${r + 70},${g + 70},${b + 70})`, a: 1 });
  }
  return { cols, rows, cells };
}

const cache = new Map();
/** An ASCII version of an image as a data URL. */
export function asciiImage(src, cols = 70, width = 700) {
  const key = `${src}|${cols}|${width}`;
  if (!cache.has(key)) cache.set(key, loadImg(src).then(img => {
    const g = sampleGrid(img, cols);
    const cell = width / cols;
    const c = document.createElement('canvas'); c.width = width; c.height = Math.round(g.rows * cell);
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    x.font = `${Math.round(cell * 1.1)}px "IBM Plex Mono", monospace`; x.textBaseline = 'top';
    g.cells.forEach((k, i) => { if (k.ch !== ' ') { x.fillStyle = k.col; x.fillText(k.ch, (i % cols) * cell, Math.floor(i / cols) * cell); } });
    return c.toDataURL('image/png');
  }));
  return cache.get(key);
}

/** Point an <img> at a work's thumbnail, or its ASCII version while the work is still hidden. */
export function setThumb(img, w) {
  const real = `assets/thumbs/${w.id}.webp`;
  img.classList.toggle('enc', isCovered(w));
  if (!isCovered(w)) { img.src = real; return; }
  img.src = BLACK;
  asciiImage(real, 26, 156).then(u => { if (img.classList.contains('enc')) img.src = u; });
}

// ------------------------------------------------------------ the playable cover
export function createReveal(frame, canvas, cursor, label) {
  const ctx = canvas.getContext('2d');
  let grid = null, mode = null, id = null, W = 0, H = 0, cell = 0, scale = 1, R = 0;
  let raf = 0, ripples = [], ptr = { x: 0, y: 0, in: false }, lastRipple = 0;
  let finishing = 0, origin = { x: 0, y: 0 }, target = { p: 0.5, q: 0.5 }, tune = { p: 0, q: 0 };

  function clear() {
    cancelAnimationFrame(raf); raf = 0;
    grid = null; mode = null; finishing = 0;
    canvas.hidden = cursor.hidden = label.hidden = true;
    canvas.classList.remove('gone', 'shake');
  }

  /** Cover the image `img` (already loaded) for work `workId`. Draws the first frame at once. */
  function setup(img, m, workId) {
    clear();
    if (!m || !img.naturalWidth) return;
    const fw = frame.clientWidth, fh = frame.clientHeight;
    const k = Math.min(fw / img.naturalWidth, fh / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    Object.assign(canvas.style, { left: `${(fw - w) / 2}px`, top: `${(fh - h) / 2}px`, width: `${w}px`, height: `${h}px` });
    scale = Math.min(1.5, devicePixelRatio || 1);
    W = canvas.width = Math.round(w * scale); H = canvas.height = Math.round(h * scale);
    grid = sampleGrid(img, 66);
    cell = W / grid.cols;
    R = W * 0.17;
    cursor.style.setProperty('--r', `${R / scale}px`);
    mode = m; id = workId; ripples = []; finishing = 0;
    if (m === 'modulate') {
      const r = rand(`tune-${workId}`);
      target = { p: 0.2 + r() * 0.6, q: 0.2 + r() * 0.6 };
      tune = { p: target.p > 0.5 ? 0.04 : 0.96, q: target.q > 0.5 ? 0.04 : 0.96 };
    }
    canvas.hidden = label.hidden = false;
    cursor.classList.toggle('mod', m === 'modulate');
    setLabel();
    draw(performance.now());
    raf = requestAnimationFrame(loop);
  }

  const lock = () => 1 - Math.min(1, Math.hypot(tune.p - target.p, tune.q - target.q) / 0.75);
  const scanned = () => grid.cells.filter(c => c.a < 0.35).length / grid.cells.length;

  function setLabel() {
    if (finishing) { label.textContent = 'DECODED ✓'; return; }
    if (mode === 'ascii') label.textContent = `ENCRYPTED — scan over it to recover the picture · ${Math.round(Math.min(1, scanned() / DONE_AT) * 100)}%`;
    else label.textContent = `SIGNAL OUT OF PHASE — move to tune, click to lock · LOCK ${Math.round(lock() * 100)}%`;
  }

  function loop(t) { draw(t); raf = requestAnimationFrame(loop); }

  function draw(t) {
    if (!grid) return;
    ctx.clearRect(0, 0, W, H);
    ctx.font = `${Math.round(cell * 1.12)}px "IBM Plex Mono", monospace`;
    ctx.textBaseline = 'top';
    const { cols, cells } = grid;
    const err = mode === 'modulate' ? 1 - lock() : 0;
    const dp = tune.p - target.p, dq = tune.q - target.q;
    const near = ptr.in ? R * 1.9 : 0;
    ripples = ripples.filter(r => t - r.t0 < 1600);
    const maxD = Math.hypot(W, H);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const row = (i / cols) | 0, col = i % cols;
      let x = col * cell, y = row * cell;
      let a = c.a;
      if (finishing) {
        const d = Math.hypot(x - origin.x, y - origin.y) / maxD;
        a *= 1 - Math.min(1, Math.max(0, (t - finishing - d * 900) / 260));
      }
      if (a < 0.02) continue;
      let ch = c.ch, col2 = c.col;
      // modulate: rows slide sideways until the signal is tuned
      if (mode === 'modulate' && !finishing) {
        const shift = Math.round(dp * cols * 0.9 * Math.sin(row * 0.45 + 1.3) + dq * cols * 0.7 * Math.sin(row * 0.11 + 0.4));
        x = ((((col + shift) % cols) + cols) % cols) * cell;
        if (Math.random() < err * 0.5) ch = GLYPHS[(Math.random() * GLYPHS.length) | 0];
      }
      // ripples travelling out from the scanner
      let ox = 0, oy = 0;
      for (const r of ripples) {
        const dx = x - r.x, dy = y - r.y, d = Math.hypot(dx, dy) || 1;
        const age = (t - r.t0) / 1000, front = age * W * 0.9;
        const f = r.amp * Math.exp(-(((d - front) / (cell * 3)) ** 2)) * Math.exp(-age * 2.2);
        ox += dx / d * f; oy += dy / d * f;
      }
      // tiles near the scanner shake and flicker
      if (near) {
        const d = Math.hypot(x - ptr.x, y - ptr.y);
        if (d < near) {
          const k = 1 - d / near;
          ox += (Math.random() - 0.5) * cell * 1.2 * k; oy += (Math.random() - 0.5) * cell * 1.2 * k;
          if (Math.random() < k * 0.6) ch = GLYPHS[(Math.random() * GLYPHS.length) | 0];
          if (k > 0.45) col2 = mode === 'ascii' ? '#b6ff3b' : '#ff2bd6';
        }
      }
      ctx.globalAlpha = a;
      ctx.fillStyle = '#000';
      ctx.fillRect(x + ox, y + oy, cell + 0.6, cell + 0.6);
      if (ch !== ' ') { ctx.fillStyle = col2; ctx.fillText(ch, x + ox, y + oy); }
    }
    ctx.globalAlpha = 1;
    if (finishing && t - finishing > 1300) done();
  }

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * scale, y: (e.clientY - r.top) * scale, u: (e.clientX - r.left) / r.width, v: (e.clientY - r.top) / r.height };
  }

  function move(e) {
    if (!grid || finishing) return;
    const p = pos(e);
    ptr = { x: p.x, y: p.y, in: true };
    const fr = frame.getBoundingClientRect();
    cursor.hidden = false;
    cursor.style.transform = `translate(${e.clientX - fr.left}px, ${e.clientY - fr.top}px)`;
    const now = performance.now();
    if (now - lastRipple > 140) { ripples.push({ x: p.x, y: p.y, t0: now, amp: cell * 0.9 }); lastRipple = now; }
    if (mode === 'ascii') {
      const { cols, cells } = grid;
      const c0 = Math.max(0, Math.floor((p.x - R) / cell)), c1 = Math.min(cols - 1, Math.ceil((p.x + R) / cell));
      const r0 = Math.max(0, Math.floor((p.y - R) / cell)), r1 = Math.min(grid.rows - 1, Math.ceil((p.y + R) / cell));
      for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
        const d = Math.hypot(col * cell - p.x, row * cell - p.y);
        if (d < R) { const c = cells[row * cols + col]; c.a = Math.max(0, c.a - 0.3 * (1 - d / R)); }
      }
      const s = scanned();
      cursor.firstChild.textContent = `SCANNING ${Math.round(Math.min(1, s / DONE_AT) * 100)}%`;
      if (s >= DONE_AT) finish(p);
    } else {
      // tuning follows the pointer, smoothly
      tune.p += (p.u - tune.p) * 0.35; tune.q += (p.v - tune.q) * 0.35;
      cursor.firstChild.textContent = `LOCK ${Math.round(lock() * 100)}%`;
    }
    setLabel();
  }

  function click(e) {
    if (!grid || finishing) return;
    const p = pos(e);
    ripples.push({ x: p.x, y: p.y, t0: performance.now(), amp: cell * 3 });
    if (mode !== 'modulate') return;
    if (lock() >= LOCK_AT) {
      // snap into phase, then dissolve
      const from = { ...tune }, t0 = performance.now();
      (function snap() {
        const k = Math.min(1, (performance.now() - t0) / 350);
        tune.p = from.p + (target.p - from.p) * k; tune.q = from.q + (target.q - from.q) * k;
        if (k < 1) requestAnimationFrame(snap); else finish(p);
      })();
    } else {
      canvas.classList.remove('shake'); void canvas.offsetWidth; canvas.classList.add('shake');
      label.textContent = `NO LOCK (${Math.round(lock() * 100)}%) — keep tuning`;
    }
  }

  function finish(p) {
    if (finishing) return;
    finishing = performance.now();
    origin = { x: p.x, y: p.y };
    ripples.push({ x: p.x, y: p.y, t0: finishing, amp: cell * 4 });
    cursor.hidden = true;
    setLabel();
  }

  function done() {
    const wid = id;
    clear();
    label.hidden = false; label.textContent = 'DECODED ✓';
    setTimeout(() => { if (!grid) label.hidden = true; }, 1400);
    markDecoded(wid);
  }

  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerdown', e => { move(e); click(e); });
  canvas.addEventListener('pointerleave', () => { ptr.in = false; cursor.hidden = true; });
  return { setup, clear, active: () => !!grid };
}
