/** Particles. Air is stateless and lives in the vertex shader; bursts, steam and trails share fixed pools. */
import * as THREE from 'three';
import { G, GLSL_ATMOSPHERE } from '../render/surface.js';
import { clamp, damp, smoothstep } from '../core/random.js';

const BURST = 420, STEAM = 8, PUFFS = 12, TRAIL = 40;
const WRAP = 'vec3 wrap(vec3 p, vec3 c, float s) { return c + (fract((p - c) / s + 0.5) - 0.5) * s; }';

export class Particles {
  constructor(layout) {
    this.layout = layout; this.group = new THREE.Group(); this.group.name = 'particles'; this.vel = new THREE.Vector3();
    this.air(900); this.wind(150); this.bursts(); this.steam(); this.trails = [this.trail(), this.trail()];
    this.group.traverse((o) => { o.frustumCulled = false; o.layers.set(1); });
  }
  scale(k) { this.dust.geometry.setDrawRange(0, Math.round(900 * Math.min(1, k))); this.streaks.geometry.instanceCount = Math.round(150 * Math.min(1, k)); }

  air(n) {
    const p = new Float32Array(n * 3), s = new Float32Array(n); for (let i = 0; i < n; i++) { p.set([Math.random() * 60, Math.random() * 60, Math.random() * 60], i * 3); s[i] = Math.random(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aS', new THREE.BufferAttribute(s, 1));
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: G.uTime, uSun: G.uSun, uSunColor: G.uSunColor, uPx: { value: 900 } },
      vertexShader: `attribute float aS; uniform float uTime, uPx; uniform vec3 uSun; varying float vA; ${WRAP}
        void main() { vec3 q = position + vec3(uTime * (0.5 + aS), sin(uTime * 0.4 + aS * 40.0) * 0.8 - uTime * 0.08, uTime * 0.3); q = wrap(q, cameraPosition, 60.0); vec4 v = viewMatrix * vec4(q, 1.0); float d = -v.z;
          float back = pow(max(dot(normalize(q - cameraPosition), uSun), 0.0), 6.0); vA = (0.05 + 0.5 * back) * smoothstep(1.0, 3.0, d) * smoothstep(30.0, 16.0, d) * smoothstep(0.0, 2.0, q.y);
          gl_Position = projectionMatrix * v; gl_PointSize = clamp((0.010 + 0.014 * aS) * uPx / d, 1.2, 9.0); }`,
      fragmentShader: 'varying float vA; uniform vec3 uSunColor; void main() { float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(uSunColor * 0.5 + 0.2, vA * smoothstep(0.5, 0.1, r)); }',
    }));
    this.group.add(this.dust);
  }

  /** Streaks of air rushing past at speed. */
  wind(n) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = n;
    const o = new Float32Array(n * 4); for (let i = 0; i < n * 4; i++) o[i] = Math.random(); g.setAttribute('aO', new THREE.InstancedBufferAttribute(o, 4));
    this.streaks = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: G.uTime, uVel: { value: new THREE.Vector3() }, uK: { value: 0 }, uFocus: G.uFocus },
      vertexShader: `attribute vec4 aO; uniform vec3 uVel, uFocus; uniform float uTime, uK; varying float vA; varying vec2 vU; ${WRAP}
        void main() { float sp = max(length(uVel), 0.01); vec3 d = uVel / sp; vec3 q = wrap(aO.xyz * 34.0 + vec3(0.0, uTime * 0.2, 0.0), cameraPosition + d * 8.0, 34.0); vec3 p = q - d * position.x * sp * 0.045 * (0.5 + aO.w);
          vec3 side = normalize(cross(d, cameraPosition - p) + 1e-4); float dist = distance(p, cameraPosition); p += side * position.y * 0.007 * (0.6 + dist * 0.09);
          float axis = length(cross(d, q - uFocus)); vA = uK * smoothstep(1.6, 5.0, axis) * smoothstep(1.5, 4.0, dist) * smoothstep(17.0, 9.0, dist) * (0.3 + 0.7 * aO.w); vU = position.xy; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: 'varying float vA; varying vec2 vU; void main() { gl_FragColor = vec4(vec3(1.6), vA * 0.34 * sin(vU.x * 3.1416) * (1.0 - vU.y * vU.y)); }',
    })); this.group.add(this.streaks);
  }

  bursts() {
    const g = new THREE.BufferGeometry(); this.bp = new Float32Array(BURST * 3); this.bc = new Float32Array(BURST * 4); this.bs = new Float32Array(BURST); this.pool = Array.from({ length: BURST }, () => ({ life: 0, v: new THREE.Vector3() })); this.next = 0;
    g.setAttribute('position', new THREE.BufferAttribute(this.bp, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aC', new THREE.BufferAttribute(this.bc, 4).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aS', new THREE.BufferAttribute(this.bs, 1).setUsage(THREE.DynamicDrawUsage));
    this.puffs = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uFog: G.uFog, uSkyCube: G.uSkyCube, uPx: { value: 900 } },
      vertexShader: 'attribute vec4 aC; attribute float aS; varying vec4 vC; varying vec3 vP; uniform float uPx; void main() { vC = aC; vP = position; vec4 v = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * v; gl_PointSize = min(aS * uPx / max(-v.z, 0.3), 260.0); }',
      fragmentShader: `${GLSL_ATMOSPHERE} varying vec4 vC; varying vec3 vP; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(atmosphere(vC.rgb, vP), vC.a * pow(max(1.0 - r, 0.0), 1.4)); }`,
    })); this.group.add(this.puffs);
  }
  emit(x, y, z, vx, vy, vz, o) {
    const i = this.next++ % BURST, p = this.pool[i]; p.life = p.max = o.life; p.v.set(vx, vy, vz); p.drag = o.drag; p.fall = o.fall; p.size = o.size; p.grow = o.grow; p.a = o.alpha; p.c = o.color; this.bp.set([x, y, z], i * 3);
  }
  land(p, impact, amount) {
    const n = Math.round((6 + Math.min(impact, 45)) * amount), y = p.y - 0.9, k = 0.25 + G.uSunColor.value.g * 0.035;
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, s = (1.5 + Math.random() * 3) * (0.4 + impact * 0.035); this.emit(p.x + Math.sin(a) * 0.25, y, p.z + Math.cos(a) * 0.25, Math.sin(a) * s, 0.4 + Math.random() * 1.1, Math.cos(a) * s, { life: 0.5 + Math.random() * 0.7, drag: 3.4, fall: 0.6, size: 0.16 + Math.random() * 0.2, grow: 1.4, alpha: 0.2, color: [0.62 * k, 0.58 * k, 0.52 * k] }); }
  }
  webHit(p, n, amount) {
    for (let i = 0; i < 20 * amount; i++) { const s = 2 + Math.random() * 5, r = () => (Math.random() - 0.5) * 1.6; this.emit(p.x + n.x * 0.1, p.y + n.y * 0.1, p.z + n.z * 0.1, (n.x + r()) * s, (n.y + r()) * s, (n.z + r()) * s, { life: 0.25 + Math.random() * 0.45, drag: 3, fall: 7, size: 0.05 + Math.random() * 0.09, grow: 0.1, alpha: 0.8, color: [1.5, 1.5, 1.55] }); }
    for (let i = 0; i < 6 * amount; i++) this.emit(p.x + n.x * 0.2, p.y, p.z + n.z * 0.2, n.x * 1.4 + Math.random() - 0.5, -0.4, n.z * 1.4 + Math.random() - 0.5, { life: 0.8, drag: 2.5, fall: 1, size: 0.4, grow: 1.6, alpha: 0.14, color: [0.6, 0.57, 0.52] });
  }
  splash(p) { for (let i = 0; i < 90; i++) { const a = Math.random() * 6.28, s = Math.random() * 5; this.emit(p.x, -3, p.z, Math.sin(a) * s, 4 + Math.random() * 9, Math.cos(a) * s, { life: 0.8 + Math.random() * 0.7, drag: 0.6, fall: 16, size: 0.12 + Math.random() * 0.25, grow: 0.6, alpha: 0.55, color: [0.9, 1, 1.1] }); } }

  /** Steam from manholes at the junctions nearest the player. */
  steam() {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = STEAM * PUFFS;
    this.vents = new Float32Array(STEAM * PUFFS * 4); g.setAttribute('aV', new THREE.InstancedBufferAttribute(this.vents, 4).setUsage(THREE.DynamicDrawUsage)); this.ventAt = null;
    this.vapour = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTime: G.uTime, uFog: G.uFog, uSkyCube: G.uSkyCube, uSun: G.uSun, uSunColor: G.uSunColor },
      vertexShader: `attribute vec4 aV; uniform float uTime; varying vec2 vU; varying float vA; varying vec3 vP;
        void main() { float t = fract(uTime * 0.21 + aV.w), s = 0.25 + t * 1.5, r = aV.w * 37.0 + t * 1.3; vec3 c = aV.xyz + vec3(t * t * 1.9 + sin(uTime * 0.7 + aV.w * 20.0) * 0.2 * t, 0.15 + t * 3.8, t * t * 0.8); vec2 q = mat2(cos(r), sin(r), -sin(r), cos(r)) * position.xy; vec4 v = viewMatrix * vec4(c, 1.0); v.xy += q * s; vP = c; vU = position.xy; vA = smoothstep(0.0, 0.12, t) * pow(1.0 - t, 1.5) * smoothstep(1.0, 4.0, -v.z) * step(-50.0, aV.y); gl_Position = projectionMatrix * v; }`,
      fragmentShader: `${GLSL_ATMOSPHERE} varying vec2 vU; varying float vA; varying vec3 vP; uniform vec3 uSun, uSunColor; void main() { float r = 1.0 - dot(vU, vU); if (r <= 0.0) discard; float back = pow(max(dot(normalize(vP - cameraPosition), uSun), 0.0), 4.0); gl_FragColor = vec4(atmosphere(textureLod(uSkyCube, vec3(0.0, 1.0, 0.0), 4.0).rgb * 0.7 + uSunColor * (0.05 + 0.25 * back), vP), r * r * vA * 0.2); }`,
    })); this.group.add(this.vapour);
  }
  placeVents(p) {
    if (this.ventAt && Math.hypot(p.x - this.ventAt.x, p.z - this.ventAt.z) < 25) return; this.ventAt = { x: p.x, z: p.z };
    const spots = []; for (const a of this.layout.avenues) for (const s of this.layout.streets) if ((a.i * 7 + s.j * 5) % 3 === 0) spots.push([a.x + a.w * 0.22, s.z + s.w * 0.5 + 7]);
    spots.sort((q, r) => Math.hypot(q[0] - p.x, q[1] - p.z) - Math.hypot(r[0] - p.x, r[1] - p.z));
    for (let i = 0; i < STEAM; i++) for (let k = 0; k < PUFFS; k++) this.vents.set([spots[i][0], 0, spots[i][1], k / PUFFS + i * 0.013], (i * PUFFS + k) * 4); this.vapour.geometry.attributes.aV.needsUpdate = true;
  }

  /** A fading ribbon behind a foot or hand, shown only at speed. */
  trail() {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(TRAIL * 6), al = new Float32Array(TRAIL * 2), ix = []; for (let i = 1; i < TRAIL; i++) ix.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aA', new THREE.BufferAttribute(al, 1).setUsage(THREE.DynamicDrawUsage)); g.setIndex(ix);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: 'attribute float aA; varying float vA; void main() { vA = aA; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying float vA; void main() { gl_FragColor = vec4(1.7, 1.62, 1.5, vA); }' }));
    this.group.add(m); return { m, pos, al, pts: [], k: 0 };
  }
  drawTrail(t, at, dt, k, camera) {
    t.k += (k - t.k) * damp(5, dt); t.pts.unshift({ x: at.x, y: at.y, z: at.z, k: t.k }); t.pts.length = Math.min(t.pts.length, TRAIL); t.m.visible = t.k > 0.01 || t.pts.some((q) => q.k > 0.01); if (!t.m.visible) return;
    for (let i = 0; i < TRAIL; i++) {
      const q = t.pts[Math.min(i, t.pts.length - 1)], r = t.pts[Math.min(i + 1, t.pts.length - 1)], s = t.pts[Math.max(0, Math.min(i - 1, t.pts.length - 1))]; _a.set(s.x - r.x, s.y - r.y, s.z - r.z); _b.set(camera.position.x - q.x, camera.position.y - q.y, camera.position.z - q.z); _a.cross(_b); const l = _a.length(); _a.multiplyScalar(l > 1e-6 ? (0.016 * (1 - i / TRAIL)) / l : 0);
      t.pos.set([q.x + _a.x, q.y + _a.y, q.z + _a.z, q.x - _a.x, q.y - _a.y, q.z - _a.z], i * 6); t.al[i * 2] = t.al[i * 2 + 1] = q.k * 0.11 * (1 - i / (TRAIL - 1)) ** 1.6;
    }
    t.m.geometry.attributes.position.needsUpdate = t.m.geometry.attributes.aA.needsUpdate = true;
  }
  clear() { for (const t of this.trails) { t.pts.length = 0; t.k = 0; } }

  update(dt, p, camera, height, ends) {
    const px = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))); this.dust.material.uniforms.uPx.value = this.puffs.material.uniforms.uPx.value = px;
    this.vel.lerp(_a.set(p.vel.x, p.vel.y, p.vel.z), damp(9, dt)); const w = this.streaks.material.uniforms; w.uVel.value.copy(this.vel); w.uK.value = smoothstep(17, 40, p.speed) * (p.state === 'ground' ? 0.2 : 1); this.streaks.visible = w.uK.value > 0.01;
    let any = false;
    this.pool.forEach((q, i) => {
      if (q.life <= 0) { this.bs[i] = 0; return; } any = true; q.life -= dt; const u = clamp(q.life / q.max, 0, 1), d = Math.exp(-q.drag * dt); q.v.multiplyScalar(d); q.v.y -= q.fall * dt;
      this.bp[i * 3] += q.v.x * dt; this.bp[i * 3 + 1] += q.v.y * dt; this.bp[i * 3 + 2] += q.v.z * dt; this.bs[i] = q.size + q.grow * (1 - u); this.bc.set([...q.c, q.a * u], i * 4);
    });
    this.puffs.visible = any; if (any) for (const k of ['position', 'aC', 'aS']) this.puffs.geometry.attributes[k].needsUpdate = true;
    this.vapour.visible = camera.position.y < 70; if (this.vapour.visible) this.placeVents(p.pos);
    const k = p.state === 'ground' ? 0 : smoothstep(20, 38, p.speed); this.trails.forEach((t, i) => this.drawTrail(t, ends[i], dt, k, camera));
  }
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
