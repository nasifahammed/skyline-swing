/** Minimal binary glTF writer: static and skinned meshes with quantised attributes. */
import { writeFileSync } from 'node:fs';

export const linear = (hex) => [hex >> 16, (hex >> 8) & 255, hex & 255].map((c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

/** Growing mesh with per-vertex colour and surface data. */
export class Geo {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.surf = []; this.uv = []; this.joints = []; this.weights = []; this.idx = []; }
  get count() { return this.pos.length / 3; }
  vertex(p, n, c, s, uv = [0, 0], skin) {
    this.pos.push(...p); this.nor.push(...n); this.col.push(...c, 1); this.surf.push(...s); this.uv.push(...uv);
    if (skin) { this.joints.push(...skin.j); this.weights.push(...skin.w); }
  }
  addMesh(m, paint) {
    const at = this.count;
    m.pos.forEach((p, i) => { const q = paint(p, m.nor[i]); this.vertex(p, m.nor[i], q.c, q.s, q.uv, q.skin); });
    for (const i of m.idx) this.idx.push(at + i);
    return this;
  }
  /** Append a three.js BufferGeometry. */
  addThree(g, c, s) {
    const at = this.count, p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) this.vertex([p.getX(i), p.getY(i), p.getZ(i)], [n.getX(i), n.getY(i), n.getZ(i)], c, s, uv ? [uv.getX(i), uv.getY(i)] : undefined);
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(at + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(at + i);
    return this;
  }
}

export function writeGLB(path, meshes, skeleton) {
  const chunks = []; let size = 0;
  const json = { asset: { version: '2.0', generator: 'skyline-swing build-models' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [{ name: 'surface', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }], accessors: [], bufferViews: [], buffers: [] };
  const view = (arr, target) => {
    const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength), pad = (4 - (buf.length % 4)) % 4;
    json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: buf.length, ...(target && { target }) });
    chunks.push(buf, Buffer.alloc(pad)); size += buf.length + pad;
    return json.bufferViews.length - 1;
  };
  const accessor = (arr, type, componentType, count, extra = {}, target = 34962, stride) => {
    const v = view(arr, target); if (stride) json.bufferViews[v].byteStride = stride;
    json.accessors.push({ bufferView: v, componentType, count, type, ...extra }); return json.accessors.length - 1;
  };
  const u8n = (a) => Uint8Array.from(a, (x) => Math.round(Math.min(1, Math.max(0, x)) * 255));
  for (const { name, geo } of meshes) {
    const n = geo.count, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < n * 3; i++) { lo[i % 3] = Math.min(lo[i % 3], geo.pos[i]); hi[i % 3] = Math.max(hi[i % 3], geo.pos[i]); }
    const nq = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) nq[i * 4 + k] = Math.round(geo.nor[i * 3 + k] * 127);
    const attributes = {
      POSITION: accessor(new Float32Array(geo.pos), 'VEC3', 5126, n, { min: lo.map(Math.fround), max: hi.map(Math.fround) }),
      NORMAL: accessor(nq, 'VEC3', 5120, n, { normalized: true }, 34962, 4),
      COLOR_0: accessor(Uint16Array.from(geo.col, (x) => Math.round(Math.min(1, x) * 65535)), 'VEC4', 5123, n, { normalized: true }),
      _SURFACE: accessor(u8n(geo.surf), 'VEC4', 5121, n, { normalized: true }),
    };
    if (geo.uv.some((x) => x)) attributes.TEXCOORD_0 = accessor(new Float32Array(geo.uv), 'VEC2', 5126, n);
    if (skeleton) {
      attributes.JOINTS_0 = accessor(Uint8Array.from(geo.joints), 'VEC4', 5121, n);
      attributes.WEIGHTS_0 = accessor(u8n(geo.weights), 'VEC4', 5121, n, { normalized: true });
    }
    const wide = n > 65535;
    const indices = accessor(wide ? new Uint32Array(geo.idx) : new Uint16Array(geo.idx), 'SCALAR', wide ? 5125 : 5123, geo.idx.length, {}, 34963);
    json.meshes.push({ name, primitives: [{ attributes, indices, material: 0 }] });
    json.nodes.push({ name, mesh: json.meshes.length - 1, ...(skeleton && { skin: 0 }) });
    json.scenes[0].nodes.push(json.nodes.length - 1);
  }
  if (skeleton) {
    const base = json.nodes.length, ibm = new Float32Array(skeleton.length * 16);
    skeleton.forEach((b, i) => {
      const parent = skeleton.findIndex((q) => q.name === b.parent), o = parent < 0 ? [0, 0, 0] : skeleton[parent].at;
      json.nodes.push({ name: b.name, translation: b.at.map((x, k) => x - o[k]) });
      if (parent < 0) json.scenes[0].nodes.push(base + i);
      else (json.nodes[base + parent].children ??= []).push(base + i);
      ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.at[0], -b.at[1], -b.at[2], 1], i * 16);
    });
    json.skins = [{ joints: skeleton.map((_, i) => base + i), inverseBindMatrices: accessor(ibm, 'MAT4', 5126, skeleton.length, {}, undefined) }];
  }
  json.extensionsUsed = json.extensionsRequired = ['KHR_mesh_quantization'];
  json.buffers.push({ byteLength: size });
  const pad4 = (b, ch) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, ch)]);
  const j = pad4(Buffer.from(JSON.stringify(json)), 0x20), bin = Buffer.concat(chunks);
  const head = Buffer.alloc(12); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  const h = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  writeFileSync(path, Buffer.concat([head, h(j.length, 0x4e4f534a), j, h(bin.length, 0x004e4942), bin]));
  return 28 + j.length + bin.length;
}
