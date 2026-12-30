/**
 * Buildings: extruded outlines merged into map chunks (so three.js can cull
 * them for every camera and shadow cascade), plus instanced trim that only
 * exists near the player.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng, clamp, hash } from '../core/random.js';
import { surfaceMaterial } from '../render/surface.js';
import { LAYER } from '../render/textures.js';
import { FACADE_SURFACE, FACADE_VERTEX_END, FACADE_VERTEX_HEAD } from './facade.glsl.js';
import { GROUND_FLOOR, STYLE, footprint } from './layout.js';
import { PARAPET } from './physics.js';

const CHUNK = 170;
const SHOPS = ['Corner Deli', 'Hudson Books', 'Pho Saigon', 'Dry Cleaners', 'Bagel Works', 'Lotus Tea', 'Pharmacy', 'Hardware', 'Night Owl Diner', 'Records', 'Flower Market', 'Barber', 'Taqueria Sol', 'Camera Repair', 'Laundromat', 'Noodle House', 'Tailor', 'Fresh Grocer', 'Optician', 'Bakery', 'Uptown Shoes', 'Kebab Grill', 'Print & Copy', 'Wine Cellar', 'Pizza by the Slice', 'Gallery 21', 'Bike Shop', 'Stationery', 'Curry Leaf', 'Toy Attic', 'Fish Market', 'Espresso', 'Bank', 'Jewelers', 'Music Hall', 'Candy Counter', 'Gym', 'Ramen Bar', 'Lamp & Shade', 'Pet Supply', 'Dental Care', 'Ice Cream', 'Newsstand', 'Fabric House', 'Juice Bar', 'Locksmith', 'Travel Agent', 'Dumpling Co'];

function signAtlas() {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1024; const g = c.getContext('2d'), w = 512, h = 1024 / 12; g.fillStyle = '#000'; g.fillRect(0, 0, 2048, 1024); g.fillStyle = '#fff'; g.textBaseline = 'middle';
  SHOPS.forEach((name, i) => { g.font = i % 3 === 0 ? '700 50px "Overpass Variable", sans-serif' : i % 3 === 1 ? '800 66px "Big Shoulders Variable", sans-serif' : 'italic 600 54px Georgia, serif'; g.fillText(name, (i % 4) * w + 10, 1024 - (Math.floor(i / 4) + 0.5) * h + 3, w - 20); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8; return t;
}

class Walls {
  constructor() { this.p = []; this.n = []; this.uv = []; this.info = []; this.kind = []; this.tint = []; this.span = []; this.ix = []; }
  vertex(p, n, uv, info, kind, tint, span) {
    this.p.push(...p); this.n.push(...n); this.uv.push(...uv); this.info.push(...info); this.kind.push(...kind); this.tint.push(...tint); this.span.push(span);
  }
  geometry() {
    const g = new THREE.BufferGeometry(), f = (a, n) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('uv', f(this.uv, 2));
    g.setAttribute('aInfo', f(this.info, 4)); g.setAttribute('aSpan', f(this.span, 1));
    g.setAttribute('aKind', new THREE.BufferAttribute(Uint8Array.from(this.kind), 4));
    g.setAttribute('aTint', new THREE.BufferAttribute(Uint8Array.from(this.tint), 3, true));
    g.setIndex(this.ix); g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

/** Instances of a unit box (origin at the centre of its base). */
class Boxes {
  constructor() { this.m = []; this.c = []; this.s = []; }
  /** @param mat [texture layer, metalness, roughness offset, glow] */
  add(x, y, z, w, h, d, yaw, color, mat, pitch = 0) {
    _q.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ'));
    _m.compose(_p.set(x, y, z), _q, _s.set(w, h, d));
    this.m.push(..._m.elements); _c.set(color); this.c.push(_c.r, _c.g, _c.b); this.s.push(...mat);
  }
  mesh(material) {
    const n = this.m.length / 16; if (!n) return null;
    const g = UNIT.clone(); g.setAttribute('aMat', new THREE.InstancedBufferAttribute(new Float32Array(this.s), 4));
    const im = new THREE.InstancedMesh(g, material, 0);
    im.count = n;
    im.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(this.m), 16);
    im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.c), 3);
    im.receiveShadow = true; im.computeBoundingSphere();
    return im;
  }
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UNIT = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

