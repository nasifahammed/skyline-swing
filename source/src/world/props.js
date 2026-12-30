/**
 * Street life: a fixed budget of 620 instanced objects that follows the player.
 *
 * The plan defines thousands of slots (every lamp, tree, hydrant and parking
 * space in the city). The nearest ones are assigned to the pool, so streets are
 * dense wherever you are while the GPU never sees more than 620 objects.
 */
import * as THREE from 'three';
import { Rng, hash } from '../core/random.js';
import { G, surfaceMaterial } from '../render/surface.js';
import { leafAtlas } from '../render/textures.js';
import { InstanceKind } from './instances.js';
import { CURB, WALK_AVENUE, WALK_STREET } from './layout.js';
import { parkOffset, signalState } from './roads.js';

/** The 620 objects. */
export const BUDGET = { moving: 120, parked: 70, tree: 190, streetlight: 96, signal: 48, furniture: 96 };
const FURNITURE = ['bench', 'hydrant', 'bin', 'mailbox', 'shelter', 'newsbox', 'planter'];
const CELL = 64;

const PROP_SURFACE = /* glsl */`
varying vec4 vC; flat varying vec3 vPaint; varying vec4 vSf; flat varying vec4 vIn; varying vec3 vLeaf; uniform sampler2D uLeaf;
void surface(inout Surface S) {
  float code = floor(vSf.w * 10.0 + 0.5); S.albedo = vC.rgb * mix(vec3(1.0), vPaint, step(0.5, vSf.z)); S.rough = vSf.x; S.metal = vSf.y;
  if (code > 7.5 && code < 8.5) {
    vec4 l = texture2D(uLeaf, vLeaf.xy); if (l.a < 0.42) discard;
    S.albedo *= 0.8 + 1.0 * l.r; S.albedo *= mix(vec3(0.9, 1.0, 0.86), vec3(1.2, 1.0, 0.74), vIn.x) * (0.75 + 0.5 * vnoise(vWPos.xz * 0.9 + vWPos.y)); S.normal = normalize(vWNormal);
    // Leaves glow when the sun is behind them.
    vec3 v = normalize(cameraPosition - vWPos); S.emissive = S.albedo * uSunColor * 0.13 * pow(max(dot(-v, uSun), 0.0), 3.0); S.ao = 0.85;
  } else {
    float near = 1.0 - smoothstep(18.0, 45.0, distance(vWPos, cameraPosition));
    if (vLeaf.x > 25.0) { // cab: windows, rubber seals, painted pillars and roof
      float d = (vLeaf.x - 30.0) * 0.1, w = max(fwidth(d), 1e-4), glass = clamp(d / w + 0.5, 0.0, 1.0), seal = clamp((d + 0.016) / w + 0.5, 0.0, 1.0);
      S.albedo = mix(mix(S.albedo * 0.92, vec3(0.012), seal), vec3(0.085, 0.09, 0.09), glass); S.rough = mix(mix(0.22, 0.6, seal), 0.05, glass); S.metal = mix(mix(S.metal, 0.0, seal), 0.55, glass);
      S.emissive += vec3(0.05, 0.047, 0.042) * glass * smoothstep(1.32, 1.0, vLeaf.y) * smoothstep(0.3, 0.6, vnoise(vWPos.xz * 2.3)) * (1.0 - uNight); // seats and dash, faintly
    } else if (vSf.z > 0.9 && vLeaf.x > 5.0) { // car body: door shuts, handles, sill line and road film
      vec2 q = vec2(vLeaf.x - 10.0, vLeaf.y); vec2 px = max(fwidth(q), vec2(1e-4)); float side = smoothstep(0.55, 0.75, vLeaf.z) * near;
      float bow = 0.07 * smoothstep(0.75, 0.35, q.y), door = step(0.4, q.y) * step(q.y, 1.04) * step(-0.98, q.x) * step(q.x, 1.02);
      float seam = max(line(abs(q.x), 0.006, px.x), max(line(abs(q.x - 1.0 + bow), 0.006, px.x), line(abs(q.x + 0.96 - bow), 0.006, px.x))) * step(0.4, q.y) * step(q.y, 1.06);
      seam = max(seam, line(abs(q.y - 0.405), 0.005, px.y) * door);
      S.albedo *= 1.0 - 0.88 * seam * side; S.rough = mix(S.rough, 0.7, seam * side);
      vec2 g = abs(vec2(q.x < 0.0 ? q.x + 0.76 : q.x - 0.2, q.y - 0.885)) - vec2(0.1, 0.014); float grip = step(max(g.x, g.y), 0.0) * side;
      S.albedo = mix(S.albedo * (1.0 - 0.6 * side * step(max(g.x - 0.01, g.y - 0.012), 0.0)), vec3(0.32), grip * 0.75); S.metal = mix(S.metal, 0.8, grip);
      float dust = smoothstep(0.75, 0.32, q.y) * (0.35 + 0.65 * vnoise(vWPos.xz * 5.0 + vWPos.y * 9.0)); S.albedo = mix(S.albedo, vec3(0.13, 0.12, 0.105), dust * 0.45); S.rough = mix(0.2, 0.62, dust);
    } else if (vSf.z > 0.5) S.albedo *= 0.82 + 0.25 * vnoise(vWPos.xz * 3.0 + vWPos.y * 2.0);
    if (code == 10.0) { // bark: long ridges, lichen, dark cracks
      float a = atan(vWNormal.z, vWNormal.x), r = vnoise(vec2(a * 5.0 + 0.8 * vnoise(vWPos.yx * 3.0), vWPos.y * 2.6)), k = smoothstep(0.32, 0.6, r); S.albedo *= mix(0.42, 1.08, k) * (0.8 + 0.4 * vnoise(vec2(a * 9.0, vWPos.y * 17.0)));
      S.albedo = mix(S.albedo, vec3(0.17, 0.19, 0.12), 0.35 * smoothstep(0.55, 0.8, fbm(vec2(a, vWPos.y) * 1.4))); S.ao *= mix(0.6, 1.0, k);
    }
    if (code == 1.0) { S.emissive = vec3(1.0, 0.94, 0.82) * mix(0.25, 9.0, uNight) * vIn.w; S.albedo *= 0.55 + 0.6 * step(0.35, fract(vWPos.y * 22.0)); }
    else if (code == 2.0) S.emissive = vec3(1.0, 0.02, 0.01) * (1.4 * uNight * vIn.w + 5.0 * vIn.x);
    else if (code >= 3.0 && code <= 5.0) { float on = 1.0 - step(0.5, abs(code - 3.0 - vIn.x)); S.emissive = vC.rgb * on * 9.0; S.albedo *= 0.08; }
    else if (code == 6.0) S.emissive = vec3(1.0, 0.82, 0.58) * mix(0.12, 11.0, smoothstep(0.15, 0.6, uNight));
    else if (code == 7.0) S.emissive = S.albedo * mix(0.35, 3.0, uNight);
    else if (code == 9.0) { S.rough = 0.05; S.metal = 0.55; S.albedo = vec3(0.085, 0.09, 0.09); S.emissive = vec3(0.006); }
  }
  S.ao *= mix(0.62, 1.0, smoothstep(0.0, 40.0, vWPos.y));
}`;
const HEAD = `attribute vec4 color, _surface, aInst; varying vec4 vC; flat varying vec3 vPaint; varying vec4 vSf; flat varying vec4 vIn; varying vec3 vLeaf;`;
const END = `vC = color; vSf = _surface; vIn = aInst; vLeaf = vec3(uv, abs(normal.x));
#ifdef USE_INSTANCING_COLOR
  vPaint = instanceColor;
#else
  vPaint = vec3(1.0);
#endif`;
const SWAY = /* glsl */`
if (_surface.w > 0.75 && _surface.w < 0.85) { float ph = instanceMatrix[3].x * 0.3 + instanceMatrix[3].z * 0.2;
  transformed.xz += vec2(sin(uTime * 1.1 + ph + position.y), cos(uTime * 0.9 + ph)) * 0.011 * position.y + vec2(sin(uTime * 3.1 + position.x * 4.0), cos(uTime * 2.7 + position.z * 4.0)) * 0.025; }`;
