// Tests of the Open Mercato prototype kit in om-sdd-mockup: init into a change folder, token generation,
// and the contract between the kit and the review overlay.   Run: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(ROOT, 'skills', 'om-sdd-mockup');
const { initializePrototype, parseInitArguments } = await import(path.join(SKILL, 'scripts', 'init-prototype.mjs'));
const { buildTokens, parseSyncArguments, resolveMockupTarget, resolveGlobals } = await import(path.join(SKILL, 'scripts', 'sync-tokens.mjs'));

const STUB_TOKENS = () => ':root { --background: white; }\n';

function changeFolder(title = 'Order export') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-proto-')));
  spawnSync('git', ['init', '-q'], { cwd: root });
  const change = path.join(root, '.ai', 'specs', '2026-12-02-order-export');
  fs.mkdirSync(change, { recursive: true });
  fs.writeFileSync(path.join(change, 'change.json'), JSON.stringify({ id: '2026-12-02-order-export', title }));
  return { root, change };
}

test('init writes the kit into the change mockup folder and refuses to overwrite it', () => {
  const { root, change } = changeFolder();
  fs.mkdirSync(path.join(change, 'mockup'));
  fs.writeFileSync(path.join(change, 'mockup', 'feedback.json'), '{"comments":[]}');
  assert.equal(initializePrototype({ change }, { root, buildTokens: STUB_TOKENS }), '.ai/specs/2026-12-02-order-export/mockup');
  const files = fs.readdirSync(path.join(change, 'mockup')).sort();
  assert.deepEqual(files, ['components.css', 'feedback.json', 'index.html', 'prototype.css', 'prototype.js', 'screens.css', 'tokens.css']);
  assert.throws(() => initializePrototype({ change }, { root, buildTokens: STUB_TOKENS }), /already exists/);
  assert.equal(fs.readFileSync(path.join(change, 'mockup', 'feedback.json'), 'utf8'), '{"comments":[]}', 'existing feedback is untouched');
});

