/** Street kit: vehicles (three LODs each), trees, lamps, signals and furniture. Front of every object is +Z. */
import * as T from 'three';
import { Geo, linear } from './glb.mjs';
import { both, box, clamp, cylinderX, ellipsoid, grow, mesh, mirrorX, polygon, simplify, smax, union } from './sdf.mjs';

const { abs, max, min } = Math;
/** surface.w codes, read by the prop shader. */
export const LAMP = { HEAD: 1, TAIL: 2, RED: 3, AMBER: 4, GREEN: 5, STREET: 6, SIGN: 7, LEAF: 8, GLASS: 9, BARK: 10 };
const W = linear(0xffffff);

/* ---------------------------------------------------------------- vehicles */

/** Side profile extruded across the car, with the width shrinking upwards. */
const hull = (poly, width, round) => { const f = polygon(poly); return (p) => smax(f(p[2], p[1]), abs(p[0]) - width(p[1]), round); };
const inset = (poly, d) => { const f = polygon(poly); return (x, y) => f(x, y) + d; };

function car(o, lod = 0) {
  const skin = [0.012, 0.03, 0.05][lod], sink = [0.008, 0.03, 0.05][lod]; // thicker shells for coarser meshes
  // Seen from above the corners wrap round; seen from behind the flanks swell at hip height.
  const side = polygon(o.body), plan = (z) => 0.2 * max(0, (abs(z) - 1.45) / 0.88) ** 2.4;
  const body = (p) => smax(side(p[2], p[1]), abs(p[0]) - (o.w - 0.06 * max(0, 0.6 - p[1]) - 0.16 * max(0, p[1] - 0.76) - 0.012 * Math.exp(-(((p[1] - 0.58) / 0.07) ** 2)) - plan(p[2])), 0.13);
  const cabW = (y) => o.w - 0.09 - o.tumble * max(0, y - o.belt);
  const cab = hull(o.cab, cabW, 0.09);
  const arches = union(...o.axles.flatMap((z) => [cylinderX([o.w, o.r, z], o.r + 0.06, 0.26), cylinderX([-o.w, o.r, z], o.r + 0.06, 0.26)]));
  const shell = (p) => smax(body(p), -arches(p), 0.03);
  const frame = inset(o.cab, 0.09);
  // Roof skin and pillars are the cab minus its side windows.
  const panes = (p, post) => { const edge = cabW(p[1]) - post - abs(p[0]); return min(o.top - [0.06, 0.09, 0.14][lod] - p[1], max(-frame(p[2], p[1]), edge), max(abs(p[2] - o.pillar) - 0.045, edge)); };
  const roof = (p) => max(cab(p) - skin, panes(p, 0.16));
  const on = (b, g = 0.012) => both(grow(shell, g), b);
  const f = o.front, r = o.rear;
  const list = [
    { sdf: shell, c: W, s: [0.28, 0.35, 1, 0] },
    // Close up the cab is one smooth skin and the shader cuts the windows along the distance stored in uv, so frames stay crisp.
    ...(lod ? [{ sdf: roof, c: W, s: [0.28, 0.35, 1, 0], cell: [0, 0.045, 0.075][lod] }, { sdf: (p) => cab(p) + sink, c: linear(0x0c1114), s: [0.06, 0.6, 0, LAMP.GLASS / 10] }]
      : [{ sdf: cab, c: W, s: [0.28, 0.35, 1, 0], cell: 0.05, whole: true, uv: (p) => [30 + clamp(panes(p, 0.085), -0.3, 0.3) * 10, p[1] / o.belt] }]),
    { sdf: on(mirrorX(box([o.w - 0.32, o.lamp, f - 0.05], [0.25, 0.07, 0.32], 0.03))), c: linear(0x8d979d), s: [0.08, 0.75, 0, LAMP.HEAD / 10], fine: true },
    { sdf: on(mirrorX(box([o.w - 0.26, o.lamp + 0.12, r + 0.02], [0.24, 0.065, 0.16], 0.03))), c: linear(0x8a0d0d), s: [0.15, 0.1, 0, LAMP.TAIL / 10], fine: true },
    { sdf: on(box([0, o.lamp - 0.12, f], [0.5, 0.11, 0.3], 0.03)), c: linear(0x0b0c0d), s: [0.4, 0.5, 0, 0], fine: true },
    { sdf: on((p) => p[1] - 0.34, 0.014), c: linear(0x121314), s: [0.75, 0, 0, 0] },
    { sdf: on(box([0, o.lamp - 0.02, r], [0.26, 0.07, 0.2], 0.01), 0.018), c: linear(0xd8d6c8), s: [0.5, 0, 0, 0], fine: true },
    { sdf: mirrorX(ellipsoid([o.w + 0.07, o.belt + 0.09, o.mirror], [0.11, 0.075, 0.07])), c: W, s: [0.3, 0.3, 1, 0], fine: true },
  ];
  if (o.sign) list.push({ sdf: box([0, o.top + 0.1, o.pillar + 0.05], [0.3, 0.095, 0.1], 0.03), c: linear(0xfff3c8), s: [0.4, 0, 0, LAMP.SIGN / 10], fine: true });
  return list;
}

