/** The player: red hoodie, dark trousers, backpack, red and white sneakers. Sculpted in an A-pose, facing +Z. */
import { Geo, linear } from './glb.mjs';
import { blend, both, box, chain, clamp, cone, cut, displace, ellipsoid, grow, mesh, mirrorX, segDist, simplify, smooth, sphere, union } from './sdf.mjs';

const D = [0.72, -0.694, 0]; // left arm direction
const along = (p, s, z = 0) => [p[0] + D[0] * s, p[1] + D[1] * s, p[2] + z];
const ARM = [0.172, 1.405, -0.02], FORE = along(ARM, 0.275), HAND = along(FORE, 0.255, 0.01);
const LEG = [0.092, 0.935, 0], SHIN = [0.102, 0.515, 0.012], FOOT = [0.106, 0.095, -0.018], TOE = [0.112, 0.035, 0.1];
const flip = (p) => [-p[0], p[1], p[2]];

export const SKELETON = [
  { name: 'hips', at: [0, 0.98, 0] },
  { name: 'spine', parent: 'hips', at: [0, 1.1, -0.005] },
  { name: 'chest', parent: 'spine', at: [0, 1.25, -0.01] },
  { name: 'neck', parent: 'chest', at: [0, 1.475, -0.02] },
  { name: 'head', parent: 'neck', at: [0, 1.555, -0.005] },
  { name: 'pack', parent: 'chest', at: [0, 1.4, -0.13] },
  ...['L', 'R'].flatMap((s) => {
    const m = s === 'L' ? (p) => p : flip;
    return [
      { name: `clav${s}`, parent: 'chest', at: m([0.045, 1.415, -0.012]) },
      { name: `arm${s}`, parent: `clav${s}`, at: m(ARM) },
      { name: `fore${s}`, parent: `arm${s}`, at: m(FORE) },
      { name: `hand${s}`, parent: `fore${s}`, at: m(HAND) },
      { name: `leg${s}`, parent: 'hips', at: m(LEG) },
      { name: `shin${s}`, parent: `leg${s}`, at: m(SHIN) },
      { name: `foot${s}`, parent: `shin${s}`, at: m(FOOT) },
      { name: `toe${s}`, parent: `foot${s}`, at: m(TOE) },
    ];
  }),
];
const J = Object.fromEntries(SKELETON.map((b, i) => [b.name, i]));

const { sin, cos, atan2, hypot, abs } = Math;
/** Catmull-Rom through the points, so straps curve instead of kinking. */
const spline = (q, n = 4) => q.slice(1).flatMap((b, i) => {
  const a = q[i], z = q[i - 1] ?? a, c = q[i + 2] ?? b;
  return Array.from({ length: n }, (_, k) => { const t = (k + 1) / n; return [0, 1, 2].map((x) => 0.5 * (2 * a[x] + (b[x] - z[x]) * t + (2 * z[x] - 5 * a[x] + 4 * b[x] - c[x]) * t * t + (3 * a[x] - z[x] - 3 * b[x] + c[x]) * t ** 3)); });
}).reduce((l, p) => (l.push(p), l), [q[0]]);
const onArm = (p) => (p[0] - ARM[0]) * D[0] + (p[1] - ARM[1]) * D[1];

/** Cloth folds: tight at the elbow and wrist, loose at the waist. */
function hoodieFolds(p) {
  const s = onArm(p), off = abs((p[0] - ARM[0]) * -D[1] + (p[1] - ARM[1]) * D[0]);
  let d = 0;
  if (p[0] > 0.17 && off < 0.12) {
    const a = atan2(p[2] + 0.02, (p[0] - ARM[0]) * -D[1] + (p[1] - ARM[1]) * D[0]);
    const elbow = Math.exp(-(((s - 0.275) / 0.07) ** 2)), wrist = Math.exp(-(((s - 0.47) / 0.055) ** 2));
    d += 0.0055 * elbow * sin(s * 105 + 1.6 * sin(a * 2)) + 0.0065 * wrist * sin(s * 150 + 1.2 * cos(a));
    d += 0.0035 * sin(s * 46 + a * 2.2);
  } else {
    const waist = Math.exp(-(((p[1] - 1.0) / 0.055) ** 2));
    d += 0.006 * waist * sin(p[1] * 130 + 2.2 * sin(p[0] * 17) + p[2] * 9);
    d += 0.004 * sin(p[1] * 34 + p[0] * 21 + 2 * sin(p[2] * 15)) * smooth(1.46, 1.36, p[1]);
  }
  return d;
}