const TRIM_SURFACE = /* glsl */`
flat varying vec4 vMat; varying vec3 vTintC;
void surface(inout Surface S) {
  vec3 N = S.normal, A = abs(N); S.albedo = vTintC;
  vec3 T = A.y > 0.7 ? vec3(1, 0, 0) : normalize(vec3(N.z, 0, -N.x)), B = cross(N, T);
  vec2 uv = A.y > 0.7 ? vec2(vWPos.x, -vWPos.z) : vec2(dot(vWPos, T), vWPos.y);
  readLayer(S, vMat.x, uv / 2.4, T, B, N, 1.0 - smoothstep(20.0, 80.0, distance(vWPos, cameraPosition)));
  S.metal = vMat.y; S.rough = clamp(S.rough + vMat.z, 0.05, 1.0); S.emissive = vTintC * vMat.w;
  if (vMat.w < 0.0) { S.emissive = vec3(1.0, 0.06, 0.03) * 6.0 * smoothstep(0.55, 0.7, sin(uTime * 2.2)); }
  S.ao *= mix(0.55, 1.0, smoothstep(0.0, 60.0, vWPos.y));
}`;

export function createBuildings(layout) {
  const group = new THREE.Group(); group.name = 'buildings';
  const facade = surfaceMaterial({
    name: 'facade', uniforms: { uSigns: { value: signAtlas() } }, vertexHead: FACADE_VERTEX_HEAD, vertexEnd: FACADE_VERTEX_END,
    surface: `#define GROUND_FLOOR ${GROUND_FLOOR}\n${FACADE_SURFACE}`,
  });
  const trim = surfaceMaterial({
    name: 'trim', surface: TRIM_SURFACE,
    vertexHead: 'attribute vec4 aMat; flat varying vec4 vMat; varying vec3 vTintC;', vertexEnd: 'vMat = aMat; vTintC = instanceColor;',
  });

  const chunks = new Map();
  const chunkOf = (b) => {
    const k = `${Math.floor(b.x / CHUNK)},${Math.floor(b.z / CHUNK)}`;
    if (!chunks.has(k)) chunks.set(k, { walls: new Walls(), roof: new Boxes(), trim: new Boxes() });
    return chunks.get(k);
  };

  for (const b of layout.buildings) {
    const c = chunkOf(b), near = layout.buildings.filter((o) => o !== b && Math.abs(o.x - b.x) < 95 && Math.abs(o.z - b.z) < 95);
    raise(b, c, near);
  }
  for (const r of layout.roofs) roofItem(r, chunkOf(layout.buildings[r.building]).roof);

  const list = [];
  for (const { walls, roof, trim: t } of chunks.values()) {
    const geometry = walls.geometry(), mass = new THREE.Mesh(geometry, facade);
    mass.castShadow = mass.receiveShadow = true; mass.matrixAutoUpdate = false; mass.name = 'facade';
    group.add(mass);
    const roofMesh = roof.mesh(trim), trimMesh = t.mesh(trim);
    if (roofMesh) { roofMesh.castShadow = true; group.add(roofMesh); }
    if (trimMesh) { trimMesh.name = 'trim'; group.add(trimMesh); }
    list.push({ box: geometry.boundingBox, mass, roof: roofMesh, trim: trimMesh });
  }
  const tanks = waterTanks(layout.roofs.filter((r) => r.type === 'tank'));
  group.add(tanks);

  return {
    group, chunks: list, facade,
    /** LOD: trim near the camera only, roof plant out to the middle distance. */
    update(camera, reach) {
      for (const c of list) {
        const d = c.box.distanceToPoint(camera);
        if (c.trim) c.trim.visible = d < reach;
        if (c.roof) { c.roof.visible = d < reach * 2.6; c.roof.castShadow = d < 160; }
      }
    },
  };
}