const SEDAN = {
  w: 0.92, tumble: 0.42, belt: 0.95, top: 1.46, r: 0.33, axles: [1.42, -1.38], front: 2.28, rear: -2.3, lamp: 0.66, pillar: -0.22, mirror: 0.72,
  body: [[-2.24, 0.24], [-2.31, 0.5], [-2.28, 0.9], [-2.1, 1.0], [-1.5, 1.03], [0.9, 0.99], [1.75, 0.87], [2.18, 0.73], [2.3, 0.52], [2.24, 0.24]],
  cab: [[-1.72, 0.9], [-1.55, 1.05], [-0.82, 1.4], [-0.45, 1.46], [0.12, 1.45], [0.4, 1.38], [1.08, 1.0], [1.1, 0.9]],
};
const SUV = {
  w: 0.97, tumble: 0.26, belt: 1.1, top: 1.8, r: 0.38, axles: [1.48, -1.42], front: 2.34, rear: -2.34, lamp: 0.82, pillar: -0.2, mirror: 0.86,
  body: [[-2.28, 0.3], [-2.36, 0.6], [-2.33, 1.05], [-2.24, 1.18], [1.05, 1.15], [1.95, 1.04], [2.26, 0.9], [2.36, 0.62], [2.3, 0.3]],
  cab: [[-2.26, 1.0], [-2.2, 1.2], [-1.94, 1.7], [-1.7, 1.79], [0.05, 1.8], [0.4, 1.7], [1.1, 1.15], [1.12, 1.0]],
};

function truck() {
  const cab = hull([[0.72, 0.45], [0.72, 2.3], [2.2, 2.32], [2.7, 1.5], [3.35, 1.3], [3.45, 0.45]], () => 0.98, 0.12);
  const cargo = box([0, 1.95, -1.25], [1.12, 1.32, 1.95], 0.05);
  const on = (b, g = 0.014) => both(grow(cab, g), b);
  return [
    { sdf: cab, c: W, s: [0.35, 0.3, 1, 0] },
    { sdf: cargo, c: linear(0xe6e4de), s: [0.55, 0.1, 0, 0] },
    { sdf: both(grow(cargo, 0.014), (p) => abs(p[1] - 1.0) - 0.16), c: W, s: [0.5, 0.1, 1, 0] },
    { sdf: on((p) => max(1.52 - p[1], p[1] - 2.12, -(p[2] - 2.05) - 0, 0.0 + abs(p[0]) - 0.86)), c: linear(0x0c1114), s: [0.06, 0.6, 0, LAMP.GLASS / 10] },
    { sdf: on((p) => max(1.45 - p[1], p[1] - 2.05, 1.05 - p[2], p[2] - 2.0 - (1.9 - p[1]) * 0.5)), c: linear(0x0c1114), s: [0.06, 0.6, 0, LAMP.GLASS / 10] },
    { sdf: box([0, 0.55, -0.4], [0.5, 0.18, 2.9], 0.03), c: linear(0x101112), s: [0.8, 0.2, 0, 0] },
    { sdf: on(mirrorX(box([0.72, 0.9, 3.4], [0.17, 0.1, 0.3], 0.03))), c: linear(0xe8eef2), s: [0.12, 0.2, 0, LAMP.HEAD / 10], fine: true },
    { sdf: on(box([0, 0.88, 3.42], [0.42, 0.16, 0.2], 0.03)), c: linear(0x0b0c0d), s: [0.4, 0.5, 0, 0], fine: true },
    { sdf: mirrorX(box([0.95, 0.72, -3.2], [0.12, 0.07, 0.05], 0.02)), c: linear(0x8a0d0d), s: [0.15, 0.1, 0, LAMP.TAIL / 10], fine: true },
  ];
}

