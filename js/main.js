import { ScanScene } from './scan.js';
import { initViewer, openWork, closeViewer, viewerOpen } from './viewer.js';
import { state, markSeen, isSeen, onSeen, rand, shuffle, scramble } from './state.js';

const $ = s => document.querySelector(s);
const ANCHORS_PER_SCAN = 7;
// where each scan was made; unknown ones show as ??
const GEO = {
  burdurpunk: [37.7203, 30.2908],
  kadikoy: [40.9910, 29.0270],
  mycave: null,
};

const scene3d = new ScanScene($('#scene'));
let current = -1, busy = false, anchors = [], solidOn = false, glitchOn = false;
let theme = 'a';

// ------------------------------------------------------------ styles (A = scan, C = blue.exe)
const THEMES = {
  a: { name: 'SCAN', bg: 0x000000, mode: 0, sweep: 0xb6ff3b },
  c: { name: 'BLUE.EXE', bg: 0x1626ff, mode: 1, sweep: 0xffffff },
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
  // each scan gets its own set of works pinned to it
  const order = shuffle(works.map(w => w.id), 11);
  scans.forEach((s, i) => { s.works = order.slice(i * ANCHORS_PER_SCAN, (i + 1) * ANCHORS_PER_SCAN); });

  buildSeriesNav();
  buildAboutSeries();
  buildScanButtons();
  initViewer();
  updateDiscovered();
  onSeen(() => { updateDiscovered(); refreshSeenMarks(); });
  scramble($('.brand-name'), 'DENIZ CAGLI', 1400);

  await loadScan(0, true);
  $('#loader').classList.add('done');
  setTimeout(() => $('#loader').remove(), 1400);
  route();
}

function buildScanButtons() {
  const box = $('#scan-buttons');
  state.scans.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'btn'; b.textContent = `${String(i + 1).padStart(2, '0')} ${s.id.toUpperCase()}`;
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
    if (first) logLine(`> ${ANCHORS_PER_SCAN} objects detected. tracking.`);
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

function buildAnchors(scan) {
  clearAnchors();
  const pts = scene3d.pickAnchors(scan.works.length);
  const geo = GEO[scan.id];
  scan.works.forEach((wid, k) => {
    const w = state.works.find(x => x.id === wid);
    const v = pts[k];
    const r = rand(k + scan.id.length * 31);
    const hh = String((r() * 24) | 0).padStart(2, '0'), mm = String((r() * 60) | 0).padStart(2, '0');
    const date = `${String(1 + (r() * 28 | 0)).padStart(2, '0')}-${String(1 + (r() * 12 | 0)).padStart(2, '0')}-${2022 + (r() * 3 | 0)}`;
    const coord = geo ? `${(geo[0] + v.z * 0.0004).toFixed(4)} N ${(geo[1] + v.x * 0.0004).toFixed(4)} E` : '??.???? N ??.???? E';

    const box = document.createElement('div');
    box.className = 'trk';
    box.innerHTML = `<i class="h1"></i><i class="h2"></i><span class="cross"></span><span class="lbl"></span>`;
    const lbl = box.querySelector('.lbl');
    const baseLabel = `id: ${String(k + 1).padStart(2, '0')}  Name: ${w.title === 'Untitled' ? w.id : w.title}  ${hh}:${mm}  ${date}<span class="more"><br>Coordinates: ${coord}</span>`;
    lbl.innerHTML = baseLabel;

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `<img src="assets/thumbs/${w.id}.webp" alt="${w.title}" loading="lazy"><div class="meta">${w.id} · ${w.hex}</div>`;

    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); dot.setAttribute('r', 2);
    svg.append(line, dot);

    const li = document.createElement('li');
    li.innerHTML = `<span class="sw" style="background:${w.hex}"></span><span>${w.id} ${w.title === 'Untitled' ? '' : w.title}</span><span class="pct"></span>`;
    list.appendChild(li);

    const open = () => openWork(w.id);
    box.onclick = card.onclick = li.onclick = open;
    layer.append(box, card);
    // stagger in
    box.style.opacity = card.style.opacity = 0;
    setTimeout(() => { box.style.opacity = card.style.opacity = 1; }, k * 140);

    anchors.push({ v, w, box, lbl, baseLabel, card, line, dot, li, conf: 80 + r() * 19, phase: r() * 10, lost: false, seed: r() });
  });
  refreshSeenMarks();
}

function clearAnchors() {
  for (const a of anchors) { a.box.remove(); a.card.remove(); a.line.remove(); a.dot.remove(); a.li.remove(); }
  anchors = [];
}