function raise(b, c, near) {
  const rng = new Rng(Math.floor(b.seed * 7e8) + 11), W = c.walls;
  const tint = [b.wall >> 16, (b.wall >> 8) & 255, b.wall & 255];
  const glass = b.glass, lit = Math.floor(rng.range(0, 60));
  b.tiers.forEach((t, k) => {
    const low = footprint(t), high = footprint(t, true), n = low.length, h = t.y1 - t.y0;
    const street = t.y0 === 0, base = street ? GROUND_FLOOR : 0;
    const floors = Math.max(1, Math.round((h - base) / b.floor)), fh = (h - base) / floors;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, [ax, az] = low[i], [bx, bz] = low[j], [cx, cz] = high[j], [dx, dz] = high[i];
      const len = Math.hypot(bx - ax, bz - az); if (len < 0.05) continue;
      const ux = (bx - ax) / len, uz = (bz - az) / len; // along the wall
      let nx = -uz, nz = ux;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if ((mx - t.cx) * nx + (mz - t.cz) * nz < 0) { nx = -nx; nz = -nz; }
      const lean = ((ax - dx) * nx + (az - dz) * nz) / h, nl = Math.hypot(1, lean);
      const bays = Math.max(1, Math.round(len / b.bay)), bay = len / bays;
      const seed = (b.seed * 0.7 + hash(b.id, k, i) * 0.3);
      // Sides that look at a neighbour a few metres away are plain party walls.
      const facing = near.find((o) => { const q = o.tiers[0], px = mx + nx * 2.2, pz = mz + nz * 2.2; return Math.abs(px - q.cx) < q.hx && Math.abs(pz - q.cz) < q.hz; });
      const blank = facing && b.style !== STYLE.CURTAIN && t.shape === 'box' ? 1 : 0;
      const at = W.p.length / 3, N = [nx / nl, lean / nl, nz / nl], info = [bay, fh, street ? 1 : 0, seed], kind = [b.style, glass, lit, blank];
      W.vertex([ax, t.y0, az], N, [0, 0], info, kind, tint, len); W.vertex([bx, t.y0, bz], N, [len, 0], info, kind, tint, len);
      W.vertex([cx, t.y1, cz], N, [len, h], info, kind, tint, len); W.vertex([dx, t.y1, dz], N, [0, h], info, kind, tint, len);
      W.ix.push(at, at + 1, at + 2, at, at + 2, at + 3);
      if (t.taper === 1) dress(b, t, k, c.trim, rng, { ax, az, ux, uz, nx, nz, len, bay, bays, fh, floors, base, h, street, facing, edge: i });
    }
    // Roof
    const at = W.p.length / 3, info = [3, 3, 0, b.seed], kind = [STYLE.ROOF, 0, 0, 0];
    for (const [x, z] of high) W.vertex([x, t.y1, z], [0, 1, 0], [x, z], info, kind, tint, 1);
    for (let i = 1; i < n - 1; i++) W.ix.push(at, at + i, at + i + 1);

    const above = b.tiers[k + 1];
    if (t.shape === 'box' && t.taper === 1 && !(above && above.hx > t.hx - 0.5)) {
      const cap = b.style === STYLE.CURTAIN || b.style === STYLE.PANEL ? 0x6d7276 : b.wall, mat = [LAYER.GRANITE, 0, 0.45, 0], w = PARAPET.t;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, len = Math.hypot(low[j][0] - low[i][0], low[j][1] - low[i][1]), yaw = Math.atan2(-(low[j][1] - low[i][1]), low[j][0] - low[i][0]);
        let ox = t.cx - (low[i][0] + low[j][0]) / 2, oz = t.cz - (low[i][1] + low[j][1]) / 2; const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;
        const px = Math.sin(yaw), pz = Math.cos(yaw), s = px * ox + pz * oz > 0 ? 1 : -1;
        c.roof.add((low[i][0] + low[j][0]) / 2 + px * s * w * 0.42, t.y1, (low[i][1] + low[j][1]) / 2 + pz * s * w * 0.42, len + 0.06, PARAPET.h, w + 0.08, yaw, cap, mat);
      }
    }
  });
}

