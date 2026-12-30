/**
 * HDR sky: physically based scattering with volumetric clouds, captured once
 * into a cube for haze and a prefiltered environment map for image-based light.
 */
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { G } from '../render/surface.js';

const deg = THREE.MathUtils.degToRad;

export const TIMES = {
  golden: { name: 'Golden hour', elevation: 21, azimuth: 214, rayleigh: 1.9, mie: 0.0035, coverage: 0.42, density: 0.42, sun: 0xffc58a, sunPower: 9.2, exposure: 0.88, env: 1.35, night: 0.22, fog: [0.00085, 0.0062, 0.85], shafts: 0.55, hemi: 0.8 },
  day: { name: 'Midday', elevation: 52, azimuth: 205, rayleigh: 1.15, mie: 0.004, coverage: 0.36, density: 0.4, sun: 0xfff1dc, sunPower: 7.6, exposure: 0.77, env: 1.15, night: 0.0, fog: [0.0008, 0.0052, 0.9], shafts: 0.45, hemi: 0.6 },
  dusk: { name: 'Dusk', elevation: 3.2, azimuth: 236, rayleigh: 2.6, mie: 0.006, coverage: 0.5, density: 0.5, sun: 0xff8a4a, sunPower: 2.4, exposure: 1.4, env: 1.5, night: 1.0, fog: [0.0013, 0.006, 0.9], shafts: 0.9, hemi: 0.4 },
};

export function createSky(renderer, scene) {
  const sky = new Sky(); sky.scale.setScalar(12000); sky.name = 'sky'; sky.frustumCulled = false;
  // Roll off the glare round the sun so the sky keeps its gradient and haze stays readable.
  sky.material.fragmentShader = sky.material.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'float lum = dot(texColor, vec3(0.3, 0.6, 0.1)), over = max(lum - 0.75, 0.0); gl_FragColor = vec4(texColor * (min(lum, 0.75) + over / (1.0 + over * 0.7)) / max(lum, 1e-4), 1.0);');
  scene.add(sky);
  const sun = new SunLight(0xffffff, 1); sun.castShadow = true;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.35; sun.shadow.radius = 1.8; sun.shadow.camera.near = 1;
  const hemi = new THREE.HemisphereLight(0xd9d6cf, 0x9a7f62, 0.3), ambient = new THREE.AmbientLight(0xc9b49a, 0.1);
  scene.add(sun, hemi, ambient);

  const cube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cubeCamera = new THREE.CubeCamera(1, 20000, cube);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let env = null;
  const state = { sky, sun, hemi, cube, time: null, dir: new THREE.Vector3(), exposure: 1, shafts: 1 };

  state.set = (key) => {
    const t = TIMES[key], u = sky.material.uniforms; state.time = t; state.key = key;
    state.dir.setFromSphericalCoords(1, deg(90 - t.elevation), deg(t.azimuth));
    u.sunPosition.value.copy(state.dir); u.rayleigh.value = t.rayleigh; u.mieCoefficient.value = t.mie; u.mieDirectionalG.value = 0.8;
    u.cloudCoverage.value = t.coverage; u.cloudDensity.value = t.density; u.cloudElevation.value = 0.55; u.cloudScale.value = 0.00022; u.sunSize.value = 1.6;
    sun.position.copy(state.dir); sun.color.set(t.sun); sun.intensity = t.sunPower;
    hemi.intensity = t.hemi; state.exposure = t.exposure; state.shafts = t.shafts;
    G.uSun.value.copy(state.dir); G.uSunColor.value.set(t.sun).multiplyScalar(t.sunPower); G.uNight.value = t.night;
    G.uFog.value.set(t.fog[0], t.fog[1], t.fog[2], 0);

    // Capture without the sun disc: the directional light already accounts for it.
    u.showSunDisc.value = 0;
    const bare = new THREE.Scene(); bare.add(sky); cubeCamera.update(renderer, bare); G.uSkyCube.value = cube.texture;
    // Below the horizon the environment is street, not void.
    const floor = new THREE.Mesh(new THREE.CircleGeometry(9000, 32).rotateX(-Math.PI / 2).translate(0, -120, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(t.sun).multiplyScalar(0.05 + 0.09 * (1 - t.night)) }));
    const far = new THREE.Mesh(new THREE.CylinderGeometry(3000, 3000, 900, 48, 1, true), new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: new THREE.Color(0.10, 0.115, 0.135).multiplyScalar(1.1 - 0.75 * t.night) }));
    bare.add(floor, far);
    env?.dispose(); env = pmrem.fromScene(bare, 0, 1, 20000);
    scene.environment = env.texture; scene.environmentIntensity = t.env;
    u.showSunDisc.value = 1; scene.add(sky);
    floor.geometry.dispose(); floor.material.dispose(); far.geometry.dispose(); far.material.dispose();
  };
  state.update = (dt, camera) => { sky.material.uniforms.time.value += dt; sky.position.copy(camera.position); };
  return state;
}
