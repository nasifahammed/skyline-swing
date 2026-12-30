/** Roads, junctions, pavements, park, sea wall and water, all drawn by one shader from flat quads. */
import * as THREE from 'three';
import { hash } from '../core/random.js';
import { surfaceMaterial } from '../render/surface.js';
import { CURB, PROMENADE, WATER_Y } from './layout.js';

const KIND = { ROAD: 0, CROSS: 1, BLOCK: 2, CURB: 3, PROMENADE: 4 };

const SURFACE = /* glsl */`
flat varying vec4 vA; flat varying vec4 vB; varying vec2 vUvm;
#define LANE 3.4
float dash(float y, float on, float period, float px) { float d = abs(fract(y / period) - 0.5) * period; return clamp((on * 0.5 - d) / px + 0.5, 0.0, 1.0); }

void paint(inout Surface S, float m, vec3 c) { // worn thermoplastic
  float wear = smoothstep(0.18, 0.62, fbm(vWPos.xz * 1.7) + 0.25 * vnoise(vWPos.xz * 14.0));
  m *= mix(0.35, 1.0, wear); S.albedo = mix(S.albedo, c, m); S.rough = mix(S.rough, 0.6, m * 0.6);
}

void road(inout Surface S, float dist) {
  vec2 p = vUvm, px = max(fwidth(p), vec2(1e-3)); float w = vA.y, len = vA.z, lanes = vA.w, avenue = vB.x, ax = abs(p.x);
  vec3 white = vec3(0.74), yellow = vec3(0.72, 0.42, 0.05);
  float endD = min(p.y, len - p.y), run = step(6.6, endD), edge = lanes * LANE + 0.3;
  if (avenue > 0.5) { // bike lane
    float bike = step(edge + 0.25, ax) * step(ax, edge + 2.0) * run; S.albedo = mix(S.albedo, vec3(0.045, 0.105, 0.062), bike * (0.35 + 0.5 * smoothstep(0.2, 0.6, fbm(vWPos.xz * 0.9)) * (0.7 + 0.3 * vnoise(vWPos.xz * 11.0))));
    paint(S, line(abs(ax - edge - 0.15), 0.07, px.x) * run, white); paint(S, line(abs(ax - edge - 2.1), 0.07, px.x) * run, white);
    if (vB.y > 0.62) S.albedo = mix(S.albedo, vec3(0.24, 0.07, 0.05), 0.7 * step(edge - LANE, ax) * step(ax, edge) * run); // bus lane
  } else paint(S, line(abs(ax - (w * 0.5 - 2.6)), 0.05, px.x) * dash(p.y, 1.2, 2.4, px.y) * run, white);
  paint(S, line(abs(ax - 0.14), 0.055, px.x) * run, yellow);
  for (float k = 1.0; k < 4.0; k++) if (k < lanes) paint(S, line(abs(ax - 0.3 - k * LANE), 0.06, px.x) * dash(p.y, 3.0, 9.0, px.y) * run, white);
  // Crosswalk bars and the stop line on the approach side.
  float bars = dash(p.x, 0.55, 1.25, px.x) * step(1.1, endD) * step(endD, 4.3) * step(ax, w * 0.5 - 0.5); bars = mix(0.44 * step(1.1, endD) * step(endD, 4.3), bars, 1.0 - smoothstep(0.25, 0.7, px.x));
  paint(S, bars, white);
  float approach = step(0.0, p.x) == step(p.y, len * 0.5) ? 1.0 : 0.0; paint(S, line(abs(endD - 5.7), 0.22, px.y) * approach * step(0.3, ax) * step(ax, edge), white);
  // Tyre polish and oil down the middle of each lane.
  float lx = abs(fract((ax - 0.3) / LANE) - 0.5); S.albedo *= 1.0 - 0.16 * smoothstep(0.12, 0.0, abs(lx - 0.24)) - 0.22 * smoothstep(0.1, 0.0, lx) * vnoise(vec2(p.x * 3.0, p.y * 0.3));
  // Manholes
  vec2 mc = vec2(floor(p.y / 23.0), sign(p.x)); vec2 mp = vec2(ax - (1.4 + 3.0 * hash2(mc + vB.y * 50.0)), (fract(p.y / 23.0) - 0.5) * 23.0); float md = length(mp);
  if (md < 0.5) { S.albedo = vec3(0.09) * (0.7 + 0.5 * step(0.5, fract(mp.x * 9.0)) * step(0.5, fract(mp.y * 9.0))); S.metal = 0.7; S.rough = 0.5; S.albedo *= 1.0 - 0.7 * smoothstep(0.03, 0.0, abs(md - 0.44)); }
  // Far away the instanced cars are gone; moving specks keep the avenues alive.
  float far = smoothstep(250.0, 330.0, distance(vWPos.xz, uFocus.xz)) * (1.0 - smoothstep(1100.0, 1500.0, dist));
  if (far > 0.0 && ax < edge && ax > 0.3) {
    float k = floor((ax - 0.3) / LANE), dir = p.x < 0.0 ? 1.0 : -1.0, y = p.y * dir - uTime * (8.0 + k * 2.0) + k * 37.0 + vB.y * 400.0, id = floor(y / 17.0); vec3 h = hash32(vec2(id, k * 7.0 + dir + vB.y * 90.0));
    vec2 c = vec2((fract((ax - 0.3) / LANE) - 0.5) * LANE, (fract(y / 17.0) - 0.5) * 17.0); float car = step(abs(c.x), 0.95) * step(abs(c.y), 2.3) * step(0.45, h.x) * far;
    vec3 body = h.y < 0.3 ? vec3(0.5, 0.33, 0.02) : h.y < 0.6 ? vec3(0.03) : h.y < 0.8 ? vec3(0.5) : vec3(0.22, 0.03, 0.03);
    S.albedo = mix(S.albedo, mix(body, vec3(0.02), step(abs(c.y + 0.2), 1.1) * 0.8), car); S.rough = mix(S.rough, 0.3, car);
    S.emissive += far * step(0.45, h.x) * step(abs(abs(c.x) - 0.7), 0.25) * (vec3(1.0, 0.92, 0.75) * step(abs(c.y - 2.6), 0.4) + vec3(1.0, 0.03, 0.01) * step(abs(c.y + 2.4), 0.3)) * (0.5 + 5.0 * uNight);
  }
}

/** Fallen leaves, gathered where the wind leaves them. */
void litter(inout Surface S, vec2 uv, float amount) {
  float near = 1.0 - smoothstep(16.0, 40.0, distance(vWPos, cameraPosition)); if (amount * near < 0.02) return;
  for (int i = 0; i < 2; i++) {
    vec2 p = uv * (3.3 + float(i) * 1.9) + float(i) * 11.0, id = floor(p); vec3 h = hash32(id + 5.0); if (h.x > amount * (0.35 + 0.65 * vnoise(uv * 0.5))) continue;
    vec2 q = fract(p) - 0.3 - 0.4 * h.yz; float a = h.y * 40.0; q = vec2(cos(a) * q.x - sin(a) * q.y, sin(a) * q.x + cos(a) * q.y);
    float d = abs(q.y) - 0.085 * (1.0 - pow(abs(q.x) / 0.17, 2.0)), m = clamp(-d / max(fwidth(q.y), 1e-3) + 0.5, 0.0, 1.0) * step(abs(q.x), 0.17) * near;
    S.albedo = mix(S.albedo, mix(vec3(0.2, 0.12, 0.035), vec3(0.16, 0.15, 0.05), h.z) * (0.6 + 0.6 * h.y) * (1.0 - 0.4 * step(abs(q.y), 0.008)), m); S.rough = mix(S.rough, 0.75, m);
  }
}

void surface(inout Surface S) {
  float kind = vA.x, dist = distance(vWPos, cameraPosition), bump = 1.0 - smoothstep(25.0, 110.0, dist); vec3 up = S.normal;
  vec3 T = vec3(1, 0, 0), B = vec3(0, 0, -1); vec2 uv = vec2(vWPos.x, -vWPos.z); float wet = 0.0;
  if (kind < 1.5) {
    float patchy = fbm(vWPos.xz * 0.11); S.albedo = vec3(0.128, 0.124, 0.118) * (0.72 + 0.6 * patchy) * (0.9 + 0.2 * fbm(vWPos.xz * 1.3));
    vec2 pid = floor(vWPos.xz / vec2(7.0, 11.0)); float mend = step(0.86, hash2(pid)) * step(0.12, fract(vWPos.x / 7.0)) * step(0.2, fract(vWPos.z / 11.0)); S.albedo *= 1.0 - 0.35 * mend; // utility patches
    readLayer(S, 4.0, uv / 3.4, T, B, up, bump * 0.8);
    if (kind < 0.5) road(S, dist);
    // Water sits in the gutters and in worn hollows.
    float gutter = kind < 0.5 ? smoothstep(1.6, 0.1, vA.y * 0.5 - abs(vUvm.x)) : 0.0;
    float low = fbm(vWPos.xz * 0.16 + 5.0) + 0.16 * vnoise(vWPos.xz * 1.3) + gutter * 0.12;
    low += 0.09 * (fbm(vWPos.xz * 3.1) - 0.5); float damp = smoothstep(0.96 - uWet * 0.6, 1.2 - uWet * 0.6, low + 0.16); wet = smoothstep(1.14 - uWet * 0.6, 1.24 - uWet * 0.6, low + 0.16);
    S.albedo *= 1.0 - 0.42 * damp - 0.12 * wet; S.rough = mix(S.rough, 0.5, damp * 0.8);
    if (kind < 0.5) litter(S, uv, gutter * 0.85);
    S.ao *= 1.0 - 0.35 * gutter;
  } else if (kind < 2.5) {
    vec2 q = vWPos.xz, e2 = min(q - vB.xz, vB.yw - q); float e = min(e2.x, e2.y);
    if (vA.z > 0.5 && e > 5.0) { // park
      S.albedo = vec3(0.115, 0.135, 0.05); vec2 c = q - 0.5 * (vB.xz + vB.yw), half2 = 0.5 * (vB.yw - vB.xz);
      float path = min(abs(c.x * 0.6 + c.y + 9.0 * sin(c.x * 0.06)), min(abs(c.x - c.y * 0.8 + 8.0 * sin(c.y * 0.07)), abs(length(c) - 13.0))); path = min(path, abs(length(c / half2) - 0.82) * min(half2.x, half2.y));
      float k = smoothstep(1.9, 1.6, path); readLayer(S, 7.0, uv / 2.6, T, B, up, bump); S.albedo *= 0.65 + 0.7 * fbm(q * 0.07);
      Surface P = S; P.albedo = vec3(0.36, 0.32, 0.26); P.ao = 1.0; readLayer(P, 0.0, uv / 3.0, T, B, up, bump * 0.5); S.albedo = mix(S.albedo, P.albedo, k); S.normal = normalize(mix(S.normal, P.normal, k)); S.rough = mix(S.rough, P.rough, k);
    } else {
      S.albedo = vA.z < -0.5 ? vec3(0.46, 0.42, 0.37) : mix(vec3(0.34, 0.335, 0.325), vec3(0.4, 0.37, 0.33), vA.y);
      readLayer(S, 5.0, uv / 3.0, T, B, up, bump); S.albedo *= 0.7 + 0.5 * fbm(q * 0.21);
      float px = max(fwidth(e), 1e-3), curb = clamp((0.3 - e) / px + 0.5, 0.0, 1.0); S.albedo = mix(S.albedo, vec3(0.42, 0.41, 0.39), curb * 0.8); S.albedo *= 1.0 - 0.5 * line(abs(e - 0.31), 0.012, px);
      litter(S, uv, 0.4 * smoothstep(3.4, 0.4, e)); wet = 0.5 * clamp(smoothstep(1.1 - uWet * 0.6, 1.2 - uWet * 0.6, fbm(q * 0.23 + 40.0) + 0.24), 0.0, 1.0); S.albedo *= 1.0 - 0.35 * wet;
      // Corner ramps with tactile paving.
      vec2 r = abs(e2 - vec2(1.0, 2.6)) - vec2(0.55, 0.9); float pad = step(max(r.x, r.y), 0.0); S.albedo = mix(S.albedo, vec3(0.55, 0.36, 0.06), pad * 0.7);
    }
    S.ao *= mix(0.72, 1.0, smoothstep(6.5, 1.5, e)); // darker towards the buildings
  } else if (kind < 3.5) { S.albedo = vec3(0.36, 0.35, 0.33); vec3 tt = normalize(vec3(up.z, 0, -up.x)); readLayer(S, 9.0, vec2(dot(vWPos, tt), vWPos.y) / 2.0, tt, vec3(0, 1, 0), up, bump); S.rough = 0.8; S.ao *= 0.7; }
  else { S.albedo = vec3(0.4, 0.37, 0.33); readLayer(S, 5.0, uv / 2.0, T, B, up, bump); S.albedo *= 0.75 + 0.4 * fbm(vWPos.xz * 0.2); }

  if (wet > 0.0) {
    vec2 r = vec2(vnoise(vWPos.xz * 3.0 + uTime * 0.7) - 0.5, vnoise(vWPos.xz * 3.0 - uTime * 0.6 + 9.0) - 0.5) * 0.02 * bump;
    S.rough = mix(S.rough, 0.04, wet); S.normal = normalize(mix(S.normal, up + vec3(r.x, 0.0, r.y), wet)); S.metal *= 1.0 - wet;
    if (uPlanarPlane.y > 0.5) S.planar = wet;
    S.ripple = (S.normal.xz - up.xz) * 0.12;
  }
  S.ao *= 0.62; // streets sit at the bottom of a canyon
}`;

