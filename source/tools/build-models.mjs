/** Builds public/models/*.glb. Run with `npm run models`; pass "hero" or "kit" to build one. */
import { SKELETON, buildHero } from './lib/hero.mjs';
import { buildKit } from './lib/kit.mjs';
import { writeGLB } from './lib/glb.mjs';

const only = process.argv[2], out = new URL('../public/models/', import.meta.url).pathname;
if (!only || only === 'hero') {
  const geo = buildHero(0.012);
  console.log('hero.glb', geo.count, 'vertices', writeGLB(out + 'hero.glb', [{ name: 'hero', geo }], SKELETON), 'bytes');
}
if (!only || only === 'kit') {
  const kit = buildKit();
  for (const { name, geo } of kit) console.log(name.padEnd(16), geo.idx.length / 3, 'triangles');
  console.log('city-kit.glb', writeGLB(out + 'city-kit.glb', kit), 'bytes');
}
