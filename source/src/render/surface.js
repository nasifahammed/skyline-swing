/**
 * One material system for the whole scene.
 *
 * Each material supplies a GLSL `void surface(inout Surface S)`. This module
 * grafts it onto three's physically based material, together with the pieces
 * every surface shares: aerial perspective, probe and planar reflections, and
 * hooks for baked sun occlusion and ambient occlusion.
 */
import * as THREE from 'three';

/** Uniforms shared by reference across all materials. */
export const G = {
  uTime: { value: 0 },
  uSun: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color() },
  uFog: { value: new THREE.Vector4(0.0011, 0.0055, 1, 0) }, // density, height falloff, brightness, sun glow
  uNight: { value: 0 }, // 0 day .. 1 lights on
  uWet: { value: 0.5 },
  uSkyCube: { value: null },
  uProbe: { value: null },
  uProbeOn: { value: 0 },
  uPlanar: { value: null },
  uPlanarMat: { value: new THREE.Matrix4() },
  uPlanarPlane: { value: new THREE.Vector4(0, 1, 0, 0) },
  uPlanarOn: { value: 0 },
  uSurfA: { value: null },
  uSurfB: { value: null },
  uFocus: { value: new THREE.Vector3() }, // player position
};

export const GLSL_ATMOSPHERE = /* glsl */`
uniform vec4 uFog;
uniform samplerCube uSkyCube;
/** Exponential height fog, coloured by the sky behind it so distance melts into the horizon. */
vec3 atmosphere(vec3 col, vec3 wp) {
  vec3 d = wp - cameraPosition; float L = length(d); vec3 v = d / max(L, 1e-3);
  float k = v.y * uFog.y * L;
  float od = uFog.x * exp(-max(cameraPosition.y, 0.0) * uFog.y) * L * (abs(k) < 1e-3 ? 1.0 : (1.0 - exp(-k)) / k);
  float T = exp(-od);
  vec3 haze = textureLod(uSkyCube, vec3(v.x, max(v.y, 0.03), v.z), 3.0).rgb * uFog.z;
  return mix(haze, col, T);
}`;

const COMMON = /* glsl */`
precision highp sampler2DArray;
varying vec3 vWPos;
varying vec3 vWNormal;
uniform float uTime, uNight, uWet;
uniform vec3 uSun, uSunColor, uFocus;
uniform samplerCube uProbe;
uniform float uProbeOn, uPlanarOn;
uniform sampler2D uPlanar;
uniform mat4 uPlanarMat;
uniform vec4 uPlanarPlane;
uniform sampler2DArray uSurfA, uSurfB;
${GLSL_ATMOSPHERE}
struct Surface { vec3 albedo; float rough; float metal; vec3 normal; vec3 emissive; float ao; float sun; float planar; vec2 ripple; };
float gPlanar = 0.0; vec2 gRipple = vec2(0.0);

float hash1(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 hash32(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { return (vnoise(p) * 0.5 + vnoise(p * 2.03 + 7.1) * 0.25 + vnoise(p * 4.1 + 3.7) * 0.125) / 0.875; }

/** Read one layer of the shared PBR library into the surface, in the tangent frame T, B, N. */
void readLayer(inout Surface S, float layer, vec2 uv, vec3 T, vec3 B, vec3 N, float bump) {
  vec4 a = texture(uSurfA, vec3(uv, layer)), b = texture(uSurfB, vec3(uv, layer));
  S.albedo *= a.rgb * a.rgb; S.ao *= a.a; S.rough = b.b;
  vec2 n = (b.rg * 2.0 - 1.0) * bump;
  S.normal = normalize(N + T * n.x + B * n.y);
}
/** Coverage of a line of half width w at distance d for a pixel of size px. */
float line(float d, float w, float px) { return clamp((w - d) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px); }

vec3 reflectWorld(vec3 dir, float rough, vec3 sky) {
  vec3 c = sky;
  if (uProbeOn > 0.5) c = mix(c, textureLod(uProbe, dir, rough * 7.0).rgb, 1.0 - smoothstep(0.35, 0.7, rough));
  if (gPlanar > 0.001) {
    vec4 q = uPlanarMat * vec4(vWPos, 1.0); vec2 uv = q.xy / q.w + gRipple;
    vec2 e = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
    c = mix(c, textureLod(uPlanar, uv, rough * 5.0).rgb, gPlanar * e.x * e.y);
  }
  return mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 0.8);
}`;

