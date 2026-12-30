/**
 * City plan: pure data, no rendering. The renderer, the physics world and the
 * tests all read the same plan, so what you see is what you collide with.
 *
 * Axes: avenues run along Z at fixed X, streets run along X at fixed Z.
 */
import { Rng, clamp, fbm2, hash } from '../core/random.js';

export const CURB = 0.15;
export const GROUND_FLOOR = 5.2;
export const WALK_AVENUE = 5.5;
export const WALK_STREET = 4.2;
export const PROMENADE = 14;
export const WATER_Y = -3.2;

export const STYLE = { CURTAIN: 0, PUNCHED: 1, RIBBON: 2, PIERS: 3, PANEL: 4, RESIDENTIAL: 5, ROOF: 6 };

const COLS = 10, ROWS = 14;

/** Wall tints in sRGB, by style. Each is multiplied by the surface texture. */
const WALLS = {
  [STYLE.CURTAIN]: [0x59636b, 0x3f474d, 0x7a8086, 0x2f3438, 0x8b8f92],
  [STYLE.PUNCHED]: [0x9c5a45, 0x8a4a3a, 0xb07a5c, 0xc9b79c, 0xb9a78d, 0x7d5546, 0xd2c6b2, 0xa89a88],
  [STYLE.RIBBON]: [0xb9b4aa, 0xa29d94, 0xcac6bd, 0x8d8a84, 0xc4b59e],
  [STYLE.PIERS]: [0xcdbfa6, 0xd8cdb8, 0xb7a88f, 0xe0d8c8, 0xa59882, 0x8f7e6a],
  [STYLE.PANEL]: [0x8f979d, 0xb4b9bd, 0x4d5459, 0xd0d2d3, 0x6c6259],
  [STYLE.RESIDENTIAL]: [0xd9d4ca, 0xc7bba8, 0x9b8f82, 0xe4e0d8, 0xa56f55],
};

export function createLayout(seed = 1904) {
  const rng = new Rng(seed);
  const avenues = [], streets = [];

  // Uneven spacing keeps the grid from reading as a chessboard.
  let x = 0;
  for (let i = 0; i <= COLS; i++) {
    const w = i % 3 === 1 ? 30 : 24;
    avenues.push({ i, x: x + w / 2, w, lanes: w > 26 ? 3 : 2 });
    x += w + rng.range(84, 128);
  }
  let z = 0;
  for (let j = 0; j <= ROWS; j++) {
    const w = j % 5 === 2 ? 24 : 15;
    streets.push({ j, z: z + w / 2, w, lanes: w > 20 ? 2 : 1 });
    z += w + rng.range(62, 84);
  }
  const sizeX = avenues[COLS].x + avenues[COLS].w / 2;
  const sizeZ = streets[ROWS].z + streets[ROWS].w / 2;
  for (const a of avenues) a.x -= sizeX / 2;
  for (const s of streets) s.z -= sizeZ / 2;
  const bounds = { x0: -sizeX / 2, x1: sizeX / 2, z0: -sizeZ / 2, z1: sizeZ / 2 };

  const blocks = [], buildings = [];
  const park = { i0: 5, i1: 6, j0: 7, j1: 9 };

  for (let i = 0; i < COLS; i++) {
    for (let j = 0; j < ROWS; j++) {
      const b = {
        i, j,
        x0: avenues[i].x + avenues[i].w / 2, x1: avenues[i + 1].x - avenues[i + 1].w / 2,
        z0: streets[j].z + streets[j].w / 2, z1: streets[j + 1].z - streets[j + 1].w / 2,
        kind: 'built',
      };
      if (i >= park.i0 && i <= park.i1 && j >= park.j0 && j <= park.j1) b.kind = 'park';
      else if (hash(i, j, seed) < 0.035) b.kind = 'plaza';
      blocks.push(b);
    }
  }

  /** 0 at the edge of town, 1 downtown. Two centres, so the skyline has two peaks. */
  const density = (px, pz) => {
    const g = (cx, cz, r) => Math.exp(-((px - cx) ** 2 + (pz - cz) ** 2) / (r * r));
    return clamp(g(-170, -230, 300) + 0.92 * g(190, 190, 270) + 0.16, 0, 1);
  };

  for (const b of blocks) {
    if (b.kind === 'park') continue;
    const lot = { x0: b.x0 + WALK_AVENUE, x1: b.x1 - WALK_AVENUE, z0: b.z0 + WALK_STREET, z1: b.z1 - WALK_STREET };
    if (b.kind === 'plaza') {
      // One set-back tower with open ground around it.
      const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
      buildings.push(makeBuilding(rng, { x0: cx - 19, x1: cx + 19, z0: cz - 17, z1: cz + 17 }, density(cx, cz) + 0.25, buildings.length, true));
      continue;
    }
    for (const l of subdivide(rng, lot, 0)) {
      const cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
      buildings.push(makeBuilding(rng, l, density(cx, cz), buildings.length, false));
    }
  }

  const roofs = buildings.flatMap((b) => roofItems(b));
  const layout = { seed, avenues, streets, blocks, buildings, roofs, bounds, COLS, ROWS, density };
  layout.checkpoints = makeCheckpoints(layout);
  layout.spawn = makeSpawn(layout);
  return layout;
}

