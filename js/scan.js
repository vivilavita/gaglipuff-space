// The 3D part: a point cloud made from a scan that assembles out of scattered dots,
// a scanner line that sweeps over it, a glitch mode, and an optional "solid" textured mesh.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const VERT = /* glsl */`
uniform float uTime, uAssemble, uSize, uSweep, uReveal, uGlitch, uPixelRatio, uDim, uMode, uTone;
uniform vec3 uSweepColor, uToneA, uToneB, uToneC;
attribute vec3 aColor;
attribute vec4 aRand;
varying vec3 vColor;
varying float vAlpha;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  float delay = aRand.w * 0.55;
  float t = clamp((uAssemble - delay) / 0.45, 0.0, 1.0);
  t = 1.0 - pow(1.0 - t, 3.0);
  vec3 scatter = position + (aRand.xyz * 2.0 - 1.0) * 3.5;
  scatter.y += sin(uTime * 0.6 + aRand.w * 30.0) * 0.25;
  vec3 p = mix(scatter, position, t);
  p += (aRand.xyz - 0.5) * 0.003 * sin(uTime * 2.0 + aRand.w * 50.0);

  // glitch: horizontal bands slide sideways
  float band = floor(position.y * 22.0) + floor(uTime * 8.0) * 7.0;
  float g = step(0.84, hash(band)) * uGlitch;
  p.x += g * (hash(band * 3.1) - 0.5) * 0.4;
  p.z += g * (hash(band * 5.7) - 0.5) * 0.15;

  // pixel mode: snap to a coarse grid so the scan looks like stacked pixels
  if (uMode > 0.5 && uMode < 1.5) p = floor(p / 0.016) * 0.016 + 0.008;
  float sw = smoothstep(0.03, 0.0, abs(position.y - uSweep)) * t;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float visible = step(aRand.w, uReveal);
  float modeSize = uMode > 0.5 && uMode < 1.5 ? 1.9 : (uMode > 2.5 ? 2.2 : (uMode > 1.5 ? 1.15 : 1.0));
  gl_PointSize = visible * uSize * modeSize * uPixelRatio * (1.0 + sw * 2.0) / max(-mv.z, 0.05);
  vec3 c = aColor * 1.12;
  // tone: map brightness onto a three-colour palette (dark → mid → light)
  float lum = dot(aColor, vec3(0.299, 0.587, 0.114));
  vec3 toned = lum < 0.5 ? mix(uToneA, uToneB, lum * 2.0) : mix(uToneB, uToneC, lum * 2.0 - 1.0);
  c = mix(c, toned, uTone);
  c = mix(c, uSweepColor, sw * 0.9);
  c = mix(c, vec3(1.0, 0.18, 0.39), g * 0.65);
  vColor = c;
  vAlpha = mix(0.25, 1.0, t) * uDim;
}`;

const FRAG = /* glsl */`
uniform float uMode;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c);
  if ((uMode < 0.5 || uMode > 1.5) && d > 0.25) discard;
  // ring mode: hollow circles
  if (uMode > 2.5 && d < 0.09) discard;
  gl_FragColor = vec4(vColor, vAlpha);
}`;

export class ScanScene {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.localClippingEnabled = true;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100);
    this.camera.position.set(1.6, 1.0, 2.4);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.06, autoRotate: true, autoRotateSpeed: 0.35,
      minDistance: 0.4, maxDistance: 7, enablePan: false, rotateSpeed: 0.6, zoomSpeed: 0.7 });
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.uniforms = {
      uTime: { value: 0 }, uAssemble: { value: 0 }, uSize: { value: 4.5 }, uSweep: { value: -2 },
      uReveal: { value: 0 }, uGlitch: { value: 0 }, uPixelRatio: { value: this.renderer.getPixelRatio() }, uDim: { value: 1 },
      uMode: { value: 0 }, uSweepColor: { value: new THREE.Color(0xb6ff3b) },
      uTone: { value: 0 }, uToneA: { value: new THREE.Color(0) }, uToneB: { value: new THREE.Color(0x808080) }, uToneC: { value: new THREE.Color(0xffffff) },
    };
    this.material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: true });
    this.points = null;
    this.solid = null;
    this.tweens = [];
    this.clock = new THREE.Clock();
    this.onFrame = () => {};
    this._tmp = new THREE.Vector3();
    addEventListener('resize', () => this.resize());
    this.resize();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // pull back on narrow screens so the whole scan fits
    this.camera.fov = w < h ? 60 : 42;
    this.camera.updateProjectionMatrix();
  }

  /** Fetch a .pts file, reporting progress 0..1. Returns { positions, colors, count }. */
  async fetchPoints(url, onProgress = () => {}) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const total = +res.headers.get('content-length') || 0;
    const reader = res.body.getReader();
    const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      if (total) onProgress(got / total);
    }
    const buf = new Uint8Array(got); let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    onProgress(1);
    const count = new DataView(buf.buffer).getUint32(0, true);
    const q = new Int16Array(buf.buffer, 4, count * 3);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < q.length; i++) positions[i] = q[i] / 32767;
    const colors = new Float32Array(count * 3);
    const cb = new Uint8Array(buf.buffer, 4 + count * 6, count * 3);
    for (let i = 0; i < cb.length; i++) colors[i] = cb[i] / 255;
    return { positions, colors, count };
  }

  setCloud({ positions, colors, count }) {
    if (this.points) { this.group.remove(this.points); this.points.geometry.dispose(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    const rnd = new Float32Array(count * 4);
    for (let i = 0; i < rnd.length; i++) rnd[i] = Math.random();
    g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
    g.computeBoundingSphere();
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.group.add(this.points);
    this.cloud = { positions, count };
  }

  /** Pick n well-spread points on the cloud to pin tracking boxes to. */
  pickAnchors(n, limit = 0.92) {
    const { positions, count } = this.cloud;
    const cand = [];
    for (let i = 0; i < 2500; i++) {
      const k = (Math.random() * count) | 0;
      cand.push(new THREE.Vector3(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]));
    }
    // keep away from the outer 8% so boxes sit on the subject, not on stray edge points
    const inner = cand.filter(v => Math.abs(v.x) < limit && Math.abs(v.z) < limit);
    const pool = inner.length > n * 4 ? inner : cand;
    const out = [pool[0]];
    while (out.length < n) {
      let best = null, bestD = -1;
      for (const c of pool) {
        let d = Infinity;
        for (const o of out) d = Math.min(d, c.distanceToSquared(o));
        if (d > bestD) { bestD = d; best = c; }
      }
      out.push(best);
    }
    return out;
  }

  /** Screen position of a point given in scan space. */
  project(v) {
    const p = this._tmp.copy(v).applyMatrix4(this.group.matrixWorld);
    const depth = p.distanceTo(this.camera.position);
    p.project(this.camera);
    return { x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight, visible: p.z < 1 && Math.abs(p.x) < 1.2 && Math.abs(p.y) < 1.2, depth };
  }

  tween(key, to, duration, ease = t => 1 - Math.pow(1 - t, 3)) {
    this.tweens = this.tweens.filter(t => t.key !== key);
    const u = this.uniforms[key];
    return new Promise(resolve => this.tweens.push({ key, u, from: u.value, to, start: performance.now(), duration, ease, resolve }));
  }

  async loadSolid(scan) {
    if (this.solid?.userData.id === scan.id) return this.solid;
    this.clearSolid();
    const gltf = await new GLTFLoader().loadAsync(`assets/scans/${scan.id}.glb`);
    const root = gltf.scene;
    const s = 1 / scan.scale;
    root.scale.setScalar(s);
    root.position.set(-scan.centre[0] * s, -scan.centre[1] * s, -scan.centre[2] * s);
    this.clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), -1.05);
    root.traverse(o => {
      if (o.isMesh) {
        const map = o.material.map;
        o.material.dispose();
        o.material = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, clippingPlanes: [this.clip], transparent: true, opacity: 0.92 });
      }
    });
    root.userData.id = scan.id;
    this.solid = root;
    this.group.add(root);
    return root;
  }

  clearSolid() {
    if (!this.solid) return;
    this.group.remove(this.solid);
    this.solid.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); } });
    this.solid = null;
  }

  tick() {
    const now = performance.now();
    const t = this.clock.getElapsedTime();
    this.uniforms.uTime.value = t;
    // scanner line: sweeps bottom to top every 7 s
    this.uniforms.uSweep.value = ((t % 7) / 7) * 2.4 - 1.2;
    this.tweens = this.tweens.filter(tw => {
      const k = Math.min(1, (now - tw.start) / tw.duration);
      tw.u.value = tw.from + (tw.to - tw.from) * tw.ease(k);
      if (k >= 1) { tw.resolve(); return false; }
      return true;
    });
    // solid mesh reveal follows its own clip plane, driven from outside via revealSolid
    if (this.solidAnim) {
      const k = Math.min(1, (now - this.solidAnim.start) / this.solidAnim.dur);
      const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.clip.constant = this.solidAnim.from + (this.solidAnim.to - this.solidAnim.from) * e;
      if (k >= 1) { const done = this.solidAnim.done; this.solidAnim = null; done?.(); }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.onFrame(t);
  }

  setLook({ bg, mode, sweep, tone }) {
    this.renderer.setClearColor(bg, 1);
    this.uniforms.uMode.value = mode;
    this.uniforms.uSweepColor.value.set(sweep);
    this.uniforms.uTone.value = tone ? 1 : 0;
    if (tone) { this.uniforms.uToneA.value.set(tone[0]); this.uniforms.uToneB.value.set(tone[1]); this.uniforms.uToneC.value.set(tone[2]); }
  }

  /** Glide the camera close to a point, remembering where it was. */
  flyTo(target, dur = 900) {
    const cam = this.camera, ctl = this.controls;
    if (!this.home) this.home = { pos: cam.position.clone(), target: ctl.target.clone() };
    const dir = cam.position.clone().sub(target).normalize();
    return this._glide(target.clone().add(dir.multiplyScalar(0.45)), target.clone(), dur);
  }

  flyHome(dur = 1200) {
    if (!this.home) return Promise.resolve();
    const h = this.home; this.home = null;
    return this._glide(h.pos, h.target, dur);
  }

  _glide(pos, target, dur) {
    const cam = this.camera, ctl = this.controls;
    const p0 = cam.position.clone(), t0 = ctl.target.clone(), start = performance.now();
    ctl.autoRotate = false;
    return new Promise(done => {
      const step = () => {
        const k = Math.min(1, (performance.now() - start) / dur);
        const e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        cam.position.lerpVectors(p0, pos, e);
        ctl.target.lerpVectors(t0, target, e);
        if (k < 1) requestAnimationFrame(step); else { ctl.autoRotate = !this.home; done(); }
      };
      step();
    });
  }

  revealSolid(show, dur = 2600) {
    if (!this.clip) return Promise.resolve();
    return new Promise(done => {
      this.solidAnim = { from: this.clip.constant, to: show ? 1.1 : -1.1, start: performance.now(), dur, done };
    });
  }
}