const chunk = THREE.ShaderChunk;
const ENV = chunk.envmap_physical_pars_fragment.replace(
  /return envMapColor\.rgb \* envMapIntensity;/,
  'vec3 skyc = envMapColor.rgb; skyc = mix( vec3( dot( skyc, vec3( 0.3, 0.59, 0.11 ) ) ), skyc, 0.72 ); return reflectWorld( reflectVec, roughness, skyc ) * envMapIntensity;')
  // Street canyons are filled by light bounced off walls, not by bare blue sky.
  .replace('return PI * envMapColor.rgb * envMapIntensity;', 'vec3 fill = envMapColor.rgb; return PI * mix( vec3( dot( fill, vec3( 0.3, 0.59, 0.11 ) ) ) * vec3( 1.05, 1.0, 0.93 ), fill, 0.42 ) * envMapIntensity;');
const LIGHTS = chunk.lights_fragment_begin.replace(
  /getSunShadow\( sunShadowMap\[ i \], sunLightShadow, UNROLLED_LOOP_INDEX \)/,
  'getSunShadow( sunShadowMap[ i ], sunLightShadow, UNROLLED_LOOP_INDEX ) * S.sun');
if (ENV === chunk.envmap_physical_pars_fragment || !ENV.includes('vec3 fill') || LIGHTS === chunk.lights_fragment_begin) throw new Error('three.js shader chunks changed; update render/surface.js');

/**
 * @param o.name      unique program key
 * @param o.surface   GLSL defining surface()
 * @param o.vertexHead, o.vertexTransform, o.vertexEnd  GLSL for the vertex stage
 * @param o.uniforms  extra uniforms
 * @param o.material  options for MeshStandardMaterial
 */
export function surfaceMaterial(o) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...o.material });
  m.name = o.name;
  m.customProgramCacheKey = () => o.name;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, G, o.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', `varying vec3 vWPos; varying vec3 vWNormal; uniform float uTime;\n${o.vertexHead ?? ''}\nvoid main() {`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertexTransform ?? ''}`)
      .replace('#include <worldpos_vertex>', /* glsl */`#include <worldpos_vertex>
        vec4 wPos4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wPos4 = instanceMatrix * wPos4;
        #endif
        wPos4 = modelMatrix * wPos4; vWPos = wPos4.xyz;
        vWNormal = (vec4(transformedNormal, 0.0) * viewMatrix).xyz;
        ${o.vertexEnd ?? ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <envmap_physical_pars_fragment>', ENV)
      .replace('void main() {', `${o.surface}\nvoid main() {`)
      .replace('#include <map_fragment>', /* glsl */`
        Surface S = Surface(vec3(1.0), 1.0, 0.0, normalize(vWNormal), vec3(0.0), 1.0, 1.0, 0.0, vec2(0.0));
        #ifdef DOUBLE_SIDED
          if (!gl_FrontFacing) S.normal = -S.normal;
        #endif
        surface(S);
        gPlanar = S.planar * uPlanarOn; gRipple = S.ripple;
        diffuseColor.rgb = S.albedo;`)
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(S.rough, 0.03, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = S.metal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(S.normal, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = S.emissive;')
      .replace('#include <lights_fragment_begin>', LIGHTS)
      .replace('#include <aomap_fragment>', /* glsl */`
        reflectedLight.indirectDiffuse *= S.ao;
        reflectedLight.indirectSpecular *= clamp(pow(saturate(dot(normal, geometryViewDir)) + S.ao, exp2(-16.0 * roughnessFactor - 1.0)) - 1.0 + S.ao, 0.0, 1.0);`)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = atmosphere(gl_FragColor.rgb, vWPos);');
  };
  return m;
}
