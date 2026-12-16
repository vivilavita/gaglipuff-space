import { ScanScene } from './scan.js';
import { initViewer, openWork, closeViewer, viewerOpen } from './viewer.js';
import { setThumb } from './reveal.js';
import { state, isSeen, onSeen, rand, scramble, leafSeries, seriesById, seriesWorks, seriesCover } from './state.js';

const $ = s => document.querySelector(s);
const ANCHORS_PER_SCAN = 8;
// phones get far fewer frames
const phone = () => innerWidth < 760;
const maxFrames = () => (phone() ? 3 : ANCHORS_PER_SCAN);
// label colours for styles that use the palette (C, D, E)
const PAL = ['#ff2bd6', '#c8ff2e', '#ff5b3f', '#9fb0ff', '#ffe83a', '#7dffc4'];
// where each scan was made; unknown ones show as ??
const GEO = {
  burdurpunk: [37.7203, 30.2908],
  kadikoy: [40.9910, 29.0270],
  mycave: null,
};

const scene3d = new ScanScene($('#scene'));
let current = -1, busy = false, anchors = [], solidOn = false, glitchOn = false;
let theme = 'a';
let scope = '';   // '' = all series on the scan, otherwise the id of the series being explored

// ------------------------------------------------------------ styles
const THEMES = {
  a: { name: 'SCAN', bg: 0x000000, mode: 0, sweep: 0xb6ff3b },
  c: { name: 'BLUE.EXE', bg: 0x1626ff, mode: 1, sweep: 0xffffff },
  d: { name: 'GREY.MATTER', bg: 0xd9dbd8, mode: 1, sweep: 0xff2bd6 },
  e: { name: 'HALFTONE', bg: 0xff5b3f, mode: 3, sweep: 0xc8ff2e, tone: [0x1b1340, 0x7f93ff, 0xe9e9ee] },
};

function buildStyleButtons() {
  const box = $('#style-buttons');
  for (const [k, t] of Object.entries(THEMES)) {
    const b = document.createElement('button');
    b.className = 'btn'; b.dataset.k = k; b.textContent = k.toUpperCase(); b.title = `${k.toUpperCase()} · ${t.name}`;
    b.onclick = () => applyTheme(k);
    box.appendChild(b);
  }
}

function applyTheme(k) {
  if (!THEMES[k]) k = 'a';
  theme = k;
  document.body.className = `theme-${k}`;
  scene3d.setLook(THEMES[k]);
  document.querySelectorAll('#style-buttons .btn').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  try { localStorage.setItem('dc_theme', k); } catch { /* ignore */ }
  const url = new URL(location.href); url.searchParams.set('v', k); history.replaceState(null, '', url);
}

// ------------------------------------------------------------ loader text
const log = $('#loader-log');
const lines = [];
function logLine(text) { lines.push(text); log.textContent = lines.slice(-9).join('\n'); return lines.length - 1; }
function logSet(i, text) { lines[i] = text; log.textContent = lines.slice(-9).join('\n'); }
const bar = p => `[${'█'.repeat(Math.round(p * 24)).padEnd(24, '░')}] ${String(Math.round(p * 100)).padStart(3)}%`;

// ------------------------------------------------------------ boot
async function boot() {
  logLine('> SCAN.SYS v1.03');
  logLine('> subject: DENIZ CAGLI');
  const [works, scans, series] = await Promise.all([
    fetch('assets/works.json').then(r => r.json()),
    fetch('assets/scans/scans.json').then(r => r.json()),
    fetch('assets/series.json').then(r => r.json()),
  ]);
  state.works = works; state.scans = scans; state.series = series;
  buildStyleButtons();
  let saved = new URLSearchParams(location.search).get('v');
  try { saved ||= localStorage.getItem('dc_theme'); } catch { /* ignore */ }
  applyTheme(saved || 'a');
  logLine(`> index: ${works.length} works · ${scans.length} scans`);
  buildStrip();
  buildAboutSeries();
  buildScanButtons();
  initViewer();
  updateDiscovered();
  onSeen(() => { updateDiscovered(); refreshSeenMarks(); });
  scramble($('.brand-name'), 'DENIZ CAGLI', 1400);

  await loadScan(0, true);
  phoneControls();
  showSwipeHint();
  $('#loader').classList.add('done');
  setTimeout(() => $('#loader').remove(), 1400);
  route();
}