function bus() {
  const hullB = box([0, 1.72, 0], [1.27, 1.4, 5.9], 0.16);
  const arch = union(...[3.7, -3.2].map((z) => cylinderX([0, 0.48, z], 0.58, 1.4)));
  const shell = (p) => max(hullB(p), -max(arch(p), 0.9 - abs(p[0])));
  const on = (b, g = 0.014) => both(grow(shell, g), b);
  const post = (z) => abs(((z + 100) % 1.45) - 0.72) - 0.045;
  return [
    { sdf: shell, c: linear(0xdfe3e6), s: [0.32, 0.25, 0, 0] },
    { sdf: on((p) => max(abs(p[1] - 1.02) - 0.17, abs(p[0]) < 1.1 ? 1 : -1)), c: W, s: [0.32, 0.25, 1, 0] },
    { sdf: on((p) => max(abs(p[1] - 1.98) - 0.5, abs(p[2]) - 5.55, 1.1 - abs(p[0]), -post(p[2])), 0.01), c: linear(0x0c1114), s: [0.06, 0.6, 0, LAMP.GLASS / 10] },
    { sdf: on((p) => max(abs(p[1] - 1.85) - 0.72, abs(p[0]) - 1.12, 5.6 - p[2])), c: linear(0x0c1114), s: [0.06, 0.6, 0, LAMP.GLASS / 10] },
    { sdf: on(box([0, 2.82, 5.9], [0.85, 0.13, 0.2], 0.01), 0.02), c: linear(0xffa02a), s: [0.5, 0, 0, LAMP.SIGN / 10], fine: true },
    { sdf: on(mirrorX(box([0.95, 0.78, 5.9], [0.16, 0.09, 0.2], 0.03))), c: linear(0xe8eef2), s: [0.12, 0.2, 0, LAMP.HEAD / 10], fine: true },
    { sdf: on(mirrorX(box([1.02, 1.05, -5.9], [0.1, 0.24, 0.2], 0.03))), c: linear(0x8a0d0d), s: [0.15, 0.1, 0, LAMP.TAIL / 10], fine: true },
    { sdf: box([0, 3.2, -2.4], [0.8, 0.14, 1.3], 0.06), c: linear(0xc9ced1), s: [0.5, 0.2, 0, 0] },
  ];
}

function wheels(geo, axles, x, r, width, seg) {
  for (const z of axles) for (const s of [1, -1]) {
    const put = (g, c, surf) => { g.rotateZ(-s * Math.PI / 2); g.translate(s * x, r, z); geo.addThree(g, linear(c), surf); };
    put(new T.CylinderGeometry(r, r, width, seg), 0x0d0d0e, [0.9, 0, 0, 0]);
    if (seg < 10) continue;
    const rim = new T.CylinderGeometry(r * 0.66, r * 0.62, 0.02, seg); rim.translate(0, width / 2 + 0.004, 0); put(rim, 0x3b3e41, [0.35, 0.9, 0, 0]);
    if (seg < 16) continue;
    for (let k = 0; k < 10; k++) { // five split spokes
      const b = new T.BoxGeometry(r * 0.065, 0.026, r * 0.6); b.translate(0, width / 2 + 0.012, r * 0.33); b.rotateY((Math.floor(k / 2) / 5) * Math.PI * 2 + (k % 2 ? 0.15 : -0.15)); put(b, 0xb4b8bc, [0.3, 0.95, 0, 0]);
    }
    const lip = new T.TorusGeometry(r * 0.66, 0.014, 5, seg); lip.rotateX(Math.PI / 2); lip.translate(0, width / 2 + 0.01, 0); put(lip, 0xb4b8bc, [0.3, 0.95, 0, 0]);
  }
}