/** Limbs swing in the vertex shader; the crowd costs one draw call. */
const WALK = /* glsl */`
{ float ph = uTime * aInst.y * 3.4 + aInst.x * 6.28, sd = sign(position.x); 
  if (position.y < 0.93) { float a = sin(ph) * sd * 0.52; float k = position.y - 0.93; float knee = position.y < 0.5 ? max(0.0, -cos(ph) * sd) * 0.7 * (position.y - 0.5) : 0.0; transformed.z += sin(a) * k * -1.0 + knee; transformed.y -= (cos(a) - 1.0) * k; }
  else if (abs(position.x) > 0.17 && position.y < 1.42) { float a = -sin(ph) * sd * 0.42; transformed.z += sin(a) * (position.y - 1.4) * -1.0; }
  transformed.y += abs(cos(ph)) * 0.03; }`;

function depthMaterial(name, transform, uniforms, head) {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  m.customProgramCacheKey = () => name;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { uTime: G.uTime });
    sh.vertexShader = sh.vertexShader.replace('void main() {', `attribute vec4 _surface, aInst; uniform float uTime; varying vec2 vLeaf; varying float vCode; ${head ?? ''}\nvoid main() {`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${transform}\nvLeaf = uv; vCode = _surface.w;`);
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform sampler2D uLeaf; varying vec2 vLeaf; varying float vCode;\nvoid main() {\n if (vCode > 0.75 && vCode < 0.85 && texture2D(uLeaf, vLeaf).a < 0.42) discard;');
  };
  return m;
}

export function createProps(layout, kit) {
  const leaf = { uLeaf: { value: leafAtlas(new Rng(77)) } };
  const material = surfaceMaterial({ name: 'prop', surface: PROP_SURFACE, vertexHead: HEAD, vertexEnd: END, uniforms: leaf });
  const treeMaterial = surfaceMaterial({ name: 'tree', surface: PROP_SURFACE, vertexHead: HEAD, vertexTransform: SWAY, vertexEnd: END, uniforms: leaf, material: { side: THREE.DoubleSide } });
  const walkMaterial = surfaceMaterial({ name: 'crowd', surface: PROP_SURFACE, vertexHead: HEAD, vertexTransform: WALK, vertexEnd: END, uniforms: leaf });
  const treeDepth = depthMaterial('tree-depth', SWAY, leaf), walkDepth = depthMaterial('crowd-depth', WALK, leaf);

  const geo = (n) => { const m = kit.get(n); if (!m) throw new Error(`city-kit.glb has no ${n}`); return m; };
  const kinds = {}, group = new THREE.Group(); group.name = 'props';
  const kind = (name, o) => { kinds[name] = new InstanceKind(name, { material, ...o }); group.add(...kinds[name].meshes); };
  for (const v of ['sedan', 'taxi', 'suv', 'truck', 'bus']) kind(v, { lods: [0, 1, 2].map((l) => geo(`${v}_${l}`)), ranges: [38, 95], capacity: BUDGET.moving + BUDGET.parked, radius: v === 'bus' ? 7 : 4, shadowLod: 2 });
  for (const t of [0, 1]) kind(`tree${t}`, { lods: [0, 1, 2].map((l) => geo(`tree${t}_${l}`)), ranges: [48, 125], capacity: BUDGET.tree, radius: 11, material: treeMaterial, depth: treeDepth, shadowLod: 2 });
  kind('streetlight', { lods: [geo('streetlight_0'), geo('streetlight_1')], ranges: [45], capacity: BUDGET.streetlight, radius: 10 });
  kind('signal', { lods: [geo('signal_0'), geo('signal_1')], ranges: [45], capacity: BUDGET.signal, radius: 8 });
  for (const f of FURNITURE) kind(f, { lods: [geo(`${f}_0`)], ranges: [150], capacity: BUDGET.furniture, radius: 3, shadowRange: 50 });
  kind('pedestrian', { lods: [geo('pedestrian_0')], ranges: [170], capacity: 260, radius: 2, material: walkMaterial, depth: walkDepth, shadowRange: 35 });

  const slots = makeSlots(layout), grid = new Map();
  for (const s of slots) { const k = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }

  // Beyond the pool, tree canopies carry on as cheap static cards.
  const canopy = farTrees(slots.filter((s) => s.pool === 'tree'), geo('tree0_2'), leaf);
  group.add(canopy.group);

  let near = { tree: [], streetlight: [], signal: [], furniture: [], parked: [] }, at = { x: 1e9, z: 1e9 };
  const live = Object.fromEntries(Object.keys(kinds).map((k) => [k, []]));

  function assign(x, z) {
    at = { x, z };
    const found = { tree: [], streetlight: [], signal: [], furniture: [], parked: [] };
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let i = cx - 5; i <= cx + 5; i++) for (let j = cz - 5; j <= cz + 5; j++) for (const s of grid.get(`${i},${j}`) ?? []) { s.d = (s.x - x) ** 2 + (s.z - z) ** 2; found[s.pool].push(s); }
    for (const k in found) { found[k].sort((a, b) => a.d - b.d); found[k].length = Math.min(found[k].length, BUDGET[k]); }
    near = found;
    const last = found.tree[found.tree.length - 1];
    canopy.radius.value = found.tree.length === BUDGET.tree ? Math.sqrt(last.d) : 1e4;
  }

  return {
    group, kinds, slots,
    get parked() { return near.parked; },
    get near() { return near; },
    stats: { live: 0 },
    /** @param vehicles moving vehicles, @param people pedestrians */
    update(player, camera, frustum, vehicles, people, time) {
      if (Math.hypot(player.x - at.x, player.z - at.z) > 14) assign(player.x, player.z);
      for (const k in live) live[k].length = 0;
      for (const s of near.signal) s.data[0] = signalState(s.i, s.j, s.avenue, time);
      for (const list of [near.tree, near.streetlight, near.signal, near.furniture, near.parked, vehicles]) for (const s of list) if (s.type) live[s.type].push(s);
      for (const p of people) live.pedestrian.push(p);
      let n = 0;
      for (const k in kinds) { const c = kinds[k].write(live[k], camera, frustum); if (k !== 'pedestrian') n += c; }
      this.stats.live = n;
    },
  };
}

function farTrees(slots, src, leaf) {
  const radius = { value: 1e4 }, group = new THREE.Group();
  const material = surfaceMaterial({
    name: 'far-tree', surface: PROP_SURFACE, uniforms: { ...leaf, uPool: radius }, material: { side: THREE.DoubleSide },
    vertexHead: `${HEAD} uniform float uPool; uniform vec3 uFocus;`, vertexTransform: 'if (distance(instanceMatrix[3].xz, uFocus.xz) < uPool) transformed *= 0.0;', vertexEnd: END,
  });
  const cells = new Map();
  for (const s of slots) { const k = `${Math.floor(s.x / 260)},${Math.floor(s.z / 260)}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(s); }
  const o = new THREE.Object3D();
  for (const list of cells.values()) {
    const g = new THREE.BufferGeometry(); for (const k in src.attributes) g.setAttribute(k, src.attributes[k]); g.setIndex(src.index);
    const data = new Float32Array(list.length * 4), im = new THREE.InstancedMesh(g, material, list.length);
    list.forEach((s, i) => { o.position.set(s.x, s.y, s.z); o.rotation.y = s.yaw; o.scale.setScalar(s.scale); o.updateMatrix(); im.setMatrixAt(i, o.matrix); data[i * 4] = s.data[0]; });
    g.setAttribute('aInst', new THREE.InstancedBufferAttribute(data, 4)); im.computeBoundingSphere(); im.name = 'far-trees';
    group.add(im);
  }
  return { group, radius };
}