function buildScanButtons() {
  const box = $('#scan-buttons');
  state.scans.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'btn'; b.title = s.id; b.innerHTML = `${String(i + 1).padStart(2, '0')}<span class="nm"> ${s.id.toUpperCase()}</span>`;
    b.onclick = () => loadScan(i);
    box.appendChild(b);
  });
}

async function loadScan(i, first = false) {
  if (busy || i === current) return;
  busy = true;
  const scan = state.scans[i];
  document.querySelectorAll('#scan-buttons .btn').forEach((b, k) => b.classList.toggle('on', k === i));
  clearAnchors();
  if (solidOn) { await scene3d.revealSolid(false, 900); scene3d.clearSolid(); }
  if (current >= 0) await scene3d.tween('uAssemble', 0, 1300, t => t * t);
  current = i;
  state.loading = 0;
  const li = first ? logLine(`> loading ${scan.id}.pts ${bar(0)}`) : -1;
  const cloud = await scene3d.fetchPoints(`assets/scans/${scan.id}.pts`, p => {
    state.loading = p;
    if (first) { logSet(li, `> loading ${scan.id}.pts ${bar(p)}`); $('#loader-bar span').style.width = `${p * 100}%`; }
  });
  scene3d.setCloud(cloud);
  scene3d.uniforms.uReveal.value = 0;
  if (first) logLine('> reconstructing point cloud …');
  scene3d.tween('uReveal', 1.01, 1800, t => t);
  const assembled = scene3d.tween('uAssemble', 1, first ? 4200 : 3200);
  setTimeout(() => {
    buildAnchors(scan);
    if (first) logLine(`> ${anchors.length} objects detected. tracking.`);
  }, first ? 2600 : 1900);
  await (first ? new Promise(r => setTimeout(r, 2800)) : assembled);
  busy = false;
  if (solidOn) showSolid();
}

// ------------------------------------------------------------ solid / glitch
async function showSolid() {
  const scan = state.scans[current];
  $('#btn-solid').textContent = 'SOLID …';
  try {
    await scene3d.loadSolid(scan);
    scene3d.uniforms.uDim.value = 0.35;
    await scene3d.revealSolid(true);
  } finally { $('#btn-solid').textContent = 'SOLID'; }
}
$('#btn-solid').onclick = async () => {
  if (busy) return;
  solidOn = !solidOn;
  $('#btn-solid').classList.toggle('on', solidOn);
  if (solidOn) showSolid();
  else { await scene3d.revealSolid(false, 1200); scene3d.uniforms.uDim.value = 1; }
};
$('#btn-glitch').onclick = () => {
  glitchOn = !glitchOn;
  $('#btn-glitch').classList.toggle('on', glitchOn);
  scene3d.tween('uGlitch', glitchOn ? 1 : 0, 300, t => t);
};
// random short glitch bursts even when glitch mode is off
setInterval(() => {
  if (glitchOn || Math.random() > 0.35) return;
  scene3d.uniforms.uGlitch.value = 1;
  setTimeout(() => { if (!glitchOn) scene3d.uniforms.uGlitch.value = 0; }, 120 + Math.random() * 250);
}, 2600);

// ------------------------------------------------------------ tracking boxes
const svg = $('#links'), layer = $('#trackers'), list = $('#detected');

/** What the scan shows: one box per series, or (inside a series) its works, key works first. */
function scanItems(scan) {
  const i = state.scans.indexOf(scan);
  if (!scope) return rotate(leafSeries(), i * maxFrames()).slice(0, maxFrames()).map(sr => {
    const c = seriesCover(sr.id), n = seriesWorks(sr.id).length;
    return { kind: 'series', id: sr.id, name: sr.name, thumb: c, hex: c.hex, meta: `${n} works`, open: () => { location.hash = `#/s/${sr.id}`; } };
  });
  const ws = seriesWorks(scope);
  const keys = ws.filter(w => w.key), rest = ws.filter(w => !w.key);
  // each scan shows a different slice of the non-key works
  const off = rest.length ? (i * maxFrames()) % rest.length : 0;
  const picked = [...keys, ...rest.slice(off), ...rest.slice(0, off)].slice(0, phone() ? maxFrames() : Math.max(ANCHORS_PER_SCAN, keys.length));
  return picked.map(w => ({ kind: 'work', id: w.id, name: w.title === 'Untitled' ? w.id : w.title, thumb: w, hex: w.hex, meta: `${w.id} · ${w.hex}`, open: () => openWork(w.id) }));
}