/** Three-dimensional trim for one side of one tier. */
function dress(b, t, k, out, rng, e) {
  const yaw = Math.atan2(-e.uz, e.ux);
  const put = (along, y, proud, w, h, d, color, mat, pitch = 0) =>
    out.add(e.ax + e.ux * along + e.nx * (proud + d / 2 - 0.02), t.y0 + y, e.az + e.uz * along + e.nz * (proud + d / 2 - 0.02), w, h, d, yaw, color, mat, pitch);
  const mid = e.len / 2, stone = [LAYER.LIMESTONE, 0, 0, 0], metal = [LAYER.METAL, 0.8, 0, 0];
  const round = t.shape === 'round';

  if (e.street && !e.facing) {
    // Belt course over the shops, then awnings and canopies.
    put(mid, GROUND_FLOOR - 0.36, 0, e.len, 0.36, 0.3, b.style === STYLE.PUNCHED ? 0xb5a890 : 0x55595c, [LAYER.GRANITE, 0, 0.2, 0]);
    const shops = Math.max(1, Math.floor(e.len / 5.4 + 0.5)), sw = e.len / shops;
    for (let i = 0; i < shops; i++) {
      const r = rng.next(); if (r > 0.34) continue;
      const color = rng.pick([0x7c1f1f, 0x1e4a34, 0x20304e, 0xb98a2f, 0x2b2b2b, 0xd8d2c4]);
      put((i + 0.5) * sw, 3.05, 0.02, sw - 0.9, 0.05, 1.5, color, [LAYER.TWILL, 0, 0, 0], 0.42);
    }
  }
  const crown = t.y1 - t.y0;
  if (b.style === STYLE.PUNCHED) {
    if (e.facing) return;
    put(mid, crown - 0.55, 0, e.len + 0.9, 0.55, 0.55, 0xb8ab94, stone); put(mid, crown - 0.95, 0, e.len + 0.4, 0.4, 0.26, 0xa99c86, stone);
    if (e.floors > 5) put(mid, e.base + e.fh * 2 - 0.15, 0, e.len, 0.24, 0.16, 0xb8ab94, stone);
    if (e.floors > 9) put(mid, e.base + e.fh * (e.floors - 2) - 0.15, 0, e.len, 0.3, 0.22, 0xb8ab94, stone);
    // Dentils under the cornice, close-up detail only.
    for (let x = 0.4; x < e.len; x += 0.9) put(x, crown - 0.72, 0.24, 0.3, 0.2, 0.18, 0xa99c86, stone);
  } else if (b.style === STYLE.PIERS) {
    for (let i = 0; i <= e.bays; i++) put(i * e.bay, e.base, 0, e.bay * 0.3, crown - e.base + (i % 2 ? 0.4 : 1.1), 0.42, b.wall, stone);
    put(mid, crown - 1.1, 0, e.len + 0.5, 1.1, 0.34, b.wall, stone);
  } else if (b.style === STYLE.PANEL) {
    if (!round) for (let i = 0; i <= e.bays; i++) put(i * e.bay, e.base, 0, 0.1, crown - e.base, 0.42, 0xa4abb0, metal);
    put(mid, crown - 0.9, 0, e.len + 0.2, 0.9, 0.2, b.wall, metal);
  } else if (b.style === STYLE.RIBBON) {
    for (let f = 0; f <= e.floors; f++) put(mid, e.base + f * e.fh - 0.12, 0, e.len + (round ? 0.05 : 0.5), 0.3, 0.26, b.wall, [LAYER.CONCRETE, 0, 0, 0]);
  } else if (b.style === STYLE.CURTAIN) {
    const deep = hash(b.id, 5) < 0.4;
    if (deep) for (let f = 4; f < e.floors; f += 4) put(mid, e.base + f * e.fh, 0, e.len + 0.1, 0.12, 0.4, 0x9aa1a6, metal);
    else if (!round) for (let i = 0; i <= e.bays; i += 2) put(i * e.bay, e.base, 0, 0.06, crown - e.base, 0.16, 0x9aa1a6, metal);
    put(mid, crown - 0.5, 0, e.len + 0.1, 0.55, 0.14, 0x80878c, metal);
  } else if (b.style === STYLE.RESIDENTIAL) {
    if (e.facing || round || e.len < 6) return;
    const line = hash(b.id, 9);
    for (let i = 0; i < e.bays; i++) {
      if (hash(b.id, i % 4, e.edge) > 0.3 + line * 0.5) continue;
      for (let f = 1; f < e.floors; f++) {
        const x = (i + 0.5) * e.bay, y = e.base + f * e.fh, w = e.bay * 0.86;
        put(x, y - 0.16, 0, w, 0.16, 0.62, 0xc9c4ba, [LAYER.CONCRETE, 0, 0, 0]);
        put(x, y, 0.56, w, 1.0, 0.04, 0x2c3a40, [LAYER.METAL, 0.9, -0.25, 0]);
        put(x, y + 1.0, 0.54, w + 0.04, 0.05, 0.08, 0x8f9599, metal);
      }
    }
    put(mid, crown - 0.4, 0, e.len + 0.3, 0.4, 0.3, 0xc9c4ba, [LAYER.CONCRETE, 0, 0, 0]);
  }
}

