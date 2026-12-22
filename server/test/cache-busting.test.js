// Cache-busting: deploys must reach players without a manual refresh.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.join(import.meta.dirname, '..', '..');
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));

test('vercel.json runs the asset stamping build step', () => {
  assert.equal(vercel.buildCommand, 'node stamp-assets.mjs');
  assert.equal(vercel.outputDirectory, '.');
  assert.ok(fs.existsSync(path.join(root, 'stamp-assets.mjs')));
});

test('HTML and first-party JS/CSS must revalidate (no long-lived caching)', () => {
  const rule = vercel.headers.find((h) => h.source === '/(index.html|about.html|game.js|ui.js|profiles.js|audio.js|ui.css)');
  assert.ok(rule, 'cache rule for html/js/css exists');
  const cc = rule.headers.find((h) => h.key === 'Cache-Control').value;
  assert.match(cc, /no-cache|no-store|max-age=0/);
  assert.doesNotMatch(cc, /immutable|max-age=[1-9]/);
});

test('stamping versions ui.css, audio.js, game.js and ui.js with the commit SHA', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-'));
  fs.copyFileSync(path.join(root, 'index.html'), path.join(dir, 'index.html'));
  execFileSync('node', [path.join(root, 'stamp-assets.mjs')], { cwd: dir, env: { ...process.env, VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890' } });
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const a of ['ui.css', 'audio.js', 'game.js', 'ui.js']) assert.ok(html.includes('/' + a + '?v=abcdef123456'), a + ' versioned');
  // CDN libraries with SRI are untouched
  assert.match(html, /phaser@3\.80\.1\/dist\/phaser\.min\.js" defer integrity=/);
  // running twice does not stack versions
  execFileSync('node', [path.join(root, 'stamp-assets.mjs')], { cwd: dir, env: { ...process.env, VERCEL_GIT_COMMIT_SHA: '1111111222223333' } });
  const again = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.ok(again.includes('/game.js?v=111111122222') && !again.includes('abcdef123456'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('without a commit SHA the pages are left unversioned (local dev)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-'));
  fs.copyFileSync(path.join(root, 'index.html'), path.join(dir, 'index.html'));
  const env = { ...process.env }; delete env.VERCEL_GIT_COMMIT_SHA; delete env.ASSET_VERSION;
  execFileSync('node', [path.join(root, 'stamp-assets.mjs')], { cwd: dir, env });
  assert.equal(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
  fs.rmSync(dir, { recursive: true, force: true });
});
