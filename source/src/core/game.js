/** Ties everything together: loading, the fixed-step loop, event routing and quality. */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Sound } from '../audio/audio.js';
import { Particles } from '../fx/particles.js';
import { LightPools } from '../fx/pools.js';
import { Character } from '../player/character.js';
import { Player } from '../player/player.js';
import { WebLine } from '../player/webline.js';
import { Pipeline } from '../render/pipeline.js';
import { Reflections } from '../render/reflections.js';
import { G } from '../render/surface.js';
import { bakeSurfaces } from '../render/textures.js';
import { UI, clock } from '../ui/ui.js';
import { createBuildings } from '../world/buildings.js';
import { Checkpoints } from '../world/checkpoints.js';
import { createGround } from '../world/ground.js';
import { createLayout } from '../world/layout.js';
import { FIXED_DT, HIT, createPhysics } from '../world/physics.js';
import { BUDGET, createProps } from '../world/props.js';
import { createSky } from '../world/sky.js';
import { createSkyline } from '../world/skyline.js';
import { createCrowd, createTraffic } from '../world/traffic.js';
import { CameraRig } from './camera.js';
import { Input } from './input.js';
import { Adaptive, ORDER, TIERS, guessTier } from './quality.js';
import { damp, smoothstep } from './random.js';
import { loadSettings, saveSettings } from './settings.js';

const LOOK = 0.0021;
const breathe = () => new Promise((r) => setTimeout(r, 0));

export class Game {
  constructor(canvas) {
    this.canvas = canvas; this.settings = loadSettings(); this.screen = 'loading'; this.time = 0; this.acc = 0; this.frame = 0; this.stats = { attaches: 0, releases: 0, sprint: false }; this.ends = [new THREE.Vector3(), new THREE.Vector3()]; this.fade = 0; this.cut = true;
    this.sound = new Sound(this.settings.volume);
    this.ui = new UI(this.settings, { play: () => this.play(), restart: () => { this.route.restart(); this.reset(); this.play(); }, quit: () => this.menu(), perf: () => `${TIERS[this.tier].label} quality, ${this.pipeline.w} × ${this.pipeline.h} pixels, about ${Math.round(1000 / Math.max(this.adaptive.avg, 1))} frames a second. ${this.props.stats.live} city objects around you.`, sound: () => this.sound.event({ type: 'ui' }), changed: (k) => this.changed(k), learned: () => { this.settings.learned = true; saveSettings(this.settings); } });
  }

