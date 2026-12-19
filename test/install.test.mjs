// install.mjs detects repository kind, harness layout, validation scripts and pack exclusions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(ROOT, 'install.mjs');

function repo(setup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-install-'));
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  spawnSync('git', ['config', 'user.email', 't@example.test'], { cwd: dir });
  spawnSync('git', ['config', 'user.name', 'T'], { cwd: dir });
  setup(dir);
  spawnSync('git', ['add', '-A'], { cwd: dir });
  spawnSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

function install(dir, args = []) {
  const r = spawnSync(process.execPath, [INSTALL, dir, ...args], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

test('install detects a monorepo and scaffolds typecheck, build and test', () => {
  const dir = repo((d) => {
    fs.mkdirSync(path.join(d, 'apps', 'mercato'), { recursive: true });
    fs.writeFileSync(path.join(d, 'apps', 'mercato', 'keep'), '');
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({
      name: 'open-mercato', private: true,
      scripts: { typecheck: 'tsc -p .', build: 'turbo build', test: 'turbo test' },
    }));
  });
  const out = install(dir);
  assert.equal(out.code, 0, out.out);
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'agentic.config.json'), 'utf8'));
  assert.equal(cfg.repoKind, 'monorepo');
  assert.deepEqual(cfg.validation.commands, ['npm run typecheck', 'npm run build', 'npm test']);
  assert.equal(fs.existsSync(path.join(dir, '.claude', 'skills', 'om-sdd', 'scripts', 'locks.mjs')), true);
  assert.equal(fs.existsSync(path.join(dir, '.ai', 'sdd', 'locks.mjs')), true);
});

test('install detects an external publishable module and warns about npm pack', () => {
  const dir = repo((d) => {
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({
      name: '@open-mercato/plugin-hello',
      version: '1.0.0',
      main: 'index.js',
      peerDependencies: { '@open-mercato/core': '*' },
      scripts: { test: 'node --test', typecheck: 'tsc --noEmit' },
    }));
    fs.writeFileSync(path.join(d, 'index.js'), 'export {}\n');
  });
  const host = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-host-'));
  fs.mkdirSync(path.join(host, 'apps', 'mercato', 'src', 'app'), { recursive: true });
  fs.writeFileSync(path.join(host, 'apps', 'mercato', 'src', 'app', 'globals.css'), '/* host */\n');
  const out = install(dir, ['--harness', 'cursor', '--host-app', host, '--globals', path.join(host, 'apps/mercato/src/app/globals.css')]);
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /external-module/);
  assert.match(out.out, /npm pack/);
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'agentic.config.json'), 'utf8'));
  assert.equal(cfg.repoKind, 'external-module');
  assert.equal(cfg.hostAppPath, host);
  assert.equal(cfg.mockup.globals, path.join(host, 'apps/mercato/src/app/globals.css'));
  assert.deepEqual(cfg.validation.commands, ['npm run typecheck', 'npm test']);
  assert.equal(fs.existsSync(path.join(dir, '.cursor', 'skills', 'om-sdd', 'SKILL.md')), true);
});

test('install --harness all copies skills for claude, cursor and codex', () => {
  const dir = repo((d) => {
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { test: 'node --test' } }));
  });
  const out = install(dir, ['--harness', 'all']);
  assert.equal(out.code, 0, out.out);
  for (const harness of ['.claude', '.cursor', '.codex']) {
    assert.equal(fs.existsSync(path.join(dir, harness, 'skills', 'om-sdd', 'SKILL.md')), true, harness);
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'agentic.config.json'), 'utf8'));
  assert.equal(cfg.repoKind, 'app');
});

test('a publishable package that already excludes agent dirs does not warn', () => {
  const dir = repo((d) => {
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({
      name: 'mod', version: '1.0.0', main: 'index.js', files: ['index.js'],
    }));
    fs.writeFileSync(path.join(d, 'index.js'), 'export {}\n');
    fs.writeFileSync(path.join(d, '.npmignore'), '.ai\n.claude\n.cursor\n.codex\n');
  });
  const out = install(dir);
  assert.equal(out.code, 0, out.out);
  assert.doesNotMatch(out.out, /npm pack/);
});
