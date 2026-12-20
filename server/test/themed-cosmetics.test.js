// Themed cosmetics + Hangar Owned label + owner admin page parity & cosmetic-only invariants.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..', '..');
const game = fs.readFileSync(path.join(root, 'game.js'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui.css'), 'utf8');
const audio = fs.readFileSync(path.join(root, 'audio.js'), 'utf8');
const addHtml = fs.readFileSync(path.join(root, 'add-cosmetics', 'index.html'), 'utf8');
const addJs = fs.readFileSync(path.join(root, 'add-cosmetics', 'add.js'), 'utf8');

test('Hangar Owned label: owned paid items drop price and show Owned above Equip', () => {
  assert.match(ui, /else if \(isOwned\) \{\s*pr\.className = 'skin-price owned';\s*pr\.textContent = '✓ Owned';/);
  assert.match(css, /\.skin-price\.owned/);
  // Unowned items still keep affordability colors when connected and neutral price for guests
  assert.match(ui, /if \(item\.priceAst > 0 && live && !isOwned\)/);
  assert.match(ui, /pr\.textContent = item\.priceAst \+ ' AST';/);
});

test('Hangar exposes all 5 category tabs (Ships, Lasers, Shields, Sounds, Asteroids) and sound preview', () => {
  for (const k of ['ship', 'laser', 'shield', 'sound', 'asteroid']) {
    assert.match(ui, new RegExp("tabLabel\\('" + k + "'"));
  }
  assert.match(ui, /window\.AstAudio\?\.previewPack\?\.\(item\.id\)/);
});

test('cosmetic-only gameplay invariants are completely unchanged', () => {
  assert.match(game, /const MAX_SHIELDS = 3;/);
  assert.match(game, /const MISSES_ALLOWED = 3;/);
  assert.match(game, /delay: 280, callback: sceneInstance\.shootLaser/);
  assert.match(game, /delay: 1200, callback: sceneInstance\.spawnAsteroid/);
  assert.match(game, /score \+= 12;/);
  // Asteroid hitbox stays AST_R * 2 * k regardless of asteroid skin
  assert.match(game, /const bodyUnits = \(AST_R \* 2 \* k\) \/ visScale;/);
  // Laser hitbox stays hw * 2 x 26 * k
  assert.match(game, /laser\.body\.setSize\(hw \* 2, 26 \* k, false\);/);
  // Shield rules unchanged
  assert.match(game, /shields = Math\.max\(0, shields - 1\);/);
  assert.match(game, /if \(shields <= 0\) \{\s*shields = MAX_SHIELDS;\s*misses\+\+;/);
});

test('all 30 new items in add-cosmetics/add.js match COSMETIC_CATALOG in game.js', () => {
  const newItemRe = /\{\s*id:\s*(\d+),\s*category:\s*(\d+),\s*name:\s*(?:'([^']+)'|"([^"]+)"),\s*theme:\s*'[^']+',\s*priceAst:\s*(\d+)\s*\}/g;
  const adminItems = [...addJs.matchAll(newItemRe)].map((m) => ({
    id: Number(m[1]), category: Number(m[2]), name: m[3] || m[4], priceAst: Number(m[5]),
  }));
  assert.equal(adminItems.length, 30, 'expected 30 new items in add-cosmetics/add.js');

  const ids = new Set();
  for (const it of adminItems) {
    assert.ok(!ids.has(it.id), 'duplicate item id ' + it.id);
    ids.add(it.id);
    const escName = it.name.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      'id:\\s*' + it.id + ',\\s*category:\\s*' + it.category + ',\\s*name:\\s*["\']' + escName + '["\'][^\\n]*priceAst:\\s*' + it.priceAst + '\\b'
    );
    assert.match(game, re, 'game.js missing or mismatched item #' + it.id + ' (' + it.name + ')');
  }
});

test('audio.js implements all 14 paid sound packs (301..314) across laser, explosion & shipDamage', () => {
  const laserBlock = audio.slice(audio.indexOf('function playLaserByPack'), audio.indexOf('function playExplosionByPack'));
  const expBlock = audio.slice(audio.indexOf('function playExplosionByPack'), audio.indexOf('function playShipDamageByPack'));
  const dmgBlock = audio.slice(audio.indexOf('function playShipDamageByPack'), audio.indexOf('function laser()'));
  for (let id = 301; id <= 314; id++) {
    assert.match(laserBlock, new RegExp('case ' + id + ':'), 'laser missing sound ' + id);
    assert.match(expBlock, new RegExp('case ' + id + ':'), 'explosion missing sound ' + id);
    assert.match(dmgBlock, new RegExp('case ' + id + ':'), 'shipDamage missing sound ' + id);
  }
  assert.match(audio, /setSoundPack/);
  assert.match(audio, /previewPack/);
});

test('owner admin page shows required owner address and disables signing for non-owners', () => {
  assert.match(addHtml, /0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30/);
  assert.match(addHtml, /0xa015b179dAcC052502C0c75A03e4e2150CC8c822/);
  assert.match(addJs, /REQUIRED_OWNER = '0xACfCA8Bc6567E7DB35AD8C814756695dad1cfB30'/);
  assert.match(addJs, /isOwnerConnected = \(\)/);
  assert.match(addJs, /All signing buttons are disabled/);
  assert.match(addJs, /wallet_sendCalls/);
});