  async load() {
    const step = async (k, text) => { this.ui.progress(k, text); await breathe(); };
    await step(0.05, 'Starting');
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance', stencil: false }); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false; r.info.autoReset = false; r.toneMapping = THREE.NoToneMapping;
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.input?.stop(); this.ui.screen('loading'); this.ui.fail('The graphics driver stopped. Reload the page to continue.'); this.lost = true; });
    this.scene = new THREE.Scene(); this.tier = this.settings.quality === 'auto' ? guessTier(r) : this.settings.quality;
    const loader = new GLTFLoader(), files = Promise.all(['hero', 'city-kit'].map((n) => loader.loadAsync(`./models/${n}.glb`))); await RAPIER.init();
    await step(0.2, 'Planning the streets'); this.layout = createLayout(); this.physics = createPhysics(RAPIER, this.layout);
    await step(0.35, 'Mixing concrete'); await Promise.allSettled([document.fonts.load('700 50px "Overpass Variable"'), document.fonts.load('800 66px "Big Shoulders Variable"')]); Object.assign(this, { textures: this.bake(TIERS[this.tier].textures) }); this.sky = createSky(r, this.scene); this.sky.set(this.settings.time); G.uProbe.value = G.uSkyCube.value;
    await step(0.5, 'Raising the towers'); this.buildings = createBuildings(this.layout); this.ground = createGround(this.layout); this.skyline = createSkyline(this.layout);
    await step(0.65, 'Opening the roads'); const [hero, kit] = await files, geo = new Map(); kit.scene.traverse((o) => { if (o.isMesh) geo.set(o.name, o.geometry); });
    this.props = createProps(this.layout, geo); this.traffic = createTraffic(this.layout, this.physics, BUDGET.moving); this.crowd = createCrowd(this.layout, TIERS[this.tier].crowd, THREE.Color);
    this.home = this.findHome(); this.player = new Player(this.physics, this.home); this.hero = new Character(hero); this.web = new WebLine(); this.rig = new CameraRig(this.physics); this.fx = new Particles(this.layout); this.pools = new LightPools(); this.route = new Checkpoints(this.layout); this.route.onPass = (e) => this.passed(e);
    this.scene.add(this.buildings.group, this.ground.group, this.skyline, this.props.group, this.hero.root, this.web.group, this.fx.group, this.pools.mesh, this.route.group);
    // Layer 1 is detail that mirrors and probes never draw.
    const detail = (o) => o.traverse((m) => m.layers.set(1)); this.buildings.chunks.forEach((c) => c.trim && detail(c.trim)); detail(this.web.group);
    for (const k in this.props.kinds) if (!['sedan', 'taxi', 'suv', 'truck', 'bus', 'streetlight', 'signal'].includes(k)) this.props.kinds[k].meshes.forEach(detail); this.props.group.traverse((o) => o.name === 'far-trees' && detail(o));
    this.frustum = new THREE.Frustum(); this.matrix = new THREE.Matrix4(); this.pos = new THREE.Vector3();
    this.pipeline = new Pipeline(r); this.reflections = new Reflections(r, this.scene, this.physics, this.layout);
    this.adaptive = new Adaptive(() => this.resize()); this.adaptive.enabled = this.settings.adaptive; this.input = new Input(this.canvas);
    Object.assign(this.input, { onPause: () => this.pause(), onReset: () => this.reset(), onGuide: () => { this.settings.guide = !this.settings.guide; this.ui.guide(this.settings.guide); saveSettings(this.settings); }, onKey: (k, on) => this.ui.key(k, on) });
    this.applyTier(); addEventListener('resize', () => { clearTimeout(this.resizing); this.resizing = setTimeout(() => this.resize(), 120); });
    await step(0.8, 'Turning on the lights'); this.menu(true); this.simulate(1 / 60); this.look(1 / 60); this.traffic.update(1 / 60, 0, this.player.pos, this.props.parked); this.crowd.update(1 / 60, this.player.pos); this.props.update(this.pos, this.rig.camera.position, this.frustum, this.traffic.cars, this.crowd.people, 0);
    await r.compileAsync(this.scene, this.rig.camera); await step(1, 'Ready');
    this.last = performance.now(); r.setAnimationLoop((t) => this.loop(t)); this.ui.screen('menu'); this.ready = true;
  }

  bake(size) { this.textures?.a.dispose(); this.textures?.b.dispose(); const t = bakeSurfaces(this.renderer, size); G.uSurfA.value = t.a; G.uSurfB.value = t.b; return t; }

  /** A rooftop corner near the middle of town with a long view: the menu backdrop and the first jump. */
  findHome() {
    const L = this.layout, w = this.physics.world, ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }); let best = null;
    for (const b of L.buildings) {
      const t = b.tiers[b.tiers.length - 1]; if (t.shape !== 'box' || t.taper !== 1 || t.y1 < 48 || t.y1 > 85 || t.hx < 8 || t.hz < 8 || Math.hypot(b.x - L.spawn.x, b.z - L.spawn.z) > 420) continue;
      for (const [cx, cz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const x = t.cx + cx * (t.hx - 1.7), z = t.cz + cz * (t.hz - 1.7); if (L.roofs.some((r) => Math.abs(r.x - x) < (r.hx ?? 2) + 3.5 && Math.abs(r.z - z) < (r.hz ?? 2) + 3.5 && Math.abs(r.y - t.y1) < 1)) continue;
        const cast = (ox, oy, oz, dx, dy, dz, far, group) => { ray.origin = { x: ox, y: oy, z: oz }; ray.dir = { x: dx, y: dy, z: dz }; return w.castRay(ray, far, true, undefined, group)?.timeOfImpact ?? 0; };
        for (let k = 0; k < 8; k++) {
          // A sheer drop to the street, a long view down it, and towers either side to swing from.
          const yaw = (k * Math.PI) / 4, fx = Math.sin(yaw), fz = Math.cos(yaw); if (fx * cx + fz * cz < 0.9 || cast(x + fx * 11, t.y1 + 2, z + fz * 11, 0, -1, 0, 400, HIT.FLOOR) < t.y1) continue;
          let score = -Math.hypot(b.x - L.spawn.x, b.z - L.spawn.z) * 0.4 + 260 * (fx * G.uSun.value.x + fz * G.uSun.value.z);
          for (let i = -3; i <= 3; i++) { const q = yaw + i * 0.16, d = cast(x, t.y1 + 1.6, z, Math.sin(q), 0, Math.cos(q), 700, HIT.BUILDINGS); score += d > 24 ? Math.min(d, 420) : -200; if (cast(x, t.y1 + 22, z, Math.sin(q), 0, Math.cos(q), 200, HIT.BUILDINGS)) score += 110; }
          if (!best || score > best.score) best = { x, y: t.y1, z, yaw, score };
        }
      }
    }
    return best ?? L.spawn;
  }

  applyTier() {
    const q = this.q = TIERS[this.tier], s = this.sky.sun.shadow; s.mapSize.set(q.shadow, q.shadow); s.map?.dispose(); s.map = null; s.camera.far = q.shadowFar; s.camera.updateProjectionMatrix();
    if (this.textureSize !== q.textures) { if (this.textureSize) this.bake(q.textures); this.textureSize = q.textures; } this.crowd.people.length = Math.min(this.crowd.people.length, q.crowd); if (this.crowd.people.length < q.crowd) this.crowd = createCrowd(this.layout, q.crowd, THREE.Color);
    this.fx.scale(q.particles); this.pipeline.configure({ ...q, blur: q.blur && this.settings.motion }); this.resize(true); this.props.invalidate?.();
  }
  resize(full) {
    const w = innerWidth, h = innerHeight, pr = Math.min(devicePixelRatio, this.q.pixelRatio) * this.q.scale * this.adaptive.scale; this.renderer.setPixelRatio(1); this.renderer.setSize(Math.round(w * Math.min(devicePixelRatio, this.q.pixelRatio)), Math.round(h * Math.min(devicePixelRatio, this.q.pixelRatio)), false);
    const W = Math.max(320, Math.round(w * pr)), H = Math.max(180, Math.round(h * pr)); this.pipeline.setSize(W, H); if (full === true) this.reflections.configure(this.q, W, H); else this.reflections.resize(W, H); this.rig.camera.aspect = w / h; this.rig.camera.updateProjectionMatrix(); this.cut = true;
  }
  changed(k) {
    if (k === 'close') { saveSettings(this.settings); return; }
    const s = this.settings;
    if (k === 'quality') { this.tier = s.quality === 'auto' ? guessTier(this.renderer) : s.quality; this.adaptive.reset(); this.applyTier(); }
    if (k === 'time') { this.sky.set(s.time); this.reflections.configure(this.q, this.pipeline.w, this.pipeline.h); G.uProbe.value = G.uSkyCube.value; }
    if (k === 'adaptive') { this.adaptive.enabled = s.adaptive; this.adaptive.reset(); this.resize(); }
    if (k === 'motion') this.pipeline.configure({ ...this.q, blur: this.q.blur && s.motion });
    if (k === 'shake') this.rig.shakeOn = s.shake; if (k === 'volume') this.sound.set(s.volume); if (k === 'guide') this.ui.guide(s.guide);
  }

  // Screens
  play() { this.sound.start(); this.sound.pause(false); this.rig.shakeOn = this.settings.shake; if (this.screen === 'menu') { this.reset(true); } this.screen = 'play'; this.ui.screen('play'); this.input.start(); document.activeElement?.blur(); }
  pause() { if (this.screen !== 'play') return; this.screen = 'paused'; this.input.stop(); this.sound.pause(true); this.ui.screen('paused'); }
  menu(silent) { this.screen = 'menu'; this.input.stop(); this.route.restart(); this.player.teleport(this.home, this.home.yaw); this.player.events.length = 0; this.settle(); if (!silent) { this.sound.pause(true); this.ui.screen('menu'); } }
  reset(home) { const at = home === true ? null : this.route.respawn; this.player.teleport(at ?? this.home, at ? Math.atan2(this.route.current.x - at.x, this.route.current.z - at.z) : this.home.yaw); this.settle(); if (home === true || !at) this.player.distance = 0; }
  settle() { this.pos.copy(this.player.pos); this.rig.snap(this.player); this.hero.snap(this.player); this.web.release(); this.fx.clear(); this.cut = true; this.fade = 0; this.acc = 0; }
  passed({ last, time }) {
    const s = this.settings, n = this.route.list.length;
    if (last) { const best = !s.best || time < s.best; if (best) { s.best = Math.round(time * 10) / 10; saveSettings(s); } this.sound.event({ type: 'finish' }); this.ui.toast(clock(time), best ? 'Fastest route yet' : `Best is ${clock(s.best)}`); }
    else { this.sound.event({ type: 'checkpoint' }); this.ui.toast(this.route.index === 1 ? 'Clock is running' : `${this.route.index} of ${n}`); }
  }

  floorAt(x, z, from) { _ray.origin = { x, y: from, z }; const h = this.physics.world.castRay(_ray, 500, true, undefined, HIT.FLOOR); return h ? from - h.timeOfImpact : -50; }

  /** Fixed-step simulation with the remainder left for interpolation. */
  simulate(dt) {
    const p = this.player, i = this.input, playing = this.screen === 'play', aim = this.rig.aim, eye = this.rig.camera.position; this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= FIXED_DT) {
      this.acc -= FIXED_DT;
      p.step(playing ? { x: i.x, z: i.z, sprint: !!i.down.shift, jump: i.jump, web: !!i.down.mouse, eye: { x: eye.x, y: eye.y, z: eye.z }, aim: { x: aim.x, y: aim.y, z: aim.z }, yaw: this.rig.yaw } : IDLE, FIXED_DT); i.jump = false;
      if (p.events.length) { for (const e of p.events.splice(0)) this.on(e); }
    }
    const k = this.acc / FIXED_DT; this.pos.set(p.prev.x + (p.pos.x - p.prev.x) * k, p.prev.y + (p.pos.y - p.prev.y) * k, p.prev.z + (p.pos.z - p.prev.z) * k);
  }
  on(e) {
    const p = this.player; this.sound.event(e); this.hero.animator.event(e);
    if (e.type === 'attach') { this.web.attach(e.p, e.n); this.fx.webHit(e.p, e.n, this.q.particles); this.stats.attaches++; }
    else if (e.type === 'taut') this.rig.shake(Math.min(0.3, e.speed * 0.014));
    else if (e.type === 'release') { this.web.release(); this.stats.releases++; if (p.flip === 1) this.hero.animator.event({ type: 'flip' }); }
    else if (e.type === 'land') { if (e.impact > 5) this.fx.land(p.pos, e.impact, this.q.particles); this.rig.shake(smoothstep(8, 45, e.impact) * 0.85); }
    else if (e.type === 'hit') this.rig.shake(Math.min(0.5, e.speed * 0.018));
    else if (e.type === 'water') { this.fx.splash(p.pos); this.reset(); }
    else if (e.type === 'teleport') this.cut = true;
  }

  look(dt) {
    const p = this.player, r = this.rig; if (this.screen === 'menu') r.orbit(this.time, _c.set(this.pos.x, this.pos.y, this.pos.z), this.home.yaw);
    else { const [dx, dy] = this.input.look(dt), k = LOOK * this.settings.sensitivity * (r.camera.fov / 70); r.rotate(dx * k, dy * k * (this.settings.invert ? -1 : 1)); r.update(dt, p, this.pos); }
    const c = r.camera; c.updateMatrixWorld(); this.matrix.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.matrix);
  }

  loop(now) {
    if (this.lost) return; const ms = now - this.last; this.last = now; const dt = Math.min(ms / 1000, 0.1); if (this.screen === 'paused') { if (this.dirty !== this.pipeline.w + this.tier + this.settings.time) this.draw(0); return; }
    this.time += dt; G.uTime.value = this.time; this.frame++; this.renderer.info.reset(); this.simulate(dt); this.look(dt); this.advance(dt); this.draw(dt); if (this.screen === 'play') this.adaptive.frame(ms, () => this.dropTier());
    this.ms = this.adaptive.avg;
  }
  dropTier() { const i = ORDER.indexOf(this.tier); if (this.settings.quality !== 'auto' || i === 0) return false; this.tier = ORDER[i - 1]; this.applyTier(); return true; }

  advance(dt) {
    const p = this.player, c = this.rig.camera; this.traffic.update(dt, this.time, p.pos, this.props.parked); this.crowd.update(dt, p.pos); G.uFocus.value.copy(this.pos);
    this.hero.update(dt, p, this.pos, { aim: this.rig.aim }, (x, z) => this.floorAt(x, z, this.pos.y)); this.hero.root.updateMatrixWorld(true); const a = this.hero.animator, step = Math.floor(a.phase * 2); if (p.state === 'ground' && p.speed > 1.5 && step !== this.lastStep) this.sound.footstep(p.speed); this.lastStep = step;
    this.web.update(dt, p.web, a.gripWorld, c); a.bones.footL.getWorldPosition(this.ends[0]); a.bones.footR.getWorldPosition(this.ends[1]); this.fx.update(dt, p, c, this.pipeline.h, this.ends);
    // Too close for a body: a wall behind the player has pushed the camera in.
    this.hero.root.visible = c.position.distanceTo(this.pos) > 0.9;
    this.props.update(this.pos, c.position, this.frustum, this.traffic.cars, this.crowd.people, this.time); this.buildings.update(c.position, this.q.trim); this.pools.update(this.props.near.streetlight, this.traffic.cars); this.sky.update(dt, c);
    if (this.screen === 'play') { const d = this.route.update(dt, p); this.stats.sprint = !!this.input.down.shift; this.sound.update(dt, p, this.traffic.nearest(p.pos), c); this.ui.update({ p, pos: this.pos, camera: c, route: this.route, routeDistance: d, stats: this.stats, layout: this.layout, floor: p.state === 'ground' ? p.height : Math.max(0, p.floorY) }); }
    this.route.group.visible = this.screen === 'play'; this.fade += (1 - this.fade) * damp(this.screen === 'menu' ? 2.5 : 6, dt);
  }

  draw(dt) {
    const c = this.rig.camera, r = this.renderer, q = this.q, f = this.reflections; this.dirty = this.pipeline.w + this.tier + this.settings.time; f.tick = this.frame;
    if (f.primed < 6) { r.shadowMap.needsUpdate = false; for (let i = 0; i < 6; i++) f.updateProbe(this.pos, this.hero.root, true); } else f.updateProbe(this.pos, this.hero.root);
    f.updatePlanar(dt, c, this.player, this.rig.aim);
    r.shadowMap.needsUpdate = this.cut || this.frame % q.shadowEvery === 0;
    this.pipeline.render(this.scene, c, { sun: this.sky.sun, exposure: this.sky.exposure, shafts: q.shafts ? this.sky.shafts : 0, hero: this.pos, speed: smoothstep(18, 50, this.player.speed), focus: this.rig.camera.position.distanceTo(this.pos), motion: dt ? Math.min(1, 0.011 / dt) : 0, frame: this.frame, fade: smoothstep(0, 1, this.fade), cut: this.cut }); this.cut = false;
  }
}
const IDLE = { x: 0, z: 0, sprint: false, jump: false, web: false, eye: { x: 0, y: 0, z: 0 }, aim: { x: 0, y: 0, z: 1 }, yaw: 0 }, _c = new THREE.Vector3(), _ray = { origin: null, dir: { x: 0, y: -1, z: 0 } };