const PAINTS = [0xe8e8e6, 0x111315, 0x9da2a6, 0x4a4f54, 0x7a1518, 0x1d3557, 0x2f4a3a, 0xc9c2b2, 0x2b2d30, 0x5a6b78].map((c) => new THREE.Color(c));
const TAXI = new THREE.Color(0xf2a900), VAN = [0xffffff, 0x2f5d8a, 0xb5482a, 0x3a6b46].map((c) => new THREE.Color(c)), BUS = new THREE.Color(0x1e4f8f);
export const paintFor = (type, r) => type === 'taxi' ? TAXI : type === 'bus' ? BUS : type === 'truck' ? VAN[Math.floor(r * VAN.length)] : PAINTS[Math.floor(r * PAINTS.length)];

/** Every fixed object the city could show. */
function makeSlots(L) {
  const out = [], rng = new Rng(L.seed + 5), boxes = [0xb23a2a, 0x24508a, 0xd6a02a, 0x2f6b45, 0x333333].map((c) => new THREE.Color(c));
  const add = (pool, type, x, z, yaw, o = {}) => out.push({ pool, type, x, y: CURB, z, yaw, scale: 1, data: [0, 0, 0, 0], ...o });
  for (const b of L.blocks) {
    const sides = [ // start, direction along the kerb, inward normal, length, avenue side?
      { x: b.x0, z: b.z0, ux: 0, uz: 1, nx: 1, nz: 0, len: b.z1 - b.z0, av: true }, { x: b.x1, z: b.z0, ux: 0, uz: 1, nx: -1, nz: 0, len: b.z1 - b.z0, av: true },
      { x: b.x0, z: b.z0, ux: 1, uz: 0, nx: 0, nz: 1, len: b.x1 - b.x0, av: false }, { x: b.x0, z: b.z1, ux: 1, uz: 0, nx: 0, nz: -1, len: b.x1 - b.x0, av: false },
    ];
    for (const s of sides) {
      const at = (a, inset) => [s.x + s.ux * a + s.nx * inset, s.z + s.uz * a + s.nz * inset], road = Math.atan2(-s.nx, -s.nz), walk = s.av ? WALK_AVENUE : WALK_STREET;
      let a = 9;
      let k = 0;
      while (a < s.len - 8) {
        if (k % 4 === 0) { const [x, z] = at(a, 0.65); add('streetlight', 'streetlight', x, z, road); }
        else if (rng.chance(s.av ? 0.72 : 0.6)) { const [x, z] = at(a, 1.35); const sc = rng.range(0.72, 1.08); add('tree', rng.chance(0.5) ? 'tree0' : 'tree1', x, z, rng.range(0, 6.28), { scale: sc, data: [rng.next(), 0, 0, 0] }); }
        else if (rng.chance(0.75)) {
          const type = rng.weighted({ hydrant: 3, bin: 3, mailbox: 1.4, newsbox: 2, planter: 2, bench: s.av ? 2.5 : 0.6 }), [x, z] = at(a, type === 'bench' ? 1.2 : 0.75);
          add('furniture', type, x, z, type === 'bench' ? road + Math.PI : road, { color: rng.pick(boxes) });
          if (type === 'newsbox') { const [x2, z2] = at(a + 0.55, 0.75); add('furniture', type, x2, z2, road, { color: rng.pick(boxes) }); }
        }
        a += rng.range(7.2, 8.6); k++;
      }
      if (s.av && s.len > 55 && hash(b.i, b.j, s.nx + 5) < 0.4) { const [x, z] = at(s.len * 0.5 + 2, 1.7); if (walk > 5) add('furniture', 'shelter', x, z, road); }
      const [bx, bz] = at(4.6, 0.8); add('furniture', 'bin', bx, bz, road);
      // Kerbside parking, clear of the junctions.
      const w = (s.av ? L.avenues[s.nx > 0 ? b.i : b.i + 1] : L.streets[s.nz > 0 ? b.j : b.j + 1]).w, inset = -(w / 2 - parkOffset(w));
      for (let p = 13; p < s.len - 13; p += 6.3) {
        if (!rng.chance(0.62)) continue;
        const type = rng.weighted({ sedan: 5, suv: 4, taxi: 0.5, truck: s.av ? 0.4 : 0.8 }), [x, z] = at(p, inset + rng.range(-0.12, 0.1));
        // Parked facing the way their side of the road travels.
        const yaw = s.av ? (s.nx > 0 ? Math.PI : 0) : (s.nz > 0 ? Math.PI / 2 : -Math.PI / 2);
        add('parked', type, x, z, yaw + rng.range(-0.02, 0.02), { y: 0, color: paintFor(type, rng.next()), half: type });
      }
    }
    if (b.kind === 'park') for (let i = 0; i < 90; i++) {
      const x = rng.range(b.x0 + 9, b.x1 - 9), z = rng.range(b.z0 + 9, b.z1 - 9); add('tree', rng.chance(0.5) ? 'tree0' : 'tree1', x, z, rng.range(0, 6.28), { scale: rng.range(0.9, 1.45), data: [rng.next(), 0, 0, 0] });
    }
    if (b.kind === 'plaza') for (let i = 0; i < 14; i++) {
      const s = i % 2 ? 1 : -1, x = rng.range(b.x0 + 10, b.x1 - 10), z = s > 0 ? b.z1 - 9 : b.z0 + 9; add(i % 3 ? 'tree' : 'furniture', i % 3 ? 'tree0' : 'planter', x, z, 0, { scale: i % 3 ? 0.8 : 1, data: [rng.next(), 0, 0, 0] });
    }
  }
  // One signal per approach, on the far right corner, facing the oncoming traffic.
  for (const a of L.avenues) for (const s of L.streets) for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const own = dz ? a.w : s.w, cross = dz ? s.w : a.w, rx = -dz, rz = dx; // right = forward x up
    const x = a.x + dx * (cross / 2 + 0.9) + rx * (own / 2 + 0.9), z = s.z + dz * (cross / 2 + 0.9) + rz * (own / 2 + 0.9);
    if (x < L.bounds.x0 || x > L.bounds.x1 || z < L.bounds.z0 || z > L.bounds.z1) continue;
    add('signal', 'signal', x, z, Math.atan2(-dx, -dz), { i: a.i, j: s.j, avenue: !!dz, scale: own < 18 ? 0.88 : 1 });
  }
  return out;
}
