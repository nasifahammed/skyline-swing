import test from 'node:test';
import assert from 'node:assert/strict';
import { EYE, GRAVITY } from '../src/player/player.js';
import { FIXED_DT, HIT } from '../src/world/physics.js';
import { V, dist, len, norm, sub, mad } from '../src/core/vec.js';
import { input, layout, make, run } from './harness.js';

test('stands still on the street', () => {
  const p = make(); run(p, 2, () => ({}));
  assert.equal(p.state, 'ground');
  assert.ok(Math.abs(p.pos.y - EYE) < 0.03, `y ${p.pos.y}`);
  assert.ok(p.speed < 0.05);
});

test('runs, sprints and steps over a kerb', () => {
  const p = make(); const q = make(); run(q, 2.4, () => ({ z: 1, yaw: Math.PI / 2 }));
  assert.ok(Math.abs(q.pos.y - EYE - 0.15) < 0.05, `on pavement ${q.pos.y}`);
  run(p, 1.5, () => ({ z: 1 }));
  assert.ok(Math.abs(p.speed - 7.5) < 0.3, `run ${p.speed}`);
  run(p, 1.5, () => ({ z: 1, sprint: true }));
  assert.ok(Math.abs(p.speed - 13) < 0.4, `sprint ${p.speed}`);
});

test('jumps and lands', () => {
  const p = make(); let top = 0, landed = 0;
  run(p, 2.5, (t, q) => { top = Math.max(top, q.pos.y); landed += q.events.splice(0).filter((e) => e.type === 'land').length; return { jump: Math.abs(t - 0.2) < 0.004 }; });
  assert.ok(top - EYE > 2.5 && top - EYE < 3.6, `apex ${top}`);
  assert.equal(landed, 1);
});

test('pendulum: free swing conserves energy apart from drag, and the line does not stretch', () => {
  const p = make();
  p.drag = () => {};
  const a = V(layout.spawn.x, 90, layout.spawn.z - 0);
  p.pos = V(a.x, 62, a.z + 28); p.body.setTranslation(p.pos, true); p.vel = V(); p.setState('air');
  p.web.attach({ p: a, n: V(0, -1, 0) }, p.pos); p.setState('swing');
  p.web.updateWraps = () => {}; p.floorAhead = () => 0;
  const L = p.web.length, energy = () => 0.5 * p.speed ** 2 + GRAVITY * p.pos.y;
  p.candidate = null;
  const e0 = energy(); let worst = 0, zmin = 1e9, vmax = 0;
  run(p, 12, (t, q) => { worst = Math.max(worst, dist(q.pos, a) - L); zmin = Math.min(zmin, q.pos.z); vmax = Math.max(vmax, q.speed); return { web: true }; });
  assert.ok(worst < 0.02, `stretch ${worst}`);
  assert.ok(Math.abs(energy() - e0) / (0.5 * vmax ** 2) < 0.03, `energy drift ${(energy() - e0) / (0.5 * vmax ** 2)}`);
  assert.ok(zmin < a.z - 26, `reaches the other side: ${zmin - a.z}`);
  const ideal = Math.sqrt(2 * GRAVITY * (62 - (90 - L)));
  assert.ok(Math.abs(vmax - ideal) < 0.4, `bottom speed ${vmax} vs ${ideal}`);
});

test('pendulum period matches theory for a small swing', () => {
  const p = make(); p.drag = () => {};
  const a = V(layout.spawn.x, 60, layout.spawn.z);
  const L = 30, th = 0.12;
  p.pos = V(a.x, 60 - L * Math.cos(th), a.z + L * Math.sin(th)); p.body.setTranslation(p.pos, true); p.setState('swing');
  p.web.attach({ p: a, n: V(0, -1, 0) }, p.pos); p.web.updateWraps = () => {}; p.floorAhead = () => 0;
  let last = 1, first = null, crossings = 0, t2 = 0;
  run(p, 20, (t, q) => { const s = q.pos.z - a.z; if (last > 0 && s <= 0) { if (first === null) first = t; else { crossings++; t2 = t; } } last = s; return { web: true }; });
  const period = (t2 - first) / crossings, theory = 2 * Math.PI * Math.sqrt(L / GRAVITY);
  assert.ok(Math.abs(period - theory) / theory < 0.01, `${period} vs ${theory}`);
});

test('reeling in conserves angular momentum', () => {
  const p = make(); p.drag = () => {};
  const w = p.web, pos = V(0, 300, 30), v = V(12, 0, 0);
  w.attach({ p: V(0, 300, 0), n: V(0, 0, 1) }, pos); w.updateWraps = () => {};
  const L0 = dist(pos, V(0, 300, 0)) * 12;
  for (let i = 0; i < 120; i++) { w.constrain(pos, v, FIXED_DT, 0, true); pos.x += v.x * FIXED_DT; pos.z += v.z * FIXED_DT; }
  const r = sub(pos, V(0, 300, 0)), L1 = Math.abs(r.x * v.z - r.z * v.x);
  assert.ok(len(r) < 23, `reeled to ${len(r)}`);
  assert.ok(Math.abs(L1 - L0) / L0 < 0.02, `L ${L1} vs ${L0}`);
});

test('release keeps momentum', () => {
  const p = make(); run(p, 2.2, () => ({ web: true, z: 1 }));
  const before = p.vel; p.step(input(p, {}), FIXED_DT);
  assert.equal(p.state, 'air');
  assert.ok(Math.hypot(p.vel.x - before.x, p.vel.z - before.z) < 0.5);
});

test('webs only attach to building walls above the player', () => {
  const p = make();
  for (let i = 0; i < 16; i++) {
    const yaw = (i / 16) * Math.PI * 2, h = V(Math.sin(yaw), 0, Math.cos(yaw));
    const a = p.web.findAnchor(p.pos, p.pos, norm(V(h.x, 0.5, h.z)), h);
    if (!a) continue;
    assert.ok(a.p.y > p.pos.y + 4);
    assert.ok(p.web.cast(mad(a.p, a.n, 0.5), V(-a.n.x, -a.n.y, -a.n.z), 1, HIT.BUILDINGS), 'anchor is on a wall');
  }
});

