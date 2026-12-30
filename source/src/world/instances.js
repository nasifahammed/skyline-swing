/**
 * Pooled, LOD-aware instancing. Each kind of object owns one InstancedMesh per
 * LOD; every frame its live slots are culled and written into the right one,
 * so 620 objects cost a handful of draw calls and nothing off-screen is drawn.
 */
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _sphere = new THREE.Sphere();

export class InstanceKind {
  /**
   * @param o.lods      geometries, near to far
   * @param o.ranges    distance at which each LOD hands over to the next
   * @param o.capacity  most instances alive at once
   */
  constructor(name, o) {
    this.name = name; this.ranges = o.ranges ?? []; this.capacity = o.capacity; this.items = [];
    this.radius = o.radius ?? 3; this.shadowRange = o.shadowRange ?? 90;
    this.meshes = o.lods.map((src, i) => {
      // Same vertex buffers for every kind that shares a model; only the instance data is new.
      const g = new THREE.BufferGeometry(); for (const k in src.attributes) g.setAttribute(k, src.attributes[k]); g.setIndex(src.index);
      g.setAttribute('aInst', new THREE.InstancedBufferAttribute(new Float32Array(o.capacity * 4), 4).setUsage(THREE.DynamicDrawUsage));
      const im = new THREE.InstancedMesh(g, o.material, o.capacity);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(o.capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      im.count = 0; im.frustumCulled = false; im.name = `${name}_${i}`;
      im.receiveShadow = true; im.castShadow = i <= (o.shadowLod ?? 1) && o.castShadow !== false;
      if (o.depth) im.customDepthMaterial = o.depth;
      return im;
    });
  }

  /** @param items [{ x, y, z, yaw, pitch, scale, color: THREE.Color, data: [4] }] */
  write(items, camera, frustum) {
    this.items = items;
    const n = this.meshes.map(() => 0);
    let live = 0;
    for (const it of items) {
      if (live >= this.capacity) break;
      live++;
      const d = Math.hypot(it.x - camera.x, it.y - camera.y, it.z - camera.z), s = it.scale ?? 1;
      if (s <= 0.001) continue;
      // Off-screen objects still matter when their shadow can fall into view.
      if (d > this.shadowRange) { _sphere.center.set(it.x, it.y + this.radius * 0.5 * s, it.z); _sphere.radius = this.radius * s; if (!frustum.intersectsSphere(_sphere)) continue; }
      let l = 0; while (l < this.ranges.length && d > this.ranges[l]) l++;
      if (l >= this.meshes.length) continue;
      const im = this.meshes[l], i = n[l]++;
      _m.compose(_p.set(it.x, it.y, it.z), _q.setFromEuler(_e.set(it.pitch ?? 0, it.yaw, 0, 'YXZ')), _s.set(s, s, s));
      _m.toArray(im.instanceMatrix.array, i * 16);
      const c = im.instanceColor.array, a = im.geometry.attributes.aInst.array;
      c[i * 3] = it.color?.r ?? 1; c[i * 3 + 1] = it.color?.g ?? 1; c[i * 3 + 2] = it.color?.b ?? 1;
      const q = it.data; a[i * 4] = q?.[0] ?? 0; a[i * 4 + 1] = q?.[1] ?? 0; a[i * 4 + 2] = q?.[2] ?? 0; a[i * 4 + 3] = q?.[3] ?? 0;
    }
    this.meshes.forEach((im, k) => {
      im.count = n[k]; im.visible = n[k] > 0;
      if (!n[k]) return;
      for (const [attr, size] of [[im.instanceMatrix, 16], [im.instanceColor, 3], [im.geometry.attributes.aInst, 4]]) { attr.clearUpdateRanges(); attr.addUpdateRange(0, n[k] * size); attr.needsUpdate = true; }
    });
    return live;
  }
}
