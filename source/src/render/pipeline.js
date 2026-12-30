/**
 * Post-processing, written as one short chain so each full-screen pass earns
 * its place:
 *
 *   scene (HDR, MSAA) -> half-res AO + contact shadow -> half-res light shafts
 *   -> combine + motion blur + depth of field -> bloom pyramid
 *   -> tone map + grade -> FXAA + sharpen
 */
import * as THREE from 'three';
import { G } from './surface.js';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform mat4 uInvProj, uInvView; uniform vec2 uTexel;
float rawDepth(vec2 uv) { return textureLod(tDepth, uv, 0.0).r; }
vec3 viewPos(vec2 uv, float d) { vec4 p = uInvProj * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
// Snap to the depth texel actually read: half-size passes sit exactly between texels, and rounding there shows up as bands.
vec2 snap(vec2 uv) { return (floor(uv / uTexel + 0.25) + 0.5) * uTexel; }
vec3 viewAt(vec2 uv) { uv = snap(uv); return viewPos(uv, rawDepth(uv)); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

const AO = /* glsl */`
varying vec2 vUv; ${DEPTH}
uniform mat4 uProj; uniform vec3 uSunView; uniform float uContact;
void main() {
  float d = rawDepth(snap(vUv)); if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewAt(vUv); float z = -p.z;
  // Normal from the flatter of the two neighbours on each axis, so edges stay clean.
  vec3 l = p - viewAt(vUv - vec2(uTexel.x, 0.0)), r = viewAt(vUv + vec2(uTexel.x, 0.0)) - p, b = p - viewAt(vUv - vec2(0.0, uTexel.y)), t = viewAt(vUv + vec2(0.0, uTexel.y)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
  float radius = clamp(z * 0.06, 0.45, 5.0), px = min(radius * uProj[1][1] * 0.5 / z, 0.12), phi = ign(gl_FragCoord.xy) * 6.2832, occ = 0.0;
  float aspect = uTexel.y / uTexel.x;
  for (int i = 0; i < 12; i++) {
    float k = (float(i) + 0.6) / 12.0, a = phi + float(i) * 2.39996; vec2 uv = vUv + vec2(cos(a) / aspect, sin(a)) * px * k;
    vec3 q = viewAt(uv) - p; float len = length(q) + 1e-4;
    occ += max(dot(n, q) / len - 0.12 - 0.0006 * z, 0.0) * smoothstep(radius, radius * 0.25, len);
  }
  float ao = clamp(1.0 - occ * 2.1 / 12.0 * 1.35, 0.0, 1.0);
  // Contact shadow: a very short march towards the sun picks up what the shadow map is too coarse for.
  float cs = 1.0;
  if (uContact > 0.5 && z < 45.0 && dot(n, uSunView) > 0.0) {
    float reach = 0.35 + z * 0.012, j = ign(gl_FragCoord.xy + 17.0);
    for (int i = 0; i < 9; i++) {
      vec3 s = p + n * (0.012 + 0.0012 * z) + uSunView * reach * (float(i) + 0.3 + j) / 9.0; vec4 c = uProj * vec4(s, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5;
      float gap = -s.z + viewAt(uv).z; if (gap > 0.015 + 0.0015 * z && gap < 0.3 + 0.01 * z) { cs = 0.0; break; }
    }
    cs = mix(cs, 1.0, smoothstep(25.0, 45.0, z));
  }
  gl_FragColor = vec4(ao, cs, 0.0, 1.0);
}`;

/** 4 x 4 box, matched to the noise tile, that will not blur across depth edges. */
const BLUR = /* glsl */`
varying vec2 vUv; ${DEPTH} uniform sampler2D tInput; uniform vec2 uStep;
void main() {
  float z = -viewAt(vUv).z, w = 0.0; vec4 s = vec4(0.0);
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) { vec2 uv = vUv + (vec2(x, y) + 0.5) * uStep; float k = exp(-abs(-viewAt(uv).z - z) / (0.03 * z + 0.05)) + 1e-4; s += textureLod(tInput, uv, 0.0) * k; w += k; }
  gl_FragColor = s / w;
}`;

const SHAFTS = /* glsl */`
precision highp sampler2DShadow;
varying vec2 vUv; ${DEPTH}
uniform sampler2DShadow tShadow; uniform mat4 uCascade[2]; uniform vec4 uTile[2]; uniform vec3 uSunDir, uSunColor, uEye; uniform vec4 uFogP; uniform float uStrength;
bool inTile(vec3 c, vec4 t) { return c.x > t.x && c.x < t.x + t.z && c.y > t.y && c.y < t.y + t.w && c.z < 1.0 && c.z > 0.0; }
float lit(vec3 w) {
  vec4 a = uCascade[0] * vec4(w, 1.0); if (inTile(a.xyz, uTile[0])) return texture(tShadow, a.xyz);
  a = uCascade[1] * vec4(w, 1.0); if (inTile(a.xyz, uTile[1])) return texture(tShadow, a.xyz);
  return 0.6;
}
void main() {
  float d = rawDepth(vUv); vec3 v = viewPos(vUv, d); float far = min(length(v), RANGE); vec3 dir = normalize((uInvView * vec4(v, 0.0)).xyz);
  float c = dot(dir, uSunDir), g = 0.72, hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) * 0.0796 + 0.02, j = ign(gl_FragCoord.xy), sum = 0.0, last = 0.0;
  for (int i = 0; i < STEPS; i++) {
    // Steps grow with distance: detail where the eye can resolve it.
    float k = (float(i) + j) / float(STEPS), t = far * k * (0.35 + 0.65 * k), dt = t - last; last = t; vec3 w = uEye + dir * t;
    sum += lit(w) * exp(-max(w.y, 0.0) * uFogP.y) * dt * exp(-t * 0.0022);
  }
  gl_FragColor = vec4(uSunColor * sum * hg * uFogP.x * uStrength, 1.0);
}`;

const LENS = /* glsl */`
varying vec2 vUv; ${DEPTH}
uniform sampler2D tColor, tAO, tShafts; uniform mat4 uPrev; uniform vec3 uHero, uEye; uniform float uBlur, uFocusDist, uAperture, uAOOn;
vec3 lit(vec2 uv) { vec3 c = min(textureLod(tColor, uv, 0.0).rgb, vec3(60.0)); return c; }
void main() {
  float d = rawDepth(vUv); vec3 v = viewPos(vUv, d); vec3 w = (uInvView * vec4(v, 1.0)).xyz; vec3 c = lit(vUv); float dist = length(v);
  #ifdef MOTION
    // The world blurs with camera motion; the hero, who moves with the camera, stays sharp.
    float hero = smoothstep(1.25, 2.1, distance(w, uHero)); vec4 q = uPrev * vec4(w, 1.0); vec2 vel = (vUv - (q.xy / q.w * 0.5 + 0.5)) * uBlur * hero; float l = length(vel); vel *= min(1.0, 0.045 / max(l, 1e-5));
    if (l > 0.0009) { float n = 1.0, j = ign(gl_FragCoord.xy) - 0.5; for (int i = 0; i < 9; i++) { vec2 uv = vUv + vel * ((float(i) + j) / 8.0 - 0.5); vec3 p = (uInvView * vec4(viewAt(uv), 1.0)).xyz; float k = smoothstep(1.0, 1.8, distance(p, uHero)); c += lit(uv) * k; n += k; } c /= n; }
  #endif
  #ifdef DOF
    float coc = clamp(abs(dist - uFocusDist) / dist * uAperture * smoothstep(0.0, 6.0, dist - uFocusDist - 2.0), 0.0, 0.006);
    if (coc > 0.0006) { vec3 s = c; float n = 1.0, ph = ign(gl_FragCoord.xy) * 6.2832; for (int i = 0; i < 20; i++) { float r = sqrt((float(i) + 0.5) / 20.0), a = float(i) * 2.39996 + ph; vec2 uv = vUv + vec2(cos(a) * uTexel.x / uTexel.y, sin(a)) * r * coc; float k = step(dist * 0.6, -viewAt(uv).z + 1.0); vec3 t = lit(uv); k *= 1.0 + 0.4 * min(dot(t, vec3(0.333)), 6.0); s += t * k; n += k; } c = s / n; }
  #endif
  if (uAOOn > 0.5) { vec4 a = textureLod(tAO, vUv, 0.0); float fade = exp(-dist * 0.0035); float lum = dot(c, vec3(0.3, 0.6, 0.1)); c *= mix(1.0, mix(a.r, 1.0, smoothstep(2.0, 6.0, lum)), fade); c *= mix(1.0, 0.45 + 0.55 * a.g, fade); }
  c += textureLod(tShafts, vUv, 0.0).rgb;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

const DOWN = /* glsl */`
varying vec2 vUv; uniform sampler2D tInput; uniform vec2 uStep; uniform float uFirst;
vec3 s(float x, float y) { vec3 c = textureLod(tInput, vUv + vec2(x, y) * uStep, 0.0).rgb; if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= max(l - 1.1, 0.0) / max(l, 1e-4); c /= 1.0 + 0.06 * max(l - 1.1, 0.0); } return c; }
void main() { vec3 c = (s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) * 0.125 + s(0.0, 0.0) * 0.125 + (s(-2.0, 0.0) + s(2.0, 0.0) + s(0.0, 2.0) + s(0.0, -2.0)) * 0.0625 + (s(-2.0, -2.0) + s(2.0, -2.0) + s(-2.0, 2.0) + s(2.0, 2.0)) * 0.03125; gl_FragColor = vec4(c, 1.0); }`;
const UP = /* glsl */`
varying vec2 vUv; uniform sampler2D tInput, tAdd; uniform vec2 uStep; uniform float uMix;
void main() { vec3 c = vec3(0.0); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) c += textureLod(tInput, vUv + vec2(x, y) * uStep, 0.0).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0); gl_FragColor = vec4(textureLod(tAdd, vUv, 0.0).rgb + c / 16.0 * uMix, 1.0); }`;

const GRADE = /* glsl */`
varying vec2 vUv; uniform sampler2D tColor, tBloom; uniform float uExposure, uBloom, uTime, uSpeed, uFade; uniform vec3 uShadow, uHigh; uniform vec2 uTexel;
// ACES filmic fit (Hill): long shoulder, so the sky and glints roll off instead of clipping.
vec3 aces(vec3 c) { c = mat3(0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c; c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081); return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0); }
void main() {
  vec2 p = vUv - 0.5; float r2 = dot(p, p); vec3 c = textureLod(tColor, vUv, 0.0).rgb;
  float ca = r2 * (0.0012 + 0.005 * uSpeed); if (ca > uTexel.x * 0.3) { c.r = textureLod(tColor, vUv + p * ca, 0.0).r; c.b = textureLod(tColor, vUv - p * ca, 0.0).b; }
  c += textureLod(tBloom, vUv, 0.0).rgb * uBloom; c *= vec3(1.07, 1.0, 0.9) * uExposure * (1.0 - 0.5 * smoothstep(0.14, 0.62, r2)); c = aces(c * 1.5);
  c = pow(c, vec3(1.0 / 2.2)); float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 1.0); c += uShadow * (1.0 - smoothstep(0.0, 0.5, l)) + uHigh * smoothstep(0.45, 1.0, l); c = mix(c, c * c * (3.0 - 2.0 * c), 0.24);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0) * uFade, 1.0);
}`;

const FXAA = /* glsl */`
varying vec2 vUv; uniform sampler2D tInput; uniform vec2 uTexel; uniform float uSeed;
float L(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); } vec3 T(vec2 o) { return textureLod(tInput, vUv + o * uTexel, 0.0).rgb; }
void main() {
  vec3 m = T(vec2(0.0)), n = T(vec2(0, 1)), s = T(vec2(0, -1)), e = T(vec2(1, 0)), w = T(vec2(-1, 0)); float lm = L(m), ln = L(n), ls = L(s), le = L(e), lw = L(w), hi = max(lm, max(max(ln, ls), max(le, lw))), lo = min(lm, min(min(ln, ls), min(le, lw))), rng = hi - lo; vec3 c = m;
  if (rng > max(0.045, hi * 0.11)) {
    float a = L(T(vec2(-1, 1))), b = L(T(vec2(1, 1))), d = L(T(vec2(-1, -1))), f = L(T(vec2(1, -1))); vec2 dir = vec2(-((a + b) - (d + f)), (a + d) - (b + f)); float red = max((a + b + d + f) * 0.03125, 0.0078); dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8.0, 8.0);
    vec3 A = 0.5 * (T(dir * (1.0 / 3.0 - 0.5)) + T(dir * (2.0 / 3.0 - 0.5))), B = A * 0.5 + 0.25 * (T(dir * -0.5) + T(dir * 0.5)); float lb = L(B); c = lb < lo || lb > hi ? A : B;
  } else c = clamp(m + (m * 4.0 - n - s - e - w) * 0.14, 0.0, 1.0);
  float g = fract(sin(dot(gl_FragCoord.xy + uSeed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; gl_FragColor = vec4(c + g * 0.018 * (1.0 - L(c) * 0.6), 1.0);
}`;

const half = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };

export class Pipeline {
  constructor(renderer) {
    this.renderer = renderer; this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene = new THREE.Scene().add(this.quad); this.cam = new THREE.Camera();
    const shared = this.shared = { tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uInvView: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() }, uProj: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() } };
    const mat = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: { ...shared, ...uniforms }, defines, depthTest: false, depthWrite: false });
    const u = (value) => ({ value });
    this.ao = mat(AO, { uSunView: u(new THREE.Vector3()), uContact: u(0) }); this.blur = mat(BLUR, { tInput: u(null), uStep: u(new THREE.Vector2()) });
    this.shafts = mat(SHAFTS, { tShadow: u(null), uCascade: u([new THREE.Matrix4(), new THREE.Matrix4()]), uTile: u([new THREE.Vector4(), new THREE.Vector4()]), uSunDir: G.uSun, uSunColor: G.uSunColor, uFogP: G.uFog, uStrength: u(1) }, { STEPS: 16, RANGE: '300.0' });
    this.lens = mat(LENS, { tColor: u(null), tAO: u(null), tShafts: u(null), uPrev: u(new THREE.Matrix4()), uHero: u(new THREE.Vector3()), uBlur: u(0.5), uFocusDist: u(6), uAperture: u(0.0022), uAOOn: u(0) });
    this.down = mat(DOWN, { tInput: u(null), uStep: u(new THREE.Vector2()), uFirst: u(0) }); this.up = mat(UP, { tInput: u(null), tAdd: u(null), uStep: u(new THREE.Vector2()), uMix: u(1) });
    this.grade = mat(GRADE, { tColor: u(null), tBloom: u(null), uExposure: u(1), uBloom: u(0.075), uTime: G.uTime, uSpeed: u(0), uFade: u(1), uShadow: u(new THREE.Vector3(0.003, 0.003, 0.004)), uHigh: u(new THREE.Vector3(0.018, 0.008, -0.014)) });
    this.fxaa = mat(FXAA, { tInput: u(null), uSeed: u(0) }); this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this.black.needsUpdate = true; this.prev = new THREE.Matrix4(); this.first = true; this.targets = [];
  }

  configure(q) {
    this.q = q; this.shafts.defines.STEPS = Math.max(4, q.shafts); this.shafts.needsUpdate = true; this.ao.uniforms.uContact.value = q.contact ? 1 : 0;
    const d = {}; if (q.blur) d.MOTION = 1; if (q.dof) d.DOF = 1; this.lens.defines = d; this.lens.needsUpdate = true;
  }

  setSize(w, h) {
    for (const t of this.targets) { t.depthTexture?.dispose(); t.dispose(); } this.targets = []; this.w = w; this.h = h;
    const rt = (x, y, o) => { const t = new THREE.WebGLRenderTarget(Math.max(1, Math.round(x)), Math.max(1, Math.round(y)), { ...half, ...o }); this.targets.push(t); return t; };
    this.main = rt(w, h, { depthBuffer: true, samples: this.q.msaa }); this.main.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); this.main.depthTexture.minFilter = this.main.depthTexture.magFilter = THREE.NearestFilter;
    if (this.q.ao) { this.aoA = rt(w / 2, h / 2, { type: THREE.UnsignedByteType }); this.aoB = rt(w / 2, h / 2, { type: THREE.UnsignedByteType }); }
    if (this.q.shafts) { this.shA = rt(w / 2, h / 2); this.shB = rt(w / 2, h / 2); }
    this.lensRT = rt(w, h); this.ldr = rt(w, h, { type: THREE.UnsignedByteType }); this.mips = []; this.ups = [];
    for (let i = 0, x = w / 2, y = h / 2; i < this.q.bloomLevels; i++, x /= 2, y /= 2) { this.mips.push(rt(x, y)); if (i < this.q.bloomLevels - 1) this.ups.push(rt(x, y)); }
    this.first = true;
  }

  pass(material, target) { this.quad.material = material; this.renderer.setRenderTarget(target); this.renderer.render(this.scene, this.cam); }

  /** @param f { sun, exposure, shafts, hero, speed, focus, motion } */
  render(scene, camera, f) {
    const r = this.renderer, s = this.shared, q = this.q; r.setRenderTarget(this.main); r.render(scene, camera);
    s.tDepth.value = this.main.depthTexture; s.uProj.value.copy(camera.projectionMatrix); s.uInvProj.value.copy(camera.projectionMatrixInverse); s.uInvView.value.copy(camera.matrixWorld); s.uTexel.value.set(1 / this.w, 1 / this.h); s.uEye.value.copy(camera.position);
    const bu = this.blur.uniforms, lu = this.lens.uniforms;
    if (q.ao) { this.ao.uniforms.uSunView.value.copy(G.uSun.value).transformDirection(camera.matrixWorldInverse); this.pass(this.ao, this.aoA); bu.tInput.value = this.aoA.texture; bu.uStep.value.set(1 / this.aoA.width, 1 / this.aoA.height); this.pass(this.blur, this.aoB); lu.tAO.value = this.aoB.texture; }
    const sh = f.sun.shadow;
    if (q.shafts && f.shafts > 0 && sh.map) {
      const u = this.shafts.uniforms, fx = sh.getFrameExtents(); u.tShadow.value = sh.map.depthTexture; u.uStrength.value = f.shafts * 1.5;
      for (let i = 0; i < 2; i++) { u.uCascade.value[i].copy(sh.getMatrix(i)); const v = sh.getViewport(i); u.uTile.value[i].set(v.x / fx.x, v.y / fx.y, v.z / fx.x, v.w / fx.y); }
      this.pass(this.shafts, this.shA); bu.tInput.value = this.shA.texture; bu.uStep.value.set(1 / this.shA.width, 1 / this.shA.height); this.pass(this.blur, this.shB); lu.tShafts.value = this.shB.texture;
    } else lu.tShafts.value = this.black;
    this.now ??= new THREE.Matrix4(); this.now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (this.first || f.cut) { this.prev.copy(this.now); this.first = false; }
    lu.tColor.value = this.main.texture; lu.uPrev.value.copy(this.prev); lu.uHero.value.copy(f.hero); lu.uBlur.value = f.motion; lu.uFocusDist.value = f.focus; lu.uAOOn.value = q.ao ? 1 : 0; this.pass(this.lens, this.lensRT); this.prev.copy(this.now);

    let src = this.lensRT; const d = this.down.uniforms;
    this.mips.forEach((m, i) => { d.tInput.value = src.texture; d.uStep.value.set(1 / src.width, 1 / src.height); d.uFirst.value = i === 0 ? 1 : 0; this.pass(this.down, m); src = m; });
    const p = this.up.uniforms; for (let i = this.ups.length - 1; i >= 0; i--) { p.tInput.value = src.texture; p.tAdd.value = this.mips[i].texture; p.uStep.value.set(1 / src.width, 1 / src.height); p.uMix.value = 1.15; this.pass(this.up, this.ups[i]); src = this.ups[i]; }
    const g = this.grade.uniforms; g.tColor.value = this.lensRT.texture; g.tBloom.value = src.texture; g.uExposure.value = f.exposure; g.uSpeed.value = f.speed; g.uFade.value = f.fade ?? 1; this.pass(this.grade, this.ldr);
    this.fxaa.uniforms.tInput.value = this.ldr.texture; this.fxaa.uniforms.uSeed.value = (f.frame % 61) * 1.7; this.pass(this.fxaa, null);
  }
}