function subdivide(rng, r, depth) {
  const w = r.x1 - r.x0, d = r.z1 - r.z0;
  const longSide = Math.max(w, d);
  if (longSide < 34 || (longSide < 52 && rng.chance(0.3)) || (depth === 0 && rng.chance(0.05))) return [r];
  const t = rng.range(0.36, 0.64);
  // Most neighbours share a party wall; some leave an alley.
  const gap = rng.chance(0.28) ? rng.range(1.5, 3.5) : 0;
  if (w >= d) {
    const m = r.x0 + w * t;
    return [...subdivide(rng, { ...r, x1: m - gap / 2 }, depth + 1), ...subdivide(rng, { ...r, x0: m + gap / 2 }, depth + 1)];
  }
  const m = r.z0 + d * t;
  return [...subdivide(rng, { ...r, z1: m - gap / 2 }, depth + 1), ...subdivide(rng, { ...r, z0: m + gap / 2 }, depth + 1)];
}

function makeBuilding(rng, lot, density, id, landmark) {
  const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
  const hx = (lot.x1 - lot.x0) / 2 - 0.02, hz = (lot.z1 - lot.z0) / 2 - 0.02;
  const small = Math.min(hx, hz);
  const n = fbm2(cx / 170 + 40, cz / 170 + 40, 3, 5);
  let h = 24 + density * density * 165 * (0.45 + n) + density * 42 + rng.range(-6, 20);
  if (landmark) h = Math.max(h * 1.15, 130);
  if (rng.chance(0.05 + density * 0.07) && small > 13) h *= rng.range(1.3, 1.7);
  h = clamp(h, 18, Math.min(330, small * 17));

  const tall = h > 110, mid = h > 55;
  const style = +rng.weighted(tall
    ? { [STYLE.CURTAIN]: 42, [STYLE.PIERS]: 22, [STYLE.PANEL]: 18, [STYLE.RIBBON]: 9, [STYLE.RESIDENTIAL]: 9 }
    : mid
      ? { [STYLE.CURTAIN]: 20, [STYLE.PUNCHED]: 26, [STYLE.RIBBON]: 14, [STYLE.PIERS]: 16, [STYLE.PANEL]: 10, [STYLE.RESIDENTIAL]: 14 }
      : { [STYLE.PUNCHED]: 56, [STYLE.RIBBON]: 16, [STYLE.RESIDENTIAL]: 14, [STYLE.CURTAIN]: 8, [STYLE.PIERS]: 6 });

  const b = {
    id, x: cx, z: cz, style, h: 0, seed: rng.next(), wall: rng.pick(WALLS[style]),
    glass: rng.int(0, 5), density,
    bay: { 0: rng.range(1.5, 3), 1: rng.range(2.6, 3.8), 2: rng.range(3.2, 5), 3: rng.range(2.2, 3.2), 4: rng.range(2.8, 4.4), 5: rng.range(3.4, 4.8) }[style],
    floor: style === STYLE.RESIDENTIAL || style === STYLE.PUNCHED ? rng.range(3.1, 3.5) : rng.range(3.7, 4.3),
    tiers: [],
  };
  const tier = (o) => {
    const t = { shape: 'box', cx, cz, hx, hz, y0: 0, y1: h, chamfer: 0, taper: 1, ...o };
    b.tiers.push(t); b.h = Math.max(b.h, t.y1); return t;
  };

  const form = tall
    ? rng.weighted({ podium: 34, setback: 24, slab: 14, round: 10, taper: 10, chamfer: 14 })
    : mid ? rng.weighted({ podium: 24, setback: 28, slab: 34, chamfer: 10, round: 4 }) : rng.weighted({ slab: 70, setback: 30 });

  if (form === 'slab' || small < 9) {
    tier({});
  } else if (form === 'podium') {
    const p = rng.range(14, 26), k = rng.range(0.6, 0.82);
    tier({ y1: p });
    const c = rng.chance(0.35) ? small * rng.range(0.12, 0.3) : 0;
    tier({ hx: hx * k, hz: hz * k, y0: p, chamfer: c });
    if (rng.chance(0.4)) { tier({ hx: hx * k * 0.72, hz: hz * k * 0.72, y0: h, y1: h + rng.range(8, 22), chamfer: c * 0.7 }); }
  } else if (form === 'setback') {
    const steps = tall ? rng.int(3, 5) : 2;
    let y = 0, k = 1;
    for (let s = 0; s < steps; s++) {
      const y1 = s === steps - 1 ? h : y + (h - y) * rng.range(0.38, 0.62);
      tier({ hx: hx * k, hz: hz * k, y0: y, y1 });
      y = y1; k *= rng.range(0.7, 0.86);
    }
    if (tall && style === STYLE.PIERS) b.spire = true;
  } else if (form === 'round') {
    const p = rng.range(10, 18);
    tier({ y1: p });
    tier({ shape: 'round', hx: small * 0.86, hz: small * 0.86, y0: p });
  } else if (form === 'taper') {
    const p = rng.range(8, 14);
    tier({ y1: p });
    tier({ hx: hx * 0.86, hz: hz * 0.86, y0: p, taper: rng.range(0.55, 0.78), chamfer: rng.chance(0.5) ? small * 0.18 : 0 });
    b.spire = rng.chance(0.6);
  } else {
    tier({ chamfer: small * rng.range(0.18, 0.42) });
  }
  if (b.h > 190 && !b.spire && rng.chance(0.5)) b.spire = true;
  return b;
}

