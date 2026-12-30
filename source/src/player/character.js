/** Loads the hero, dresses it in PBR cloth and drives root orientation. */
import * as THREE from 'three';
import { clamp, damp, smoothstep } from '../core/random.js';
import { surfaceMaterial } from '../render/surface.js';
import { Animator } from './animator.js';

const SURFACE = /* glsl */`
varying vec4 vC; varying vec4 vSf; varying vec3 vRest; varying vec3 vRestN;
void surface(inout Surface S) {
  S.albedo = vC.rgb; S.rough = vSf.x; S.metal = vSf.y; S.ao = vSf.w;
  int d = int(vSf.z * 10.0 + 0.5);
  if (d > 0) { // weave, projected in the rest pose so it moves with the cloth
    vec3 A = abs(vRestN); vec2 uv = A.x > A.y && A.x > A.z ? vRest.zy : A.y > A.z ? vRest.xz : vRest.xy;
    float layer = d == 1 ? 10.0 : d == 2 ? 11.0 : d == 3 ? 12.0 : 13.0; uv *= d == 4 ? 2.2 : 5.5;
    vec3 N = S.normal, p1 = dFdx(vWPos), p2 = dFdy(vWPos); vec2 u1 = dFdx(uv), u2 = dFdy(uv);
    vec3 c1 = cross(p2, N), c2 = cross(N, p1), T = c1 * u1.x + c2 * u2.x, B = c1 * u1.y + c2 * u2.y; float m = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
    float r = S.rough; readLayer(S, layer, uv, T * m, B * m, N, 0.75); S.rough = mix(r, S.rough, 0.5);
    S.albedo *= 1.12;
    // Fibres catch light at grazing angles.
    vec3 V = normalize(cameraPosition - vWPos); if (d != 3) S.emissive = vC.rgb * pow(1.0 - max(dot(N, V), 0.0), 4.0) * 0.22 * (0.25 + 0.75 * (1.0 - uNight));
  }
  S.ao = mix(1.0, S.ao, 0.9) * mix(0.75, 1.0, smoothstep(0.0, 40.0, vWPos.y));
}`;

export class Character {
  constructor(gltf) {
    this.root = new THREE.Group(); this.root.name = 'hero';
    this.model = new THREE.Group(); this.model.position.y = -0.95; this.spinner = new THREE.Group(); this.spinner.add(this.model); this.root.add(this.spinner);
    this.model.add(gltf.scene);
    const bones = {};
    gltf.scene.traverse((o) => {
      if (o.isBone) bones[o.name] = o;
      if (o.isSkinnedMesh) {
        o.material = surfaceMaterial({
          name: 'hero', surface: SURFACE, vertexHead: 'attribute vec4 color, _surface; varying vec4 vC; varying vec4 vSf; varying vec3 vRest; varying vec3 vRestN;',
          vertexEnd: 'vC = color; vSf = _surface; vRest = position; vRestN = normal;',
        });
        o.castShadow = o.receiveShadow = true; o.frustumCulled = false; this.mesh = o;
      }
    });
    this.animator = new Animator(bones);
    this.quat = new THREE.Quaternion(); this.lean = 0; this.look = { yaw: 0, pitch: 0 };
  }

  update(dt, p, pos, camera, floor) {
    const up = _u.set(0, 1, 0), fwd = _f.set(p.heading.x, 0, p.heading.z); let rate = 12;
    if (p.state === 'swing' && !p.haul) {
      // Hang from the line: the spine points at the pivot.
      const P = p.web.pivot; _t.set(P.x - pos.x, P.y - pos.y, P.z - pos.z).normalize();
      up.lerp(_t, p.web.taut ? 0.86 : 0.35).normalize(); rate = 9;
      const s = p.speed; if (s > 3) fwd.lerp(_t.set(p.vel.x / s, p.vel.y / s, p.vel.z / s), 0.6);
    } else if ((p.wallRun || p.haul) && p.wall) {
      const n = p.wall.n; up.set(n.x * 0.9, 0.42, n.z * 0.9).normalize(); fwd.set(-n.x * 0.1, 1, -n.z * 0.1); rate = 14;
    } else if (p.state === 'air') {
      const h = Math.hypot(p.vel.x, p.vel.z), dive = clamp(0.12 + smoothstep(8, 46, -p.vel.y) * 1.0 - smoothstep(4, 14, p.vel.y) * 0.1, 0, 1.15) * smoothstep(1, 9, h + 3);
      up.set(p.heading.x * Math.sin(dive), Math.cos(dive), p.heading.z * Math.sin(dive)); rate = 5.5;
    }
    // Bank into turns.
    const turn = this.last ? Math.atan2(this.last.x * p.heading.z - this.last.z * p.heading.x, this.last.x * p.heading.x + this.last.z * p.heading.z) / Math.max(dt, 1e-3) : 0; this.last = { ...p.heading };
    this.lean += (clamp(turn * (p.state === 'ground' ? Math.min(p.speed, 13) * 0.007 : 0.05), -0.4, 0.4) - this.lean) * damp(8, dt);

    _r.crossVectors(up, fwd).normalize(); fwd.crossVectors(_r, up); _q.setFromRotationMatrix(_m.makeBasis(_r, up, fwd)); _q.multiply(_q2.setFromAxisAngle(_f.set(0, 0, 1), this.lean));
    this.quat.slerp(_q, damp(rate, dt)); this.root.quaternion.copy(this.quat); this.root.position.set(pos.x, pos.y, pos.z);

    // Eyes follow the camera direction, within what a neck can do.
    _t.copy(camera.aim).applyQuaternion(_q.copy(this.quat).invert()); const yaw = Math.atan2(_t.x, _t.z), ok = Math.abs(yaw) < 1.9 ? 1 : 0;
    this.look.yaw += (clamp(yaw, -1, 1) * ok - this.look.yaw) * damp(5, dt); this.look.pitch += (clamp(-Math.asin(clamp(_t.y, -1, 1)), -0.6, 0.5) * ok - this.look.pitch) * damp(5, dt);

    this.animator.update(dt, p, this.root, this.look, floor);
    this.spinner.rotation.x = this.animator.spin;
  }
  snap(p) { this.quat.setFromAxisAngle(_u.set(0, 1, 0), Math.atan2(p.heading.x, p.heading.z)); this.last = null; }
}
const _u = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _t = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();
