// Atomic lock engine: exclusive create, TTL reclaim, renewal, steal, and worktree sharing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCKS = path.join(ROOT, 'skills', 'om-sdd', 'scripts', 'locks.mjs');
const SCRIPT = path.join(ROOT, 'skills', 'om-sdd', 'scripts', 'sdd.mjs');
const {
  acquireLock, renewLock, releaseLock, stealLock, lockStatus, listLocks, pruneLocks,
  validateResource, resolveLocksDir, lockFileName,
} = await import(LOCKS);

function gitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-locks-'));
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  spawnSync('git', ['config', 'user.email', 't@example.test'], { cwd: dir });
  spawnSync('git', ['config', 'user.name', 'T'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'README'), 'x\n');
  spawnSync('git', ['add', '-A'], { cwd: dir });
  spawnSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

function locksDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-lockdir-'));
}

test('resource keys are validated and hashed to a safe filename', () => {
  assert.equal(validateResource('pr:42'), 'pr:42');
  assert.equal(validateResource('change:2026-12-19-export'), 'change:2026-12-19-export');
  assert.equal(validateResource('area:orders'), 'area:orders');
  assert.throws(() => validateResource(''), /non-empty/);
  assert.throws(() => validateResource('pr:..\n1'), /control|\\.\\./);
  assert.throws(() => validateResource('../etc/passwd'), /\.\./);
  assert.throws(() => validateResource('pr:\u0000x'), /control/);
  const name = lockFileName('pr:42');
  assert.match(name, /^[a-f0-9]{64}\.lock$/);
  assert.equal(name.includes('pr:'), false);
});

test('acquire is exclusive, renew extends the lease, release frees the resource', () => {
  const dir = locksDir();
  const first = acquireLock('pr:7', { dir, owner: 'agent-a', ttl: 60, note: 'review' });
  assert.equal(first.owner, 'agent-a');
  assert.equal(lockStatus('pr:7', { dir }).held, true);
  assert.throws(() => acquireLock('pr:7', { dir, owner: 'agent-b', ttl: 60 }), /locked by agent-a/);
  const renewed = renewLock('pr:7', first.id, { dir, ttl: 120 });
  assert.equal(renewed.id, first.id);
  assert.ok(Date.parse(renewed.expiresAt) >= Date.parse(first.expiresAt));
  assert.throws(() => renewLock('pr:7', 'not-the-id', { dir }), /does not match/);
  releaseLock('pr:7', first.id, { dir });
  assert.equal(lockStatus('pr:7', { dir }).held, false);
  const second = acquireLock('pr:7', { dir, owner: 'agent-b', ttl: 60 });
  assert.equal(second.owner, 'agent-b');
});

test('an expired lock is reclaimed by the next acquire', async () => {
  const dir = locksDir();
  const first = acquireLock('change:export', { dir, owner: 'stale', ttl: 1 });
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(lockStatus('change:export', { dir }).expired, true);
  const listed = listLocks({ dir, includeExpired: true });
  assert.equal(listed.length, 1);
  assert.equal(listLocks({ dir }).length, 0);
  const next = acquireLock('change:export', { dir, owner: 'fresh', ttl: 30 });
  assert.equal(next.owner, 'fresh');
  assert.notEqual(next.id, first.id);
});

test('steal takes a live lock and records the reason', () => {
  const dir = locksDir();
  const first = acquireLock('area:orders', { dir, owner: 'busy', ttl: 120 });
  const stolen = stealLock('area:orders', { dir, owner: 'rescuer', reason: 'owner crashed', ttl: 60 });
  assert.equal(stolen.owner, 'rescuer');
  assert.equal(stolen.reason, 'owner crashed');
  assert.equal(stolen.stolenFrom.id, first.id);
  assert.throws(() => releaseLock('area:orders', first.id, { dir }), /does not match/);
  releaseLock('area:orders', stolen.id, { dir });
});

test('prune removes expired locks and leaves live ones', async () => {
  const dir = locksDir();
  acquireLock('pr:1', { dir, owner: 'a', ttl: 1 });
  acquireLock('pr:2', { dir, owner: 'b', ttl: 60 });
  await new Promise((r) => setTimeout(r, 1200));
  const result = pruneLocks({ dir });
  assert.equal(result.pruned >= 1, true);
  assert.equal(lockStatus('pr:1', { dir }).held, false);
  assert.equal(lockStatus('pr:2', { dir }).held, true);
});