/** @param o car description; gives body panels coordinates so the shader can draw doors on them */
function vehicle(list, half, wheel, lod, o) {
  const geo = new Geo(), cell = [o ? 0.034 : 0.05, 0.08, 0.12][lod], error = [o ? 0.0014 : 0.003, 0.014, 0.05][lod];
  for (const q of list) {
    if (lod === 2 && q.fine) continue;
    const raw = mesh(q.sdf, [-half[0], 0.05, -half[2]], half, q.cell ?? (q.fine ? (lod ? 0.04 : 0.03) : cell)), m = q.whole ? raw : simplify(raw, q.cell && lod < 2 ? error * 0.8 : error);
    geo.addMesh(m, (p, n) => {
      const under = clamp((p[1] - 0.12) / 0.5, 0.35, 1); // ground occlusion
      return { c: q.c.map((x) => x * (n[1] < -0.3 ? 0.35 : under)), s: q.s, uv: q.uv ? q.uv(p) : o && [p[2] - o.pillar + 10, p[1] / o.belt] };
    });
  }
  wheels(geo, wheel.z, wheel.x, wheel.r, wheel.w, [28, 12, 7][lod]);
  return geo;
}

/* ------------------------------------------------------------------- props */

const at = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };
const cyl = (r1, r2, h, s = 10) => { const g = new T.CylinderGeometry(r1, r2, h, s); g.translate(0, h / 2, 0); return g; };
const slab = (w, h, d) => new T.BoxGeometry(w, h, d);
const tube = (pts, r, s = 8, seg = 14) => new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(...p))), seg, r, s);
const add = (geo, g, c, rough, metal, paint = 0, lamp = 0) => geo.addThree(g, linear(c), [rough, metal, paint, lamp / 10]);

function streetlight(lod) {
  const g = new Geo(), s = lod ? 5 : 10, POLE = 0x2c3233;
  add(g, cyl(0.075, 0.12, 8.2, s), POLE, 0.45, 0.8);
  if (!lod) { add(g, cyl(0.19, 0.23, 0.55, 12), POLE, 0.5, 0.8); add(g, at(cyl(0.14, 0.17, 0.25, 12), 0, 0.55), POLE, 0.5, 0.8); }
  add(g, tube([[0, 8.1, 0], [0, 8.9, 0.25], [0, 9.2, 1.1], [0, 9.15, 2.2]], 0.05, lod ? 4 : 8, lod ? 5 : 14), POLE, 0.45, 0.8);
  add(g, at(slab(0.32, 0.12, 0.85), 0, 9.14, 2.45), 0x3a4142, 0.4, 0.8);
  add(g, at(slab(0.24, 0.03, 0.62), 0, 9.07, 2.47), 0xfff1d6, 0.3, 0, 0, LAMP.STREET);
  return g;
}