/** Outline of a tier, ordered so that each edge direction is cross(up, outward normal). */
export function footprint(t, top = false) {
  const k = top ? t.taper : 1;
  const hx = t.hx * k, hz = t.hz * k, c = t.chamfer * k;
  if (t.shape === 'round') {
    const n = 36, pts = [];
    for (let i = 0; i < n; i++) {
      const a = (-i / n) * Math.PI * 2;
      pts.push([t.cx + Math.cos(a) * hx, t.cz + Math.sin(a) * hz]);
    }
    return pts;
  }
  const { cx, cz } = t;
  if (c > 0.3) {
    return [
      [cx - hx + c, cz + hz], [cx + hx - c, cz + hz], [cx + hx, cz + hz - c], [cx + hx, cz - hz + c],
      [cx + hx - c, cz - hz], [cx - hx + c, cz - hz], [cx - hx, cz - hz + c], [cx - hx, cz + hz - c],
    ];
  }
  return [[cx - hx, cz + hz], [cx + hx, cz + hz], [cx + hx, cz - hz], [cx - hx, cz - hz]];
}

/** Plant rooms, vents, water tanks and masts. `solid` items also get a collider. */
function roofItems(b) {
  const items = [];
  const rng = new Rng(Math.floor(b.seed * 1e9));
  b.tiers.forEach((t, k) => {
    const above = b.tiers[k + 1];
    const hx = t.hx * t.taper - 1.2 - t.chamfer * 0.5, hz = t.hz * t.taper - 1.2 - t.chamfer * 0.5;
    if (!above) {
      if (Math.min(hx, hz) > 4) {
        const w = hx * rng.range(0.25, 0.42), d = hz * rng.range(0.25, 0.42), h = rng.range(3, 5.5);
        const ox = t.cx + rng.range(-0.3, 0.3) * hx, oz = t.cz + rng.range(-0.3, 0.3) * hz;
        items.push({ type: 'plant', x: ox, z: oz, y: t.y1, hx: w, hz: d, h, solid: true, building: b.id });
        if (b.spire) items.push({ type: 'mast', x: ox, z: oz, y: t.y1 + h, hx: 0.28, hz: 0.28, h: clamp(b.h * 0.2, 14, 46), building: b.id });
        if (b.h < 85 && b.style === STYLE.PUNCHED && rng.chance(0.7)) {
          items.push({ type: 'tank', x: t.cx - Math.sign(ox - t.cx || 1) * hx * 0.62, z: t.cz - Math.sign(oz - t.cz || 1) * hz * 0.62, y: t.y1, hx: 1.7, hz: 1.7, h: 6.2, solid: true, building: b.id });
        }
      } else if (b.spire) items.push({ type: 'mast', x: t.cx, z: t.cz, y: t.y1, hx: 0.24, hz: 0.24, h: clamp(b.h * 0.18, 10, 40), building: b.id });
    }
    // Scatter smaller units on whatever roof is exposed.
    const count = clamp(Math.floor((hx * hz) / 60), 0, 9);
    for (let i = 0; i < count; i++) {
      const s = rng.range(0.7, 1.5);
      const it = { type: rng.chance(0.6) ? 'hvac' : 'vent', x: t.cx + rng.range(-0.9, 0.9) * hx, z: t.cz + rng.range(-0.9, 0.9) * hz, y: t.y1, hx: s, hz: s * rng.range(0.7, 1.4), h: rng.range(0.9, 1.9), solid: true, building: b.id };
      if (above && Math.abs(it.x - t.cx) < above.hx + 2.4 && Math.abs(it.z - t.cz) < above.hz + 2.4) continue;
      if (items.some((o) => o.y === it.y && Math.abs(o.x - it.x) < o.hx + it.hx + 1 && Math.abs(o.z - it.z) < o.hz + it.hz + 1)) continue;
      items.push(it);
    }
  });
  return items;
}

