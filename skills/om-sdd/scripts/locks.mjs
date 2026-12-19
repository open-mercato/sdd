#!/usr/bin/env node
// OS-atomic exclusive locks for multi-agent SDD work. Zero dependencies.
//
// Acquisition uses POSIX O_CREAT|O_EXCL (`fs.openSync(path, 'wx')`). TTL reclaim
// takes a sidecar `.reclaim` mutex and moves the expired file with `renameSync`
// so two waiters cannot both become the owner. Lock files live under the git
// common directory so every worktree of the same repository shares one namespace
// and nothing is committed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const DEFAULT_TTL_SECONDS = 3600;
const RECLAIM_STALE_MS = 10_000;
const LOCK_FILE_MODE = 0o600;
const RESOURCE_MAX = 512;

const sleep = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

export function validateResource(resource) {
  if (typeof resource !== 'string' || !resource.trim()) {
    throw new Error('Lock resource must be a non-empty string (for example pr:42, change:<id>, area:<scope>).');
  }
  if (resource.length > RESOURCE_MAX) {
    throw new Error(`Lock resource is longer than ${RESOURCE_MAX} characters.`);
  }
  if (/[\u0000-\u001f\u007f]/.test(resource)) {
    throw new Error('Lock resource must not contain control characters.');
  }
  if (resource.includes('..')) {
    throw new Error('Lock resource must not contain "..".');
  }
  return resource;
}

