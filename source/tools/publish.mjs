/** Move the production build from dist/ to skyline-swing/, replacing only what an earlier build put there. */
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'), dist = path.join(root, 'dist'), out = path.resolve(root, '..');
if (path.basename(out) !== 'skyline-swing') throw new Error(`Refusing to publish into ${out}`);
for (const name of fs.readdirSync(dist)) {
  const to = path.join(out, name);
  if (name === 'source' || name === 'README.md') throw new Error(`Build output would overwrite ${name}`);
  fs.rmSync(to, { recursive: true, force: true }); fs.cpSync(path.join(dist, name), to, { recursive: true }); console.log('published', name);
}
fs.rmSync(dist, { recursive: true });