/** The list starting at position k (wrapping), so each scan shows different series on phones. */
function rotate(list, k) { k = list.length ? k % list.length : 0; return [...list.slice(k), ...list.slice(0, k)]; }

// rebuild the frames when the screen crosses the phone/desktop size
let wasPhone = phone();
addEventListener('resize', () => {
  if (phone() === wasPhone) return;
  wasPhone = phone();
  phoneControls();
  if (current >= 0 && !busy) buildAnchors(state.scans[current]);
});

/** Some letters become blanks that fill in on hover (used by style D). */
function breakText(text, r) {
  return [...text].map(ch => (/[a-z]/i.test(ch) && r() < 0.18 ? `<u>${ch}</u>` : ch)).join('');
}

function buildAnchors(scan) {
  clearAnchors();
  const items = scanItems(scan);
  // phones: keep the boxes near the middle of the scan so they stay on screen
  const pts = scene3d.pickAnchors(items.length, phone() ? 0.45 : 0.92);
  const geo = GEO[scan.id];
  items.forEach((it, k) => {
    const v = pts[k];
    const r = rand(k + scan.id.length * 31);
    const hh = String((r() * 24) | 0).padStart(2, '0'), mm = String((r() * 60) | 0).padStart(2, '0');
    const date = `${String(1 + (r() * 28 | 0)).padStart(2, '0')}-${String(1 + (r() * 12 | 0)).padStart(2, '0')}-${2022 + (r() * 3 | 0)}`;
    const coord = geo ? `${(geo[0] + v.z * 0.0004).toFixed(4)} N ${(geo[1] + v.x * 0.0004).toFixed(4)} E` : '??.???? N ??.???? E';
    const isSeries = it.kind === 'series';

    const box = document.createElement('div');
    box.className = 'trk' + (isSeries ? ' series' : '');
    box.style.setProperty('--pal', PAL[k % PAL.length]);
    box.innerHTML = `<i class="h1"></i><i class="h2"></i><span class="cross"></span><span class="lbl"></span>`;
    const lbl = box.querySelector('.lbl');
    const name = breakText(it.name, rand(it.id));
    const baseLabel = isSeries
      ? `id: ${String(k + 1).padStart(2, '0')}  SERIES: <b>${name}</b>  ${it.meta}<span class="more"><br>Coordinates: ${coord}</span>`
      : `id: ${String(k + 1).padStart(2, '0')}  Name: ${name}  ${hh}:${mm}  ${date}<span class="more"><br>Coordinates: ${coord}</span>`;
    lbl.innerHTML = baseLabel;

    const card = document.createElement('div');
    card.className = 'card' + (isSeries ? ' series' : '');
    card.style.setProperty('--pal', PAL[k % PAL.length]);
    card.style.setProperty('--tilt', `${((r() - 0.5) * 12).toFixed(1)}deg`);
    card.innerHTML = `<img alt=""><div class="meta">${isSeries ? it.name : it.meta}</div>`;
    setThumb(card.querySelector('img'), it.thumb);

    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); dot.setAttribute('r', 2);
    svg.append(line, dot);

    const li = document.createElement('li');
    li.innerHTML = `<span class="sw" style="background:${it.hex}"></span><span>${isSeries ? it.name : it.name}</span><span class="pct"></span>`;
    list.appendChild(li);

    box.onclick = card.onclick = li.onclick = it.open;
    layer.append(box, card);
    box.style.opacity = card.style.opacity = 0;
    setTimeout(() => { box.style.opacity = card.style.opacity = 1; }, k * 140);

    anchors.push({ v, it, box, lbl, baseLabel, card, line, dot, li, conf: 80 + r() * 19, phase: r() * 10, lost: false, seed: r() });
  });
  $('#detected-title').textContent = scope ? 'WORKS DETECTED' : 'SERIES DETECTED';
  refreshSeenMarks();
}