function roofItem(r, out) {
  const m = [LAYER.METAL, 0.6, 0.15, 0];
  if (r.type === 'plant') {
    out.add(r.x, r.y, r.z, r.hx * 2, r.h, r.hz * 2, 0, 0x8b8d8c, [LAYER.CONCRETE, 0, 0, 0]);
    out.add(r.x, r.y + r.h, r.z, r.hx * 2 + 0.3, 0.18, r.hz * 2 + 0.3, 0, 0x6c7072, m);
    for (let i = 0; i < 6; i++) out.add(r.x, r.y + 0.5 + i * 0.36, r.z + r.hz + 0.04, r.hx * 1.2, 0.09, 0.12, 0, 0x4a4e50, m, 0.5);
  } else if (r.type === 'hvac') {
    out.add(r.x, r.y + 0.25, r.z, r.hx * 2, r.h - 0.25, r.hz * 2, 0, 0xa9adae, m);
    out.add(r.x, r.y, r.z, r.hx * 1.8, 0.25, r.hz * 1.7, 0, 0x33373a, m);
    out.add(r.x, r.y + r.h, r.z, r.hx * 1.2, 0.12, r.hx * 1.2, 0.6, 0x2b2e30, m);
  } else if (r.type === 'vent') {
    out.add(r.x, r.y, r.z, r.hx * 0.9, r.h, r.hz * 0.9, 0.3, 0x9da2a4, m); out.add(r.x, r.y + r.h, r.z, r.hx * 1.2, 0.14, r.hz * 1.2, 0.3, 0x7f8587, m);
  } else if (r.type === 'mast') {
    const steps = 4; for (let i = 0; i < steps; i++) { const w = r.hx * 2 * (1.5 - i * 0.32); out.add(r.x, r.y + (r.h * i) / steps, r.z, w, r.h / steps + 0.1, w, 0.785 * (i % 2), 0x9ba1a4, m); }
    out.add(r.x, r.y + r.h, r.z, 0.5, 0.5, 0.5, 0, 0x551010, [LAYER.METAL, 0, 0, -1]);
  }
}

function waterTanks(items) {
  const parts = [];
  const put = (g, color, layer, metal) => {
    const n = g.attributes.position.count;
    const c = new THREE.Color(color), col = new Float32Array(n * 3), mat = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); mat.set([layer, metal, 0, 0], i * 4); }
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 3)); g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4)); parts.push(g);
  };
  put(new THREE.CylinderGeometry(1.65, 1.7, 3.3, 20).translate(0, 3.65, 0), 0x6b4a33, LAYER.BARK, 0);
  put(new THREE.CylinderGeometry(0.05, 1.85, 1.0, 20).translate(0, 5.8, 0), 0x4c4a47, LAYER.METAL, 0.5);
  for (const y of [2.5, 3.6, 4.7]) put(new THREE.CylinderGeometry(1.73, 1.73, 0.07, 20, 1, true).translate(0, y, 0), 0x2b2d2e, LAYER.METAL, 0.8);
  for (const x of [-1.1, 1.1]) for (const z of [-1.1, 1.1]) put(new THREE.BoxGeometry(0.16, 2.0, 0.16).translate(x, 1.0, z), 0x2f3233, LAYER.METAL, 0.7);
  for (const y of [0.9, 1.9]) { put(new THREE.BoxGeometry(2.4, 0.12, 0.12).translate(0, y, 1.1), 0x2f3233, LAYER.METAL, 0.7); put(new THREE.BoxGeometry(0.12, 0.12, 2.4).translate(1.1, y, 0), 0x2f3233, LAYER.METAL, 0.7); }
  const g = mergeGeometries(parts), m = surfaceMaterial({
    name: 'tank', surface: TRIM_SURFACE, vertexHead: 'attribute vec4 aMat; attribute vec3 aCol; flat varying vec4 vMat; varying vec3 vTintC;', vertexEnd: 'vMat = aMat; vTintC = aCol;',
  });
  const im = new THREE.InstancedMesh(g, m, items.length);
  items.forEach((r, i) => im.setMatrixAt(i, _m.compose(_p.set(r.x, r.y, r.z), _q.setFromEuler(_e.set(0, clamp(r.x % 1, -1, 1), 0)), _s.set(1, 1, 1))));
  im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); im.name = 'tanks';
  return im;
}
