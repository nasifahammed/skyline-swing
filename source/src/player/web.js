/**
 * The web: anchor selection and the pendulum constraint.
 *
 * The line is inextensible but may go slack. Each fixed step removes only the
 * outward radial velocity and then corrects the predicted position back onto
 * the sphere, so gravity does all the work and tangential momentum is kept.
 * Because the correction is purely radial, angular momentum about the pivot is
 * conserved while reeling in: a shorter line swings faster, as it should.
 *
 * When the line meets a building corner it wraps, and the corner becomes the
 * new pivot until the line clears it again.
 */
import { HIT } from '../world/physics.js';
import { V, add, copy, dist, dot, len, mad, mul, norm, sub } from '../core/vec.js';
import { clamp } from '../core/random.js';

export const MAX_LENGTH = 95;
const MIN_LENGTH = 5;
const REEL_SPEED = 17;
const CLEARANCE = 4.2; // body centre above the street at the bottom of the arc
const MAX_WRAPS = 4;

const FAN_YAW = [0, 0.22, -0.22, 0.45, -0.45, 0.75, -0.75, 1.1, -1.1];
const FAN_WIDE = [1.5, -1.5, 2, -2, 2.6, -2.6, Math.PI]; // only when nothing is ahead
const FAN_PITCH = [0.62, 0.88, 0.4, 1.12];

export class Web {
  constructor(physics) {
    this.world = physics.world;
    this.ray = new physics.RAPIER.Ray(V(), V(0, 1, 0));
    this.pivots = [];
    this.length = 0;
    this.taut = false;
    this.tension = 0;
    this.age = 0;
  }

  get attached() { return this.pivots.length > 0; }
  get pivot() { return this.pivots[this.pivots.length - 1]?.p; }
  get anchor() { return this.pivots[0]?.p; }

  cast(from, dir, max, filter) {
    this.ray.origin = from; this.ray.dir = dir;
    const hit = this.world.castRayAndGetNormal(this.ray, max, true, undefined, filter);
    return hit && { t: hit.timeOfImpact, p: mad(from, dir, hit.timeOfImpact), n: hit.normal };
  }

  clearBetween(a, b, margin = 0.7) {
    const d = dist(a, b);
    return d < margin || !this.cast(a, mul(sub(b, a), 1 / d), d - margin, HIT.BUILDINGS);
  }

  /**
   * Choose where a web would land. If the crosshair is on a usable wall, that
   * exact spot wins; otherwise a fan of rays looks for the best one ahead.
   * Only real building surfaces qualify, so there is no swinging from the sky.
   */
  findAnchor(player, eye, aim, heading) {
    const minUp = 5;
    const direct = this.cast(eye, aim, MAX_LENGTH + 20, HIT.BUILDINGS);
    if (direct) {
      const p = mad(direct.p, direct.n, 0.05), d = dist(p, player);
      if (p.y > player.y + minUp && d < MAX_LENGTH && d > 7 && this.clearBetween(player, p)) return { p, n: copy(direct.n), direct: true };
    }
    const base = Math.atan2(heading.x, heading.z);
    return this.fan(player, heading, base, FAN_YAW, minUp) ?? this.fan(player, heading, base, FAN_WIDE, minUp);
  }

  fan(player, heading, base, yaws, minUp) {
    let best = null, bestScore = -Infinity;
    for (const pitch of FAN_PITCH) {
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      for (const yaw of yaws) {
        const a = base + yaw;
        const hit = this.cast(player, V(Math.sin(a) * cp, sp, Math.cos(a) * cp), MAX_LENGTH, HIT.BUILDINGS);
        if (!hit) continue;
        const up = hit.p.y - player.y;
        if (up < minUp || hit.t < 7) continue;
        const forward = (hit.p.x - player.x) * heading.x + (hit.p.z - player.z) * heading.z;
        const side = Math.abs((hit.p.x - player.x) * heading.z - (hit.p.z - player.z) * heading.x);
        const facing = Math.abs(hit.n.x * heading.x + hit.n.z * heading.z); // 1 = wall straight ahead
        const score = -Math.abs(hit.t - 40) * 0.5 + Math.min(up, 38) * 0.75 + Math.min(forward, 28) * 0.55 - side * 0.32 - facing * 12;
        if (score > bestScore) { bestScore = score; best = { p: mad(hit.p, hit.n, 0.05), n: copy(hit.n), direct: false }; }
      }
    }
    return best;
  }

