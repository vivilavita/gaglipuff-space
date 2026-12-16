// Artwork viewer. Visitors travel through one series: the doors inside a painting lead forward
// within that series. After the last work a window opens onto the next series.
import { state, markSeen, isSeen, rand, seriesById, seriesWorks, seriesCover, nextSeries } from './state.js';
import { createReveal, pickEffect, isCovered, asciiImage, setThumb } from './reveal.js';

const $ = s => document.querySelector(s);
let el, imgA, imgB, portals, label, trail, win, currentId = null, animating = false, reveal;

export const viewerOpen = () => !el.hidden;
const work = id => state.works.find(w => w.id === id);
const src = id => `assets/works/${id}.webp`;
const seq = id => seriesWorks(work(id).series);
export const seriesName = id => seriesById(id)?.name || '';

export function initViewer() {
  el = $('#viewer'); imgA = $('#img-a'); imgB = $('#img-b'); portals = $('#portals'); label = $('#viewer-label');
  trail = $('#trail'); win = $('#nextwin');
  reveal = createReveal($('#frame'), $('#reveal'), $('#reveal-cursor'), $('#reveal-label'));
  $('#viewer-close').onclick = () => closeViewer();
  $('#viewer-prev').onclick = () => step(-1);
  $('#viewer-next').onclick = () => step(1);
  $('#viewer-random').onclick = () => {
    const others = seq(currentId).filter(w => w.id !== currentId);
    if (!others.length) return;
    const unseen = others.filter(w => !isSeen(w.id));
    const pool = unseen.length ? unseen : others;
    goTo(pool[(Math.random() * pool.length) | 0].id, { x: 50, y: 50 });
  };
  $('#nw-enter').onclick = enterNext;
  $('#nw-scan').onclick = () => { const id = win.dataset.series; hideWindow(); location.hash = `#/s/${id}`; };
  addEventListener('keydown', e => {
    if (el.hidden) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'Escape') { if (!win.hidden) hideWindow(); else closeViewer(); }
  });
  // phones: swipe sideways for the next / previous painting (not while scanning a hidden one)
  let sw = null;
  const stage = $('#stage');
  stage.addEventListener('pointerdown', e => {
    sw = e.pointerType === 'mouse' || (reveal.active() && e.target.id === 'reveal') ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  stage.addEventListener('pointerup', e => {
    if (!sw) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y, dt = performance.now() - sw.t;
    sw = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3 && dt < 700) step(dx < 0 ? 1 : -1);
  });
  addEventListener('resize', () => { if (!el.hidden && !animating && reveal.active()) show(currentId); });
}

export function openWork(id, { fromRoute = false } = {}) {
  if (!fromRoute) { location.hash = `#/work/${id}`; return; }
  if (el.hidden) {
    el.hidden = false;
    hideWindow();
    imgA.style.visibility = 'hidden';   // don't flash the previous painting while this one loads
    show(id).then(intro);
  } else if (id !== currentId) {
    hideWindow();
    goTo(id, { x: 50, y: 50 }, { replace: false });
  }
}

export function closeViewer({ fromRoute = false } = {}) {
  if (!fromRoute) {
    const w = work(currentId);
    location.hash = w ? `#/s/${w.series}` : '#/';
    return;
  }
  el.hidden = true;
  reveal.clear();
  hideWindow();
  currentId = null;
}

function step(dir) {
  if (animating || !currentId) return;
  const ws = seq(currentId), i = ws.findIndex(w => w.id === currentId);
  if (dir > 0 && i === ws.length - 1) { openWindow({ x: 50, y: 50 }); return; }
  const t = ws[i + dir];
  if (t) goTo(t.id, { x: dir > 0 ? 85 : 15, y: 50 });
}

const loadImg = url => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });

/** Show a painting. Hidden ones get their ASCII cover drawn before the real image is put in place. */
async function show(id) {
  const w = work(id);
  currentId = id;
  let real = null;
  try { real = await loadImg(src(id)); } catch { /* show what we can */ }
  if (id !== currentId) return;
  if (real && isCovered(w)) reveal.setup(real, pickEffect(w), id);
  else reveal.clear();
  imgA.src = src(id);
  imgA.alt = w.title;
  imgA.style.visibility = '';
  const ws = seq(id), i = ws.findIndex(x => x.id === id);
  label.innerHTML = `<b>${seriesName(w.series)}</b> · ${String(i + 1).padStart(2, '0')}/${String(ws.length).padStart(2, '0')} · ${w.title}${w.year ? ' · ' + w.year : ''} · ${w.hex}`;
  markSeen(id);
  buildPortals(id);
  buildTrail(id);
}

