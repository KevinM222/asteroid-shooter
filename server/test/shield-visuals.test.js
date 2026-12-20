// Shield cosmetics: visual-only upgrade. Gameplay constants and shield rules must be unchanged.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(import.meta.dirname, '..', '..');
const game = fs.readFileSync(path.join(root, 'game.js'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');

test('gameplay constants are unchanged (shields, fire rate, spawn rate, points)', () => {
  assert.match(game, /const MAX_SHIELDS = 3;/);
  assert.match(game, /const MISSES_ALLOWED = 3;/);
  assert.match(game, /delay: 280, callback: sceneInstance\.shootLaser/);
  assert.match(game, /delay: 1200, callback: sceneInstance\.spawnAsteroid/);
  assert.match(game, /score \+= 12|score = score \+ 12|score\+=12/, '12 points per hit');
  // shield rules: each hit removes one shield, round ends at 0
  assert.match(game, /shields = Math\.max\(0, shields - 1\);/);
  assert.match(game, /if \(shields <= 0\) \{\s*shields = MAX_SHIELDS;\s*misses\+\+;/);
});

test('shield ring radius is unchanged (visual ring does not grow over asteroids)', () => {
  assert.match(game, /const cx = ship\.x, cy = ship\.y - 2 \* k, rad = 34 \* k;/);
});

test('each shield look has its own color identity', () => {
  assert.match(game, /name: 'Default Halo'[^\n]*color: 0x00E5FF/);
  assert.match(game, /name: 'Pulse Ring'[^\n]*color: 0x3B82F6/);
  assert.match(game, /name: 'Hex Grid'[^\n]*color: 0xA855F7/);
  assert.match(game, /name: 'Flame Aura'[^\n]*color: 0xFF6B35/);
});

test('shield rings are bright, and the last-shield warning overrides style colors', () => {
  assert.match(game, /const col = warn \? 0xFF3B1F : sh\.color;/);
  assert.match(game, /const alpha = \(warn \? 0\.95 : 0\.85\) \* pulse;/);
  assert.doesNotMatch(game, /0\.28 \* pulse/);
});

test('absorb flash is triggered on shield hit and respects reduced motion', () => {
  assert.match(game, /ast:shield-hit'\)\);\s*shieldAbsorbAt = this\.time\.now;/);
  assert.match(game, /if \(REDUCED_MOTION\) \{\s*sg\.lineStyle\(4 \* k, fc/);
});

test('Hangar shield previews use the catalog colors', () => {
  assert.match(ui, /const col = hexCss\(item\.color\), acc = hexCss\(item\.accent\);/);
});