function refreshSeenMarks() {
  for (const a of anchors) a.card.classList.toggle('seen', isSeen(a.w.id));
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
  const cardW = narrow ? 64 : 96, cardH = cardW + 16;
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

    // card floats outward from the screen centre
    let dx = p.x - cx, dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const R = narrow ? 70 : 130 + 30 * Math.sin(a.phase);
    let kx = p.x + dx * R - cardW / 2, ky = p.y + dy * R - cardH / 2;
    kx = Math.max(10, Math.min(right - cardW, kx));
    ky = Math.max(70, Math.min(H() - 60 - cardH, ky));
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
  const all = focusWorks();
  const unseen = all.filter(w => !isSeen(w.id));
  const pool = unseen.length ? unseen : all;
  openWork(pool[(Math.random() * pool.length) | 0].id);
};

// ------------------------------------------------------------ series chooser
// Top level = series without a group, plus one entry per group (Paintings) with its sub-series under it.
let focus = { key: '', ids: null };   // ids: series ids shown in the 3D view, null = all

function seriesTree() {
  const used = state.series.filter(s => state.works.some(w => w.series === s.id));
  const out = [];
  for (const s of used) {
    if (!s.group) { out.push({ key: s.id, name: s.name, ids: [s.id], href: `#/works/${s.id}` }); continue; }
    let g = out.find(o => o.group === s.group);
    if (!g) { g = { key: `group:${s.group}`, group: s.group, name: s.group, ids: [], href: `#/works/group:${encodeURIComponent(s.group)}`, subs: [] }; out.push(g); }
    g.ids.push(s.id);
    g.subs.push({ key: s.id, name: s.name, ids: [s.id], href: `#/works/${s.id}` });
  }
  for (const o of out) o.n = state.works.filter(w => o.ids.includes(w.series)).length;
  for (const o of out) for (const c of o.subs || []) c.n = state.works.filter(w => w.series === c.key).length;
  return out;
}

const focusWorks = () => focus.ids ? state.works.filter(w => focus.ids.includes(w.series)) : state.works;

function buildSeriesNav() {
  const ul = $('#series-list');
  const item = (e, sub = false) => {
    const li = document.createElement('li');
    li.className = sub ? 'sub' : '';
    li.dataset.key = e.key;
    li.innerHTML = `<button type="button" title="${e.name}">${e.name}</button><span class="n">${e.n}</span><a href="${e.href}" title="See all ${e.name} works">GRID→</a>`;
    li.querySelector('button').onclick = () => setFocus(e.key, e.ids);
    ul.appendChild(li);
  };
  item({ key: '', name: 'ALL', n: state.works.length, ids: null, href: '#/works' });
  for (const e of seriesTree()) { item(e); (e.subs || []).forEach(c => item(c, true)); }
  markFocus();
}

function markFocus() {
  document.querySelectorAll('#series-list li').forEach(li => li.classList.toggle('on', li.dataset.key === focus.key));
}

/** Pin works from the chosen series onto the scans (each scan gets a different slice). */
function setFocus(key, ids) {
  focus = { key, ids };
  markFocus();
  const pool = shuffle(focusWorks().map(w => w.id), 11);
  state.scans.forEach((s, i) => {
    const n = Math.min(ANCHORS_PER_SCAN, pool.length);
    s.works = Array.from({ length: n }, (_, k) => pool[(i * ANCHORS_PER_SCAN + k) % pool.length]);
  });
  if (current >= 0 && !busy) buildAnchors(state.scans[current]);
}

function buildAboutSeries() {
  $('#about-series').innerHTML = seriesTree().map(e =>
    `<li><a href="${e.href}">${e.name}</a> <span class="dim">· ${e.n}</span>${e.subs ? `<ul>${e.subs.map(c =>
      `<li><a href="${c.href}">${c.name}</a> <span class="dim">· ${c.n}</span></li>`).join('')}</ul>` : ''}</li>`).join('');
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
    a.innerHTML = `<span class="tag">id: ${w.id} · ${w.hex}</span><img src="assets/thumbs/${w.id}.webp" alt="${w.title}" loading="lazy">
      <div class="meta"><span>${w.title}</span><span class="dim">${w.year || ''}</span></div>
      <div class="series dim">${sname}${(w.tags || []).map(t => ` #${t}`).join('')}</div>`;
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
  if (page === 'works') buildWorksGrid(decodeURIComponent(h.slice('works/'.length) || ''));
  if (page === 'work' && arg && state.works.some(w => w.id === arg)) openWork(arg, { fromRoute: true });
  else if (viewerOpen()) closeViewer({ fromRoute: true });
}
addEventListener('hashchange', route);
addEventListener('keydown', e => {
  if (e.key === 'Escape' && location.hash && location.hash !== '#/') location.hash = '#/';
});

boot().catch(err => { logLine(`> ERROR: ${err.message}`); console.error(err); });
