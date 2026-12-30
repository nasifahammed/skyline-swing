/** The visible web: a vibrating, sagging strand, a splat where it sticks, and a ghost that drifts away on release. */
import * as THREE from 'three';
import { GLSL_ATMOSPHERE, G } from '../render/surface.js';
import { clamp } from '../core/random.js';

const N = 56, GHOSTS = 3, SPLATS = 8;

class Strand {
  constructor() {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(N * 2 * 3); this.uv = new Float32Array(N * 2 * 2); const ix = [];
    for (let i = 0; i < N; i++) { this.uv.set([i / (N - 1), 0, i / (N - 1), 1], i * 4); if (i) ix.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1); }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2)); g.setIndex(ix);
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uFog: G.uFog, uSkyCube: G.uSkyCube, uSunColor: G.uSunColor, uAlpha: { value: 1 }, uLength: { value: 10 }, uGlow: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vP; void main() { vUv = uv; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */`${GLSL_ATMOSPHERE}
        varying vec2 vUv; varying vec3 vP; uniform vec3 uSunColor; uniform float uAlpha, uLength, uGlow;
        void main() {
          // Three filaments twisted round each other, resolved only up close.
          float s = vUv.x * uLength * 9.0, y = vUv.y * 2.0 - 1.0, a = 0.0;
          for (int i = 0; i < 3; i++) { float c = 0.34 * sin(s + float(i) * 2.094); a = max(a, smoothstep(0.42, 0.12, abs(y - c)) * (0.65 + 0.35 * cos(s + float(i) * 2.094))); }
          a = mix(0.62 * smoothstep(1.0, 0.5, abs(y)), a, clamp(1.0 - fwidth(s) * 0.4, 0.0, 1.0));
          vec3 col = vec3(0.75) * (0.35 + uSunColor * 0.09) + uGlow * vec3(1.0, 0.98, 0.95);
          gl_FragColor = vec4(atmosphere(col, vP), a * uAlpha);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.material); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
  }
  /** Camera-facing ribbon through the points, never thinner than about a pixel. */
  draw(points, camera, width) {
    let len = 0;
    for (let i = 0; i < N; i++) {
      const p = points[i], a = points[Math.max(0, i - 1)], b = points[Math.min(N - 1, i + 1)];
      _d.subVectors(b, a).normalize(); _v.subVectors(camera.position, p); const dist = _v.length(); _s.crossVectors(_d, _v).normalize().multiplyScalar(Math.max(width, dist * 0.0011));
      this.pos[i * 6] = p.x + _s.x; this.pos[i * 6 + 1] = p.y + _s.y; this.pos[i * 6 + 2] = p.z + _s.z; this.pos[i * 6 + 3] = p.x - _s.x; this.pos[i * 6 + 4] = p.y - _s.y; this.pos[i * 6 + 5] = p.z - _s.z;
      if (i) len += p.distanceTo(points[i - 1]);
    }
    this.material.uniforms.uLength.value = len; this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}
const _d = new THREE.Vector3(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _side = new THREE.Vector3(), _up = new THREE.Vector3();

export class WebLine {
  constructor() {
    this.group = new THREE.Group(); this.group.name = 'web';
    this.live = new Strand(); this.ghosts = Array.from({ length: GHOSTS }, () => Object.assign(new Strand(), { life: 0, vel: [] })); this.points = Array.from({ length: N }, () => new THREE.Vector3());
    for (const g of this.ghosts) { g.points = Array.from({ length: N }, () => new THREE.Vector3()); g.vel = Array.from({ length: N }, () => new THREE.Vector3()); }
    this.group.add(this.live.mesh, ...this.ghosts.map((g) => g.mesh));
    const mat = new THREE.MeshBasicMaterial({ map: splatTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0xcfd2d4, side: THREE.DoubleSide });
    this.splats = Array.from({ length: SPLATS }, () => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat.clone()); m.visible = false; m.life = 0; this.group.add(m); return m; });
    this.next = 0; this.nextGhost = 0; this.shoot = 0; this.pluck = 0; this.time = 0;
  }
  attach(p, n) {
    this.shoot = 0; this.pluck = 1;
    const s = this.splats[this.next++ % SPLATS]; s.visible = true; s.life = 14; s.position.set(p.x + n.x * 0.04, p.y + n.y * 0.04, p.z + n.z * 0.04); _a.set(s.position.x + n.x, s.position.y + n.y, s.position.z + n.z); s.lookAt(_a); s.rotateZ(Math.random() * 6); s.scale.setScalar(0.1);
  }
  release() {
    if (!this.live.mesh.visible) return;
    const g = this.ghosts[this.nextGhost++ % GHOSTS]; g.life = 0.9; g.mesh.visible = true;
    g.points.forEach((p, i) => { p.copy(this.points[i]); const u = i / (N - 1); g.vel[i].set((Math.sin(i * 1.7) * 1.2), (1 - u) * 4, Math.cos(i * 2.3) * 1.2).multiplyScalar(1 - u * 0.9); });
    this.live.mesh.visible = false;
  }
  update(dt, web, hand, camera) {
    this.time += dt; this.pluck *= Math.exp(-4.2 * dt);
    for (const g of this.ghosts) if (g.life > 0) {
      g.life -= dt; g.mesh.visible = g.life > 0; if (!g.mesh.visible) continue;
      g.points.forEach((p, i) => { const u = i / (N - 1); g.vel[i].y -= 13 * dt * (1 - u); g.vel[i].multiplyScalar(Math.exp(-1.3 * dt)); p.addScaledVector(g.vel[i], dt); });
      g.material.uniforms.uAlpha.value = clamp(g.life / 0.6, 0, 1) * 0.8; g.draw(g.points, camera, 0.02);
    }
    for (const s of this.splats) if (s.visible) { s.life -= dt; const k = s.scale.x; s.scale.setScalar(k + (1.5 - k) * (1 - Math.exp(-22 * dt))); s.material.opacity = clamp(s.life / 3, 0, 0.9); s.visible = s.life > 0; }

    this.live.mesh.visible = web.attached; if (!web.attached) return;
    this.shoot = Math.min(1, this.shoot + dt / 0.075);
    // Path: hand, any corners the line bends round, anchor.
    const path = [hand, ...web.pivots.slice().reverse().map((q) => _tmp[web.pivots.indexOf(q)].set(q.p.x, q.p.y, q.p.z))], seg = []; let total = 0;
    for (let i = 1; i < path.length; i++) { const l = path[i].distanceTo(path[i - 1]); seg.push(l); total += l; }
    const slack = web.taut ? 0 : clamp(web.length - path[0].distanceTo(path[1]) + 0.6, 0, 8);
    _d.subVectors(path[1], path[0]).normalize(); _side.crossVectors(_d, _up.set(0, 1, 0)); if (_side.lengthSq() < 1e-4) _side.set(1, 0, 0); _side.normalize(); _up.crossVectors(_side, _d);
    for (let i = 0; i < N; i++) {
      const u = (i / (N - 1)) * this.shoot; let s = u * total, k = 0; while (k < seg.length - 1 && s > seg[k]) s -= seg[k++];
      const w = clamp(s / seg[k], 0, 1), p = this.points[i].lerpVectors(path[k], path[k + 1], w);
      if (k === 0) { // standing waves after the shot, a low hum under load, sag when slack
        const env = Math.sin(Math.PI * w), a = this.pluck * 0.42 * (1 - 0.6 * Math.min(1, web.tension)) + 0.008 * web.tension;
        p.addScaledVector(_side, env * a * Math.sin(w * 21 - this.time * 46)); p.addScaledVector(_up, env * a * 0.7 * Math.cos(w * 15 - this.time * 39)); p.y -= env * slack * 0.32;
        if (this.shoot < 1) { p.addScaledVector(_side, Math.sin(w * 30) * 0.16 * w * (1 - this.shoot)); }
      }
    }
    const m = this.live.material.uniforms; m.uAlpha.value = 0.95; m.uGlow.value = this.pluck * 0.5;
    this.live.draw(this.points, camera, 0.021 - 0.005 * Math.min(1, web.tension));
  }
}
const _tmp = Array.from({ length: 6 }, () => new THREE.Vector3());

function splatTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'); g.translate(S / 2, S / 2); g.strokeStyle = '#fff'; g.lineCap = 'round';
  const arms = Array.from({ length: 13 }, (_, i) => ({ a: (i / 13) * Math.PI * 2 + Math.sin(i * 7.3) * 0.16, r: S * (0.3 + 0.18 * Math.abs(Math.sin(i * 3.1))) }));
  g.lineWidth = 2.6; for (const { a, r } of arms) { g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(Math.cos(a + 0.12) * r * 0.5, Math.sin(a + 0.12) * r * 0.5, Math.cos(a) * r, Math.sin(a) * r); g.stroke(); }
  g.lineWidth = 1.5; for (const k of [0.22, 0.42, 0.63, 0.83]) { g.beginPath(); arms.forEach(({ a, r }, i) => { const n = arms[(i + 1) % arms.length], b = n.a + (i === arms.length - 1 ? Math.PI * 2 : 0), m = (a + b) / 2, q = (r + n.r) / 2 * k * 0.8; g.moveTo(Math.cos(a) * r * k, Math.sin(a) * r * k); g.quadraticCurveTo(Math.cos(m) * q, Math.sin(m) * q, Math.cos(b) * n.r * k, Math.sin(b) * n.r * k); }); g.stroke(); }
  g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 9, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
}
