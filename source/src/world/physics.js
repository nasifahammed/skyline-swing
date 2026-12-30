/**
 * Rapier world: static colliders for the city plus a small pool of kinematic
 * boxes that shadow the vehicles nearest to the player.
 */
import { CURB, PROMENADE, footprint } from './layout.js';

export const GROUP = { GROUND: 1, BUILDING: 2, CLUTTER: 4, PLAYER: 8, VEHICLE: 16 };
export const groups = (member, filter) => ((member << 16) | filter) >>> 0;
/** Query filters: what a ray is allowed to hit. */
export const HIT = {
  BUILDINGS: groups(0xffff, GROUP.BUILDING),
  SOLID: groups(0xffff, GROUP.GROUND | GROUP.BUILDING | GROUP.CLUTTER | GROUP.VEHICLE),
  CAMERA: groups(0xffff, GROUP.GROUND | GROUP.BUILDING | GROUP.CLUTTER),
  FLOOR: groups(0xffff, GROUP.GROUND | GROUP.BUILDING | GROUP.CLUTTER),
};

export const PARAPET = { h: 0.36, t: 0.34 };
export const FIXED_DT = 1 / 120;
const VEHICLE_POOL = 20;

export function createPhysics(RAPIER, layout) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  world.timestep = FIXED_DT;
  const all = 0xffff;
  const put = (desc, group) => world.createCollider(desc.setCollisionGroups(groups(group, all)).setFriction(0).setRestitution(0));

  // Rapier's step cost grows with the number of colliders, even fixed ones: ten
  // thousand boxes cost over 1 ms per step. One triangle mesh per group keeps
  // the same surfaces in a single BVH and brings that down to microseconds.
  const soup = { [GROUP.GROUND]: new Soup(), [GROUP.BUILDING]: new Soup(), [GROUP.CLUTTER]: new Soup() };
  const box = (cx, cy, cz, hx, hy, hz, group) => soup[group].prism(
    [[cx - hx, cz + hz], [cx + hx, cz + hz], [cx + hx, cz - hz], [cx - hx, cz - hz]], null, cy - hy, cy + hy);

  const { bounds } = layout;
  const ground = RAPIER.ColliderDesc
    .cuboid((bounds.x1 - bounds.x0) / 2 + PROMENADE, 5, (bounds.z1 - bounds.z0) / 2 + PROMENADE)
    .setTranslation((bounds.x0 + bounds.x1) / 2, -5, (bounds.z0 + bounds.z1) / 2);
  put(ground, GROUP.GROUND);
  for (const b of layout.blocks) {
    box((b.x0 + b.x1) / 2, CURB / 2, (b.z0 + b.z1) / 2, (b.x1 - b.x0) / 2, CURB / 2, (b.z1 - b.z0) / 2, GROUP.GROUND);
  }

  for (const b of layout.buildings) {
    b.tiers.forEach((t, k) => {
      soup[GROUP.BUILDING].prism(footprint(t), footprint(t, true), t.y0, t.y1);
      if (t.shape === 'round' || t.chamfer > 0.3 || t.taper !== 1) return;
      const { h, t: w } = PARAPET, y = t.y1 + h / 2;
      // The next tier can sit flush with this one; it then has no exposed roof.
      const above = b.tiers[k + 1];
      if (above && above.hx > t.hx - 0.5) return;
      box(t.cx, y, t.cz + t.hz - w / 2, t.hx, h / 2, w / 2, GROUP.CLUTTER);
      box(t.cx, y, t.cz - t.hz + w / 2, t.hx, h / 2, w / 2, GROUP.CLUTTER);
      box(t.cx + t.hx - w / 2, y, t.cz, w / 2, h / 2, t.hz, GROUP.CLUTTER);
      box(t.cx - t.hx + w / 2, y, t.cz, w / 2, h / 2, t.hz, GROUP.CLUTTER);
    });
  }
  for (const r of layout.roofs) if (r.solid) box(r.x, r.y + r.h / 2, r.z, r.hx, r.h / 2, r.hz, GROUP.CLUTTER);

  for (const g in soup) {
    const { v, ix } = soup[g];
    put(RAPIER.ColliderDesc.trimesh(new Float32Array(v), new Uint32Array(ix), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES), +g);
  }

  // Vehicles: parked far below the map until a car needs one.
  const pool = [];
  for (let i = 0; i < VEHICLE_POOL; i++) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(i * 8, -80, 0));
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(1, 0.7, 2.2).setCollisionGroups(groups(GROUP.VEHICLE, GROUP.PLAYER)).setFriction(0), body);
    pool.push({ body, collider, owner: null });
  }

  world.step(); // builds the query structures
  return { RAPIER, world, vehiclePool: pool };
}

/** Closed prisms collected into one indexed triangle list. */
class Soup {
  constructor() { this.v = []; this.ix = []; }
  prism(low, high, y0, y1) {
    const n = low.length, at = this.v.length / 3;
    high ??= low;
    for (const [x, z] of low) this.v.push(x, y0, z);
    for (const [x, z] of high) this.v.push(x, y1, z);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.ix.push(at + i, at + j, at + n + j, at + i, at + n + j, at + n + i);
      if (i > 0 && i < n - 1) this.ix.push(at, at + j, at + i, at + n, at + n + i, at + n + j);
    }
  }
}