  attach(anchor, body) {
    this.pivots = [{ p: anchor.p, n: anchor.n, used: 0 }];
    this.length = dist(anchor.p, body);
    this.taut = false;
    this.tension = 0;
    this.age = 0;
  }

  release() { this.pivots = []; this.taut = false; this.tension = 0; }

  /** Pay the line around corners, and off them again. */
  updateWraps(body) {
    const top = this.pivots[this.pivots.length - 1];
    if (this.pivots.length > 1) {
      const below = this.pivots[this.pivots.length - 2];
      top.age += 1;
      if (top.age > 8 && this.clearBetween(body, below.p) && this.clearBetween(below.p, body, 0.4)) {
        this.pivots.pop();
        this.length += top.used;
        return;
      }
    }
    if (this.pivots.length >= MAX_WRAPS) return;
    const d = dist(body, top.p);
    if (d < 3) return;
    const dir = mul(sub(top.p, body), 1 / d);
    const a = this.cast(body, dir, d - 0.9, HIT.BUILDINGS);
    if (!a) return;
    const b = this.cast(top.p, mul(dir, -1), d - 0.5, HIT.BUILDINGS);
    let corner = a.p, out = a.n;
    if (b && Math.abs(dot(a.n, b.n)) < 0.95) {
      // Closest point to the line on the edge where the two faces meet.
      const mid = mul(add(a.p, b.p), 0.5);
      const c = dot(a.n, b.n), da = dot(a.n, sub(a.p, mid)), db = dot(b.n, sub(b.p, mid)), k = 1 / (1 - c * c);
      corner = add(mid, add(mul(a.n, (da - c * db) * k), mul(b.n, (db - c * da) * k)));
      out = norm(add(a.n, b.n));
    }
    const p = mad(corner, out, 0.12);
    const used = dist(p, top.p);
    if (used < 1.2 || dist(p, body) < 2.5 || this.length - used < 2.5) return;
    this.pivots.push({ p, n: out, used, age: 0 });
    this.length -= used;
  }

  /**
   * Apply the line to velocity `v` (mutated) for a body at `pos`.
   * Returns the speed lost to a sudden catch, for effects.
   */
  constrain(pos, v, dt, floorY, reelIn) {
    this.age += dt;
    this.updateWraps(pos);
    const P = this.pivot;
    const r = sub(pos, P), d = len(r) || 1e-6, n = mul(r, 1 / d);

    // Reel in just enough for the arc to clear the street, or on request.
    const safe = P.y - floorY - CLEARANCE;
    let target = this.length;
    if (safe > MIN_LENGTH && this.length > safe) target = safe;
    if (reelIn) target = Math.min(target, this.length - REEL_SPEED * dt * 0.7);
    target = Math.max(MIN_LENGTH, target);
    if (this.length > target) this.length = Math.max(target, this.length - REEL_SPEED * dt);

    const vr = dot(v, n);
    let caught = 0;
    if (d + vr * dt >= this.length) {
      const wasTaut = this.taut;
      this.taut = true;
      if (vr > 0) { v.x -= n.x * vr; v.y -= n.y * vr; v.z -= n.z * vr; }
      if (!wasTaut && vr > 1.5) {
        // Going taut turns part of the fall into swing instead of losing it all.
        caught = vr;
        const vt = len(v);
        if (vt > 1) { const k = Math.sqrt(vt * vt + 0.45 * vr * vr) / vt; v.x *= k; v.y *= k; v.z *= k; }
      }
      const q = mad(r, v, dt), qd = len(q) || 1e-6;
      const pull = clamp((qd - this.length) / dt, 0, REEL_SPEED + 14);
      v.x -= (q.x / qd) * pull; v.y -= (q.y / qd) * pull; v.z -= (q.z / qd) * pull;
      this.tension = clamp((dot(v, v) / d + 22) / 60, 0, 1.6);
    } else {
      this.taut = false;
      this.tension *= 0.95;
    }
    return caught;
  }
}
