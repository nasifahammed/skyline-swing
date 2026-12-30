import test from 'node:test';
import assert from 'node:assert/strict';
import { bot } from './harness.js';

test('a simple player can cross the city by swinging', () => {
  const s = bot(28, () => 0);
  console.log(JSON.stringify(s));
  assert.ok(s.attaches >= 6, `attaches ${s.attaches}`);
  assert.equal(s.inside, 0, 'never inside a building');
  assert.ok(s.avg > 17, `average ${s.avg}`);
  assert.ok(s.airFrac > 0.85, `airborne ${s.airFrac}`);
});