/** One tick per work in the series, so the visitor sees how far they are. */
function buildTrail(id) {
  const ws = seq(id);
  trail.innerHTML = ws.map((w, k) => `<button type="button" class="tick${w.id === id ? ' cur' : ''}${isSeen(w.id) ? ' seen' : ''}" data-id="${w.id}" title="${k + 1}/${ws.length}"></button>`).join('')
    + `<span class="trail-end">▸ ${nextSeries(work(id).series).name}</span>`;
  trail.querySelectorAll('.tick').forEach(b => b.onclick = () => goTo(b.dataset.id, { x: 50, y: 50 }));
}

/** Doors only lead forward within the series: always the next work, sometimes a skip ahead. */
function buildPortals(id) {
  portals.innerHTML = '';
  const ws = seq(id), i = ws.findIndex(w => w.id === id), ahead = ws.slice(i + 1);
  const r = rand(id);
  if (!ahead.length) {
    const ns = nextSeries(work(id).series);
    const p = door(38, 64, 24, `END ▸ open ${ns.name}`, seriesCover(ns.id));
    p.classList.add('end');
    p.onclick = e => { e.stopPropagation(); openWindow({ x: 50, y: 76 }); };
    return;
  }
  const dests = [{ w: ahead[0], text: `→ NEXT ${String(i + 2).padStart(2, '0')}/${ws.length}` }];
  if (ahead.length > 1 && r() < 0.65) {
    const j = 1 + ((r() * Math.min(3, ahead.length - 1)) | 0);
    dests.push({ w: ahead[j], text: `⇢ SKIP TO ${String(i + 2 + j).padStart(2, '0')}/${ws.length}` });
  }
  const used = [];
  for (const d of dests) {
    let x, y, s, tries = 0;
    do {
      s = 10 + r() * 8; x = 6 + r() * (88 - s); y = 6 + r() * (84 - s); tries++;
    } while (tries < 30 && used.some(u => Math.abs(u.x - x) < 22 && Math.abs(u.y - y) < 22));
    used.push({ x, y });
    const p = door(x, y, s, `${d.text}${isSeen(d.w.id) ? ' ✓' : ''}`, d.w);
    p.onclick = e => { e.stopPropagation(); goTo(d.w.id, { x: x + s / 2, y: y + s / 2 }); };
  }
}

function door(x, y, s, text, peekWork) {
  const p = document.createElement('div');
  p.className = 'portal';
  Object.assign(p.style, { left: `${x}%`, top: `${y}%`, width: `${s}%`, height: `${s}%` });
  p.innerHTML = `<span>${text}</span><img class="peek" alt="">`;
  setThumb(p.querySelector('.peek'), peekWork);
  portals.appendChild(p);
  return p;
}

function intro() {
  const frame = $('#frame');
  frame.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)' }], { duration: 700, easing: 'cubic-bezier(.2,.7,.2,1)' });
  scanbar(700);
}

function scanbar(duration) {
  const b = document.createElement('div');
  b.className = 'scanbar';
  $('#frame').appendChild(b);
  b.animate([{ top: '0%' }, { top: '100%' }], { duration, easing: 'linear' }).finished.then(() => b.remove());
}

