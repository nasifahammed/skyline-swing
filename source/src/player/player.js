/**
 * Player simulation. Runs at a fixed step, knows nothing about rendering, and
 * reports what happened through `events` so sound, camera and effects can react.
 */
import { GROUP, HIT, groups } from '../world/physics.js';
import { V, copy, cross, dot, flat, len, mad, mul, norm, sub } from '../core/vec.js';
import { clamp, damp } from '../core/random.js';
import { WATER_Y } from '../world/layout.js';
import { Web } from './web.js';

export const EYE = 0.95; // body centre above the soles
export const GRAVITY = 22;
const TERMINAL = 62;
const RUN = 7.5, SPRINT = 13;
const JUMP = 11.5;
const SOFT_CAP = 44;
const WALL_RUN = 1.3; // seconds of grip on a wall
const UP = V(0, 1, 0);

export class Player {
  constructor(physics, spawn) {
    const { RAPIER, world } = physics;
    this.world = world;
    this.web = new Web(physics);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(spawn.x, spawn.y + EYE, spawn.z)
        .lockRotations().setGravityScale(0).setCcdEnabled(true).setCanSleep(false).setAdditionalMass(70));
    // The capsule floats above the soles; a downward cast carries it over kerbs and copings.
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(0.27, 0.31).setDensity(0).setFriction(0).setRestitution(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setCollisionGroups(groups(GROUP.PLAYER, 0xffff & ~GROUP.PLAYER)), this.body);
    this.foot = new RAPIER.Ball(0.24);

