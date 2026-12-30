/** Everything drawn in HTML: menu, settings, HUD, control guide and coaching. */
import * as THREE from 'three';
import { clamp } from '../core/random.js';

const $ = (id) => document.getElementById(id);
const HELP = { w: 'Run, or swing forwards', a: 'Left, and steer left on the web', s: 'Back, or slow down', d: 'Right, and steer right on the web', space: 'Jump. On the web: leap off', shift: 'Sprint, or reel in for speed', mouse: 'Hold to swing, let go to fly', r: 'Back to the last checkpoint' };
const COACH = [
  ['<em>W</em> to run, mouse to look', (p) => p.distance > 9],
  ['Run off the edge or press <em>Space</em> to jump', (p) => p.state !== 'ground' && p.airTime > 0.12],
  ['Hold <em>left click</em> to swing', (p) => p.state === 'swing' && p.web.age > 0.5],
  ['Let go on the way up to fly', (p, s) => s.releases > 0],
  ['Click again to catch the next building', (p, s) => s.attaches > 2],
  ['Hold <em>Shift</em> on the web to reel in and go faster', (p, s) => p.state === 'swing' && s.sprint],
];
const ordinal = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
export const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export class UI {
  constructor(settings, act) {
    this.s = settings; this.act = act; this.coach = settings.learned ? COACH.length : 0; this.shown = {}; this.v = new THREE.Vector3(); this.tick = 0;
    const click = (id, fn) => $(id).addEventListener('click', () => { act.sound(); fn(); });
    click('play', act.play); click('open-settings', () => { this.fill(); $('perf').textContent = act.perf(); $('settings').showModal(); }); click('restart', act.restart); click('quit', act.quit);
    $('settings').addEventListener('close', () => act.changed('close'));
    for (const el of document.querySelectorAll('#settings select, #settings input')) el.addEventListener('input', () => { const k = el.id.slice(2); settings[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value; act.changed(k); });
    if (matchMedia('(hover: none) and (pointer: coarse)').matches) document.body.classList.add('no-mouse');
    this.tape = $('tape').getContext('2d'); this.guide(settings.guide);
  }
  fill() { for (const el of document.querySelectorAll('#settings select, #settings input')) { const v = this.s[el.id.slice(2)]; if (el.type === 'checkbox') el.checked = v; else el.value = v; } }
  screen(name) { document.body.dataset.screen = name; $('play').textContent = name === 'paused' ? 'Resume' : 'Play'; if (name === 'menu' || name === 'paused') $('play').focus({ preventScroll: true }); }
  progress(k, text) { $('bar').style.transform = `scaleX(${k})`; $('load-text').textContent = text; }
  fail(text) { $('load-text').textContent = text; $('bar').parentElement.hidden = true; }
  text(id, v) { if (this.shown[id] !== v) { this.shown[id] = v; $(id).textContent = v; } }
  guide(on) { $('guide').classList.toggle('on', on); }
  key(k, on) { const el = document.querySelector(`#guide [data-k="${k}"]`); if (!el) return; el.classList.toggle('down', on); if (on) $('guide-text').textContent = HELP[k]; }
  toast(title, sub = '') { const t = $('toast'); t.textContent = title; if (sub) { const s = document.createElement('small'); s.textContent = sub; t.append(s); } t.classList.remove('on'); void t.offsetWidth; t.classList.add('on'); }

  place(el, x, y, z, camera, margin) {
    const v = this.v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse), behind = v.z > 0; v.applyMatrix4(camera.projectionMatrix); let nx = v.x, ny = v.y; if (behind) { nx = -nx; ny = -Math.abs(ny) - 1; }
    const over = Math.max(Math.abs(nx) / (1 - margin), Math.abs(ny) / (1 - margin * 1.6)); if (margin && (over > 1 || behind)) { nx /= Math.max(over, 1e-3); ny /= Math.max(over, 1e-3); }
    el.style.transform = `translate(${((nx * 0.5 + 0.5) * innerWidth).toFixed(1)}px, ${((0.5 - ny * 0.5) * innerHeight).toFixed(1)}px)`; return !behind && over <= 1.2;
  }

  /** @param f { p, pos, camera, route, routeDistance, stats, layout, floor } */
  update(f) {
    const { p, camera, route } = f, web = p.web, a = $('anchor'), held = web.attached, target = held ? null : p.candidate;
    a.classList.toggle('on', !!target && this.place(a, target.p.x, target.p.y, target.p.z, camera, 0)); const c = route.current; this.place($('marker'), c.x, c.y + (c.type === 'roof' ? 3 : 0), c.z, camera, 0.1); $('marker').querySelector('span').textContent = `${Math.round(f.routeDistance)} m`;
    if (this.tick++ % 3) return;
    this.text('speed', String(Math.round(p.speed * 3.6))); this.text('height', String(Math.round(p.height))); const d = p.distance; this.text('dist', d < 1000 ? String(Math.round(d)) : (d / 1000).toFixed(2)); this.text('dist-u', d < 1000 ? 'm travelled' : 'km travelled');
    this.text('cp-n', String(route.index)); this.text('cp-of', ` / ${route.list.length}`); this.text('cp-time', clock(route.time)); this.text('cp-dist', this.s.best ? `best ${clock(this.s.best)}` : '');
    const near = (list, k, v) => list.reduce((m, q) => (Math.abs(q[k] - v) < Math.abs(m[k] - v) ? q : m)); this.text('sign-av', `${ordinal(near(f.layout.avenues, 'x', f.pos.x).i + 1)} Av`); this.text('sign-st', `W ${ordinal(near(f.layout.streets, 'z', f.pos.z).j + 21)} St`);
    this.drawTape(p.height, f.floor); const s = COACH[this.coach], el = $('coach');
    if (s) { if (this.shown.coach !== this.coach) { this.shown.coach = this.coach; el.innerHTML = s[0]; el.classList.add('on'); this.since = performance.now(); } if (s[1](p, f.stats) && performance.now() - this.since > 900) { this.coach++; if (this.coach === COACH.length) { el.classList.remove('on'); this.act.learned(); } } }
  }
  /** Altitude tape: 5 m ticks scroll past a fixed pointer, with the floor below shaded in. */
  drawTape(h, floor) {
    const g = this.tape, W = 120, H = 440, mid = H * 0.62, s = 4.4; g.clearRect(0, 0, W, H); g.fillStyle = 'rgba(244,241,234,.95)'; g.strokeStyle = 'rgba(20,24,29,.7)'; g.font = '700 21px "Overpass Variable", sans-serif'; g.textAlign = 'right'; g.textBaseline = 'middle'; g.lineWidth = 4;
    const y = (m) => mid - (m - h) * s, fy = y(floor); if (fy < H) { g.save(); g.globalAlpha = 0.42; g.fillRect(W - 14, fy, 14, H - fy); g.restore(); g.fillRect(W - 40, fy - 1.5, 40, 3); }
    for (let m = Math.max(0, Math.ceil((h - (H - mid) / s) / 5) * 5); y(m) > 0; m += 5) { const big = m % 20 === 0, w = big ? 26 : 13, k = clamp(Math.min(y(m), H - y(m)) / 50, 0, 1); g.globalAlpha = k; g.fillRect(W - w, y(m) - 1.25, w, 2.5); if (big) { g.strokeText(String(m), W - 36, y(m)); g.fillText(String(m), W - 36, y(m)); } }
    g.globalAlpha = 1; g.fillStyle = '#d3222c'; g.beginPath(); g.moveTo(W - 16, mid); g.lineTo(W, mid - 11); g.lineTo(W, mid + 11); g.fill();
  }
}
