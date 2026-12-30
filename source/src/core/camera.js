/** Third-person camera: orbit, spring follow, speed FOV, banking, shake, and no clipping through walls. */
import * as THREE from 'three';
import { HIT } from '../world/physics.js';
import { clamp, damp, smoothstep } from './random.js';

export class CameraRig {
  constructor(physics) {
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.22, 7000); this.camera.layers.enable(1);
    this.world = physics.world; this.ball = new physics.RAPIER.Ball(0.32);
    this.yaw = Math.PI; this.pitch = 0.08; this.focus = new THREE.Vector3(); this.aim = new THREE.Vector3(0, 0, -1); this.dist = 5; this.want = 5; this.roll = 0; this.fov = 62; this.trauma = 0; this.idle = 0; this.time = 0; this.shakeOn = true; this.lift = 0.6; this.side = 0.3;
  }
  snap(p) { this.focus.set(p.pos.x, p.pos.y + 0.6, p.pos.z); this.yaw = Math.atan2(p.heading.x, p.heading.z); this.pitch = 0.06; this.dist = this.want = 5; this.roll = 0; this.trauma = 0; }
  rotate(dx, dy) { this.yaw -= dx; this.pitch = clamp(this.pitch - dy, -1.35, 1.3); if (Math.abs(dx) + Math.abs(dy) > 1e-4) this.idle = 0; }
  /** Clear distance from the head to a camera spot with this sideways and upward offset. Leaves the direction in _d. */
  room(side, lift) {
    _t.copy(_o).addScaledVector(this.aim, -this.want).addScaledVector(_r, side); _t.y += lift; _d.subVectors(_t, _o); const full = _d.length(); _d.multiplyScalar(1 / full);
    return this.world.castShape(_o, ID, _d, this.ball, 0, full, false, undefined, HIT.CAMERA)?.time_of_impact ?? full;
  }
  shake(k) { this.trauma = Math.min(1, this.trauma + k); }

  update(dt, p, pos) {
    this.time += dt; this.idle += dt;
    const speed = p.speed, hs = Math.hypot(p.vel.x, p.vel.z), swing = p.state === 'swing', air = p.state !== 'ground';
    // With the mouse at rest, drift back behind the direction of travel.
    if (this.idle > 1.1 && hs > 7) {
      const t = Math.atan2(p.vel.x, p.vel.z); let d = ((t - this.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      if (Math.abs(d) < 2.3) this.yaw += d * damp(swing ? 1.3 : 0.8, dt) * smoothstep(1.1, 2.2, this.idle);
      if (air) this.pitch += (clamp(0.02 + p.vel.y * 0.006, -0.32, 0.2) - this.pitch) * damp(0.7, dt);
    }
    const cp = Math.cos(this.pitch); this.aim.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);

    // Follow tightly sideways, a little lazily up and down, so drops are felt.
    const fx = damp(26, dt), fy = damp(air ? 15 : 11, dt);
    this.focus.x += (pos.x - this.focus.x) * fx; this.focus.z += (pos.z - this.focus.z) * fx; this.focus.y += (pos.y + 0.6 - this.focus.y) * fy;
    const k = smoothstep(6, 42, speed), target = (swing ? 6.4 : air ? 5.8 : 4.4) + k * 2.6;
    this.want += (target - this.want) * damp(2.6, dt);
    _r.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw)); // screen right
    _o.set(this.focus.x, this.focus.y, this.focus.z);
    // Start the sweep clear of any wall the body is touching.
    if (p.wall && p.wall.t < 0.6) { const k = 0.6 - p.wall.t; _o.x += p.wall.n.x * k; _o.z += p.wall.n.z * k; }
    // Blocked behind? Slide sideways or over the top to whichever side has room.
    const side = air ? 0.15 : 0.42, lift = swing ? 0.95 : 0.45; let best = this.room(side, lift) + 0.8, bs = side, bl = lift;
    if (best < this.want * 0.85) for (const [s, l] of SLIDES) { const r = this.room(s, l) + (this.pick === s * 10 + l ? 0.7 : 0); if (r > best + 0.4) { best = r; bs = s; bl = l; } }
    this.pick = bs * 10 + bl; const quick = this.dist < 2.2 ? 11 : 4; this.lift += (bl - this.lift) * damp(quick, dt); this.side += (bs - this.side) * damp(quick, dt);
    const free = Math.max(0.35, this.room(this.side, this.lift) - 0.05);
    // Pull in at once, ease back out.
    this.dist = free < this.dist ? free : this.dist + (free - this.dist) * damp(4, dt);
    const c = this.camera; c.position.copy(_o).addScaledVector(_d, Math.min(this.dist, free));

    const lateral = swing ? -(( p.web.pivot.x - pos.x) * _r.x + (p.web.pivot.z - pos.z) * _r.z) / Math.max(12, p.web.length) : 0;
    const bank = clamp(lateral * 0.24 - p.steer * (air ? 0.07 : 0.015) - ((p.vel.x * _r.x + p.vel.z * _r.z) * 0.0028), -0.2, 0.2);
    this.roll += (bank - this.roll) * damp(3.2, dt);
    this.fov += (62 + 21 * smoothstep(9, 46, speed) - this.fov) * damp(3.2, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.7); const s = this.shakeOn ? this.trauma ** 2 + 0.02 * smoothstep(30, 55, speed) : 0, n = (f, o) => Math.sin(this.time * f + o) * 0.6 + Math.sin(this.time * f * 1.73 + o * 2.1) * 0.4;
    _t.copy(c.position).add(this.aim); c.up.set(0, 1, 0); c.lookAt(_t); c.rotateZ(this.roll + s * 0.05 * n(31, 1)); c.rotateX(s * 0.045 * n(37, 4)); c.rotateY(s * 0.045 * n(33, 9));
    if (Math.abs(c.fov - this.fov) > 0.01) { c.fov = this.fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld();
  }

  /** Slow drift behind the hero for the menu, looking out over the city past their shoulder. */
  orbit(t, centre, yaw) {
    const a = yaw + Math.PI - 0.62 + Math.sin(t * 0.06) * 0.16, c = this.camera; c.position.set(centre.x + Math.sin(a) * 3.9, centre.y + 0.75 + Math.sin(t * 0.11) * 0.15, centre.z + Math.cos(a) * 3.9);
    const out = a + Math.PI; // aim to the hero's left, so they stand right of the title
    c.up.set(0, 1, 0); c.lookAt(centre.x + Math.sin(out) * 6 + Math.cos(out) * 2.4, centre.y + 0.55, centre.z + Math.cos(out) * 6 - Math.sin(out) * 2.4); if (c.fov !== 52) { c.fov = this.fov = 52; c.updateProjectionMatrix(); } c.updateMatrixWorld(); this.aim.set(Math.sin(yaw), 0, Math.cos(yaw));
  }
}
const SLIDES = [[2.6, 0.8], [-2.6, 0.8], [0.2, 3], [2.2, 2.4], [-2.2, 2.4]];
const ID = { x: 0, y: 0, z: 0, w: 1 }, _o = new THREE.Vector3(), _t = new THREE.Vector3(), _d = new THREE.Vector3(), _r = new THREE.Vector3();
