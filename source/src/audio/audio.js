/** Every sound is synthesised: filtered noise for wind, city and cloth; short tones for impacts. No samples to load. */
import { clamp, damp, smoothstep } from '../core/random.js';

export class Sound {
  constructor(volume) { this.volume = volume; this.ctx = null; this.duck = 1; this.horn = 6; this.step = 0; }

  /** Browsers only allow sound after a click, so this runs from PLAY. */
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC(); this.master = c.createGain(); this.master.gain.value = 0;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; this.master.connect(comp).connect(c.destination);
    this.white = this.noise(3, (w) => w); let b = 0; this.brown = this.noise(5, (w) => (b = (b + 0.02 * w) / 1.02) * 3.5);
    // Streets ring: a short, dark impulse response shared by the one-shots.
    const ir = c.createBuffer(2, c.sampleRate * 1.6, c.sampleRate); for (let k = 0; k < 2; k++) { const d = ir.getChannelData(k); let l = 0; for (let i = 0; i < d.length; i++) { const t = i / d.length; l += ((Math.random() * 2 - 1) - l) * (0.5 - 0.42 * t); d[i] = l * (1 - t) ** 3.2; } }
    this.verb = c.createConvolver(); this.verb.buffer = ir; const wet = c.createGain(); wet.gain.value = 0.5; this.verb.connect(wet).connect(this.master);
    this.wind = this.bed(this.white, 'bandpass', 420, 0.7); this.rush = this.bed(this.white, 'bandpass', 1500, 1.4); this.city = this.bed(this.brown, 'lowpass', 260, 0.3); this.high = this.bed(this.brown, 'bandpass', 700, 0.4); this.car = this.bed(this.brown, 'bandpass', 180, 0.8, true);
    this.hum = c.createOscillator(); this.hum.type = 'sawtooth'; this.hum.frequency.value = 52; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 170; this.humGain = c.createGain(); this.humGain.gain.value = 0; this.hum.connect(f).connect(this.humGain).connect(this.car.pan); this.hum.start();
    this.set(this.volume);
  }
  set(v) { this.volume = v; if (this.ctx) this.master.gain.setTargetAtTime(v * v * this.duck, this.ctx.currentTime, 0.08); }
  pause(on) { this.duck = on ? 0.12 : 1; this.set(this.volume); }
  noise(sec, f) { const c = this.ctx, b = c.createBuffer(1, c.sampleRate * sec, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = f(Math.random() * 2 - 1); const n = 2000; for (let i = 0; i < n; i++) d[i] = d[i] * (i / n) + d[d.length - n + i] * (1 - i / n); return b; }
  bed(buffer, type, freq, q) {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), pan = c.createStereoPanner(); s.buffer = buffer; s.loop = true; s.loopEnd = buffer.duration - 0.06; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0; s.connect(f).connect(g).connect(pan).connect(this.master); s.start(0, Math.random() * 2); return { f, g, pan };
  }
  to(param, v, t = 0.08) { param.setTargetAtTime(v, this.ctx.currentTime, t); }

  /** Shaped noise. */
  hiss({ type = 'bandpass', from, to, q = 1, gain, attack = 0.004, decay, wet = 0.3, pan = 0, at = 0 }) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime + at, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner(); s.buffer = this.white; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + decay);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay); p.pan.value = pan; s.connect(f).connect(g).connect(p).connect(this.master); if (wet) { const w = c.createGain(); w.gain.value = wet; g.connect(w).connect(this.verb); } s.start(t, Math.random() * 2, attack + decay + 0.05);
  }
  tone({ type = 'sine', from, to, gain, attack = 0.004, decay, wet = 0.2, at = 0 }) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + decay);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay); o.connect(g); g.connect(this.master); if (wet) { const w = c.createGain(); w.gain.value = wet; g.connect(w).connect(this.verb); } o.start(t); o.stop(t + attack + decay + 0.05);
  }

  event(e) {
    if (e.type === 'attach') { this.hiss({ from: 6500, to: 1100, q: 1.6, gain: 0.5, decay: 0.13 }); this.hiss({ from: 2600, to: 420, q: 3, gain: 0.55, decay: 0.09, at: 0.07, wet: 0.7 }); this.tone({ type: 'triangle', from: 900, to: 160, gain: 0.12, decay: 0.09 }); }
    else if (e.type === 'taut') { const k = clamp(e.speed / 14, 0.15, 1); this.tone({ type: 'triangle', from: 128, to: 74, gain: 0.3 * k, decay: 0.42 }); this.hiss({ from: 800, to: 260, q: 2, gain: 0.16 * k, decay: 0.2 }); }
    else if (e.type === 'release') this.hiss({ from: 900, to: 3400, q: 1.1, gain: 0.2, attack: 0.03, decay: 0.2 });
    else if (e.type === 'jump' || e.type === 'wallJump') this.hiss({ from: 420, to: 1300, q: 0.9, gain: 0.2, attack: 0.02, decay: 0.16 });
    else if (e.type === 'land') { const k = clamp(e.impact / 30, 0.08, 1); this.tone({ from: 120, to: 38, gain: 0.75 * k, decay: 0.16 + 0.2 * k, wet: 0.4 }); this.hiss({ type: 'lowpass', from: 2400, to: 240, q: 0.4, gain: 0.5 * k, decay: 0.12 + 0.18 * k }); }
    else if (e.type === 'hit') { const k = clamp(e.speed / 25, 0.1, 1); this.tone({ from: 150, to: 50, gain: 0.5 * k, decay: 0.16 }); this.hiss({ type: 'lowpass', from: 1800, to: 300, q: 0.5, gain: 0.35 * k, decay: 0.12 }); }
    else if (e.type === 'miss') this.hiss({ from: 2800, to: 1600, q: 5, gain: 0.08, decay: 0.05, wet: 0 });
    else if (e.type === 'water') this.hiss({ type: 'lowpass', from: 3000, to: 300, q: 0.4, gain: 0.8, attack: 0.02, decay: 0.9 });
    else if (e.type === 'checkpoint') [523.25, 783.99, 1046.5].forEach((f, i) => this.tone({ type: 'triangle', from: f, to: f * 0.998, gain: 0.16, decay: 0.5, at: i * 0.085, wet: 0.6 }));
    else if (e.type === 'finish') [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone({ type: 'triangle', from: f, to: f * 0.998, gain: 0.18, decay: 0.8, at: i * 0.11, wet: 0.7 }));
    else if (e.type === 'ui') this.tone({ type: 'triangle', from: 640, to: 520, gain: 0.05, decay: 0.05, wet: 0 });
  }
  footstep(speed) { this.step ^= 1; const k = clamp(speed / 13, 0.3, 1); this.hiss({ type: 'lowpass', from: 1500 + 500 * k, to: 260, q: 0.5, gain: 0.17 * k, decay: 0.055, wet: 0.25, pan: this.step ? 0.1 : -0.1 }); this.tone({ from: 95, to: 52, gain: 0.12 * k, decay: 0.05, wet: 0.1 }); }

  update(dt, p, car, camera) {
    if (!this.ctx) return; const s = p.speed, air = p.state === 'ground' ? 0.45 : 1, h = p.height, low = 1 - smoothstep(10, 130, h);
    this.to(this.wind.f.frequency, 260 + s * 21); this.to(this.wind.g.gain, 0.012 + 0.03 * smoothstep(20, 180, h) + 0.36 * smoothstep(6, 55, s) * air);
    // The swing breathes: loudest through the bottom of the arc, panned towards the turn.
    const arc = p.state === 'swing' ? clamp(1 - Math.abs(p.vel.y) / Math.max(s, 1), 0, 1) : 0.25; this.to(this.rush.f.frequency, 700 + s * 42); this.to(this.rush.g.gain, 0.17 * smoothstep(14, 48, s) * air * (0.35 + 0.9 * arc)); this.to(this.rush.pan.pan, clamp(p.steer * 0.35, -0.5, 0.5));
    this.to(this.city.g.gain, 0.10 + 0.26 * low, 0.4); this.to(this.city.f.frequency, 160 + 240 * low, 0.4); this.to(this.high.g.gain, 0.03 + 0.05 * low, 0.4);
    const near = clamp(1 - car.d / 28, 0, 1) ** 2 * clamp(car.v / 8, 0.25, 1); this.to(this.car.g.gain, near * 0.6); this.to(this.car.f.frequency, 130 + car.v * 16); this.to(this.humGain.gain, near * 0.1); this.to(this.hum.frequency, 38 + car.v * 3.2);
    if (car.c) { const dx = car.c.x - camera.position.x, dz = car.c.z - camera.position.z, l = Math.hypot(dx, dz) || 1; this.to(this.car.pan.pan, clamp((dx * camera.matrixWorld.elements[0] + dz * camera.matrixWorld.elements[2]) / l, -0.8, 0.8)); }
    if ((this.horn -= dt) < 0) { this.horn = 7 + Math.random() * 16; const f = 330 + Math.random() * 110, d = 0.16 + Math.random() * 0.35, g = 0.012 + 0.03 * low; for (const k of [1, 1.26]) { this.tone({ type: 'sawtooth', from: f * k, to: f * k * 0.99, gain: g, attack: 0.02, decay: d, wet: 1.4 }); } }
  }
}