function clearAnchors() {
  for (const a of anchors) { a.box.remove(); a.card.remove(); a.line.remove(); a.dot.remove(); a.li.remove(); }
  anchors = [];
}

function refreshSeenMarks() {
  for (const a of anchors) a.card.classList.toggle('seen', a.it.kind === 'work' ? isSeen(a.it.id) : seriesWorks(a.it.id).every(w => isSeen(w.id)));
}

// "tracking lost" hiccups
setInterval(() => {
  if (!anchors.length) return;
  const a = anchors[(Math.random() * anchors.length) | 0];
  a.lost = true; a.box.classList.add('lost'); a.li.classList.add('lost');
  a.lbl.innerHTML = 'TRACKING LOST — reacquiring…';
  setTimeout(() => { a.lost = false; a.box.classList.remove('lost'); a.li.classList.remove('lost'); a.lbl.innerHTML = a.baseLabel; }, 700 + Math.random() * 900);
}, 2200);

const W = () => innerWidth, H = () => innerHeight;
scene3d.onFrame = t => {
  const cx = W() / 2, cy = H() / 2;
  const narrow = W() < 760;
  const right = narrow ? W() - 10 : W() - 270; // keep clear of the readout panel
  const cardW = narrow ? 80 : 96, cardH = cardW + 16;
  const top = $('#strip').getBoundingClientRect().bottom + 8;
  const slots = narrow ? anchors.filter(a => scene3d.project(a.v).visible).sort((m, n) => scene3d.project(m.v).x - scene3d.project(n.v).x) : [];
  for (const a of anchors) {
    const p = scene3d.project(a.v);
    const show = p.visible;
    a.box.style.display = a.card.style.display = show ? '' : 'none';
    a.line.style.display = a.dot.style.display = show ? '' : 'none';
    if (!show) continue;
    const size = Math.max(22, Math.min(84, 110 / p.depth));
    const j = a.lost ? 6 : 1.2;
    const jx = Math.sin(t * 7.1 + a.phase) * j, jy = Math.cos(t * 6.3 + a.phase * 2) * j;
    const bx = p.x - size / 2 + jx, by = p.y - size / 2 + jy;
    a.box.style.transform = `translate(${bx}px, ${by}px)`;
    a.box.style.width = a.box.style.height = `${size}px`;

    let kx, ky;
    if (narrow) {
      // phones: the cards sit in a tidy row above the bottom bar, ordered left to right like their boxes
      const slot = slots.indexOf(a), n = slots.length;
      kx = 10 + (W() - 20) * (slot + 0.5) / n - cardW / 2;
      ky = H() - 62 - cardH;
    } else {
      // card floats outward from the screen centre
      let dx = p.x - cx, dy = p.y - cy;
      const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      const R = (a.it.kind === 'series' ? 150 : 130) + 30 * Math.sin(a.phase);
      kx = p.x + dx * R - cardW / 2; ky = p.y + dy * R - cardH / 2;
      kx = Math.max(10, Math.min(right - cardW, kx));
      ky = Math.max(top, Math.min(H() - 60 - cardH, ky));
    }
    a.card.style.transform = `translate(${kx}px, ${ky}px)`;
    a.line.setAttribute('x1', p.x + jx); a.line.setAttribute('y1', p.y + jy);
    a.line.setAttribute('x2', kx + cardW / 2); a.line.setAttribute('y2', ky + cardH / 2);
    a.dot.setAttribute('cx', p.x + jx); a.dot.setAttribute('cy', p.y + jy);
  }
};

