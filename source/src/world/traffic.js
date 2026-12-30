/**
 * Traffic: vehicles follow lanes, keep their distance, obey the signals and
 * turn at junctions. The fleet is a pool that is recycled around the player.
 */
import { clamp, hash, mulberry32 } from '../core/random.js';
import { paintFor } from './props.js';
import { laneOffset, signalState } from './roads.js';

const LENGTH = { sedan: 4.6, taxi: 4.6, suv: 4.7, truck: 6.9, bus: 11.9 };
const HALF = { sedan: [0.95, 0.72, 2.3], taxi: [0.95, 0.72, 2.3], suv: [1.0, 0.9, 2.35], truck: [1.15, 1.6, 3.4], bus: [1.28, 1.58, 5.95] };
const FAR = 270;

export function createTraffic(layout, physics, count) {
  const { avenues, streets, COLS, ROWS } = layout, rnd = mulberry32(99), cars = [];

  /**
   * A leg is a stretch of lane between two junctions.
   * dir is the direction of travel along the road's axis.
   */
  const leg = (av, road, seg, dir, lane) => {
    const a = av ? avenues[road] : streets[road], cross = av ? streets : avenues, c0 = cross[seg], c1 = cross[seg + 1];
    const axis = av ? 'z' : 'x', p0 = c0[axis] + c0.w / 2, p1 = c1[axis] - c1.w / 2, off = laneOffset(lane);
    const start = dir > 0 ? p0 : p1, end = dir > 0 ? p1 : p0;
    // Drive on the right.
    const side = av ? a.x - dir * off : a.z + dir * off;
    return { av, road, seg, dir, lane, len: p1 - p0, key: `${av ? 'a' : 's'}${road}:${seg}:${dir}:${lane}`, at: (s) => av ? [side, start + dir * s] : [start + dir * s, side], end: av ? [side, end] : [end, side], start: av ? [side, start] : [start, side], yaw: av ? (dir > 0 ? 0 : Math.PI) : dir * Math.PI / 2, i: av ? road : seg + (dir > 0 ? 1 : 0), j: av ? seg + (dir > 0 ? 1 : 0) : road };
  };
  const lanesOf = (av, r) => (av ? avenues[r] : streets[r]).lanes;

  /** Where a car can go from the end of its leg. */
  function next(l) {
    const max = l.av ? ROWS : COLS, choices = [], ahead = l.seg + l.dir;
    if (ahead >= 0 && ahead < max) choices.push([6, () => leg(l.av, l.road, ahead, l.dir, l.lane)]);
    const cross = l.av ? l.j : l.i, onto = !l.av, lim = onto ? ROWS : COLS, here = l.av ? l.i : l.j;
    for (const dir of [1, -1]) {
      const seg = dir > 0 ? here : here - 1; if (seg < 0 || seg >= lim) continue;
      const right = l.av ? dir === -l.dir : dir === l.dir;
      // Right turns from the kerb lane, left turns from the middle.
      const n = lanesOf(l.av, l.road), fits = right ? l.lane === n - 1 : l.lane === 0;
      choices.push([fits ? 1.6 : 0.02, () => leg(onto, cross, seg, dir, right ? lanesOf(onto, cross) - 1 : 0)]);
    }
    let sum = choices.reduce((s, c) => s + c[0], 0) * rnd();
    for (const [w, f] of choices) { sum -= w; if (sum <= 0) return f(); }
    return choices[0][1]();
  }

  function spawn(c, focus, first) {
    for (let tries = 0; tries < 24; tries++) {
      const av = rnd() < 0.66, list = av ? avenues : streets, road = Math.floor(rnd() * list.length), seg = Math.floor(rnd() * (av ? ROWS : COLS));
      const l = leg(av, road, seg, rnd() < 0.5 ? 1 : -1, Math.floor(rnd() * lanesOf(av, road))), s = rnd() * l.len, [x, z] = l.at(s), d = Math.hypot(x - focus.x, z - focus.z);
      if (d > FAR || (!first && d < 170) || cars.some((o) => o !== c && o.leg?.key === l.key && Math.abs(o.s - s) < 13)) continue;
      const big = av && l.lane === lanesOf(av, road) - 1, r = rnd();
      c.type = big && r < 0.1 ? 'bus' : r < 0.16 ? 'truck' : r < 0.44 ? 'taxi' : r < 0.72 ? 'sedan' : 'suv';
      c.color = paintFor(c.type, rnd()); Object.assign(c, { leg: l, s, turn: null, v: 8 * rnd(), cruise: 9 + rnd() * 5, length: LENGTH[c.type], scale: 0 }); c.then = next(l);
      return;
    }
  }
  for (let i = 0; i < count; i++) { const c = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, scale: 0, data: [0, 0, 0, 1], id: i, leg: null, v: 0 }; cars.push(c); }

  function drive(c, dt, time, lanes) {
    let target = c.cruise, gap = Infinity;
    if (c.turn) {
      target = Math.min(target, c.turn.straight ? c.cruise : 5.5);
      for (const o of lanes.get(c.then.key) ?? []) if (o.s < 20) gap = Math.min(gap, c.turn.len - c.s + o.s - (o.length + c.length) / 2);
    } else {
      for (const o of lanes.get(c.leg.key)) if (o !== c && o.s > c.s) gap = Math.min(gap, o.s - c.s - (o.length + c.length) / 2);
      const left = c.leg.len - c.s - c.length / 2 - 6.2, state = signalState(c.leg.i, c.leg.j, c.leg.av, time);
      if (state !== 2 && left > -1.5 && !(state === 1 && left < c.v * 1.2)) gap = Math.min(gap, left + 1.2);
      else if (left < 25 && !(c.then.av === c.leg.av)) target = Math.min(target, 6);
    }
    // Intelligent driver model: accelerate towards cruise, brake for the gap ahead.
    const want = 1.6 + Math.max(0, c.v * 1.25 + (c.v * c.v) / 14), acc = clamp(2.8 * (1 - (c.v / target) ** 4 - (gap === Infinity ? 0 : (want / Math.max(gap, 0.1)) ** 2)), -9, 2.8);
    c.v = Math.max(0, c.v + acc * dt); c.data[0] += ((acc < -0.8 || c.v < 0.3 ? 1 : 0) - c.data[0]) * Math.min(1, dt * 10); c.pitch += (clamp(-acc * 0.004, -0.015, 0.03) - c.pitch) * Math.min(1, dt * 5);
    c.s += c.v * dt;
    if (!c.turn && c.s > c.leg.len) {
      const [ax, az] = c.leg.end, [bx, bz] = c.then.start, straight = c.then.av === c.leg.av;
      const cx = straight ? (ax + bx) / 2 : c.leg.av ? ax : bx, cz = straight ? (az + bz) / 2 : c.leg.av ? bz : az;
      const d1 = Math.hypot(cx - ax, cz - az), d2 = Math.hypot(bx - cx, bz - cz);
      c.s -= c.leg.len; c.turn = { ax, az, bx, bz, cx, cz, straight, len: straight ? d1 + d2 : Math.hypot(d1, d2) * 1.13 };
    } else if (c.turn && c.s > c.turn.len) { c.s -= c.turn.len; c.turn = null; c.leg = c.then; c.then = next(c.leg); }

    if (c.turn) {
      const t = clamp(c.s / c.turn.len, 0, 1), u = 1 - t, q = c.turn;
      c.x = u * u * q.ax + 2 * u * t * q.cx + t * t * q.bx; c.z = u * u * q.az + 2 * u * t * q.cz + t * t * q.bz;
      c.yaw = Math.atan2(2 * u * (q.cx - q.ax) + 2 * t * (q.bx - q.cx), 2 * u * (q.cz - q.az) + 2 * t * (q.bz - q.cz));
    } else { [c.x, c.z] = c.leg.at(c.s); c.yaw = c.leg.yaw; }
  }

  const q4 = { x: 0, y: 0, z: 0, w: 1 };
  return {
    cars,
    update(dt, time, focus, parked) {
      const lanes = new Map();
      for (const c of cars) {
        if (!c.leg || Math.hypot(c.x - focus.x, c.z - focus.z) > FAR + 15) spawn(c, focus, !c.leg);
        if (!c.leg) continue;
        const k = c.turn ? null : c.leg.key; if (k) { if (!lanes.has(k)) lanes.set(k, []); lanes.get(k).push(c); }
      }
      for (const c of cars) if (c.leg) { drive(c, dt, time, lanes); c.scale = Math.min(1, c.scale + dt * 2.5); }

      // Hand the physics pool to whatever is close enough to touch.
      if (physics) {
        const near = [...cars.filter((c) => c.leg), ...parked].map((c) => ({ c, d: (c.x - focus.x) ** 2 + (c.z - focus.z) ** 2 })).filter((o) => o.d < 40 * 40).sort((a, b) => a.d - b.d);
        physics.vehiclePool.forEach((slot, i) => {
          const o = near[i]?.c;
          if (!o) { if (slot.owner) { slot.owner = null; slot.body.setTranslation({ x: i * 8, y: -80, z: 0 }, false); } return; }
          const h = HALF[o.type]; q4.y = Math.sin(o.yaw / 2); q4.w = Math.cos(o.yaw / 2); const p = { x: o.x, y: h[1], z: o.z };
          if (slot.owner !== o) { slot.owner = o; slot.collider.setHalfExtents({ x: h[0], y: h[1], z: h[2] }); slot.body.setTranslation(p, false); slot.body.setRotation(q4, false); } else { slot.body.setNextKinematicTranslation(p); slot.body.setNextKinematicRotation(q4); }
        });
      }
    },
    /** Closest moving vehicle, for pass-by sound. */
    nearest(p) { let d = 1e9, v = 0, hit = null; for (const c of cars) { const e = Math.hypot(c.x - p.x, c.z - p.z, p.y); if (e < d) { d = e; v = c.v; hit = c; } } return { d, v, c: hit }; },
  };
}

