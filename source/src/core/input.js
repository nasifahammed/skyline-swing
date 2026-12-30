/** Keyboard and mouse. Pointer lock when the browser grants it, plain mouse movement when it does not. */
const KEYS = { KeyW: 'w', ArrowUp: 'w', KeyA: 'a', ArrowLeft: 'a', KeyS: 's', ArrowDown: 's', KeyD: 'd', ArrowRight: 'd', Space: 'space', ShiftLeft: 'shift', ShiftRight: 'shift', KeyR: 'r', KeyH: 'h' };

export class Input {
  constructor(canvas) {
    this.canvas = canvas; this.active = false; this.down = {}; this.jump = false; this.dx = this.dy = 0; this.edge = 0; this.locked = false;
    this.onPause = () => {}; this.onReset = () => {}; this.onGuide = () => {}; this.onKey = () => {};
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.code === 'Escape' || e.code === 'KeyP') { this.onPause(); return; }
      const k = KEYS[e.code]; if (!k || e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault(); if (e.repeat) return;
      this.set(k, true); if (k === 'space') this.jump = true; if (k === 'r') this.onReset(); if (k === 'h') this.onGuide();
    });
    addEventListener('keyup', (e) => { const k = KEYS[e.code]; if (k) this.set(k, false); });
    addEventListener('mousedown', (e) => { if (!this.active) return; if (!this.locked) this.lock(); if (e.button === 0) this.set('mouse', true); });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.set('mouse', false); });
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      // Some browsers report one huge delta when the pointer is captured.
      if (Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) { this.dx += e.movementX; this.dy += e.movementY; }
      const u = e.clientX / innerWidth; this.edge = this.locked ? 0 : u < 0.06 ? -1 : u > 0.94 ? 1 : 0;
    });
    addEventListener('contextmenu', (e) => { if (this.active) e.preventDefault(); });
    addEventListener('blur', () => { this.clear(); if (this.active) this.onPause(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.active) this.onPause(); });
    document.addEventListener('pointerlockchange', () => { const was = this.locked; this.locked = document.pointerLockElement === canvas; if (was && !this.locked && this.active) this.onPause(); });
  }
  set(k, on) { if (!!this.down[k] === on) return; this.down[k] = on; this.onKey(k, on); }
  clear() { for (const k in this.down) this.set(k, false); this.jump = false; this.dx = this.dy = this.edge = 0; }
  lock() { try { this.canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* not allowed here; mouse movement still steers */ } }
  start() { this.clear(); this.active = true; this.lock(); }
  stop() { this.active = false; this.clear(); if (document.pointerLockElement) document.exitPointerLock(); }
  /** Mouse travel since the last call. */
  look(dt) { const r = [this.dx + this.edge * 900 * dt, this.dy]; this.dx = this.dy = 0; return r; }
  get x() { return (this.down.d ? 1 : 0) - (this.down.a ? 1 : 0); }
  get z() { return (this.down.w ? 1 : 0) - (this.down.s ? 1 : 0); }
}
