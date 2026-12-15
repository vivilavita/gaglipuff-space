// Artwork viewer. Each painting has a few "doors" (tracking boxes); clicking one moves to another
// painting with a randomly chosen transition.
import { state, markSeen, isSeen, rand } from './state.js';

const $ = s => document.querySelector(s);
let el, imgA, imgB, portals, label, currentId = null, animating = false;

export const viewerOpen = () => !el.hidden;

export function initViewer() {
  el = $('#viewer'); imgA = $('#img-a'); imgB = $('#img-b'); portals = $('#portals'); label = $('#viewer-label');
  $('#viewer-close').onclick = () => closeViewer();
  $('#viewer-random').onclick = () => {
    const others = state.works.filter(w => w.id !== currentId);
    const unseen = others.filter(w => !isSeen(w.id));
    const pool = unseen.length ? unseen : others;
    goTo(pool[(Math.random() * pool.length) | 0].id, { x: 50, y: 50 });
  };
}

export function openWork(id, { fromRoute = false } = {}) {
  if (!fromRoute) { location.hash = `#/work/${id}`; return; }
  if (el.hidden) {
    el.hidden = false;
    currentId = id;
    show(id);
    intro();
  } else if (id !== currentId) {
    goTo(id, { x: 50, y: 50 }, { replace: false });
  }
}

export function closeViewer({ fromRoute = false } = {}) {
  if (!fromRoute) { location.hash = '#/'; return; }
  el.hidden = true;
  currentId = null;
}

const work = id => state.works.find(w => w.id === id);
const src = id => `assets/works/${id}.webp`;
export const seriesName = id => state.series?.find(s => s.id === id)?.name || '';

function show(id) {
  const w = work(id);
  currentId = id;
  imgA.src = src(id);
  imgA.alt = w.title;
  const series = seriesName(w.series);
  label.textContent = `id: ${w.id} · ${w.title}${w.year ? ' · ' + w.year : ''}${series ? ' · ' + series : ''} · ${w.hex}`;
  markSeen(id);
  buildPortals(id);
}

/** 2–3 doors per painting at stable positions, each leading to another painting. */
function buildPortals(id) {
  portals.innerHTML = '';
  const r = rand(id);
  const others = state.works.filter(w => w.id !== id);
  const n = 2 + (r() < 0.5 ? 1 : 0);
  const used = [];
  for (let i = 0; i < n; i++) {
    let x, y, s, tries = 0;
    do {
      s = 9 + r() * 9; x = 6 + r() * (88 - s); y = 6 + r() * (88 - s); tries++;
    } while (tries < 30 && used.some(u => Math.abs(u.x - x) < 20 && Math.abs(u.y - y) < 20));
    used.push({ x, y });
    const dest = others[(r() * others.length) | 0];
    const p = document.createElement('div');
    p.className = 'portal';
    Object.assign(p.style, { left: `${x}%`, top: `${y}%`, width: `${s}%`, height: `${s}%` });
    p.innerHTML = `<span>→ id: ${dest.id}${isSeen(dest.id) ? ' ✓' : ''}</span><img class="peek" src="assets/thumbs/${dest.id}.webp" alt="">`;
    p.onclick = e => { e.stopPropagation(); goTo(dest.id, { x: x + s / 2, y: y + s / 2 }); };
    portals.appendChild(p);
  }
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

// ------------------------------------------------------------ transitions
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
  imgB.src = src(id);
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
  show(id);
  if (replace) history.replaceState(null, '', `#/work/${id}`);
  animating = false;
}
