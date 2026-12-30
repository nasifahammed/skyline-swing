/**
 * Quality presets and the adaptive controller.
 *
 * Expensive effects are opt-in per tier: planar mirrors and volumetric light
 * are the first to go, and even on High they run at reduced resolution.
 */
export const TIERS = {
  low: { label: 'Low', pixelRatio: 1, scale: 0.8, msaa: 0, shadow: 1024, shadowFar: 200, shadowEvery: 2, ao: false, contact: false, shafts: 0, planar: 0, probe: 64, probeEvery: 24, trim: 130, dof: false, blur: false, bloomLevels: 4, particles: 0.35, crowd: 70, textures: 512 },
  medium: { label: 'Medium', pixelRatio: 1, scale: 1, msaa: 2, shadow: 1536, shadowFar: 280, shadowEvery: 1, ao: true, contact: false, shafts: 10, planar: 0, probe: 128, probeEvery: 5, trim: 200, dof: false, blur: true, bloomLevels: 5, particles: 0.6, crowd: 140, textures: 512 },
  high: { label: 'High', pixelRatio: 1.5, scale: 1, msaa: 4, shadow: 2048, shadowFar: 380, shadowEvery: 1, ao: true, contact: true, shafts: 16, planar: 0.4, planarEvery: 2, probe: 256, probeEvery: 2, trim: 300, dof: false, blur: true, bloomLevels: 6, particles: 1, crowd: 220, textures: 1024 },
  ultra: { label: 'Ultra', pixelRatio: 2, scale: 1, msaa: 4, shadow: 3072, shadowFar: 480, shadowEvery: 1, ao: true, contact: true, shafts: 26, planar: 0.6, planarEvery: 1, probe: 384, probeEvery: 1, trim: 420, dof: true, blur: true, bloomLevels: 6, particles: 1.4, crowd: 260, textures: 1024 },
};
export const ORDER = ['low', 'medium', 'high', 'ultra'];
const STEPS = [1, 0.87, 0.75, 0.64, 0.54];

export function guessTier(renderer) {
  const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (/mobile|mali|adreno|powervr|intel.*(hd|uhd)/i.test(gpu)) return 'low';
  if (/intel|iris|vega|radeon\(tm\) graphics|apple m\d(?! (pro|max|ultra))/i.test(gpu)) return 'medium';
  return 'high';
}

/** Lowers render scale, then the tier, when frames run long; raises scale again when there is headroom. */
export class Adaptive {
  constructor(apply) { this.apply = apply; this.enabled = true; this.reset(); }
  reset() { this.step = 0; this.avg = 16; this.hold = 3; this.bad = 0; this.failed = 0; }
  get scale() { return STEPS[this.step]; }
  frame(ms, dropTier) {
    if (ms > 250) return; // tab switch or a hitch, not a trend
    this.avg += (ms - this.avg) * 0.05; this.hold -= ms / 1000;
    if (!this.enabled || this.hold > 0) return;
    if (this.avg > 21) {
      if (this.step < STEPS.length - 1) { this.step++; this.hold = 1.6; this.failed = this.step; this.apply(); }
      else if (this.avg > 27 && ++this.bad > 1) { this.bad = 0; this.hold = 4; if (dropTier()) { this.step = 1; this.apply(); } }
    } else if (this.avg < 14 && this.step > 0 && this.step - 1 >= this.failed - 1 && this.hold < -12) { this.step--; this.hold = 2.5; this.apply(); }
  }
}