// ------------------------------------------------------------ telemetry
let frames = 0, lastT = performance.now(), fps = 0;
(function count() { frames++; requestAnimationFrame(count); })();
setInterval(() => {
  const now = performance.now(); fps = Math.round(frames * 1000 / (now - lastT)); frames = 0; lastT = now;
  const scan = state.scans?.[current];
  const c = scene3d.camera.position;
  const az = Math.round(((Math.atan2(c.x, c.z) * 180 / Math.PI) + 360) % 360);
  const geo = scan && GEO[scan.id];
  $('#telemetry').textContent = [
    `SCAN      ${scan ? scan.id : '—'}`,
    `POINTS    ${scan ? scan.points.toLocaleString('en') : 0}`,
    `TRIS      ${scan ? scan.tris.toLocaleString('en') : 0}`,
    `LAT/LON   ${geo ? geo[0].toFixed(4) + ' ' + geo[1].toFixed(4) : '??.???? ??.????'}`,
    `CAM       ${c.x.toFixed(2)} ${c.y.toFixed(2)} ${c.z.toFixed(2)}`,
    `AZIMUTH   ${String(az).padStart(3, '0')}°`,
    `SWEEP     ${scene3d.uniforms.uSweep.value.toFixed(3)}`,
    `FPS       ${fps}`,
    `TIME      ${new Date().toTimeString().slice(0, 8)}`,
  ].join('\n');
  for (const a of anchors) {
    a.conf = Math.max(61, Math.min(99, a.conf + (Math.random() - 0.5) * 4));
    a.li.querySelector('.pct').textContent = a.lost ? '--%' : `${Math.round(a.conf)}%`;
  }
}, 250);

// ------------------------------------------------------------ discovered + dream jump
function updateDiscovered() {
  $('#discovered').textContent = `DISCOVERED ${String(state.seen.size).padStart(2, '0')}/${state.works.length}`;
}
$('#btn-dream').onclick = () => {
  const all = scope ? seriesWorks(scope) : state.works;
  const unseen = all.filter(w => !isSeen(w.id));
  const pool = unseen.length ? unseen : all;
  openWork(pool[(Math.random() * pool.length) | 0].id);
};

// ------------------------------------------------------------ series strip
// A row of all series (Paintings' sub-series grouped) so visitors can hop between them.
function buildStrip() {
  const strip = $('#strip');
  let html = `<a class="si home" href="#/" data-id="">◂ ALL SERIES</a>`;
  let group = null;
  for (const sr of leafSeries()) {
    if (sr.group !== group) {
      if (group) html += '</span>';
      group = sr.group || null;
      if (group) html += `<span class="sgrp"><span class="sg">${group.toUpperCase()}</span>`;
    }
    const c = seriesCover(sr.id);
    html += `<a class="si" href="#/s/${sr.id}" data-id="${sr.id}" title="${sr.name}"><img alt="" data-w="${c.id}"><span>${sr.name}</span><span class="n">${seriesWorks(sr.id).length}</span></a>`;
  }
  if (group) html += '</span>';
  strip.innerHTML = html;
  strip.querySelectorAll('img[data-w]').forEach(img => setThumb(img, state.works.find(w => w.id === img.dataset.w)));
  setScopeMarks();
  buildSeriesMenu();
}

// ------------------------------------------------------------ phones: series menu
function buildSeriesMenu() {
  const ul = $('#series-menu-list');
  let html = `<li><a href="#/" data-id=""><span class="sm-img all">ALL</span><span><b>All series</b><span class="dim">the whole scan</span></span></a></li>`;
  let group = null;
  for (const sr of leafSeries()) {
    if ((sr.group || null) !== group) { group = sr.group || null; if (group) html += `<li class="sm-group">${group}</li>`; }
    const c = seriesCover(sr.id);
    html += `<li class="${sr.group ? 'sub' : ''}"><a href="#/s/${sr.id}" data-id="${sr.id}"><img class="sm-img" alt="" data-w="${c.id}"><span><b>${sr.name}</b><span class="dim">${seriesWorks(sr.id).length} works</span></span></a></li>`;
  }
  ul.innerHTML = html;
  ul.querySelectorAll('img[data-w]').forEach(img => setThumb(img, state.works.find(w => w.id === img.dataset.w)));
  ul.querySelectorAll('a').forEach(a => a.onclick = () => { $('#series-menu').hidden = true; });
  markSeriesMenu();
}
function markSeriesMenu() {
  document.querySelectorAll('#series-menu-list a').forEach(a => a.classList.toggle('on', a.dataset.id === scope));
  $('#series-btn').textContent = `${scope ? seriesById(scope).name : 'ALL SERIES'} ▾`;
}
$('#series-btn').onclick = () => { $('#series-menu').hidden = false; };
$('#series-menu-close').onclick = () => { $('#series-menu').hidden = true; };

