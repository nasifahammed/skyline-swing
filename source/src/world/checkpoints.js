/** The route: rings to swing through and rooftops to land on, one lit at a time. */
import * as THREE from 'three';
import { G, GLSL_ATMOSPHERE } from '../render/surface.js';

const RADIUS = 9;

export class Checkpoints {
  constructor(layout) {
    this.list = layout.checkpoints; this.index = 0; this.time = 0; this.running = false; this.respawn = null; this.pulse = 0; this.onPass = () => {};
    this.group = new THREE.Group(); this.group.name = 'checkpoint';
    this.uniforms = { uFog: G.uFog, uSkyCube: G.uSkyCube, uTime: G.uTime, uK: { value: 0 }, uPlayer: G.uFocus };
    const vert = 'varying vec3 vP, vL, vN; void main() { vL = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
    const make = (fragmentShader, o) => new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: vert, fragmentShader: `${GLSL_ATMOSPHERE} varying vec3 vP, vL, vN; uniform float uTime, uK; uniform vec3 uPlayer;\n${fragmentShader}`, ...o });
    // Alternating red and white bands that chase round the hoop, like a slalom gate.
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(RADIUS, 0.2, 10, 96), make('void main() { float a = atan(vL.y, vL.x) / 6.2832 * 24.0 + uTime * 0.8; vec3 c = mix(vec3(2.8, 0.12, 0.06), vec3(2.2), step(0.5, fract(a))); gl_FragColor = vec4(mix(c * (1.0 + uK * 3.0), atmosphere(c, vP), 0.25), 1.0); }', {}));
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 420, 24, 1, true).translate(0, 210, 0), make('void main() { vec3 v = normalize(cameraPosition - vP); float e = pow(abs(dot(v, vN)), 1.6), d = smoothstep(18.0, 70.0, distance(vP.xz, uPlayer.xz)); gl_FragColor = vec4(vec3(2.6, 0.28, 0.12) * e, 0.32 * e * d * exp(-vL.y * 0.009)); }', { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    this.pad = new THREE.Mesh(new THREE.RingGeometry(0.4, 5, 64, 1).rotateX(-Math.PI / 2), make('void main() { float r = length(vL.xz) / 5.0, b = smoothstep(0.9, 0.93, r) + smoothstep(0.03, 0.0, abs(r - fract(uTime * 0.6))) * (1.0 - r); gl_FragColor = vec4(vec3(2.8, 0.18, 0.09) * b, b * 0.9); }', { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
    this.group.add(this.ring, this.beam, this.pad); this.group.traverse((o) => { o.layers.set(1); o.renderOrder = 4; }); this.place();
  }
  get current() { return this.list[this.index]; }
  place() {
    const c = this.current, n = this.list[(this.index + 1) % this.list.length], b = this.list[(this.index + this.list.length - 1) % this.list.length]; this.group.position.set(c.x, c.y, c.z);
    this.ring.visible = c.type === 'gate'; this.pad.visible = c.type === 'roof'; this.pad.position.y = c.ground - c.y + 0.06; this.beam.position.y = c.type === 'roof' ? c.ground - c.y : RADIUS + 0.5;
    // Gates hang over avenues; face along whichever axis the route runs.
    const dx = n.x - b.x, dz = n.z - b.z; this.ring.rotation.y = c.axis === 'x' || (c.axis === undefined && Math.abs(dx) > Math.abs(dz)) ? Math.PI / 2 : 0;
  }
  restart() { this.index = 0; this.time = 0; this.running = false; this.respawn = null; this.place(); }
  update(dt, p) {
    this.pulse = Math.max(0, this.pulse - dt * 2); this.uniforms.uK.value = this.pulse; if (this.running) this.time += dt;
    const c = this.current, d = Math.hypot(p.pos.x - c.x, p.pos.y - c.y, p.pos.z - c.z);
    const got = c.type === 'gate' ? d < RADIUS + 1.5 : Math.hypot(p.pos.x - c.x, p.pos.z - c.z) < 6 && Math.abs(p.pos.y - c.y) < 4;
    if (got) this.pass(c); return d;
  }
  pass(c) {
    if (this.index === 0) { this.time = 0; this.running = true; }
    this.respawn = c.spawn; const last = this.index === this.list.length - 1, time = this.time; if (last) this.running = false;
    this.index = (this.index + 1) % this.list.length; this.pulse = 1; this.place(); this.onPass({ c, last, time });
  }
}