function signalHead(g, x, y, z, ry, lod) {
  const put = (b, c, ro, me, lamp = 0) => { b.rotateY(ry); b.translate(x, y, z); add(g, b, c, ro, me, 0, lamp); };
  put(slab(0.36, 1.06, 0.24), 0xc48a12, 0.5, 0.3);
  [[0.33, LAMP.RED, 0xff2a1a], [0, LAMP.AMBER, 0xffa510], [-0.33, LAMP.GREEN, 0x1cff7a]].forEach(([dy, lamp, c]) => {
    const l = new T.CylinderGeometry(0.115, 0.115, 0.03, lod ? 8 : 16); l.rotateX(Math.PI / 2); l.translate(0, dy, 0.13); put(l, c, 0.3, 0, lamp);
    if (!lod) { const v = new T.CylinderGeometry(0.135, 0.135, 0.2, 14, 1, true, Math.PI / 2, Math.PI); v.rotateX(Math.PI / 2); v.translate(0, dy, 0.22); put(v, 0x17191a, 0.7, 0.2); }
  });
}
function signal(lod) {
  const g = new Geo(), s = lod ? 6 : 12, POLE = 0x3a3f41;
  add(g, cyl(0.1, 0.14, 6.6, s), POLE, 0.5, 0.75);
  add(g, at(cyl(0.05, 0.085, 6.4, s), 0, 6.1, 0, 0, 0, Math.PI / 2), POLE, 0.5, 0.75); // mast arm towards -X
  signalHead(g, -5.9, 5.75, 0.05, 0, lod);
  signalHead(g, -2.9, 5.75, 0.05, 0, lod);
  signalHead(g, 0.02, 3.3, 0.24, 0, lod);
  if (!lod) add(g, at(slab(0.9, 0.24, 0.03), -1.3, 6.35, 0.06), 0x0d5a35, 0.5, 0.2);
  return g;
}
function bench() {
  const g = new Geo();
  for (let i = 0; i < 4; i++) add(g, at(slab(1.8, 0.04, 0.09), 0, 0.46, -0.18 + i * 0.115), 0x7a5332, 0.7, 0);
  for (let i = 0; i < 3; i++) add(g, at(slab(1.8, 0.1, 0.035), 0, 0.6 + i * 0.13, -0.27 - i * 0.03, -0.2), 0x7a5332, 0.7, 0);
  for (const x of [-0.78, 0.78]) { add(g, at(slab(0.06, 0.45, 0.45), x, 0.23, -0.02), 0x1d2021, 0.5, 0.8); add(g, at(slab(0.05, 0.5, 0.05), x, 0.7, -0.3, -0.2), 0x1d2021, 0.5, 0.8); }
  return g;
}
function hydrant() {
  const g = new Geo(), R = 0xb52318;
  add(g, cyl(0.17, 0.19, 0.08, 14), R, 0.55, 0.3); add(g, cyl(0.12, 0.13, 0.62, 14), R, 0.55, 0.3);
  const cap = new T.SphereGeometry(0.135, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); add(g, at(cap, 0, 0.62), 0xd9d9d4, 0.5, 0.3);
  add(g, at(cyl(0.035, 0.035, 0.07, 6), 0, 0.74), 0xd9d9d4, 0.5, 0.3);
  for (const r of [0, Math.PI / 2, -Math.PI / 2]) { const c = cyl(0.06, 0.07, 0.19, 10); c.rotateX(Math.PI / 2); c.rotateY(r); c.translate(0, 0.45, 0); add(g, c, 0xd9d9d4, 0.5, 0.3); }
  return g;
}
function bin() {
  const g = new Geo();
  add(g, cyl(0.31, 0.26, 0.88, 14), 0x25412f, 0.6, 0.5); add(g, at(new T.TorusGeometry(0.31, 0.03, 6, 18), 0, 0.88, 0, Math.PI / 2), 0x1a2e21, 0.5, 0.6);
  add(g, at(cyl(0.29, 0.29, 0.02, 14), 0, 0.84), 0x0a0b0b, 0.9, 0);
  for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; add(g, at(slab(0.03, 0.8, 0.02), Math.sin(a) * 0.297, 0.45, Math.cos(a) * 0.297, 0, 0), 0x2f5240, 0.6, 0.5); }
  return g;
}
function mailbox() {
  const g = new Geo(), B = 0x1f3f7d;
  add(g, at(slab(0.52, 0.85, 0.5), 0, 0.62, 0), B, 0.5, 0.4);
  const top = new T.CylinderGeometry(0.25, 0.25, 0.52, 14, 1, false, 0, Math.PI); top.rotateZ(Math.PI / 2); top.rotateX(-Math.PI / 2 + Math.PI / 2); add(g, at(top, 0, 1.045, 0), B, 0.5, 0.4);
  for (const x of [-0.2, 0.2]) for (const z of [-0.19, 0.19]) add(g, at(slab(0.05, 0.2, 0.05), x, 0.1, z), 0x14284f, 0.5, 0.4);
  add(g, at(slab(0.36, 0.03, 0.04), 0, 1.0, 0.25), 0xd8dbe0, 0.3, 0.8); add(g, at(slab(0.24, 0.16, 0.01), 0, 0.75, 0.255), 0xe4e6ea, 0.6, 0);
  return g;
}
function shelter() {
  const g = new Geo(), F = 0x2a2e31;
  for (const x of [-1.95, 1.95]) for (const z of [-0.65, 0.6]) add(g, at(slab(0.08, 2.45, 0.08), x, 1.22, z), F, 0.4, 0.8);
  add(g, at(slab(4.2, 0.12, 1.65), 0, 2.5, 0), F, 0.4, 0.8); add(g, at(slab(3.9, 0.02, 1.4), 0, 2.435, 0), 0xfff4e0, 0.4, 0, 0, LAMP.STREET);
  add(g, at(slab(3.8, 1.9, 0.02), 0, 1.3, -0.65), 0x182024, 0.05, 0.7, 0, LAMP.GLASS);
  add(g, at(slab(0.12, 1.9, 1.15), 1.95, 1.25, -0.02), 0xdfe8f0, 0.3, 0, 0, LAMP.SIGN);
  add(g, at(slab(2.6, 0.06, 0.36), -0.4, 0.5, -0.38), 0x8a8f92, 0.35, 0.8); for (const x of [-1.4, 0.6]) add(g, at(slab(0.06, 0.5, 0.3), x, 0.25, -0.38), F, 0.4, 0.8);
  return g;
}
function newsbox() {
  const g = new Geo();
  add(g, at(slab(0.46, 0.7, 0.42), 0, 0.72, 0), 0xffffff, 0.45, 0.3, 1); add(g, at(slab(0.36, 0.34, 0.01), 0, 0.84, 0.215), 0x0c1114, 0.1, 0.6);
  for (const x of [-0.17, 0.17]) add(g, at(slab(0.04, 0.38, 0.34), x, 0.19, 0), 0x26292b, 0.5, 0.7);
  return g;
}
function planter() {
  const g = new Geo(); add(g, at(slab(1.7, 0.55, 0.75), 0, 0.28, 0), 0x8f8a82, 0.9, 0); add(g, at(slab(1.55, 0.06, 0.6), 0, 0.54, 0), 0x2a1f16, 1, 0);
  let s = 5; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 26; i++) { const b = new T.IcosahedronGeometry(0.13 + rnd() * 0.1, 0); add(g, at(b, (rnd() - 0.5) * 1.4, 0.62 + rnd() * 0.2, (rnd() - 0.5) * 0.45, rnd() * 3, rnd() * 3), [0x3e5a26, 0x4d6b2c, 0x35502a, 0x8a3550][Math.floor(rnd() * 3.6)], 0.9, 0); }
  return g;
}