// ------------------------------------------------------------ phones: swipe between scans
// On phones a sideways swipe changes scan (dragging to rotate is turned off; the scan still turns by itself).
function phoneControls() {
  scene3d.controls.enableRotate = !phone();
  scene3d.controls.enableZoom = !phone();
}
let swipe = null;
const canvasEl = $('#scene');
canvasEl.addEventListener('pointerdown', e => { if (phone()) swipe = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvasEl.addEventListener('pointerup', e => {
  if (!swipe || busy) { swipe = null; return; }
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, dt = performance.now() - swipe.t;
  swipe = null;
  if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.3 || dt > 700) return;
  const n = state.scans.length;
  loadScan((current + (dx < 0 ? 1 : -1) + n) % n);
  $('#swipe-hint').hidden = true;
});
function showSwipeHint() {
  if (!phone()) return;
  try { if (localStorage.getItem('dc_swiped')) return; localStorage.setItem('dc_swiped', '1'); } catch { /* ignore */ }
  $('#swipe-hint').hidden = false;
  setTimeout(() => { $('#swipe-hint').hidden = true; }, 4000);
}
function setScopeMarks() {
  document.querySelectorAll('#strip .si').forEach(a => a.classList.toggle('on', a.dataset.id === scope));
}

function setScope(id) {
  id = seriesById(id) ? id : '';
  document.body.classList.toggle('in-series', !!id);
  document.querySelectorAll('#strip .si').forEach(a => a.classList.toggle('on', a.dataset.id === id));
  const info = $('#scope-info');
  if (id) {
    const sr = seriesById(id);
    info.innerHTML = `<b>${sr.name}</b> <span class="dim">· ${seriesWorks(id).length} works</span>${sr.description ? `<span class="desc">${sr.description}</span>` : ''}`;
  } else info.innerHTML = '';
  info.hidden = !id;
  if (id === scope) { markSeriesMenu(); return; }
  scope = id;
  markSeriesMenu();
  if (current >= 0 && !busy) buildAnchors(state.scans[current]);
}

// pixel trail for style D
let lastTrail = 0;
addEventListener('pointermove', e => {
  if (theme !== 'd' || viewerOpen() || performance.now() - lastTrail < 28) return;
  lastTrail = performance.now();
  const d = document.createElement('i');
  d.className = 'px-trail';
  d.style.left = `${Math.floor(e.clientX / 12) * 12}px`; d.style.top = `${Math.floor(e.clientY / 12) * 12}px`;
  d.style.background = Math.random() < 0.7 ? '#ff2bd6' : '#e9ff1f';
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 650);
});

function buildAboutSeries() {
  let html = '', group = null;
  for (const sr of leafSeries()) {
    if (sr.group !== group) {
      if (group) html += '</ul></li>';
      group = sr.group || null;
      if (group) html += `<li>${group}<ul>`;
    }
    html += `<li><a href="#/s/${sr.id}">${sr.name}</a> <span class="dim">· ${seriesWorks(sr.id).length}</span></li>`;
  }
  if (group) html += '</ul></li>';
  $('#about-series').innerHTML = html;
}