const WATER = /* glsl */`
void surface(inout Surface S) {
  vec2 p = vWPos.xz; float d = distance(vWPos, cameraPosition), t = uTime; vec2 g = vec2(0.0); float a = 1.0, f = 0.045;
  for (int i = 0; i < 5; i++) { float fi = float(i); vec2 q = p * f + vec2(t * (0.11 + 0.04 * fi), -t * 0.09) + fi * 17.0, e = vec2(0.35, 0.0); float n = vnoise(q);
    g += a * vec2(vnoise(q + e.xy) - n, vnoise(q + e.yx) - n); f *= 2.3; a *= 0.72; p = p.yx * vec2(1.0, -1.0); }
  g *= mix(0.5, 0.09, smoothstep(30.0, 900.0, d));
  S.normal = normalize(vec3(-g.x, 1.0, -g.y)); S.albedo = vec3(0.012, 0.035, 0.04); S.rough = mix(0.07, 0.26, smoothstep(60.0, 900.0, d)); S.ao = 1.0;
}`;

export function createGround(layout) {
  const { avenues, streets, blocks, bounds: B, COLS, ROWS } = layout;
  const pos = [], nor = [], uv = [], a4 = [], b4 = [], ix = [];
  const quad = (c, n, uvs, A, Bv) => {
    const at = pos.length / 3;
    c.forEach((p, i) => { pos.push(...p); nor.push(...n); uv.push(...uvs[i]); a4.push(...A); b4.push(...Bv); });
    ix.push(at, at + 1, at + 2, at, at + 2, at + 3);
  };
  const UP = [0, 1, 0];
  /** Horizontal rectangle, counter-clockwise from above. */
  const flat = (x0, x1, z0, z1, y, f, A, Bv = [0, 0, 0, 0]) => quad([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], UP, [f(x0, z1), f(x1, z1), f(x1, z0), f(x0, z0)], A, Bv);

  for (const a of avenues) for (let j = 0; j < ROWS; j++) {
    const z0 = streets[j].z + streets[j].w / 2, z1 = streets[j + 1].z - streets[j + 1].w / 2;
    flat(a.x - a.w / 2, a.x + a.w / 2, z0, z1, 0, (x, z) => [x - a.x, z - z0], [KIND.ROAD, a.w, z1 - z0, a.lanes], [1, hash(a.i, 3), 0, 0]);
  }
  for (const s of streets) for (let i = 0; i < COLS; i++) {
    const x0 = avenues[i].x + avenues[i].w / 2, x1 = avenues[i + 1].x - avenues[i + 1].w / 2;
    flat(x0, x1, s.z - s.w / 2, s.z + s.w / 2, 0, (x, z) => [s.z - z, x - x0], [KIND.ROAD, s.w, x1 - x0, s.lanes], [0, hash(s.j, 8), 0, 0]);
  }
  for (const a of avenues) for (const s of streets) flat(a.x - a.w / 2, a.x + a.w / 2, s.z - s.w / 2, s.z + s.w / 2, 0, (x, z) => [x - a.x, z - s.z], [KIND.CROSS, a.w, s.w, 0]);

  for (const b of blocks) {
    const kind = b.kind === 'park' ? 1 : b.kind === 'plaza' ? -1 : 0, rect = [b.x0, b.x1, b.z0, b.z1];
    flat(...rect, CURB, (x, z) => [x, z], [KIND.BLOCK, hash(b.i, b.j, 2), kind, 0], rect);
    const side = (p, q, n) => quad([[p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], CURB, q[1]], [p[0], CURB, p[1]]], n, [[0, 0], [1, 0], [1, 1], [0, 1]], [KIND.CURB, 0, 0, 0], [0, 0, 0, 0]);
    side([b.x0, b.z1], [b.x1, b.z1], [0, 0, 1]); side([b.x1, b.z0], [b.x0, b.z0], [0, 0, -1]);
    side([b.x1, b.z1], [b.x1, b.z0], [1, 0, 0]); side([b.x0, b.z0], [b.x0, b.z1], [-1, 0, 0]);
  }
  const P = PROMENADE, id = (x, z) => [x, z], A = [KIND.PROMENADE, 0, 0, 0];
  flat(B.x0 - P, B.x1 + P, B.z1, B.z1 + P, 0, id, A); flat(B.x0 - P, B.x1 + P, B.z0 - P, B.z0, 0, id, A);
  flat(B.x0 - P, B.x0, B.z0, B.z1, 0, id, A); flat(B.x1, B.x1 + P, B.z0, B.z1, 0, id, A);
  const wall = (p, q, n) => quad([[p[0], WATER_Y - 1, p[1]], [q[0], WATER_Y - 1, q[1]], [q[0], 0, q[1]], [p[0], 0, p[1]]], n, [[0, 0], [1, 0], [1, 1], [0, 1]], [KIND.CURB, 0, 0, 0], [0, 0, 0, 0]);
  const X0 = B.x0 - P, X1 = B.x1 + P, Z0 = B.z0 - P, Z1 = B.z1 + P;
  wall([X0, Z1], [X1, Z1], [0, 0, 1]); wall([X1, Z0], [X0, Z0], [0, 0, -1]); wall([X1, Z1], [X1, Z0], [1, 0, 0]); wall([X0, Z0], [X0, Z1], [-1, 0, 0]);

  const g = new THREE.BufferGeometry(), f = (arr, n) => new THREE.Float32BufferAttribute(arr, n);
  g.setAttribute('position', f(pos, 3)); g.setAttribute('normal', f(nor, 3)); g.setAttribute('uv', f(uv, 2)); g.setAttribute('aA', f(a4, 4)); g.setAttribute('aB', f(b4, 4)); g.setIndex(ix);
  const ground = new THREE.Mesh(g, surfaceMaterial({
    name: 'ground', surface: SURFACE, vertexHead: 'attribute vec4 aA, aB; flat varying vec4 vA; flat varying vec4 vB; varying vec2 vUvm;', vertexEnd: 'vA = aA; vB = aB; vUvm = uv;',
  }));
  ground.receiveShadow = true; ground.name = 'ground'; ground.frustumCulled = false;

  const water = new THREE.Mesh(new THREE.RingGeometry(200, 9000, 64, 6).rotateX(-Math.PI / 2).translate(0, WATER_Y, 0), surfaceMaterial({ name: 'water', surface: WATER }));
  water.name = 'water'; water.frustumCulled = false;
  const group = new THREE.Group().add(ground, water);
  return { group, ground, water };
}
