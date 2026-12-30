/** Signed distance functions and a surface-nets mesher. All points are [x, y, z] in metres. */
import { MeshoptSimplifier } from 'meshoptimizer';
await MeshoptSimplifier.ready;

const { abs, max, min, sqrt, hypot, sign } = Math;
export const clamp = (x, a, b) => min(b, max(a, x));
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const sphere = (c, r) => (p) => hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r;
export const ellipsoid = (c, r) => (p) => {
  const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
  const k0 = hypot(x / r[0], y / r[1], z / r[2]), k1 = hypot(x / (r[0] * r[0]), y / (r[1] * r[1]), z / (r[2] * r[2]));
  return k1 < 1e-9 ? -min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
};
export const box = (c, h, r = 0) => (p) => {
  const x = abs(p[0] - c[0]) - h[0] + r, y = abs(p[1] - c[1]) - h[1] + r, z = abs(p[2] - c[2]) - h[2] + r;
  return hypot(max(x, 0), max(y, 0), max(z, 0)) + min(max(x, y, z), 0) - r;
};
/** Tapered capsule. */
export const cone = (a, b, r1, r2 = r1) => {
  const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2;
  return (p) => {
    const x = p[0] - a[0], y = p[1] - a[1], z = p[2] - a[2];
    const t = clamp((x * ba[0] + y * ba[1] + z * ba[2]) / l2, 0, 1);
    return hypot(x - ba[0] * t, y - ba[1] * t, z - ba[2] * t) - mix(r1, r2, t);
  };
};
export const segDist = (p, a, b) => cone(a, b, 0)(p);
export const chain = (pts, r) => union(...pts.slice(1).map((q, i) => cone(pts[i], q, r)));
export const union = (...f) => (p) => { let d = Infinity; for (const g of f) d = min(d, g(p)); return d; };
export const smin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
export const blend = (k, ...f) => (p) => { let d = f[0](p); for (let i = 1; i < f.length; i++) d = smin(d, f[i](p), k); return d; };
export const cut = (a, b, k = 0.001) => (p) => smax(a(p), -b(p), k);
export const both = (a, b, k = 0.001) => (p) => smax(a(p), b(p), k);
export const grow = (a, r) => (p) => a(p) - r;
export const displace = (a, f) => (p) => { const d = a(p); return abs(d) < 0.05 ? d + f(p) : d; };
export const mirrorX = (f) => (p) => f([abs(p[0]), p[1], p[2]]);
export const cylinderX = (c, r, h) => (p) => {
  const a = hypot(p[1] - c[1], p[2] - c[2]) - r, b = abs(p[0] - c[0]) - h;
  return min(max(a, b), 0) + hypot(max(a, 0), max(b, 0));
};
/** Exact 2D polygon distance. */
export const polygon = (v) => (x, y) => {
  let d = Infinity, s = 1;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    const ex = v[j][0] - v[i][0], ey = v[j][1] - v[i][1], wx = x - v[i][0], wy = y - v[i][1];
    const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
    d = min(d, hypot(wx - ex * t, wy - ey * t));
    const c1 = y >= v[i][1], c2 = y < v[j][1], c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * d;
};

const EPS = 1e-3;
export function gradient(f, p) {
  const g = [
    f([p[0] + EPS, p[1], p[2]]) - f([p[0] - EPS, p[1], p[2]]),
    f([p[0], p[1] + EPS, p[2]]) - f([p[0], p[1] - EPS, p[2]]),
    f([p[0], p[1], p[2] + EPS]) - f([p[0], p[1], p[2] - EPS]),
  ];
  const l = hypot(...g) || 1;
  return [g[0] / l, g[1] / l, g[2] / l, l / (2 * EPS)];
}

/** Surface nets over a box, skipping blocks that are clearly far from the surface. */
export function mesh(f, lo, hi, cell) {
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / cell) + 1);
  const [nx, ny, nz] = n, at = (i, j, k) => i + nx * (j + ny * k);
  const g = new Float32Array(nx * ny * nz).fill(1);
  const B = 6, rad = cell * B * 0.9 + 0.03;
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const c = f([lo[0] + (i + B / 2) * cell, lo[1] + (j + B / 2) * cell, lo[2] + (k + B / 2) * cell]);
    const far = abs(c) > rad * 1.6;
    for (let kk = k; kk < min(nz, k + B); kk++) for (let jj = j; jj < min(ny, j + B); jj++) for (let ii = i; ii < min(nx, i + B); ii++) {
      g[at(ii, jj, kk)] = far ? sign(c) : f([lo[0] + ii * cell, lo[1] + jj * cell, lo[2] + kk * cell]);
    }
  }
  const id = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [];
  const E = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = [];
    let m = 0;
    for (let c = 0; c < 8; c++) { const d = g[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]; v.push(d); if (d < 0) m |= 1 << c; }
    if (m === 0 || m === 255) continue;
    let x = 0, y = 0, z = 0, cnt = 0;
    for (const [a, b] of E) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      x += mix(a & 1, b & 1, t); y += mix((a >> 1) & 1, (b >> 1) & 1, t); z += mix(a >> 2, b >> 2, t); cnt++;
    }
    let p = [lo[0] + (i + x / cnt) * cell, lo[1] + (j + y / cnt) * cell, lo[2] + (k + z / cnt) * cell];
    // Pull the vertex onto the true surface.
    for (let s = 0; s < 2; s++) { const q = gradient(f, p), d = clamp(f(p), -cell * 0.5, cell * 0.5); p = [p[0] - q[0] * d, p[1] - q[1] * d, p[2] - q[2] * d]; }
    id[at(i, j, k)] = pos.length; pos.push(p);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = g[at(i, j, k)] < 0;
    if (s !== g[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== g[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s);
    if (s !== g[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  const nor = pos.map((p) => gradient(f, p).slice(0, 3));
  return { pos, nor, idx };
}

/** Collapse triangles where the surface is flat, moving nothing further than `error` metres. */
export function simplify(m, error, target = 0) {
  const ext = Math.max(...[0, 1, 2].map((k) => m.pos.reduce((a, p) => max(a, p[k]), -1e9) - m.pos.reduce((a, p) => min(a, p[k]), 1e9)));
  if (!m.idx.length) return m;
  const [idx] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(m.idx), new Float32Array(m.pos.flat()), 3,
    new Float32Array(m.nor.flat()), 3, [0.25, 0.25, 0.25], null, Math.floor(target / 3) * 3, error / ext, []);
  const map = new Map(), pos = [], nor = [], out = [];
  for (const i of idx) { if (!map.has(i)) { map.set(i, pos.length); pos.push(m.pos[i]); nor.push(m.nor[i]); } out.push(map.get(i)); }
  return { pos, nor, idx: out };
}