/* ------------------------------------------------------------------- trees */

function tree(seed, height, spread, cards) {
  let s = seed; const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647), g = new Geo();
  const BARK = 0x6a5c4d, tips = [], seg = cards > 120 ? 10 : cards > 30 ? 5 : 3;
  const limb = (a, b, r1, r2) => {
    const d = new T.Vector3().subVectors(b, a), c = new T.CylinderGeometry(r2, r1, d.length(), seg, 1, true);
    c.translate(0, d.length() / 2, 0); c.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize())); c.translate(a.x, a.y, a.z);
    add(g, c, BARK, 0.95, 0, 0, LAMP.BARK);
  };
  const v = (x, y, z) => new T.Vector3(x, y, z);
  add(g, at(slab(1.5, 0.03, 1.5), 0, 0.012, 0), 0x2e241b, 1, 0); // soil in the tree pit
  const fork = v((rnd() - 0.5) * 0.3, height * 0.34, (rnd() - 0.5) * 0.3);
  limb(v(0, 0, 0), fork, 0.17, 0.12);
  const limbs = cards > 30 ? 6 : 3;
  for (let i = 0; i < limbs; i++) {
    const a = (i / limbs) * Math.PI * 2 + rnd(), m = fork.clone().add(v(Math.cos(a) * spread * 0.34, height * (0.17 + rnd() * 0.1), Math.sin(a) * spread * 0.34));
    limb(fork, m, 0.085, 0.05);
    for (let k = 0; k < (cards > 120 ? 3 : 1); k++) {
      const e = m.clone().add(v(Math.cos(a + (rnd() - 0.5) * 2) * spread * 0.3, height * (0.09 + rnd() * 0.11), Math.sin(a + (rnd() - 0.5) * 2) * spread * 0.3));
      if (cards > 30) limb(m, e, 0.045, 0.015); tips.push(e);
    }
  }
  const centre = v(0, height * 0.66, 0), size = cards > 120 ? 1.0 : cards > 30 ? 1.7 : 3.4;
  for (let i = 0; i < cards; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, q = Math.sqrt(1 - u * u), r = 0.42 + 0.58 * Math.sqrt(rnd());
    const lump = 0.84 + 0.2 * Math.sin(a * 3 + seed) * q + 0.13 * Math.sin(u * 7 + a * 2) + 0.07 * Math.sin(a * 7 - u * 5);
    const p = centre.clone().add(v(Math.cos(a) * q * spread * r * lump, u * height * 0.33 * r * lump, Math.sin(a) * q * spread * r * lump));
    const n = p.clone().sub(centre).multiply(v(1, 1.1, 1)).normalize(), w = size * (0.75 + rnd() * 0.5), card = new T.PlaneGeometry(w, w);
    card.applyQuaternion(new T.Quaternion().setFromUnitVectors(v(0, 0, 1), n.clone().add(v(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5)).normalize()));
    card.rotateY(0); card.translate(p.x, p.y, p.z);
    // Leaves are lit as one round crown, not as flat cards.
    const N = card.attributes.normal; for (let k = 0; k < 4; k++) N.setXYZ(k, n.x, n.y * 0.8 + 0.25, n.z);
    const inner = 0.3 + 0.7 * clamp((r * lump - 0.45) / 0.5, 0, 1) * (0.75 + 0.25 * u), hue = rnd();
    const c = [0.088 + hue * 0.05, 0.135 + hue * 0.045, 0.04].map((x) => x * inner);
    const uv = card.attributes.uv; const ox = Math.floor(rnd() * 2) / 2, oy = Math.floor(rnd() * 2) / 2; for (let k = 0; k < 4; k++) uv.setXY(k, ox + uv.getX(k) / 2, oy + uv.getY(k) / 2);
    g.addThree(card, c, [0.75, 0, 0, LAMP.LEAF / 10]);
  }
  return g;
}

