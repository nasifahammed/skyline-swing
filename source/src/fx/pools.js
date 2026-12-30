/** Pools of light under street lamps and in front of headlights: one instanced draw that brightens whatever is already there. */
import * as THREE from 'three';
import { G } from '../render/surface.js';

const MAX = 216;
export class LightPools {
  constructor() {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3)); g.setIndex([0, 2, 1, 0, 3, 2]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage); this.b = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aP', this.a); g.setAttribute('aB', this.b);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, uniforms: { uNight: G.uNight },
      vertexShader: 'attribute vec4 aP; attribute vec3 aB; varying vec2 vU; varying float vK; void main() { vU = position.xz; vK = aB.z; vec2 q = position.xz * aB.xy; float c = cos(aP.w), s = sin(aP.w); gl_Position = projectionMatrix * viewMatrix * vec4(aP.x + q.x * c + q.y * s, aP.y, aP.z - q.x * s + q.y * c, 1.0); }',
      fragmentShader: 'varying vec2 vU; varying float vK; uniform float uNight; void main() { float r = max(1.0 - dot(vU, vU), 0.0); gl_FragColor = vec4(vec3(1.0, 0.72, 0.42) * r * r * vK * smoothstep(0.3, 1.0, uNight), 1.0); }',
    })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; this.mesh.name = 'light-pools'; this.mesh.layers.set(1);
  }
  update(lamps, cars) {
    this.mesh.visible = G.uNight.value > 0.35; if (!this.mesh.visible) return; let n = 0;
    for (const l of lamps) { if (n >= MAX) break; this.a.setXYZW(n, l.x + Math.sin(l.yaw) * 2.4, 0.17, l.z + Math.cos(l.yaw) * 2.4, l.yaw); this.b.setXYZ(n++, 8.5, 8.5, 11); }
    for (const c of cars) { if (n >= MAX) break; if (!c.leg) continue; const f = (c.length ?? 4.5) / 2 + 4; this.a.setXYZW(n, c.x + Math.sin(c.yaw) * f, 0.03, c.z + Math.cos(c.yaw) * f, c.yaw); this.b.setXYZ(n++, 2.2, 5, 6); }
    this.mesh.geometry.instanceCount = n; this.a.needsUpdate = this.b.needsUpdate = true;
  }
}