// ------------------------------------------------------------ end of series: a window opens
async function openWindow(origin) {
  if (animating || !currentId) return;
  animating = true;
  const ns = nextSeries(work(currentId).series);
  const cover = seriesCover(ns.id);
  win.dataset.series = ns.id;
  $('#nw-title').textContent = `${ns.id}.exe`;
  $('#nw-name').textContent = ns.name;
  $('#nw-desc').textContent = `${seriesWorks(ns.id).length} works${ns.description ? ' — ' + ns.description : ''}`;
  setThumb($('#nw-img'), cover);
  portals.innerHTML = '';
  reveal.clear();

  // measure where the window will sit, then draw the classic "zoom rectangles" from the door to it
  win.hidden = false; win.style.visibility = 'hidden';
  const to = win.getBoundingClientRect();
  const fr = $('#frame').getBoundingClientRect();
  const from = { x: fr.left + fr.width * origin.x / 100 - 15, y: fr.top + fr.height * origin.y / 100 - 10, w: 30, h: 20 };
  const box = $('#zoomrects');
  const N = 9;
  const anims = [];
  for (let k = 1; k <= N; k++) {
    const t = k / N;
    const d = document.createElement('i');
    Object.assign(d.style, {
      left: `${from.x + (to.left - from.x) * t}px`, top: `${from.y + (to.top - from.y) * t}px`,
      width: `${from.w + (to.width - from.w) * t}px`, height: `${from.h + (to.height - from.h) * t}px`,
    });
    box.appendChild(d);
    anims.push(d.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], { duration: 320, delay: k * 45, fill: 'both' }).finished.then(() => d.remove()));
  }
  $('#viewer-foot').textContent = `> end of series → opening ${ns.id}.exe`;
  await new Promise(r => setTimeout(r, N * 45 + 120));
  win.style.visibility = '';
  win.animate([{ transform: 'scale(.92)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 220, easing: 'ease-out' });
  await Promise.all(anims);
  animating = false;
}

function hideWindow() {
  if (!win) return;
  win.hidden = true;
  $('#zoomrects').innerHTML = '';
}

async function enterNext() {
  const first = seriesWorks(win.dataset.series)[0];
  if (!first) return;
  await win.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(2.6)', opacity: 0 }], { duration: 380, easing: 'ease-in' }).finished;
  hideWindow();
  await show(first.id);
  intro();
  history.replaceState(null, '', `#/work/${first.id}`);
  dispatchEvent(new CustomEvent('series-change', { detail: first.series }));
}

// ------------------------------------------------------------ transitions between paintings
const TRANSITIONS = {
  // dive into the door: the painting grows from that point until the next one appears inside it
  async zoom(o) {
    imgA.style.transformOrigin = imgB.style.transformOrigin = `${o.x}% ${o.y}%`;
    const a = imgA.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(9)', opacity: 0 }],
      { duration: 1000, easing: 'cubic-bezier(.55,0,.85,.35)', fill: 'forwards' });
    const b = imgB.animate([{ transform: 'scale(.12)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 900, delay: 450, easing: 'cubic-bezier(.15,.75,.25,1)', fill: 'both' });
    await Promise.all([a.finished, b.finished]);
  },
  // circle opens from the door
  async iris(o) {
    await imgB.animate([{ clipPath: `circle(0% at ${o.x}% ${o.y}%)` }, { clipPath: `circle(150% at ${o.x}% ${o.y}%)` }],
      { duration: 1000, easing: 'cubic-bezier(.6,0,.3,1)', fill: 'both' }).finished;
  },
  // scanner line reveals the next painting top to bottom
  async scan() {
    scanbar(1100);
    await imgB.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)' }],
      { duration: 1100, easing: 'linear', fill: 'both' }).finished;
  },
  // horizontal slices jump around, then the next painting snaps in
  async glitch() {
    const frames = [];
    for (let i = 0; i < 12; i++) {
      const t = Math.random() * 80, h = 4 + Math.random() * 18;
      frames.push({ clipPath: `inset(${t}% 0 ${Math.max(0, 100 - t - h)}% 0)`, transform: `translateX(${(Math.random() - .5) * 14}%)`, filter: `hue-rotate(${Math.random() * 360}deg) saturate(3)` });
    }
    frames.push({ clipPath: 'inset(0 0 0 0)', transform: 'none', filter: 'none' });
    imgA.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-2%)', filter: 'invert(1)' }, { transform: 'translateX(3%)' }, { transform: 'none' }], { duration: 300, iterations: 2 });
    await imgB.animate(frames, { duration: 750, easing: 'steps(13, end)', fill: 'both' }).finished;
  },
  // melt: blur out, blur the next one in
  async melt() {
    imgA.animate([{ filter: 'blur(0) contrast(1)', transform: 'scale(1)' }, { filter: 'blur(30px) contrast(2)', transform: 'scale(1.15)', opacity: 0 }],
      { duration: 800, easing: 'ease-in', fill: 'forwards' });
    await imgB.animate([{ filter: 'blur(30px) contrast(2)', opacity: 0, transform: 'scale(.9)' }, { filter: 'blur(0) contrast(1)', opacity: 1, transform: 'scale(1)' }],
      { duration: 900, delay: 400, easing: 'ease-out', fill: 'both' }).finished;
  },
};

async function goTo(id, origin, { replace = true } = {}) {
  if (animating || id === currentId) return;
  animating = true;
  portals.innerHTML = '';
  reveal.clear();
  // a hidden painting arrives as ASCII; the real one is only drawn under its cover
  imgB.src = isCovered(work(id)) ? await asciiImage(src(id), 66, 900) : src(id);
  try { await imgB.decode(); } catch { /* show anyway */ }
  imgB.hidden = false;
  const names = Object.keys(TRANSITIONS);
  const name = names[(Math.random() * names.length) | 0];
  $('#viewer-foot').textContent = `> transition: ${name} → id: ${id}`;
  await TRANSITIONS[name](origin);
  // swap: the new painting becomes the main one
  imgA.src = imgB.src;
  try { await imgA.decode(); } catch { /* ignore */ }
  imgA.getAnimations().forEach(a => a.cancel());
  imgB.getAnimations().forEach(a => a.cancel());
  imgA.style.transformOrigin = imgB.style.transformOrigin = '';
  imgB.hidden = true;
  animating = false;
  await show(id);
  if (replace) history.replaceState(null, '', `#/work/${id}`);
}