test('default lock directory is the git common dir so worktrees share locks', () => {
  const repo = gitRepo();
  const resolved = resolveLocksDir({ cwd: repo });
  const common = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  assert.equal(resolved, path.resolve(repo, common, 'sdd-locks'));

  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-wt-'));
  fs.rmSync(wt, { recursive: true, force: true });
  const added = spawnSync('git', ['worktree', 'add', '-b', 'feat/lock-share', wt], { cwd: repo, encoding: 'utf8' });
  assert.equal(added.status, 0, added.stderr);
  const fromMain = resolveLocksDir({ cwd: repo });
  const fromWt = resolveLocksDir({ cwd: wt });
  assert.equal(fromMain, fromWt);

  const lock = acquireLock('pr:99', { cwd: repo, owner: 'main-agent', ttl: 60 });
  const seen = lockStatus('pr:99', { cwd: wt });
  assert.equal(seen.held, true);
  assert.equal(seen.lock.id, lock.id);
  spawnSync('git', ['worktree', 'remove', '--force', wt], { cwd: repo });
});

test('SDD_LOCKS_DIR overrides the default directory', () => {
  const repo = gitRepo();
  const custom = locksDir();
  const prev = process.env.SDD_LOCKS_DIR;
  process.env.SDD_LOCKS_DIR = custom;
  try {
    assert.equal(resolveLocksDir({ cwd: repo }), path.resolve(repo, custom));
  } finally {
    if (prev === undefined) delete process.env.SDD_LOCKS_DIR;
    else process.env.SDD_LOCKS_DIR = prev;
  }
});

test('parallel processes racing on lock acquire produce exactly one winner', async () => {
  const dir = locksDir();
  const worker = path.join(dir, 'race-worker.mjs');
  fs.writeFileSync(worker, `
    import { acquireLock } from ${JSON.stringify(LOCKS)};
    const dir = process.argv[2];
    const owner = process.argv[3];
    try {
      const lock = acquireLock('pr:race', { dir, owner, ttl: 30 });
      process.stdout.write(JSON.stringify({ ok: true, id: lock.id, owner: lock.owner }));
    } catch (err) {
      process.stdout.write(JSON.stringify({ ok: false, error: String(err.message || err) }));
      process.exitCode = 1;
    }
  `);
  const n = 12;
  const children = Array.from({ length: n }, (_, i) => new Promise((resolve) => {
    const child = spawn(process.execPath, [worker, dir, `racer-${i}`], { encoding: 'utf8' });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.on('close', (code) => resolve({ code, out }));
  }));
  const results = await Promise.all(children);
  const parsed = results.map((r) => { try { return JSON.parse(r.out); } catch { return { ok: false, error: r.out }; } });
  const winners = parsed.filter((p) => p.ok);
  assert.equal(winners.length, 1, JSON.stringify(parsed, null, 2));
  assert.equal(parsed.filter((p) => !p.ok).length, n - 1);
  const status = lockStatus('pr:race', { dir });
  assert.equal(status.held, true);
  assert.equal(status.lock.id, winners[0].id);
});

test('sdd.mjs lock CLI acquire, status, list, renew, release', () => {
  const repo = gitRepo();
  const env = { ...process.env, SDD_LOCKS_DIR: path.join(repo, '.git', 'sdd-locks') };
  const run = (args) => {
    const r = spawnSync(process.execPath, [SCRIPT, 'lock', ...args], { cwd: repo, encoding: 'utf8', env });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
  };
  const acquired = run(['acquire', 'pr:3', '--owner', 'cli', '--ttl', '90', '--note', 'ship']);
  assert.equal(acquired.code, 0, acquired.out);
  const id = (acquired.out.match(/lock-id: (\S+)/) || [])[1];
  assert.ok(id);
  assert.match(run(['status', 'pr:3']).out, /held/);
  assert.match(run(['list']).out, /pr:3/);
  assert.equal(run(['renew', 'pr:3', '--lock-id', id, '--ttl', '120']).code, 0);
  assert.equal(run(['release', 'pr:3', '--lock-id', id]).code, 0);
  assert.match(run(['status', 'pr:3']).out, /unlocked/);
});