function makeSpawn(L) {
  // On the wide avenue next to downtown, looking up it.
  const a = L.avenues[4], s = L.streets[3];
  return { x: a.x, y: 0, z: s.z + 30, yaw: Math.PI };
}

/** A loop through the city: alternating street-level gates and rooftops. */
function makeCheckpoints(L) {
  const at = (i, j, y) => ({ type: 'gate', x: L.avenues[i].x, y, z: L.streets[j].z, ground: 0, spawn: { x: L.avenues[i].x, y: 0, z: L.streets[j].z } });
  const roof = (i, j, min, max) => {
    const px = L.avenues[i].x, pz = L.streets[j].z;
    let best = null, score = Infinity;
    for (const b of L.buildings) {
      const t = b.tiers[b.tiers.length - 1];
      if (t.y1 < min || t.y1 > max || t.taper < 1 || Math.min(t.hx, t.hz) < 8) continue;
      const d = Math.hypot(b.x - px, b.z - pz);
      if (d < score) { score = d; best = { b, t }; }
    }
    const { t } = best;
    // Clear corner of the roof, away from the plant room.
    const items = L.roofs.filter((r) => r.y === t.y1 && r.building === best.b.id);
    let spot = null, clear = -1;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) {
      const p = { x: t.cx + sx * (t.hx - 3.5 - t.chamfer * 0.5), z: t.cz + sz * (t.hz - 3.5 - t.chamfer * 0.5) };
      let c = 99;
      for (const r of items) c = Math.min(c, Math.hypot(Math.max(0, Math.abs(p.x - r.x) - r.hx), Math.max(0, Math.abs(p.z - r.z) - r.hz)));
      if (c > clear) { clear = c; spot = p; }
    }
    return { type: 'roof', x: spot.x, y: t.y1 + 2, z: spot.z, ground: t.y1, spawn: { x: spot.x, y: t.y1, z: spot.z } };
  };
  return [
    at(4, 5, 26), at(3, 5, 34), roof(2, 3, 45, 75), at(4, 2, 40), at(6, 3, 30), roof(7, 5, 40, 70),
    at(7, 8, 34), at(7, 11, 30), roof(5, 12, 35, 70), at(4, 9, 38), at(3, 7, 45), at(4, 5, 60),
  ].map((c, index) => ({ ...c, index }));
}