/* -------------------------------------------------------------- pedestrian */

function pedestrian() {
  const g = new Geo(), S = (c, paint) => ({ c: linear(c), s: [0.9, 0, paint, 0] });
  const put = (sdf, cell, q) => g.addMesh(simplify(mesh(sdf, [-0.4, -0.02, -0.25], [0.4, 1.85, 0.25], cell), 0.012), () => q);
  const cone2 = (a, b, r1, r2) => (p) => { const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2, t = clamp(((p[0] - a[0]) * ba[0] + (p[1] - a[1]) * ba[1] + (p[2] - a[2]) * ba[2]) / l, 0, 1); return Math.hypot(p[0] - a[0] - ba[0] * t, p[1] - a[1] - ba[1] * t, p[2] - a[2] - ba[2] * t) - r1 - (r2 - r1) * t; };
  put(union(ellipsoid([0, 1.2, 0], [0.19, 0.32, 0.125]), mirrorX(cone2([0.2, 1.4, 0], [0.26, 0.92, 0.02], 0.06, 0.045))), 0.055, S(0xffffff, 1));
  put(mirrorX(cone2([0.085, 0.92, 0], [0.09, 0.12, -0.01], 0.09, 0.055)), 0.05, S(0x23262c, 0.4));
  put(mirrorX(box([0.09, 0.05, 0.03], [0.045, 0.045, 0.13], 0.03)), 0.05, S(0x151515, 0));
  put(union(ellipsoid([0, 1.65, 0.01], [0.075, 0.11, 0.09]), mirrorX(ellipsoid([0.265, 0.86, 0.02], [0.035, 0.05, 0.035]))), 0.045, S(0xa9775a, 0));
  put(ellipsoid([0, 1.7, -0.02], [0.088, 0.09, 0.098]), 0.045, S(0x1a1310, 0));
  return g;
}

export function buildKit() {
  const out = [], push = (name, geo) => out.push({ name, geo });
  const sW = { z: SEDAN.axles, x: 0.81, r: 0.33, w: 0.21 }, uW = { z: SUV.axles, x: 0.85, r: 0.38, w: 0.23 };
  for (const lod of [0, 1, 2]) {
    push(`sedan_${lod}`, vehicle(car(SEDAN, lod), [1.2, 1.6, 2.5], sW, lod, SEDAN));
    push(`taxi_${lod}`, vehicle(car({ ...SEDAN, sign: true }, lod), [1.2, 1.8, 2.5], sW, lod, SEDAN));
    push(`suv_${lod}`, vehicle(car(SUV, lod), [1.25, 1.95, 2.55], uW, lod, SUV));
    push(`truck_${lod}`, vehicle(truck(), [1.3, 3.4, 3.6], { z: [2.55, -2.05], x: 0.92, r: 0.44, w: 0.28 }, lod));
    push(`bus_${lod}`, vehicle(bus(), [1.4, 3.5, 6.1], { z: [3.7, -3.2], x: 1.1, r: 0.48, w: 0.3 }, lod));
  }
  for (const lod of [0, 1]) { push(`streetlight_${lod}`, streetlight(lod)); push(`signal_${lod}`, signal(lod)); }
  [[7, 8.6, 2.9], [91, 10.4, 3.4]].forEach(([seed, h, r], i) => { for (const [lod, n] of [[0, 460], [1, 110], [2, 22]]) push(`tree${i}_${lod}`, tree(seed, h, r, n)); });
  push('bench_0', bench()); push('hydrant_0', hydrant()); push('bin_0', bin()); push('mailbox_0', mailbox());
  push('shelter_0', shelter()); push('newsbox_0', newsbox()); push('planter_0', planter()); push('pedestrian_0', pedestrian());
  return out;
}
