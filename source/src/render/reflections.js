/**
 * Reflections, spent where they show.
 *
 * - Probe: a small cube around the player, refreshed one face at a time. Every
 *   window in the city samples it, so glass towers mirror their neighbours.
 * - Planar: at most one true mirror per frame, given to whichever flat surface
 *   matters most: wet streets when the player is low, or the glass tower
 *   straight ahead when they are flying past it.
 *
 * Both passes draw layer 0 only (building masses, ground, sky, vehicles), never
 * trim, crowds or particles, and reuse the frame's shadow map.
 */
import * as THREE from 'three';
import { HIT } from '../world/physics.js';
import { STYLE } from '../world/layout.js';
import { clamp, damp } from '../core/random.js';
import { G } from './surface.js';

export class Reflections {
  constructor(renderer, scene, physics, layout) {
    this.renderer = renderer; this.scene = scene; this.layout = layout; this.world = physics.world; this.ray = new physics.RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    this.dummy = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this.dummy.needsUpdate = true; G.uPlanar.value = this.dummy;
    this.camera = new THREE.PerspectiveCamera(); this.camera.matrixAutoUpdate = false; this.matrix = new THREE.Matrix4(); this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.key = ''; this.fade = 0; this.tick = 0; this.face = 0; this.primed = 0;
  }
  configure(q, w, h) {
    this.q = q; this.cube?.dispose(); this.cube = new THREE.WebGLCubeRenderTarget(q.probe, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.cubeCam = new THREE.CubeCamera(0.6, 4500, this.cube); this.cubeCam.coordinateSystem = this.renderer.coordinateSystem; this.cubeCam.updateCoordinateSystem(); this.primed = 0; this.face = 0; G.uProbeOn.value = 0; this.resize(w, h);
  }
  resize(w, h) {
    this.mirror?.dispose(); this.mirror = null; G.uPlanar.value = this.dummy; G.uPlanarOn.value = 0; this.fade = 0;
    if (this.q.planar) this.mirror = new THREE.WebGLRenderTarget(Math.round(w * this.q.planar), Math.round(h * this.q.planar), { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 0 });
  }

  /** Render with our own outputs unbound, so no texture is read while it is written. */
  isolated(fn) {
    const r = this.renderer, p = G.uProbe.value, on = G.uProbeOn.value, m = G.uPlanar.value, po = G.uPlanarOn.value, rt = r.getRenderTarget(), shadows = r.shadowMap.needsUpdate;
    G.uProbe.value = G.uSkyCube.value; G.uProbeOn.value = 0; G.uPlanar.value = this.dummy; G.uPlanarOn.value = 0; r.shadowMap.needsUpdate = false;
    fn(r); G.uProbe.value = p; G.uProbeOn.value = on; G.uPlanar.value = m; G.uPlanarOn.value = po; r.shadowMap.needsUpdate = shadows; r.setRenderTarget(rt);
  }

  updateProbe(at, hero, force) {
    if (!force && this.tick % this.q.probeEvery) return;
    const cam = this.cubeCam; cam.position.set(at.x, Math.max(at.y + 2, 5), at.z); cam.updateMatrixWorld(true); const was = hero.visible; hero.visible = false;
    this.isolated((r) => { this.cube.texture.mipmapsAutoUpdate = true; r.setRenderTarget(this.cube, this.face); r.render(this.scene, cam.children[this.face]); });
    hero.visible = was; this.face = (this.face + 1) % 6; if (++this.primed >= 6) { G.uProbe.value = this.cube.texture; G.uProbeOn.value = 1; }
  }

  /** Pick the surface that deserves the mirror. */
  choose(camera, player, aim) {
    if (player.pos.y < 16 && camera.position.y < 20) return { key: 'street', n: [0, 1, 0], p: [0, 0.01, 0] };
    const o = camera.position, seen = new Map(); let best = null;
    for (const [a, b] of [[0, 0], [0.35, 0], [-0.35, 0], [0.7, 0.05], [-0.7, 0.05], [0.2, 0.25], [-0.2, 0.25]]) {
      const yaw = Math.atan2(aim.x, aim.z) + a, pitch = Math.asin(clamp(aim.y, -1, 1)) * 0.6 + b, c = Math.cos(pitch);
      this.ray.origin = { x: o.x, y: o.y, z: o.z }; this.ray.dir = { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c };
      const hit = this.world.castRayAndGetNormal(this.ray, 90, true, undefined, HIT.BUILDINGS); if (!hit || Math.abs(hit.normal.y) > 0.01) continue;
      const t = hit.timeOfImpact, p = [o.x + this.ray.dir.x * t, o.y + this.ray.dir.y * t, o.z + this.ray.dir.z * t], n = [hit.normal.x, 0, hit.normal.z];
      const id = `${n.map((x) => x.toFixed(2))}|${(p[0] * n[0] + p[2] * n[2]).toFixed(1)}`; if (!seen.has(id)) { const b2 = this.buildingAt(p, n); seen.set(id, { key: id, n, p, score: 0, ok: b2 && (b2.style === STYLE.CURTAIN || b2.style === STYLE.PANEL) }); }
      const e = seen.get(id); e.score += 60 / (t + 15); if (e.ok && (!best || e.score > best.score)) best = e;
    }
    return best;
  }
  buildingAt(p, n) { const x = p[0] - n[0] * 0.3, z = p[2] - n[2] * 0.3; return this.layout.buildings.find((b) => b.tiers.some((t) => p[1] >= t.y0 && p[1] <= t.y1 && Math.abs(x - t.cx) <= t.hx && Math.abs(z - t.cz) <= t.hz)); }

  updatePlanar(dt, camera, player, aim) {
    if (!this.mirror) return;
    if (this.tick % 9 === 0) this.next = this.choose(camera, player, aim);
    const want = this.next && this.next.key === this.key ? 1 : 0; this.fade += (want - this.fade) * damp(want ? 7 : 12, dt);
    if (!want && this.fade < 0.04) { this.key = this.next?.key ?? ''; if (this.next) { this.plane.normal.set(...this.next.n); this.plane.constant = -this.plane.normal.dot(_v.set(...this.next.p)); G.uPlanarPlane.value.set(...this.next.n, this.plane.constant); this.stale = true; } }
    G.uPlanarOn.value = this.key ? this.fade : 0; if (!this.key || (!this.stale && this.tick % this.q.planarEvery) || this.plane.distanceToPoint(camera.position) < 0.15) return;
    this.stale = false;

    // Mirror the camera through the plane, then clip everything behind the glass with an oblique near plane.
    const c = this.camera, { normal: n, constant: k } = this.plane;
    _reflect.set(1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, -2 * n.x * k, -2 * n.x * n.y, 1 - 2 * n.y * n.y, -2 * n.y * n.z, -2 * n.y * k, -2 * n.x * n.z, -2 * n.y * n.z, 1 - 2 * n.z * n.z, -2 * n.z * k, 0, 0, 0, 1);
    const pos = _v.copy(camera.position).applyMatrix4(_reflect), look = _w.set(0, 0, -1).transformDirection(camera.matrixWorld).add(camera.position).applyMatrix4(_reflect), up = _u.set(0, 1, 0).transformDirection(camera.matrixWorld).reflect(n);
    c.up.copy(up); c.position.copy(pos); c.lookAt(look); c.updateMatrix(); c.matrixWorld.copy(c.matrix); c.matrixWorldInverse.copy(c.matrixWorld).invert(); c.near = camera.near; c.far = camera.far; c.projectionMatrix.copy(camera.projectionMatrix);
    G.uPlanarMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    _plane.copy(this.plane).applyMatrix4(c.matrixWorldInverse); const cp = _p4.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant), e = c.projectionMatrix.elements;
    const q = _q4.set((Math.sign(cp.x) + e[8]) / e[0], (Math.sign(cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); cp.multiplyScalar(2 / cp.dot(q)); e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1; e[14] = cp.w; c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.isolated((r) => { r.setRenderTarget(this.mirror); r.render(this.scene, c); }); G.uPlanar.value = this.mirror.texture;
  }
}
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _reflect = new THREE.Matrix4(), _plane = new THREE.Plane(), _p4 = new THREE.Vector4(), _q4 = new THREE.Vector4();
