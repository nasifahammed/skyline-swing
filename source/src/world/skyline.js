/** The far shore: one instanced draw of towers across the water, mostly haze. */
import * as THREE from 'three';
import { Rng, fbm2 } from '../core/random.js';
import { surfaceMaterial } from '../render/surface.js';
import { WATER_Y } from './layout.js';

const SURFACE = /* glsl */`
flat varying vec4 vI; varying vec2 vU;
void surface(inout Surface S) {
  float up = step(0.5, S.normal.y), fl = 3.8, bay = 3.2; vec2 q = vec2(vU.x / bay, vU.y / fl), f = fract(q), px = fwidth(q);
  float win = mix(smoothstep(0.16, 0.2, f.x) * smoothstep(0.95, 0.9, f.x) * smoothstep(0.24, 0.28, f.y) * smoothstep(0.95, 0.9, f.y), 0.52, clamp(max(px.x, px.y) * 1.2, 0.0, 1.0)) * (1.0 - up);
  S.albedo = mix(vec3(0.30, 0.27, 0.24), vec3(0.20, 0.23, 0.27), vI.x) * (0.7 + 0.6 * vI.y); S.rough = mix(0.85, 0.12, win); S.metal = 0.6 * win * vI.x; S.albedo = mix(S.albedo, vec3(0.09, 0.11, 0.13), win * 0.8);
  float lit = step(0.72 - 0.35 * uNight, hash2(floor(q) + vI.z * 91.0)); lit = mix(lit, 0.3, clamp(max(px.x, px.y) - 0.3, 0.0, 1.0)); S.emissive = vec3(1.0, 0.72, 0.42) * lit * win * uNight * 0.9;
}`;

export function createSkyline(layout) {
  const rng = new Rng(4242), B = layout.bounds, items = [], cx = (B.x0 + B.x1) / 2, cz = (B.z0 + B.z1) / 2;
  for (let i = 0; i < 900; i++) {
    const a = rng.range(0, Math.PI * 2), r = 1950 + rng.next() ** 1.4 * 1500, x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
    const core = Math.max(0, fbm2(Math.sin(a) * 2.6 + 9, Math.cos(a) * 2.6 + 3) - 0.42) * 3.4, h = 16 + rng.next() ** 2.2 * (50 + 420 * core);
    items.push({ x, z, w: rng.range(24, 58), d: rng.range(24, 58), h, yaw: a + rng.range(-0.2, 0.2), i: [rng.next() < 0.45 ? 1 : 0, rng.next(), rng.next(), 0] });
  }
  const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap((t) => t.i)), 4));
  const m = surfaceMaterial({ name: 'skyline', surface: SURFACE, vertexHead: 'attribute vec4 aI; flat varying vec4 vI; varying vec2 vU;', vertexEnd: 'vI = aI; vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vU = vec2(abs(normal.x) > 0.5 ? position.z * sc.z : position.x * sc.x, position.y * sc.y) + 100.0;' });
  const im = new THREE.InstancedMesh(g, m, items.length), o = new THREE.Object3D();
  items.forEach((t, i) => { o.position.set(t.x, 0, t.z); o.rotation.y = t.yaw; o.scale.set(t.w, t.h, t.d); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
  im.frustumCulled = false; im.name = 'skyline';
  const shore = new THREE.Mesh(new THREE.CylinderGeometry(1880, 1900, 6, 96, 1, true).translate(cx, WATER_Y + 3, cz), surfaceMaterial({ name: 'shore', surface: 'void surface(inout Surface S) { S.albedo = vec3(0.13, 0.13, 0.11); }', material: { side: THREE.DoubleSide } }));
  const land = new THREE.Mesh(new THREE.RingGeometry(1880, 5200, 96, 3).rotateX(-Math.PI / 2).translate(cx, 0.4, cz), surfaceMaterial({ name: 'land', surface: 'void surface(inout Surface S) { S.albedo = mix(vec3(0.08, 0.10, 0.05), vec3(0.17, 0.16, 0.14), fbm(vWPos.xz * 0.012)); }' }));
  shore.frustumCulled = land.frustumCulled = false; return new THREE.Group().add(im, shore, land);
}