// ------------------------------------------------------------ pages + routing
// Works page: filter by series (Paintings has sub-series) and by tag. URL: #/works/<series-id or tag:name>
function buildWorksGrid(filter = '') {
  const grid = $('#works-grid'), bar = $('#works-filters'), info = $('#works-info');
  const groups = {};
  // series without works are hidden until something is tagged with them
  for (const s of state.series) if (state.works.some(w => w.series === s.id)) (groups[s.group || s.name] ||= []).push(s);
  const count = id => state.works.filter(w => w.series === id).length;
  const chip = (href, text, on, n) => `<a class="chip${on ? ' on' : ''}" href="${href}">${text}${n != null ? ` <span class="dim">${n}</span>` : ''}</a>`;
  let html = chip('#/works', 'ALL', !filter, state.works.length);
  for (const [g, list] of Object.entries(groups)) {
    if (list.length === 1 && !list[0].group) {
      const s = list[0];
      html += chip(`#/works/${s.id}`, s.name.toUpperCase(), filter === s.id, count(s.id));
    } else {
      const ids = list.map(s => s.id);
      const n = state.works.filter(w => ids.includes(w.series)).length;
      html += `<span class="chip-group">${chip(`#/works/group:${encodeURIComponent(g)}`, g.toUpperCase(), filter === `group:${g}`, n)}`;
      html += list.map(s => chip(`#/works/${s.id}`, s.name, filter === s.id, count(s.id))).join('') + '</span>';
    }
  }
  const tags = [...new Set(state.works.flatMap(w => w.tags || []))].sort();
  if (tags.length) html += `<span class="chip-group tags">${tags.map(t => chip(`#/works/tag:${encodeURIComponent(t)}`, '#' + t, filter === `tag:${t}`)).join('')}</span>`;
  bar.innerHTML = html;

  let works = state.works, heading = '', desc = '';
  if (filter.startsWith('tag:')) { const t = filter.slice(4); works = works.filter(w => (w.tags || []).includes(t)); heading = '#' + t; }
  else if (filter.startsWith('group:')) {
    const g = filter.slice(6); const ids = state.series.filter(s => s.group === g).map(s => s.id);
    works = works.filter(w => ids.includes(w.series)); heading = g;
  } else if (filter) {
    const s = state.series.find(x => x.id === filter);
    works = works.filter(w => w.series === filter); heading = s?.name || filter; desc = s?.description || '';
  }
  info.innerHTML = heading ? `<h2>${heading} <span class="dim">· ${works.length}</span></h2>${desc ? `<p>${desc}</p>` : ''}` : '';
  grid.innerHTML = '';
  for (const w of works) {
    const a = document.createElement('a');
    a.className = 'work-tile'; a.href = `#/work/${w.id}`; a.dataset.id = w.id;
    const sname = state.series.find(s => s.id === w.series)?.name || '';
    a.innerHTML = `<span class="tag">id: ${w.id} · ${w.hex}</span><img alt="${w.title}">
      <div class="meta"><span>${w.title}</span><span class="dim">${w.year || ''}</span></div>
      <div class="series dim">${sname}${(w.tags || []).map(t => ` #${t}`).join('')}</div>`;
    setThumb(a.querySelector('img'), w);
    grid.appendChild(a);
  }
  refreshGridSeen();
}
function refreshGridSeen() {
  document.querySelectorAll('.work-tile').forEach(t => t.classList.toggle('seen', isSeen(t.dataset.id)));
}

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [page, arg] = h.split('/');
  for (const id of ['works', 'about', 'contact']) $(`#page-${id}`).hidden = page !== id;
  if (page === 's') setScope(arg || '');
  else if (page === '') setScope('');
  else if (page === 'work') setScope(state.works.find(w => w.id === arg)?.series || scope);
  if (page === 'works') buildWorksGrid(decodeURIComponent(h.slice('works/'.length) || ''));
  if (page === 'work' && arg && state.works.some(w => w.id === arg)) openWork(arg, { fromRoute: true });
  else if (viewerOpen()) closeViewer({ fromRoute: true });
}
addEventListener('hashchange', route);
addEventListener('series-change', e => setScope(e.detail));
// a painting was decoded: show its real thumbnail from now on
addEventListener('decoded', () => {
  buildStrip();
  if (current >= 0 && !busy) buildAnchors(state.scans[current]);
  if (!$('#page-works').hidden) buildWorksGrid(decodeURIComponent(location.hash.replace(/^#\/?works\/?/, '')));
});
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || viewerOpen()) return;
  if (location.hash.startsWith('#/s/') || !location.hash || location.hash === '#/') { if (scope) location.hash = '#/'; return; }
  location.hash = scope ? `#/s/${scope}` : '#/';
});

boot().catch(err => { logLine(`> ERROR: ${err.message}`); console.error(err); });