function parts() {
  const torso = blend(0.07,
    ellipsoid([0, 1.29, -0.012], [0.186, 0.2, 0.134]),
    cone([-0.145, 1.4, -0.018], [0.145, 1.4, -0.018], 0.08),
    ellipsoid([0, 1.07, 0.002], [0.178, 0.2, 0.134]), ellipsoid([0, 0.99, 0.0], [0.19, 0.1, 0.14]));
  const sleeve = mirrorX(blend(0.03, cone(ARM, FORE, 0.079, 0.062), cone(FORE, along(FORE, 0.225, 0.008), 0.062, 0.052)));
  const hem = (p) => { const y = abs(p[1] - 0.925) - 0.024, r = (hypot(p[0] / 0.194, p[2] / 0.139) - 1) * 0.16; return Math.max(y, r) - 0.008; };
  const cuff = mirrorX(cone(along(FORE, 0.215, 0.008), along(FORE, 0.25, 0.01), 0.038, 0.036));
  const hoodOut = blend(0.05, ellipsoid([0, 1.66, -0.03], [0.124, 0.146, 0.148]), cone([0, 1.7, -0.12], [0, 1.665, -0.175], 0.05, 0.022),
    cone([0, 1.46, -0.03], [0, 1.57, -0.035], 0.112, 0.106));
  const hoodShell = (p) => { const d = hoodOut(p); return p[1] > 1.53 ? abs(d + 0.01) - 0.01 : d; };
  const hood = displace(cut(hoodShell, ellipsoid([0, 1.64, 0.125], [0.083, 0.128, 0.115]), 0.012),
    (p) => 0.004 * sin(p[1] * 60 + p[2] * 40) * smooth(1.62, 1.5, p[1]) + 0.002 * sin(p[2] * 70 + p[1] * 30));
  const pocket = both(grow(torso, 0.013), (p) => Math.max(abs(p[1] - 1.055) - 0.075, abs(p[0]) - 0.125 + 0.5 * Math.max(0, p[1] - 1.06), 0.03 - p[2]), 0.012);
  const hoodie = blend(0.02, displace(blend(0.05, torso, sleeve), hoodieFolds), pocket);
  const ribs = union(hem, cuff);
  const strings = mirrorX(chain([[0.034, 1.52, 0.092], [0.04, 1.46, 0.121], [0.046, 1.37, 0.137], [0.047, 1.31, 0.139]], 0.0048));
  const stringTips = mirrorX(cone([0.047, 1.31, 0.139], [0.047, 1.29, 0.139], 0.0068));

  const trousersRaw = blend(0.045, ellipsoid([0, 0.935, 0], [0.156, 0.115, 0.12]),
    mirrorX(blend(0.03, cone(LEG, SHIN, 0.09, 0.066), cone(SHIN, [0.106, 0.15, -0.012], 0.068, 0.054))));
  const trousers = displace(trousersRaw, (p) => {
    const y = p[1], a = atan2(p[2], abs(p[0]) - 0.1);
    const ankle = Math.exp(-(((y - 0.17) / 0.055) ** 2)), knee = Math.exp(-(((y - 0.52) / 0.07) ** 2)), hip = Math.exp(-(((y - 0.86) / 0.05) ** 2));
    return 0.0085 * ankle * sin(y * 128 + 1.5 * sin(a)) + 0.0045 * knee * sin(y * 95 + 2 * a) + 0.004 * hip * sin(y * 90 + p[0] * 30) + 0.002 * sin(y * 38 + a * 3);
  });
  const cargo = both(grow(trousersRaw, 0.012), mirrorX(box([0.2, 0.7, 0.012], [0.06, 0.078, 0.058], 0.014)), 0.01);

  const heel = [0.107, 0.07, -0.05], ball = [0.115, 0.054, 0.108];
  const footSlab = (r, y0, y1) => (p) => {
    const c = cone([heel[0], 0, -0.05], [0.118, 0, 0.115], r, r + 0.004)([p[0], 0, p[2]]);
    return Math.max(c, abs(p[1] - (y0 + y1) / 2) - (y1 - y0) / 2);
  };
  const shoe = mirrorX((p) => Math.max(blend(0.04, cone(heel, ball, 0.047, 0.041), cone([0.106, 0.085, -0.035], [0.106, 0.125, -0.025], 0.047, 0.045))(p), 0.03 - p[1]));
  const sole = mirrorX((p) => footSlab(0.047, 0.006, 0.034)(p) - 0.006);
  const cap = mirrorX((p) => both(grow((q) => cone(heel, ball, 0.047, 0.041)(q), 0.0035), (q) => Math.max(0.118 - q[2] + 0.4 * (q[1] - 0.03), 0.03 - q[1]))(p));
  const stripe = mirrorX((p) => both(grow((q) => cone(heel, ball, 0.047, 0.041)(q), 0.003), (q) => Math.max(abs(q[2] - 0.022 - (q[1] - 0.05) * 0.7) - 0.011, 0.034 - q[1], q[1] - 0.085))(p));
  const laces = mirrorX(union(...[0, 1, 2, 3].map((i) => { const z = 0.045 + i * 0.017, y = 0.112 - i * 0.0062; return cone([0.092, y, z], [0.131, y, z + 0.004], 0.0042); })));

  const face = blend(0.02, ellipsoid([0, 1.655, 0.0], [0.077, 0.102, 0.09]), ellipsoid([0, 1.6, 0.022], [0.055, 0.052, 0.064]),
    cone([0, 1.662, 0.085], [0, 1.636, 0.102], 0.008, 0.0135), cone([-0.03, 1.678, 0.074], [0.03, 1.678, 0.074], 0.015),
    cone([0, 1.46, -0.01], [0, 1.58, 0.0], 0.052, 0.05), cone([-0.016, 1.605, 0.083], [0.016, 1.605, 0.083], 0.0075));
  const eyes = mirrorX(sphere([0.029, 1.66, 0.0815], 0.0088));
  const hair = displace(blend(0.02, ellipsoid([0, 1.715, 0.012], [0.086, 0.06, 0.088]), cone([-0.05, 1.71, 0.072], [0.035, 1.698, 0.09], 0.02, 0.016)),
    (p) => 0.004 * sin(p[0] * 190 + p[1] * 60));
  const PN = [D[1], -D[0], 0]; // palm normal, towards the thigh
  const at = (s, n, z) => [HAND[0] + D[0] * s + PN[0] * n, HAND[1] + D[1] * s + PN[1] * n, HAND[2] + z];
  const palm = (p) => blend(0.02, ...[-0.02, 0, 0.02].map((z) => cone(at(0.0, 0, z * 0.6), at(0.075, 0.002, z), 0.021, 0.0165)))(p);
  const fingers = union(...[-0.0285, -0.0095, 0.0095, 0.0285].map((z, i) => {
    const l = [0.03, 0.036, 0.038, 0.034][i];
    return blend(0.006, cone(at(0.085, 0.002, z), at(0.085 + l, 0.014, z), 0.0102, 0.0095), cone(at(0.085 + l, 0.014, z), at(0.085 + l + 0.012, 0.014 + l * 0.8, z), 0.0095, 0.0082));
  }));
  const thumb = blend(0.006, cone(at(0.02, 0.008, 0.026), at(0.055, 0.02, 0.046), 0.0125, 0.0105), cone(at(0.055, 0.02, 0.046), at(0.082, 0.032, 0.044), 0.0105, 0.0085));
  const hand = mirrorX(blend(0.012, palm, fingers, thumb));

  const pack = displace(blend(0.02, box([0, 1.235, -0.205], [0.138, 0.205, 0.075], 0.05), box([0, 1.385, -0.19], [0.118, 0.075, 0.066], 0.045)),
    (p) => 0.003 * sin(p[1] * 42 + p[0] * 24) + 0.002 * sin(p[0] * 55));
  const packPocket = box([0, 1.15, -0.283], [0.105, 0.088, 0.028], 0.022);
  const packSide = mirrorX(box([0.146, 1.13, -0.2], [0.02, 0.07, 0.048], 0.018));
  const strapPath = spline([[0.07, 1.425, -0.15], [0.083, 1.482, -0.075], [0.09, 1.487, -0.02], [0.094, 1.455, 0.062], [0.1, 1.38, 0.118], [0.11, 1.27, 0.139], [0.128, 1.15, 0.116], [0.158, 1.07, 0.03], [0.142, 1.06, -0.13]]);
  const strap = mirrorX(union(...[-0.013, 0, 0.013].map((o) => chain(strapPath.map((q) => [q[0] + o, q[1], q[2]]), 0.0105))));
  const sternum = cone([-0.1, 1.335, 0.134], [0.1, 1.335, 0.134], 0.0065);
  const handle = chain([[-0.03, 1.435, -0.17], [-0.024, 1.468, -0.178], [0.024, 1.468, -0.178], [0.03, 1.435, -0.17]], 0.0075);
  const zip = union(
    chain([[-0.122, 1.21, -0.275], [-0.126, 1.33, -0.262], [-0.09, 1.415, -0.245], [0, 1.437, -0.238], [0.09, 1.415, -0.245], [0.126, 1.33, -0.262], [0.122, 1.21, -0.275]], 0.0052),
    chain([[-0.085, 1.222, -0.306], [0.085, 1.222, -0.306]], 0.005), cone([0.085, 1.222, -0.309], [0.092, 1.195, -0.312], 0.0055));
  const badge = box([0, 1.33, -0.279], [0.026, 0.017, 0.008], 0.004);

  // detail: which cloth weave the shader puts on top (0 none, 1 jersey, 2 twill, 3 nylon, 4 rib)
  const p = (name, sdf, color, rough, metal, detail, skin, cell = 1) => ({ name, sdf, color: linear(color), rough, metal, detail, skin, cell });
  return [
    p('hoodie', hoodie, 0xb3141b, 0.88, 0, 1, 'cloth'), p('hood', hood, 0xb3141b, 0.88, 0, 1, 'cloth', 0.72), p('ribs', ribs, 0x8f0e15, 0.92, 0, 4, 'cloth'),
    p('strings', strings, 0xe9e4da, 0.8, 0, 1, 'cloth', 0.5), p('tips', stringTips, 0xb8b8b8, 0.3, 1, 0, 'cloth', 0.5),
    p('trousers', trousers, 0x1d2027, 0.9, 0, 2, 'legs'), p('cargo', cargo, 0x191c22, 0.9, 0, 2, 'legs'),
    p('shoe', shoe, 0xb51a20, 0.6, 0, 3, 'foot', 0.75), p('sole', sole, 0xe8e6e0, 0.65, 0, 0, 'foot', 0.75), p('cap', cap, 0xeceae4, 0.5, 0, 0, 'foot', 0.6),
    p('stripe', stripe, 0xf0eee8, 0.5, 0, 0, 'foot', 0.55), p('laces', laces, 0xf4f2ec, 0.85, 0, 0, 'foot', 0.5),
    p('face', face, 0xb98566, 0.55, 0, 0, 'head', 0.7), p('eyes', eyes, 0x1a1210, 0.15, 0, 0, 'head', 0.5), p('hair', hair, 0x17110e, 0.6, 0, 0, 'head', 0.7),
    p('hand', hand, 0xb98566, 0.55, 0, 0, 'hand', 0.55),
    p('pack', pack, 0x24303c, 0.72, 0, 3, 'pack'), p('packPocket', packPocket, 0x1b252f, 0.72, 0, 3, 'pack'), p('packSide', packSide, 0x18212a, 0.8, 0, 3, 'pack'),
    p('strap', strap, 0x171d24, 0.8, 0, 3, 'strap', 0.7), p('sternum', sternum, 0x12161b, 0.7, 0, 0, 'strap', 0.6), p('handle', handle, 0x12161b, 0.8, 0, 0, 'pack', 0.6),
    p('zip', zip, 0xa9adb2, 0.35, 0.9, 0, 'pack', 0.5), p('badge', badge, 0xc8372c, 0.6, 0, 0, 'pack', 0.5),
  ];
}

