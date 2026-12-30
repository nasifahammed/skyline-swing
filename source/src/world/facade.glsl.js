/** Facade shader: window grids, recesses, interior mapping, storefronts and roofs. */
export const FACADE_VERTEX_HEAD = /* glsl */`
attribute vec4 aInfo;  // bay width, floor height, stands on street, side seed
attribute vec4 aKind;  // style, glass, lit bias, blank wall
attribute vec3 aTint;
attribute float aSpan; // width of this side
flat varying vec4 vInfo; flat varying vec4 vKind; flat varying vec3 vTint; flat varying float vSpan; varying vec2 vPos;`;

export const FACADE_VERTEX_END = /* glsl */`
vInfo = aInfo; vKind = aKind; vTint = pow(aTint, vec3(2.2)); vSpan = aSpan; vPos = uv;`;

export const FACADE_SURFACE = /* glsl */`
flat varying vec4 vInfo; flat varying vec4 vKind; flat varying vec3 vTint; flat varying float vSpan; varying vec2 vPos;

float box1(float x, float a, float b, float px) { return clamp((x - a) / px + 0.5, 0.0, 1.0) * clamp((b - x) / px + 0.5, 0.0, 1.0); }

vec3 wallPaint(float h) {
  return h < 0.3 ? vec3(0.82, 0.79, 0.73) : h < 0.5 ? vec3(0.62, 0.66, 0.68) : h < 0.65 ? vec3(0.72, 0.6, 0.47) : h < 0.8 ? vec3(0.42, 0.5, 0.55) : vec3(0.85, 0.85, 0.83);
}

/** Shop shelving: boards, uprights and a mixed row of goods on each shelf. */
vec3 goods(vec2 u, float k, vec3 wall, float soft) {
  const float SH = 0.44; if (u.y > SH * 5.2) return wall;
  float row = floor(u.y / SH), y = fract(u.y / SH) * SH, bay = floor(u.x / 1.3), w = mix(0.08, 0.21, hash2(vec2(row + bay * 5.0, k * 31.0))), x = u.x / w, fx = fract(x);
  vec3 h = hash32(vec2(floor(x) + row * 57.0, k * 91.0)), line3 = hash32(vec2(bay * 3.0 + floor(floor(x) / 4.0), row + k * 17.0));
  float tall = SH * mix(0.42, 0.76, h.x * 0.4 + line3.x * 0.6) * step(0.1, h.y), v = (y - 0.028) / max(tall, 0.01);
  vec3 tint = mix(vec3(0.44, 0.39, 0.33), line3, 0.24) * (0.3 + 0.6 * h.z), dark = vec3(0.075, 0.062, 0.05) * (1.2 - y / SH);
  float item = step(v, 1.0) * step(0.05, fx) * step(fx, 0.95);
  vec3 c = mix(tint, vec3(0.58, 0.55, 0.48), 0.6 * step(0.28, v) * step(v, 0.62) * step(0.35, line3.z)) * (0.5 + 0.5 * sin(fx * 3.1416)) * (0.72 + 0.28 * v);
  c = mix(dark, c, item); c = mix(c, vec3(0.13, 0.112, 0.092) * (0.7 + 0.6 * line3.y), soft);
  c = mix(c, vec3(0.4, 0.33, 0.25), step(y, 0.028)); return mix(c, vec3(0.2, 0.17, 0.14), step(fract(u.x / 1.3) * 1.3, 0.035));
}

/**
 * Interior mapping: intersect the view ray with a virtual room behind the glass.
 * ro is the entry point on the window plane, rd points into the building (z > 0).
 */
vec3 room(vec3 ro, vec3 rd, vec3 dim, vec3 h, float lit, float shop) {
  rd = mix(rd, sign(rd + 1e-9) * 1e-4, step(abs(rd), vec3(1e-4)));
  vec3 t3 = (step(0.0, rd) * dim - ro) / rd;
  float t = min(t3.x, min(t3.y, t3.z)); vec3 p = ro + rd * t, c, paint = wallPaint(h.x);
  vec3 lamp = mix(vec3(1.0, 0.76, 0.5), vec3(0.9, 0.96, 1.0), step(mix(0.45, 0.72, uNight), h.z)) * (0.75 + 0.5 * h.y);
  float glow = 0.0, soft = smoothstep(12.0, 38.0, distance(vWPos, cameraPosition));
  if (t == t3.z) { // back wall: a door, a picture, shelving
    vec2 u = p.xy; c = paint * 0.9;
    float door = box1(u.x, dim.x * h.y * 0.8, dim.x * h.y * 0.8 + 0.95, 0.04) * step(u.y, 2.1); c = mix(c, vec3(0.2, 0.15, 0.11), door);
    vec2 q = abs(u - vec2(dim.x * fract(h.y * 7.3 + 0.4), 1.65)) - vec2(0.55, 0.38); c = mix(c, hash32(h.xy * 91.0) * 0.7, step(max(q.x, q.y), 0.0) * step(0.4, h.z));
    if (shop > 0.5) c = goods(u, h.x, c, soft);
  } else if (t == t3.y) {
    if (rd.y > 0.0) { vec2 g = abs(fract(p.xz / vec2(2.0, 2.3)) - 0.5); c = vec3(0.7); glow = step(g.x, 0.3) * step(g.y, 0.1) * 5.0; }
    else c = mix(vec3(0.23, 0.25, 0.29), vec3(0.4, 0.27, 0.17), step(0.55, h.y)) * (0.85 + 0.15 * step(0.5, fract(p.x * 1.5)));
  } else { c = paint * 0.72; if (shop > 0.5 && p.z > 1.1) c = goods(p.zy, h.y, c, soft); }
  float fade = exp(-p.z * 0.25);
  vec3 light = lamp * lit * (1.1 - 0.45 * p.z / dim.z) + vec3(0.62, 0.72, 0.85) * (0.30 * (1.0 - uNight) + 0.02) * fade;
  c = c * light + lamp * glow * lit;
  // Two layers of furniture silhouettes give the room depth without any geometry.
  for (int i = 0; i < 2; i++) {
    float z = 1.0 + float(i) * 1.7, tt = (z - ro.z) / rd.z;
    if (tt > t || z > dim.z) continue;
    vec3 q = ro + rd * tt; float cw = shop > 0.5 ? 1.15 : 1.6, cell = floor(q.x / cw), k = hash2(vec2(cell + float(i) * 9.0, h.x * 77.0)), x = fract(q.x / cw) * 1.6;
    float top = shop > 0.5 ? 0.5 + 0.45 * fract(k * 7.7) : 0.74, m = step(q.y, top) * step(0.12, x) * step(x, 1.45) * step(0.3, k);
    float mon = shop > 0.5 ? 0.0 : step(abs(x - 0.75), 0.27) * step(abs(q.y - 1.02), 0.17) * step(0.5, k);
    vec2 b = vec2((x - 0.75) * cw / 1.6, q.y); float man = max(step(length((b - vec2(0.0, 1.62)) / vec2(0.09, 0.12)), 1.0), step(abs(b.x), (0.23 - 0.1 * smoothstep(1.32, 1.5, b.y)) * (0.72 + 0.28 * smoothstep(0.7, 1.35, b.y))) * step(b.y, 1.48)) * step(0.8, fract(k * 13.7));
    vec3 fc = (shop > 0.5 ? mix(vec3(0.3, 0.24, 0.18), vec3(0.42, 0.4, 0.37), step(0.6, k)) * (0.55 + 0.45 * step(top - 0.05, q.y)) : mix(vec3(0.3, 0.22, 0.15), vec3(0.55), step(0.6, k))) * light * 0.8;
    c = mix(c, fc, m); c = mix(c, vec3(0.25, 0.42, 0.62) * (0.15 + lit), mon); c = mix(c, mix(vec3(0.16), hash32(vec2(k, cell)), 0.12) * 0.5 * (0.65 + 0.35 * cos(b.x * 7.0)) * light, man);
  }
  return c;
}

uniform sampler2D uSigns;
vec3 shopColour(float k) { return k < 0.2 ? vec3(0.32, 0.03, 0.03) : k < 0.38 ? vec3(0.02, 0.09, 0.22) : k < 0.54 ? vec3(0.02, 0.13, 0.08) : k < 0.68 ? vec3(0.5, 0.26, 0.03) : k < 0.84 ? vec3(0.5, 0.47, 0.4) : vec3(0.1, 0.09, 0.08); }
vec3 glassF0(float g) {
  return g < 0.5 ? vec3(0.23, 0.29, 0.33) : g < 1.5 ? vec3(0.16, 0.25, 0.27) : g < 2.5 ? vec3(0.36, 0.38, 0.40)
    : g < 3.5 ? vec3(0.32, 0.25, 0.17) : g < 4.5 ? vec3(0.15, 0.205, 0.26) : vec3(0.27, 0.32, 0.31);
}

void roofSurface(inout Surface S) {
  S.albedo = mix(vec3(0.42, 0.42, 0.41), vec3(0.62, 0.6, 0.56), hash1(vInfo.w * 91.0)) * (hash1(vInfo.w * 37.0) < 0.3 ? 0.4 : 0.8);
  float d = distance(vWPos, cameraPosition);
  readLayer(S, 6.0, vWPos.xz / 2.5, vec3(1, 0, 0), vec3(0, 0, -1), S.normal, 1.0 - smoothstep(40.0, 160.0, d));
  S.albedo *= 0.72 + 0.4 * fbm(vWPos.xz * 0.13); S.ao *= 0.95;
}

void surface(inout Surface S) {
  float style = vKind.x;
  if (style > 5.5) { roofSurface(S); return; }

  vec3 V = normalize(vWPos - cameraPosition), N = S.normal;
  vec3 T = normalize(vec3(N.z, 0.0, -N.x)), B = cross(N, T);
  vec3 rd = vec3(dot(V, T), dot(V, B), max(-dot(V, N), 0.02));
  vec3 sl = vec3(dot(uSun, T), dot(uSun, B), dot(uSun, N));
  float seed = vInfo.w, dist = distance(vWPos, cameraPosition);
  vec2 p = vPos, pw = max(fwidth(p), vec2(1e-3));

  // Style: opening a..b inside each cell, recess depth, wall layer and scale.
  vec2 size = vInfo.xy; float base = vInfo.z > 0.5 ? GROUND_FLOOR : 0.0;
  bool street = p.y < base;
  vec2 a, b, mull = vec2(1.0); float dep = 0.1, wall = 0.0, wscale = 3.0, bump = 1.0, spandrel = 0.0, frameW = 0.035;
  vec3 frameC = vec3(0.09);
  if (style < 0.5) { a = vec2(0.035, 0.75); b = vec2(size.x - 0.035, size.y - 0.04); dep = 0.05; spandrel = 1.0; wall = 3.0; mull = vec2(1.0, 1.0); frameC = vTint * 0.6; }
  else if (style < 1.5) { a = vec2(size.x * 0.24, 0.85); b = vec2(size.x * 0.76, size.y - 0.5); dep = 0.24; wall = vTint.r > vTint.b * 2.0 ? 1.0 : 2.0; wscale = wall < 1.5 ? 1.9 : 3.0; mull = vec2(2.0, 2.0); frameC = hash1(seed * 17.0) < 0.5 ? vec3(0.62) : vec3(0.05, 0.06, 0.06); }
  else if (style < 2.5) { a = vec2(0.0, 1.05); b = vec2(size.x, size.y - 0.35); dep = 0.3; wall = 0.0; mull = vec2(2.0, 1.0); }
  else if (style < 3.5) { a = vec2(size.x * 0.2, 0.7); b = vec2(size.x * 0.8, size.y); dep = 0.42; wall = 2.0; mull = vec2(2.0, 2.0); frameC = vec3(0.1, 0.09, 0.075); }
  else if (style < 4.5) { a = vec2(0.14, 0.8); b = vec2(size.x - 0.14, size.y - 0.14); dep = 0.14; wall = 3.0; mull = vec2(2.0, 1.0); }
  else { a = vec2(size.x * 0.11, 0.12); b = vec2(size.x * 0.89, size.y - 0.38); dep = 0.2; wall = 8.0; mull = vec2(3.0, 1.0); frameC = vec3(0.12); }

  float shop = 0.0;
  if (street) {
    float n = max(1.0, floor(vSpan / 5.4 + 0.5)); size = vec2(vSpan / n, GROUND_FLOOR);
    a = vec2(0.38, 0.45); b = vec2(size.x - 0.38, 3.75); dep = 0.35; mull = vec2(3.0, 1.0); shop = 1.0; wall = 9.0; wscale = 2.4; spandrel = 0.0; frameC = vec3(0.06);
  } else p.y -= base;

  vec2 id = floor(p / size), f = p - id * size;
  float coarse = max(pw.x / size.x, pw.y / size.y), detail = 1.0 - smoothstep(0.12, 0.5, coarse);
  bool blank = vKind.w > 0.5 && (hash2(vec2(id.x, seed * 97.0)) < 0.8 || street);
  if (blank && !street && style != 0.0) { wall = 1.0; wscale = 1.9; }

  // Wall
  Surface W = S; W.albedo = street ? mix(vec3(0.23, 0.22, 0.21), vTint, 0.35) : blank ? mix(vTint, vec3(0.42, 0.3, 0.25), 0.6) : vTint;
  readLayer(W, wall, vPos / wscale, T, B, N, bump * (1.0 - smoothstep(30.0, 140.0, dist)));
  W.metal = wall == 3.0 ? 0.75 : 0.0;
  // Weather: rain streaks, soot near the street, variation between floors.
  float streak = vnoise(vec2(vPos.x * 1.7 + seed * 40.0, vPos.y * 0.07)), big = fbm(vPos * 0.045 + seed * 20.0);
  W.albedo *= mix(1.0, 0.66 + 0.5 * streak, 0.55) * (0.78 + 0.42 * big) * mix(0.72, 1.0, smoothstep(0.0, 9.0, vWPos.y));

  vec2 apx = pw * 0.9;
  float open = box1(f.x, a.x, b.x, apx.x) * box1(f.y, a.y, b.y, apx.y);
  if (a.x <= 0.0) open = box1(f.y, a.y, b.y, apx.y);
  open = mix((b.x - a.x) * (b.y - a.y) / (size.x * size.y), open, 1.0 - smoothstep(0.35, 0.9, coarse));
  if (blank) open = 0.0;

  if (style > 0.5 && style < 1.5 && !street && !blank) { // stone sill and lintel on brick
    float trim = max(box1(f.y, a.y - 0.2, a.y, apx.y) , box1(f.y, b.y, b.y + 0.26, apx.y)) * box1(f.x, a.x - 0.12, b.x + 0.12, apx.x);
    W.albedo = mix(W.albedo, vec3(0.56, 0.52, 0.45), trim * 0.85); W.ao *= 1.0 - 0.45 * box1(f.y, a.y - 0.3, a.y - 0.2, apx.y) * detail;
  }
  if (style > 2.5 && style < 3.5 && !street) { // dark spandrels between the piers
    float sp = box1(f.x, a.x, b.x, apx.x) * (1.0 - open); W.albedo = mix(W.albedo, vec3(0.085, 0.08, 0.07), sp); W.rough = mix(W.rough, 0.45, sp); W.metal = mix(W.metal, 0.7, sp);
  }
  if (spandrel > 0.5 && !street) { // opaque back-painted glass across each floor slab
    W.albedo = mix(glassF0(vKind.y) * 0.75, vTint * 0.5, line(min(f.y, abs(f.y - a.y)), 0.04, pw.y)); W.rough = 0.12; W.metal = 0.9; W.normal = N;
    W.albedo = mix(W.albedo, frameC, line(min(f.x, size.x - f.x), 0.035, pw.x)); W.ao = 1.0;
  }

  vec3 emissive = vec3(0.0);
  if (street && !blank) { // sign band over each shop
    vec3 brand = hash32(vec2(id.x + seed * 311.0, 4.0)); float on = step(0.3, brand.x);
    vec3 col = mix(vec3(0.05), shopColour(hash2(vec2(id.x, seed * 53.0))), step(0.45, brand.y));
    float band = box1(f.y, 3.92, 4.78, apx.y) * box1(f.x, 0.25, size.x - 0.25, apx.x) * on;
    // Real lettering from the sign atlas: 4 x 12 names, each cell 6 : 1.
    float pick = floor(brand.z * 48.0), sw = min(4.6, size.x - 0.9), inset = brand.x < 0.65 ? 0.45 : (size.x - sw) * 0.5; vec2 g = vec2((f.x - inset) / sw, (f.y - 4.35) / (sw / 6.0) + 0.5);
    float inside = step(0.0, g.x) * step(g.x, 1.0) * step(0.02, g.y) * step(g.y, 0.98);
    vec2 cell = vec2(mod(pick, 4.0), floor(pick / 4.0)); float stroke = textureGrad(uSigns, (cell + clamp(g, 0.01, 0.99)) / vec2(4.0, 12.0), dFdx(f) / vec2(sw * 4.0, sw * 2.0), dFdy(f) / vec2(sw * 4.0, sw * 2.0)).r;
    vec3 letters = dot(col, vec3(0.333)) > 0.35 ? vec3(0.03) : mix(vec3(1.0, 0.95, 0.86), hash32(vec2(id.x, seed * 23.0)), 0.35 * step(0.6, brand.z));
    W.albedo = mix(W.albedo, col, band); W.rough = mix(W.rough, 0.4, band); W.metal *= 1.0 - band;
    W.normal = normalize(mix(W.normal, N, band));
    float ink = band * inside * stroke * detail;
    W.albedo = mix(W.albedo, letters, ink); emissive += letters * ink * mix(0.35, 3.2, uNight) + col * band * uNight * 0.35;
  }

  if (open > 0.001) {
    // Look through the opening: the glass sits \`dep\` metres behind the wall face.
    float d = dep * detail; vec2 q = f + rd.xy / rd.z * d;
    float seen = box1(q.x, a.x, b.x, apx.x); if (a.x <= 0.0) seen = 1.0;
    seen *= box1(q.y, a.y, b.y, apx.y); seen = mix(1.0, seen, detail);
    // Reveal: the side of the opening we hit instead of the glass.
    Surface R = W; R.normal = abs(q.x - clamp(q.x, a.x, b.x)) > abs(q.y - clamp(q.y, a.y, b.y)) ? T * -sign(rd.x) : B * -sign(rd.y);
    if (spandrel > 0.5) { R.albedo = frameC; R.metal = 0.6; R.rough = 0.4; } R.ao *= 0.6;

    vec2 w = b - a, u = clamp(q - a, vec2(0.0), w), cell = id;
    if (a.x <= 0.0) u.x = q.x;
    vec2 mg = w / mull, m = abs(fract(u / mg + 0.5) - 0.5) * mg; // distance to the nearest mullion
    float bars = max(line(m.x, frameW, pw.x), line(m.y, frameW, pw.y)); if (a.x <= 0.0) bars = max(line(m.x, frameW, pw.x), line(min(u.y, w.y - u.y), frameW, pw.y));
    bars *= detail;

    float span = shop > 0.5 ? 1.0 : style > 4.5 || (style > 0.5 && style < 1.5) ? 1.0 : 2.0 + floor(hash2(vec2(id.y, seed * 13.0)) * 2.0);
    vec2 rid = vec2(floor(id.x / span), id.y); vec3 h = hash32(rid + seed * vec2(317.0, 911.0));
    vec3 dim = vec3(span * size.x, size.y, shop > 0.5 ? 9.0 : 4.6 + 2.0 * h.y), ro = vec3(q.x + (id.x - rid.x * span) * size.x, q.y, 0.0);
    float busy = mix(0.24, 0.45, uNight) + vKind.z * 0.004; float isLit = shop > 0.5 ? step(0.08, h.x) : step(h.z, busy);
    float bright = isLit * (0.35 + 0.9 * h.x) * mix(0.55, 0.85, uNight) * (shop > 0.5 ? mix(1.5, 0.75, uNight) : 1.0);
    vec3 far3 = mix(vec3(0.75, 0.62, 0.47), vec3(0.7, 0.75, 0.78), step(0.45, h.z)) * bright * 0.62 + vec3(0.05, 0.06, 0.075) * (1.0 - uNight);
    float near = 1.0 - smoothstep(0.03, 0.12, coarse);
    vec3 in3 = near > 0.0 ? mix(far3, room(ro, rd, dim, h, bright, shop), near) : far3;
    // Blinds and curtains, drawn to a different height in every window.
    vec2 bh = hash32(id + seed * vec2(77.0, 31.0)).xy; float blind = shop > 0.5 ? 0.0 : step(0.38, bh.x) * smoothstep(-pw.y, pw.y, u.y - w.y * (1.0 - bh.y * 0.85));
    vec3 cloth = mix(vec3(0.72, 0.7, 0.64), vec3(0.5, 0.52, 0.53), step(0.7, bh.x)) * (0.78 + 0.22 * mix(0.5, step(0.35, fract(u.y / 0.075)), near)) * (bright * 0.42 + 0.17 * (1.0 - uNight) + 0.01);
    in3 = mix(in3, cloth, blind * detail);

    Surface Gs = S; float cosv = clamp(rd.z, 0.0, 1.0), fres = pow(1.0 - cosv, 5.0);
    vec3 f0 = style < 0.5 || style > 3.5 && style < 4.5 ? glassF0(vKind.y) : vec3(0.09, 0.105, 0.115); if (shop > 0.5) f0 = vec3(0.085);
    Gs.albedo = f0; Gs.metal = 1.0; Gs.rough = 0.045 + 0.05 * bh.x; Gs.ao = 1.0;
    // No pane is perfectly flat or true, which is what makes glass read as glass.
    vec2 tilt = (hash32(id * 1.7 + floor(u / mg) * 5.1 + seed * 40.0).xy - 0.5) * vec2(0.022, 0.014) + (vec2(vnoise(vPos * 0.9 + seed * 9.0), vnoise(vPos * 0.8 + 31.0)) - 0.5) * 0.016;
    Gs.normal = normalize(N + T * tilt.x + B * tilt.y); Gs.planar = 0.0; Gs.ripple = tilt * 0.5;
    if (uPlanarPlane.y < 0.5 && dot(N, uPlanarPlane.xyz) > 0.998 && abs(dot(vWPos, uPlanarPlane.xyz) + uPlanarPlane.w) < 0.4) Gs.planar = 1.0;
    Gs.emissive = in3 * (1.0 - fres) * (1.0 - dot(f0, vec3(0.333))) * (style < 0.5 ? glassF0(vKind.y) * 1.7 + 0.28 : vec3(0.85));

    Gs.albedo = mix(Gs.albedo, frameC, bars); Gs.rough = mix(Gs.rough, 0.45, bars); Gs.metal = mix(Gs.metal, 0.3, bars); Gs.emissive *= 1.0 - bars; Gs.normal = normalize(mix(Gs.normal, N, bars));
    // Sun reaching the glass has to clear the edge of the opening first.
    if (sl.z > 0.01) { vec2 e = q + sl.xy / sl.z * d; float in2 = box1(e.y, a.y, b.y, 0.03); if (a.x > 0.0) in2 *= box1(e.x, a.x, b.x, 0.03); Gs.sun = mix(1.0, in2, detail); }
    Gs.ao *= mix(1.0, 0.55 + 0.45 * smoothstep(0.0, 0.35, min(w.y - u.y, a.x <= 0.0 ? 9.0 : min(u.x, w.x - u.x) + 0.12)), detail * step(0.1, dep));

    Gs.albedo = mix(R.albedo, Gs.albedo, seen); Gs.rough = mix(R.rough, Gs.rough, seen); Gs.metal = mix(R.metal, Gs.metal, seen); Gs.emissive *= seen;
    Gs.ao = mix(R.ao, Gs.ao, seen); Gs.normal = seen > 0.5 ? Gs.normal : R.normal; Gs.planar *= seen;

    W.albedo = mix(W.albedo, Gs.albedo, open); W.rough = mix(W.rough, Gs.rough, open); W.metal = mix(W.metal, Gs.metal, open);
    W.normal = open > 0.5 ? Gs.normal : W.normal; W.ao = mix(W.ao, Gs.ao, open); W.sun = mix(1.0, Gs.sun, open); W.planar = Gs.planar * open; W.ripple = Gs.ripple;
    emissive = mix(emissive, Gs.emissive, open);
  }
  // Streets are canyons: the lower floors see less sky.
  W.ao *= mix(0.5, 1.0, smoothstep(0.0, 70.0, vWPos.y));
  W.emissive = emissive; S = W;
}`;