test('init escapes the change title and fills every placeholder', () => {
  const { root, change } = changeFolder('<img src=x onerror=alert(1)> & "export"');
  initializePrototype({ change }, { root, buildTokens: STUB_TOKENS });
  const html = fs.readFileSync(path.join(change, 'mockup', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;export&quot;/);
  assert.doesNotMatch(html, /\{\{[A-Z]+\}\}/);
  assert.match(html, /\.ai\/specs\/2026-12-02-order-export\/spec\.md/);
});

test('a failed token build leaves no partial prototype', () => {
  const { root, change } = changeFolder();
  assert.throws(() => initializePrototype({ change }, { root, buildTokens: () => { throw new Error('no tokens'); } }), /no tokens/);
  assert.deepEqual(fs.readdirSync(path.join(change, 'mockup')), []);
});

test('init needs a change folder inside the repository', () => {
  const { root } = changeFolder();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-outside-'));
  assert.throws(() => initializePrototype({ change: outside }, { root, buildTokens: STUB_TOKENS }), /no change\.json/);
  fs.writeFileSync(path.join(outside, 'change.json'), '{}');
  assert.throws(() => initializePrototype({ change: outside }, { root, buildTokens: STUB_TOKENS }), /inside the repository/);
  assert.throws(() => parseInitArguments(['--change']), /Usage/);
});

test('the page loads the review overlay before the engine, and the engine has no comment system of its own', () => {
  const html = fs.readFileSync(path.join(SKILL, 'prototype', 'index.html'), 'utf8');
  const overlay = html.indexOf('/__sdd/review.js');
  assert.ok(overlay > 0 && overlay < html.indexOf('src="prototype.js"'));
  assert.match(html, /data-sdd-screen=/);
  assert.match(html, /data-sdd-ac="AC-1"/);
  const engine = fs.readFileSync(path.join(SKILL, 'prototype', 'prototype.js'), 'utf8');
  assert.doesNotMatch(engine, /localStorage|addEventListener\('click', onDocumentClick, true\)/, 'comments belong to the overlay; the engine must not capture clicks first');
});

test('tokens come from globals.css, and a missing file says how to fix it', () => {
  assert.throws(() => buildTokens('/nonexistent/globals.css'), /Pass --globals/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-tokens-'));
  const decl = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i}: 1px;`).join('\n');
  // Every variable the kit stylesheets use must resolve, so take the names from the kit itself.
  const used = new Set();
  for (const f of ['components.css', 'screens.css', 'prototype.css']) {
    for (const m of fs.readFileSync(path.join(SKILL, 'prototype', f), 'utf8').matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) used.add(m[1]);
  }
  const root = [...used].map((v) => `${v}: 1px;`).join('\n') + '\n--status-error-bg: red;\n' + decl('--x-', 60);
  const css = `:root {\n${root}\n}\n.dark {\n--background: black;\n${decl('--d-', 40)}\n}\n@theme inline {\n${decl('--radius-', 15)}\n}\n`;
  fs.writeFileSync(path.join(dir, 'globals.css'), css);
  const out = buildTokens(path.join(dir, 'globals.css'), undefined, 'apps/x/globals.css');
  assert.match(out, /GENERATED/);
  assert.match(out, /Source: apps\/x\/globals\.css/);
  assert.match(out, /\.dark \{\n  color-scheme: dark;/);
});

test('token sync only writes into a real directory inside the repository', () => {
  const { root, change } = changeFolder();
  fs.mkdirSync(path.join(change, 'mockup'));
  assert.equal(resolveMockupTarget(path.join(change, 'mockup'), root), path.join(change, 'mockup'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-outside-'));
  assert.throws(() => resolveMockupTarget(outside, root), /inside the repository/);
  fs.symlinkSync(outside, path.join(change, 'link'));
  assert.throws(() => resolveMockupTarget(path.join(change, 'link'), root), /symbolic link/);
  assert.deepEqual(parseSyncArguments(['--check', 'm', '--globals', 'g.css']), { checkOnly: true, target: 'm', globals: 'g.css' });
});

test('an external module without globals.css uses the built-in fallback tokens', () => {
  const { root, change } = changeFolder();
  const resolved = resolveGlobals({ root });
  assert.equal(resolved.fallback, true);
  assert.match(resolved.path, /default-globals\.css$/);
  initializePrototype({ change }, { root });
  const tokens = fs.readFileSync(path.join(change, 'mockup', 'tokens.css'), 'utf8');
  assert.match(tokens, /GENERATED/);
  assert.match(tokens, /--status-error-bg/);
  assert.match(tokens, /Source: /);
  assert.doesNotMatch(tokens, /\/tmp\/|\/home\/|\\\\/);
});

test('an explicit missing --globals path still says how to fix it', () => {
  const { root } = changeFolder();
  assert.throws(() => resolveGlobals({ explicit: 'no-such-globals.css', root }), /Pass --globals/);
});

test('sync-tokens --check accepts a relative or absolute path to the same globals.css', () => {
  const { root, change } = changeFolder();
  const globalsDir = path.join(root, 'src', 'app');
  fs.mkdirSync(globalsDir, { recursive: true });
  const used = new Set();
  for (const f of ['components.css', 'screens.css', 'prototype.css']) {
    for (const m of fs.readFileSync(path.join(SKILL, 'prototype', f), 'utf8').matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) used.add(m[1]);
  }
  const decl = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i}: 1px;`).join('\n');
  const rootTokens = [...used].map((v) => `${v}: 1px;`).join('\n') + '\n--status-error-bg: red;\n' + decl('--x-', 60);
  fs.writeFileSync(path.join(globalsDir, 'globals.css'), `:root {\n${rootTokens}\n}\n.dark {\n--background: black;\n${decl('--d-', 40)}\n}\n@theme inline {\n${decl('--radius-', 15)}\n}\n`);
  initializePrototype({ change, globals: 'src/app/globals.css' }, { root });
  const mockup = path.join(change, 'mockup');
  const sync = path.join(SKILL, 'scripts', 'sync-tokens.mjs');
  const relative = spawnSync(process.execPath, [sync, '--check', mockup, '--globals', 'src/app/globals.css'], { cwd: root, encoding: 'utf8' });
  assert.equal(relative.status, 0, relative.stdout + relative.stderr);
  const absolute = spawnSync(process.execPath, [sync, '--check', mockup, '--globals', path.join(root, 'src/app/globals.css')], { cwd: root, encoding: 'utf8' });
  assert.equal(absolute.status, 0, absolute.stdout + absolute.stderr);
  const tokens = fs.readFileSync(path.join(mockup, 'tokens.css'), 'utf8');
  assert.match(tokens, /Source: src\/app\/globals\.css/);
  assert.match(tokens, /--globals src\/app\/globals\.css/);
});

test('sync-tokens exits non-zero when it fails', () => {
  const sync = path.join(SKILL, 'scripts', 'sync-tokens.mjs');
  const missing = spawnSync(process.execPath, [sync, '--check', '/no/such/mockup'], { encoding: 'utf8' });
  assert.notEqual(missing.status, 0);
  const usage = spawnSync(process.execPath, [sync], { encoding: 'utf8' });
  assert.notEqual(usage.status, 0);
});