/** Pedestrians walk laps of the pavements around their block. */
export function createCrowd(layout, count, Color) {
  const people = [], shirts = [0x2b3440, 0x7a2e2e, 0xd9d2c4, 0x394a36, 0x1c1d20, 0x8a7a5c, 0x40587a, 0xb8b8b8, 0x5b3a55].map((c) => new Color(c));
  for (let i = 0; i < count; i++) people.push({ x: 0, y: 0.15, z: 0, yaw: 0, scale: 0.92 + hash(i, 1) * 0.14, color: shirts[Math.floor(hash(i, 2) * shirts.length)], data: [hash(i, 3), 0.9 + hash(i, 4) * 0.7, 0, 0], block: null, s: 0, dir: hash(i, 5) < 0.5 ? 1 : -1, inset: 1.9 + hash(i, 6) * 1.7 });
  let seed = 1;
  return {
    people,
    update(dt, focus) {
      for (const p of people) {
        if (!p.block || Math.hypot(p.x - focus.x, p.z - focus.z) > 185) {
          const near = layout.blocks.filter((b) => Math.hypot((b.x0 + b.x1) / 2 - focus.x, (b.z0 + b.z1) / 2 - focus.z) < 170); if (!near.length) continue;
          p.block = near[Math.floor(hash(seed++, 7) * near.length)]; p.s = hash(seed, 9) * 400;
        }
        const b = p.block, k = p.inset, x0 = b.x0 + k, x1 = b.x1 - k, z0 = b.z0 + k, z1 = b.z1 - k, w = x1 - x0, h = z1 - z0, per = 2 * (w + h);
        p.s = (p.s + p.dir * p.data[1] * 1.25 * dt + per) % per;
        let s = p.s, a;
        if (s < w) { p.x = x0 + s; p.z = z0; a = Math.PI / 2; } else if ((s -= w) < h) { p.x = x1; p.z = z0 + s; a = 0; } else if ((s -= h) < w) { p.x = x1 - s; p.z = z1; a = -Math.PI / 2; } else { s -= w; p.x = x0; p.z = z1 - s; a = Math.PI; }
        p.yaw = p.dir > 0 ? a : a + Math.PI;
      }
    },
  };
}
