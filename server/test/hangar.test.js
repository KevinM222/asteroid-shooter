// Hangar: game-over touch scroll fix + affordability cues (static checks on the shipped sources).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(import.meta.dirname, '..', '..');
const game = fs.readFileSync(path.join(root, 'game.js'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui.css'), 'utf8');

test('game-mode touchmove guard lets the Hangar modal scroll', () => {
  const line = game.split('\n').find((l) => l.includes("addEventListener('touchmove'") && l.includes('game-mode'));
  assert.ok(line, 'game-mode touchmove guard exists');
  assert.match(line, /#results-overlay/);
  assert.match(line, /#hangar-modal/, 'Hangar must be exempt, otherwise swipes inside it are cancelled after Game Over');
});

test('Hangar state exposes an affordability snapshot read from Base', () => {
  assert.match(game, /async function walletChainId\(/);
  assert.match(game, /ethWei, chainId/);
  assert.match(game, /afford: \{/);
  assert.match(game, /lowGasWei: LOW_GAS_WEI/);
  // ETH comes from the Base read provider for the signed-in address (smart account for CDP wallets)
  assert.match(game, /readProvider\(\)\.getBalance\(userAddress\)/);
});

test('purchase checks the wallet network before sending', () => {
  assert.match(game, /chainNow !== 8453\) throw new Error\('Your wallet is not on Base/);
});

test('affordability uses color plus icon and text, and explains each blocker', () => {
  assert.match(css, /\.skin-price\.afford-ok/);
  assert.match(css, /\.skin-price\.afford-no/);
  assert.match(ui, /✓ Can buy/);
  assert.match(ui, /'✕ ' \+ shortNeed/);
  assert.match(ui, /You need ' \+ whole\.toString\(\) \+ ' more AST/);
  assert.match(ui, /You need a little ETH on Base for gas/);
  assert.match(ui, /Sign in to buy with your earned AST/);
  assert.match(ui, /Your wallet is not on Base/);
  // sponsored gas is not treated as a blocker
  assert.match(ui, /if \(!a\.sponsored && a\.ethWei/);
  // selecting an unaffordable item shows the needs message instead of sending a tx
  assert.match(ui, /hangarSelected = item\.id;[^\n]*renderHangar\(\); return;/);
});

test('balances refresh after a game ends', () => {
  assert.match(ui, /resultsEl\.style\.display && resultsEl\.style\.display !== 'none'\) window\.__astHangar\?\.refresh/);
});
