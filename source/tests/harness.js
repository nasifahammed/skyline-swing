import RAPIER from '@dimforge/rapier3d-compat';
import { createLayout } from '../src/world/layout.js';
import { createPhysics, FIXED_DT } from '../src/world/physics.js';
import { Player } from '../src/player/player.js';
import { V, mad } from '../src/core/vec.js';

const log = console.warn; console.warn = () => {}; // Rapier's init deprecation note
await RAPIER.init();
console.warn = log;
export const layout = createLayout();
export const make = () => { const ph = createPhysics(RAPIER, layout); return new Player(ph, layout.spawn); };

export const input = (p, o = {}) => {
  const yaw = o.yaw ?? Math.PI, pitch = o.pitch ?? 0.1;
  const aim = V(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  return { x: 0, z: 0, sprint: false, jump: false, web: false, yaw, aim, eye: mad(p.pos, aim, -5), ...o };
};
export const run = (p, sec, f) => { for (let i = 0; i < sec / FIXED_DT; i++) p.step(input(p, f(i * FIXED_DT, p) || {}), FIXED_DT); };

/** Any solid building volume containing the body centre? */
export const inside = (p) => layout.buildings.some((b) => b.tiers.some((t) => t.shape === 'box' && t.taper === 1 && !t.chamfer
  && Math.abs(p.x - t.cx) < t.hx - 0.1 && Math.abs(p.z - t.cz) < t.hz - 0.1 && p.y > t.y0 && p.y < t.y1 - 0.1));

/** A simple driver: swing on the way down, let go on the way up. */
export function bot(seconds, yawAt, sprint = false) {
  const p = make(); const s = { attaches: 0, inside: 0, vmax: 0, sum: 0, n: 0, hits: 0, low: 1e9, top: 0, air: 0, wraps: 0, miss: 0 };
  let hold = true, since = 0;
  run(p, seconds, (t, q) => {
    since += FIXED_DT;
    for (const e of q.events.splice(0)) { if (e.type === 'attach') s.attaches++; if (e.type === 'hit') s.hits++; if (e.type === 'miss') s.miss++; if (e.type === 'water') q.teleport(layout.spawn); }
    if (hold && q.web.attached && q.web.taut && q.web.age > 0.5 && q.vel.y > q.speed * 0.5) { hold = false; since = 0; }
    if (!hold && q.vel.y < 2 && since > 0.25) { hold = true; }
    if (q.tick % 10 === 0 && inside(q.pos)) s.inside++;
    s.wraps = Math.max(s.wraps, q.web.pivots.length);
    s.vmax = Math.max(s.vmax, q.speed); s.sum += q.speed; s.n++; s.top = Math.max(s.top, q.pos.y);
    if (q.state !== 'ground') s.air++;
    return { web: hold, z: 1, yaw: yawAt(t, q), sprint };
  });
  s.avg = s.sum / s.n; s.airFrac = s.air / s.n; s.dist = p.distance; s.end = p.pos;
  return s;
}


export function turning(seed, assert) {
  const s = bot(30, (t) => Math.floor(t / 5 + seed) * 1.57 * (seed % 2 ? 1 : -1), true);
  console.log(JSON.stringify(s));
  assert.equal(s.inside, 0);
  assert.ok(s.avg > 10, `average ${s.avg}`);
}