    this.pos = V(spawn.x, spawn.y + EYE, spawn.z);
    this.prev = copy(this.pos);
    this.vel = V();
    this.state = 'ground';
    this.heading = V(Math.sin(spawn.yaw ?? 0), 0, Math.cos(spawn.yaw ?? 0));
    this.normal = copy(UP);
    this.floorY = spawn.y;
    this.airTime = 0; this.groundTime = 0; this.stateTime = 0;
    this.jumpBuffer = 0; this.coyote = 0;
    this.wall = null; this.wallCooldown = 0; this.wallTime = 0; this.wallRun = false; this.haul = false;
    this.distance = 0;
    this.flip = 0;
    this.candidate = null;
    this.tick = 0;
    this.events = [];
    this.wish = V();
    this.steer = 0;
  }

  get speed() { return len(this.vel); }
  get height() { return Math.max(0, this.pos.y - EYE); }
  emit(type, data = {}) { this.events.push({ type, ...data }); }
  setState(s) { if (s !== this.state) { this.state = s; this.stateTime = 0; } }

  teleport(p, yaw) {
    this.web.release();
    this.pos = V(p.x, p.y + EYE + 0.02, p.z); this.prev = copy(this.pos); this.vel = V();
    this.body.setTranslation(this.pos, true); this.body.setLinvel(this.vel, true);
    if (yaw !== undefined) this.heading = V(Math.sin(yaw), 0, Math.cos(yaw));
    this.setState('ground'); this.airTime = 0; this.flip = 0; this.floorY = p.y;
    this.emit('teleport');
  }

  /**
   * @param input { x, z, sprint, jump (edge), web (held), eye, aim, yaw }
   *   x/z are -1..1 in camera space; yaw is the camera heading.
   */
  step(input, dt) {
    this.tick++;
    this.prev = copy(this.pos);
    const v = this.vel;
    this.stateTime += dt;
    this.jumpBuffer = input.jump ? 0.13 : Math.max(0, this.jumpBuffer - dt);
    this.wallCooldown = Math.max(0, this.wallCooldown - dt);

    const sy = Math.sin(input.yaw), cy = Math.cos(input.yaw);
    let wish = V(sy * input.z - cy * input.x, 0, cy * input.z + sy * input.x);
    const wl = Math.hypot(wish.x, wish.z);
    if (wl > 1) wish = mul(wish, 1 / wl);
    this.wish = wish;
    const moving = wl > 0.1;
    this.steer += (input.x - this.steer) * damp(6, dt);

    this.probeGround(v);
    if (this.tick % 4 === 0 || (input.web && !this.web.attached)) this.aim(input, wish, moving);

    if (input.web && !this.web.attached) this.tryAttach(input);
    else if (!input.web && this.web.attached) this.release(false);

    if (this.web.attached) this.swing(v, wish, moving, input, dt);
    else if (this.state === 'ground') this.ground(v, wish, moving, input, dt);
    else this.air(v, wish, moving, dt);

    this.integrate(v, dt);
  }

  probeGround(v) {
    const reach = 0.55;
    const hit = this.world.castShape(this.pos, { x: 0, y: 0, z: 0, w: 1 }, V(0, -1, 0), this.foot, 0, EYE - 0.24 + reach, true,
      undefined, HIT.SOLID, this.collider);
    this.gap = hit ? hit.time_of_impact - (EYE - 0.24) : Infinity;
    this.normal = hit ? hit.normal1 : UP;
    if (hit && this.normal.y < 0) this.normal = mul(this.normal, -1);
    const walkable = hit && this.normal.y > 0.55;
    const wasGround = this.state === 'ground';
    const snap = wasGround ? 0.42 : 0.06;
    const on = walkable && this.gap < snap && v.y < 3 && !this.web.attached;
    if (on) {
      this.coyote = 0.1;
      if (!wasGround) {
        const impact = Math.max(0, -v.y);
        this.setState('ground');
        this.groundTime = 0;
        this.emit('land', { impact, airTime: this.airTime });
        // A hard landing keeps most of its forward speed, as a roll would.
        const keep = impact > 26 ? 0.55 : 0.85;
        v.x *= keep; v.z *= keep;
        this.flip = 0;
      }
      this.airTime = 0; this.wallTime = 0; this.wallRun = false;
    } else if (wasGround) {
      this.setState('air');
      if (this.coyote > 0.09) this.airTime = 0;
    }
  }

  ground(v, wish, moving, input, dt) {
    this.groundTime += dt;
    const max = input.sprint ? SPRINT : RUN;
    const target = mul(wish, max);
    const h = flat(v), over = len(h) > max + 0.5;
    const rate = moving ? (over ? 2.2 : 9) : (len(h) > 12 ? 3.5 : 11);
    v.x += (target.x - v.x) * damp(rate, dt);
    v.z += (target.z - v.z) * damp(rate, dt);
    v.y = clamp(-this.gap * 16, -9, 9); // spring to hover height
    if (moving) this.turn(wish, 12, dt);
    if (this.jumpBuffer > 0) this.jump(v, input.sprint ? 1.1 : 1);
  }

  jump(v, k) {
    v.y = JUMP * k;
    this.jumpBuffer = 0; this.coyote = 0;
    this.setState('air'); this.airTime = 0;
    this.emit('jump');
  }

  air(v, wish, moving, dt) {
    this.airTime += dt; this.coyote -= dt;
    v.y -= GRAVITY * dt;
    this.drag(v, dt);
    if (moving) {
      // Steering in the air turns momentum rather than creating it.
      const h = Math.hypot(v.x, v.z), along = v.x * wish.x + v.z * wish.z;
      const a = 16 * dt;
      if (along < 11) { v.x += wish.x * a; v.z += wish.z * a; }
      if (h > 6) {
        const k = damp(1.5, dt);
        const nx = v.x + (wish.x * h - v.x) * k, nz = v.z + (wish.z * h - v.z) * k;
        const nl = Math.hypot(nx, nz) || 1;
        v.x = (nx / nl) * h; v.z = (nz / nl) * h;
      }
      this.turn(wish, 4, dt);
    } else this.turn(flat(v), 3, dt);

    // Running at a wall carries the player up it for a moment, over the top if it is low enough.
    this.wallRun = false;
    if (this.wall && this.wall.t < 0.85 && moving && dot(wish, this.wall.n) < -0.45 && this.wallTime < WALL_RUN) {
      if (this.wallTime === 0) this.emit('wallRun');
      this.wallTime += dt;
      this.wallRun = true;
      const climb = 12.5 * (1 - (this.wallTime / WALL_RUN) ** 2);
      if (v.y < climb) v.y += (climb - v.y) * damp(18, dt);
      this.turn(mul(this.wall.n, -1), 14, dt);
    }

    if (this.jumpBuffer > 0) {
      if (this.coyote > 0) this.jump(v, 1);
      else if (this.wall && this.wallCooldown === 0) this.wallJump(v, wish);
    }
  }

  wallJump(v, wish) {
    const n = this.wall.n;
    const push = moving2(wish) ? norm(V(n.x * 0.8 + wish.x * 0.6, 0, n.z * 0.8 + wish.z * 0.6)) : n;
    const keep = Math.max(0, dot(v, push));
    v.x = push.x * Math.max(10, keep); v.z = push.z * Math.max(10, keep); v.y = Math.max(v.y, 0) * 0.3 + 13;
    this.jumpBuffer = 0; this.wallCooldown = 0.35;
    this.emit('wallJump');
  }

  drag(v, dt) {
    const s = len(v), k = (GRAVITY / (TERMINAL * TERMINAL)) * s * dt;
    v.x -= v.x * k * 0.55; v.y -= v.y * k; v.z -= v.z * k * 0.55;
  }

  travelHeading(input, wish, moving) {
    if (moving) return norm(wish);
    const h = flat(this.vel);
    return len(h) > 5 ? norm(h) : V(Math.sin(input.yaw), 0, Math.cos(input.yaw));
  }

  aim(input, wish, moving) {
    this.candidate = this.web.findAnchor(this.pos, input.eye, input.aim, this.travelHeading(input, wish, moving));
  }

  tryAttach(input) {
    const c = this.candidate;
    if (!c) { if (!this.missed) { this.missed = true; this.emit('miss'); } return; }
    this.missed = false;
    const v = this.vel, fromGround = this.state === 'ground';
    this.web.attach(c, this.pos);
    if (fromGround) {
      const h = this.travelHeading(input, this.wish, moving2(this.wish));
      v.x += h.x * 7; v.z += h.z * 7; v.y = 10;
    }
    this.flip = 0; this.wallTime = 0; this.wallRun = false;
    this.setState('swing');
    this.emit('attach', { p: c.p, n: c.n });
  }

  swing(v, wish, moving, input, dt) {
    this.airTime += dt;
    if (this.jumpBuffer > 0) { this.jumpBuffer = 0; this.release(true); return; }
    const web = this.web, n = norm(sub(this.pos, web.pivot));
    v.y -= GRAVITY * dt;
    this.drag(v, dt);

    // Anchored too low to clear the street: skim it rather than plough into it.
    if (this.gap < 0.15 && v.y < 3) v.y = clamp(-this.gap * 16, 0, 9);

    const h = this.travelHeading(input, wish, moving);
    const lat = cross(UP, h);
    if (web.taut) {
      const g = V(0, -GRAVITY, 0), gt = mad(g, n, -dot(g, n));
      if (moving) {
        // The swinger leans to hold a line down the street: cancel most of the
        // sideways pull towards the wall and bleed off sideways drift.
        const pull = dot(gt, lat);
        const drift = dot(v, lat);
        const a = -pull * 0.88 * dt - drift * damp(1.9, dt);
        v.x += lat.x * a; v.z += lat.z * a;
        // Pumping: push along the arc, strongest near the bottom.
        const dir = norm(mad(h, n, -dot(h, n)));
        const s = len(v);
        const push = (input.sprint ? 15 : 10) * clamp((SOFT_CAP - s) / 14, 0, 1) * clamp(0.35 - n.y, 0, 1);
        v.x += dir.x * push * dt; v.y += dir.y * push * dt; v.z += dir.z * push * dt;
      }
    } else if (moving) { v.x += wish.x * 14 * dt; v.z += wish.z * 14 * dt; }

    // Lean away from a wall that is about to be hit.
    const hv = flat(v), hs = len(hv);
    if (hs > 6 && this.tick % 2 === 0) {
      const look = web.cast(this.pos, mul(hv, 1 / hs), Math.min(9, hs * 0.32), HIT.BUILDINGS);
      this.avoid = look && look.n.y < 0.5 ? look : null;
    }
    if (this.avoid) {
      const k = 34 * dt * (1 - this.avoid.t / 9), into = dot(v, this.avoid.n);
      if (into < 0) { v.x += this.avoid.n.x * k; v.z += this.avoid.n.z * k; }
    }
    if (hs > 2) this.turn(hv, 5, dt);

    // Pushing into a wall on the line: haul up it, and vault off at the top.
    this.haul = !!this.wall && this.wall.t < 1 && moving && dot(wish, this.wall.n) < -0.35;
    if (this.haul) {
      this.turn(mul(this.wall.n, -1), 14, dt);
      const up = mul(n, -1), climb = 11 - dot(v, up);
      if (climb > 0) { const k = climb * damp(10, dt); v.x += up.x * k * 0.3; v.y += up.y * k; v.z += up.z * k * 0.3; }
      if (web.pivot.y - this.pos.y < 3.5) { this.release(true); return; }
    }
    const caught = web.constrain(this.pos, v, dt, this.floorAhead(v), this.haul || (input.sprint && web.age > 0.25));
    if (caught) this.emit('taut', { speed: caught });
    // Over the top of the anchor there is nothing left to swing on.
    if (web.taut && n.y > 0.45 && web.age > 0.4) this.release(false);
  }

  /** Highest floor under the player now and a moment from now. */
  floorAhead(v) {
    if (this.tick % 6 === 0 || this.floorY === undefined) {
      const down = V(0, -1, 0);
      let y = 0;
      for (const t of [0, 0.35, 0.8]) {
        const h = this.web.cast(V(this.pos.x + v.x * t, this.pos.y, this.pos.z + v.z * t), down, 400, HIT.FLOOR);
        if (h && h.t > 0.01) y = Math.max(y, h.p.y);
      }
      this.floorY = y;
    }
    return this.floorY;
  }

  release(leap) {
    const v = this.vel, wasTaut = this.web.taut;
    const anchor = this.web.pivot;
    this.web.release();
    this.haul = false;
    const hv = flat(v), hs = len(hv);
    if (leap) { v.y = Math.max(v.y, 0) * 0.85 + 11; if (hs > 1) { v.x += (hv.x / hs) * 3; v.z += (hv.z / hs) * 3; } }
    else if (wasTaut && v.y > -3) v.y += 3.2;
    this.setState('air'); this.airTime = 0; this.coyote = 0;
    if (v.y > 9 && hs > 9) this.flip = 1; // rising fast: somersault
    this.emit('release', { p: anchor, leap });
  }

  turn(dir, rate, dt) {
    const l = Math.hypot(dir.x, dir.z);
    if (l < 0.3) return;
    const k = damp(rate, dt);
    const h = V(this.heading.x + (dir.x / l - this.heading.x) * k, 0, this.heading.z + (dir.z / l - this.heading.z) * k);
    // Turning straight back: nudge sideways so the heading cannot collapse to zero.
    if (Math.hypot(h.x, h.z) < 0.2) { h.x += dir.z / l; h.z -= dir.x / l; }
    this.heading = norm(h);
  }

  integrate(v, dt) {
    this.body.setLinvel(v, true);
    this.world.step();
    const p = this.body.translation();
    let nv = this.body.linvel();
    // Contacts may stop or redirect the player, never add energy.
    const before = Math.min(len(v), 62), after = len(nv);
    if (after > before + 0.4 && after > 3) nv = mul(nv, (before + 0.4) / after);
    const lost = len(sub(v, nv));
    if (this.state !== 'ground' && lost > 5) this.emit('hit', { speed: lost });
    this.distance += Math.hypot(p.x - this.prev.x, p.y - this.prev.y, p.z - this.prev.z);
    this.pos = V(p.x, p.y, p.z);
    this.vel = V(nv.x, nv.y, nv.z);
    if (this.state !== 'ground' && this.tick % 3 === 0) this.findWall();
    if (this.state === 'ground') this.wall = null;
    if (this.pos.y < WATER_Y) this.emit('water');
  }

  findWall() {
    this.wall = null;
    let best = 1.15;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const h = this.web.cast(this.pos, V(Math.sin(a), 0, Math.cos(a)), best, HIT.BUILDINGS);
      if (h && Math.abs(h.n.y) < 0.4) { best = h.t; this.wall = { p: h.p, n: copy(h.n), t: h.t }; }
    }
  }
}

const moving2 = (w) => Math.hypot(w.x, w.z) > 0.1;