function skin(kind, p) {
  const side = p[0] >= 0 ? 'L' : 'R', q = [abs(p[0]), p[1], p[2]];
  const w = {}, put = (b, x) => { if (x > 1e-3) w[b] = (w[b] || 0) + x; };
  const torso = (k) => {
    const chest = smooth(1.13, 1.27, q[1]), hips = 1 - smooth(0.97, 1.09, q[1]);
    const neck = smooth(1.46, 1.53, q[1]) * smooth(0.13, 0.09, q[0]), head = neck * smooth(1.52, 1.6, q[1]);
    put('hips', k * hips); put('spine', k * (1 - hips) * (1 - chest));
    put('chest', k * (1 - hips) * chest * (1 - neck)); put('neck', k * (neck - head)); put('head', k * head);
  };
  if (kind === 'cloth') {
    const s = onArm(q), d = segDist(q, ARM, HAND);
    const arm = smooth(-0.055, 0.065, s) * (1 - smooth(0.088, 0.135, d));
    const clav = (1 - arm) * smooth(0.06, 0.15, q[0]) * smooth(1.28, 1.4, q[1]) * smooth(1.52, 1.47, q[1]) * 0.6;
    torso(1 - arm - clav); put(`clav${side}`, clav);
    const fore = smooth(0.225, 0.325, s);
    put(`arm${side}`, arm * (1 - fore)); put(`fore${side}`, arm * fore);
  } else if (kind === 'legs') {
    const leg = smooth(0.99, 0.85, q[1]), l = smooth(-0.035, 0.035, p[0]);
    put('hips', 1 - leg);
    const shin = smooth(0.575, 0.455, q[1]);
    for (const [s, k] of [['L', l], ['R', 1 - l]]) { put(`leg${s}`, leg * k * (1 - shin)); put(`shin${s}`, leg * k * shin); }
  } else if (kind === 'foot') {
    const toe = smooth(0.07, 0.12, q[2]) * smooth(0.12, 0.08, q[1]), ankle = smooth(0.105, 0.16, q[1]) * 0.5;
    put(`foot${side}`, (1 - toe) * (1 - ankle)); put(`shin${side}`, ankle * (1 - toe)); put(`toe${side}`, toe);
  } else if (kind === 'head') { const n = smooth(1.52, 1.59, q[1]); put('head', n); put('neck', 1 - n); }
  else if (kind === 'hand') put(`hand${side}`, 1);
  else if (kind === 'pack') put('pack', 1);
  else if (kind === 'strap') { const back = smooth(-0.06, -0.12, q[2]); put('pack', back); torso(1 - back); }
  const top = Object.entries(w).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, e) => s + e[1], 0) || 1;
  const j = [0, 0, 0, 0], ww = [0, 0, 0, 0];
  top.forEach(([b, x], i) => { j[i] = J[b]; ww[i] = x / sum; });
  return { j, w: ww };
}

export function buildHero(cell) {
  const list = parts(), all = union(...list.map((q) => q.sdf)), geo = new Geo();
  for (const part of list) {
    const c = cell * part.cell, m = simplify(mesh(part.sdf, [-0.78, -0.03, -0.36], [0.78, 1.86, 0.26], c), 0.0006);
    geo.addMesh(m, (p, n) => {
      let occ = 0; // occlusion from every part, so seams and folds read as contact
      for (const h of [0.012, 0.03, 0.06]) occ += clamp((h - all([p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h])) / h, 0, 1) / 3;
      return { c: part.color, s: [part.rough, part.metal, part.detail / 10, 1 - 0.8 * occ], skin: skin(part.skin, p) };
    });
  }
  return geo;
}