export function lockFileName(resource) {
  return crypto.createHash('sha256').update(validateResource(resource)).digest('hex') + '.lock';
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function readConfig(cwd) {
  try { return JSON.parse(fs.readFileSync(path.join(cwd, '.ai/agentic.config.json'), 'utf8')); } catch { return {}; }
}

// Worktrees of one repository share git-common-dir, so they share this folder.
export function resolveLocksDir(options = {}) {
  const cwd = options.cwd || process.cwd();
  if (process.env.SDD_LOCKS_DIR) return path.resolve(cwd, process.env.SDD_LOCKS_DIR);
  const cfg = options.config || readConfig(cwd);
  if (cfg.locks && typeof cfg.locks.dir === 'string' && cfg.locks.dir.trim()) {
    return path.resolve(cwd, cfg.locks.dir);
  }
  const common = git(['rev-parse', '--git-common-dir'], cwd);
  if (!common) throw new Error('Cannot resolve the lock directory: not a git repository, and neither SDD_LOCKS_DIR nor locks.dir is set.');
  return path.resolve(cwd, common, 'sdd-locks');
}

export function defaultOwner() {
  return process.env.SDD_LOCK_OWNER || `${os.hostname()}:${process.pid}`;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function lockPaths(dir, resource) {
  const file = path.join(dir, lockFileName(resource));
  return { file, reclaim: file + '.reclaim' };
}

function nowIso(ms = Date.now()) {
  return new Date(ms).toISOString();
}

function parseTtl(ttl) {
  const n = ttl === undefined || ttl === null || ttl === true ? DEFAULT_TTL_SECONDS : Number(ttl);
  if (!Number.isFinite(n) || n <= 0) throw new Error('TTL must be a positive number of seconds.');
  return Math.floor(n);
}

function parseWait(wait) {
  if (wait === undefined || wait === null || wait === false) return 0;
  const n = Number(wait);
  if (!Number.isFinite(n) || n < 0) throw new Error('--wait must be a non-negative number of seconds.');
  return n;
}

function readLockFile(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  try { return JSON.parse(raw); } catch {
    return { corrupt: true, raw };
  }
}

function isExpired(lock, now = Date.now()) {
  if (!lock || lock.corrupt) return true;
  const exp = Date.parse(lock.expiresAt);
  return !Number.isFinite(exp) || exp <= now;
}

function writeExclusive(file, payload) {
  const fd = fs.openSync(file, 'wx', LOCK_FILE_MODE);
  try {
    fs.writeSync(fd, JSON.stringify(payload, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function atomicReplace(file, payload) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', LOCK_FILE_MODE);
  try {
    fs.writeSync(fd, JSON.stringify(payload, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function unlinkQuiet(file) {
  try { fs.unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') throw err; }
}

function reclaimMutexStale(reclaimPath) {
  try {
    const st = fs.statSync(reclaimPath);
    if (Date.now() - st.mtimeMs > RECLAIM_STALE_MS) return true;
    const body = readLockFile(reclaimPath);
    if (body && body.expiresAt && isExpired(body)) return true;
    return false;
  } catch (err) {
    return err.code === 'ENOENT';
  }
}

function stealStaleReclaim(reclaimPath) {
  const tomb = `${reclaimPath}.stale.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try { fs.renameSync(reclaimPath, tomb); } catch { return; }
  unlinkQuiet(tomb);
}

function withReclaimMutex(reclaimPath, fn) {
  const deadline = Date.now() + 8_000;
  while (true) {
    try {
      writeExclusive(reclaimPath, { pid: process.pid, acquiredAt: nowIso(), expiresAt: nowIso(Date.now() + RECLAIM_STALE_MS) });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (reclaimMutexStale(reclaimPath)) stealStaleReclaim(reclaimPath);
      if (Date.now() > deadline) throw new Error('Timed out waiting for the lock reclaim mutex.');
      sleep(15 + Math.floor(Math.random() * 20));
      continue;
    }
    try { return fn(); }
    finally { unlinkQuiet(reclaimPath); }
  }
}

function moveAside(file) {
  if (!fs.existsSync(file)) return;
  const tomb = `${file}.expired.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try { fs.renameSync(file, tomb); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return;
  }
  unlinkQuiet(tomb);
}

function makePayload({ resource, owner, ttl, branch, note, reason, stolenFrom }) {
  const acquired = Date.now();
  return {
    id: crypto.randomUUID(),
    resource,
    owner,
    ttl,
    acquiredAt: nowIso(acquired),
    renewedAt: nowIso(acquired),
    expiresAt: nowIso(acquired + ttl * 1000),
    pid: process.pid,
    hostname: os.hostname(),
    ...(branch ? { branch } : {}),
    ...(note ? { note } : {}),
    ...(reason ? { reason } : {}),
    ...(stolenFrom ? { stolenFrom } : {}),
  };
}

function heldError(lock) {
  const who = lock && lock.owner ? lock.owner : 'another owner';
  const until = lock && lock.expiresAt ? ` until ${lock.expiresAt}` : '';
  const id = lock && lock.id ? ` (lock-id ${lock.id})` : '';
  return new Error(`Resource is locked by ${who}${until}${id}.`);
}

function tryCreate(file, payload) {
  try {
    writeExclusive(file, payload);
    return { ok: true, lock: payload };
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    return { ok: false, lock: readLockFile(file) };
  }
}

function reclaimAndCreate(file, reclaimPath, payload, { steal = false } = {}) {
  return withReclaimMutex(reclaimPath, () => {
    const current = readLockFile(file);
    if (current && !current.corrupt && !isExpired(current) && !steal) {
      return { ok: false, lock: current };
    }
    if (current) moveAside(file);
    const created = tryCreate(file, payload);
    if (created.ok) return created;
    return { ok: false, lock: created.lock || readLockFile(file) };
  });
}

export function acquireLock(resource, options = {}) {
  const dir = options.dir || resolveLocksDir(options);
  ensureDir(dir);
  validateResource(resource);
  const ttl = parseTtl(options.ttl);
  const wait = parseWait(options.wait);
  const owner = options.owner || defaultOwner();
  const { file, reclaim } = lockPaths(dir, resource);
  const deadline = Date.now() + wait * 1000;
  const payload = () => makePayload({
    resource, owner, ttl,
    branch: options.branch, note: options.note,
  });

  while (true) {
    const first = tryCreate(file, payload());
    if (first.ok) return first.lock;

    const current = first.lock;
    if (!current || current.corrupt || isExpired(current)) {
      const reclaimed = reclaimAndCreate(file, reclaim, payload());
      if (reclaimed.ok) return reclaimed.lock;
      if (Date.now() >= deadline) throw heldError(reclaimed.lock);
    } else if (Date.now() >= deadline) {
      throw heldError(current);
    }
    sleep(25 + Math.floor(Math.random() * 25));
  }
}

export function renewLock(resource, lockId, options = {}) {
  if (!lockId) throw new Error('renew needs --lock-id <id>.');
  const dir = options.dir || resolveLocksDir(options);
  validateResource(resource);
  const { file } = lockPaths(dir, resource);
  const current = readLockFile(file);
  if (!current || current.corrupt) throw new Error(`No lock held on ${resource}.`);
  if (current.id !== lockId) throw new Error(`Lock id does not match the holder of ${resource}.`);
  if (isExpired(current)) throw new Error(`Lock on ${resource} has expired; acquire it again.`);
  const ttl = parseTtl(options.ttl === undefined ? current.ttl : options.ttl);
  const renewed = Date.now();
  const next = {
    ...current,
    ttl,
    renewedAt: nowIso(renewed),
    expiresAt: nowIso(renewed + ttl * 1000),
  };
  atomicReplace(file, next);
  const verify = readLockFile(file);
  if (!verify || verify.id !== lockId) throw new Error(`Lost the lock on ${resource} while renewing.`);
  return next;
}

export function releaseLock(resource, lockId, options = {}) {
  if (!lockId) throw new Error('release needs --lock-id <id>.');
  const dir = options.dir || resolveLocksDir(options);
  validateResource(resource);
  const { file, reclaim } = lockPaths(dir, resource);
  return withReclaimMutex(reclaim, () => {
    const current = readLockFile(file);
    if (!current || current.corrupt) throw new Error(`No lock held on ${resource}.`);
    if (current.id !== lockId) throw new Error(`Lock id does not match the holder of ${resource}.`);
    moveAside(file);
    return current;
  });
}

export function stealLock(resource, options = {}) {
  const owner = options.owner;
  const reason = options.reason;
  if (!owner) throw new Error('steal needs --owner <id>.');
  if (!reason || reason === true) throw new Error('steal needs --reason <text>.');
  const dir = options.dir || resolveLocksDir(options);
  ensureDir(dir);
  validateResource(resource);
  const ttl = parseTtl(options.ttl);
  const { file, reclaim } = lockPaths(dir, resource);
  const previous = readLockFile(file);
  const payload = makePayload({
    resource, owner, ttl,
    branch: options.branch, note: options.note, reason,
    stolenFrom: previous && !previous.corrupt ? { id: previous.id, owner: previous.owner } : null,
  });
  const result = reclaimAndCreate(file, reclaim, payload, { steal: true });
  if (!result.ok) throw new Error(`Could not steal the lock on ${resource}.`);
  return result.lock;
}

export function lockStatus(resource, options = {}) {
  const dir = options.dir || resolveLocksDir(options);
  validateResource(resource);
  const { file } = lockPaths(dir, resource);
  const current = readLockFile(file);
  if (!current) return { resource, held: false, expired: false, lock: null };
  const expired = isExpired(current);
  return { resource, held: !expired && !current.corrupt, expired, lock: current.corrupt ? null : current };
}

function listLockFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('.lock') && !name.includes('.expired.') && !name.endsWith('.reclaim'));
}

export function listLocks(options = {}) {
  const dir = options.dir || resolveLocksDir(options);
  const includeExpired = Boolean(options.includeExpired);
  const out = [];
  for (const name of listLockFiles(dir)) {
    const current = readLockFile(path.join(dir, name));
    if (!current || current.corrupt) {
      if (includeExpired) out.push({ resource: name, held: false, expired: true, lock: null, file: name });
      continue;
    }
    const expired = isExpired(current);
    if (expired && !includeExpired) continue;
    out.push({ resource: current.resource, held: !expired, expired, lock: current });
  }
  return out.sort((a, b) => String(a.resource).localeCompare(String(b.resource)));
}

export function pruneLocks(options = {}) {
  const dir = options.dir || resolveLocksDir(options);
  if (!fs.existsSync(dir)) return { pruned: 0, kept: 0 };
  let pruned = 0;
  let kept = 0;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (name.endsWith('.tmp') || name.includes('.expired.') || name.includes('.stale.')) {
      unlinkQuiet(file);
      pruned++;
      continue;
    }
    if (name.endsWith('.reclaim')) {
      if (reclaimMutexStale(file)) { unlinkQuiet(file); pruned++; }
      continue;
    }
    if (!name.endsWith('.lock')) continue;
    const current = readLockFile(file);
    if (!current || current.corrupt || isExpired(current)) {
      const { reclaim } = { reclaim: file + '.reclaim' };
      try {
        withReclaimMutex(reclaim, () => {
          const again = readLockFile(file);
          if (!again || again.corrupt || isExpired(again)) { moveAside(file); pruned++; }
          else kept++;
        });
      } catch {
        kept++;
      }
    } else kept++;
  }
  return { pruned, kept };
}

export function findLock(resource, options = {}) {
  const status = lockStatus(resource, options);
  return status.held ? status.lock : null;
}

export function enforceEnabled(config) {
  return Boolean(config && config.locks && config.locks.enforce === true);
}

// When locks.enforce is true, a mutating command must present the lock-id of a
// live lease on one of the accepted resources (change:<id> or change:<slug>).
export function requireHeldLock(resources, lockId, options = {}) {
  const ids = Array.isArray(resources) ? resources : [resources];
  if (!lockId) {
    throw new Error(`locks.enforce is true: acquire a lock first (sdd.mjs lock acquire ${ids[0]} --owner <id>) and pass --lock-id.`);
  }
  for (const resource of ids) {
    const status = lockStatus(resource, options);
    if (status.held && status.lock && status.lock.id === lockId) return status.lock;
  }
  throw new Error(`locks.enforce is true: --lock-id does not hold ${ids.join(' or ')}.`);
}

export function formatLock(lock) {
  if (!lock) return 'unlocked';
  return [
    `resource: ${lock.resource}`,
    `lock-id: ${lock.id}`,
    `owner: ${lock.owner}`,
    `expires: ${lock.expiresAt}`,
    lock.branch ? `branch: ${lock.branch}` : null,
    lock.note ? `note: ${lock.note}` : null,
    lock.reason ? `reason: ${lock.reason}` : null,
  ].filter(Boolean).join('\n');
}
