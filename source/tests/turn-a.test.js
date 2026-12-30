import test from 'node:test';
import assert from 'node:assert/strict';
import { turning } from './harness.js';

test('swinging round corners never tunnels into a building (A)', () => turning(1, assert));
