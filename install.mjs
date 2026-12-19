#!/usr/bin/env node
// Installs the om-sdd skills into a repository and sets up its state folder.
//
//   node install.mjs <path to repository> [--skills-dir .claude/skills]
//                    [--harness claude|cursor|codex|all] [--host-app <path>] [--globals <path>]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const HARNESS_DIRS = {
  claude: '.claude/skills',
  cursor: '.cursor/skills',
  codex: '.codex/skills',
};

function parseArgs(argv) {
  const out = { skillsDir: null, harness: null, hostApp: null, globals: null, target: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--skills-dir' && next) { out.skillsDir = next; i++; }
    else if (a === '--harness' && next) { out.harness = next; i++; }
    else if (a === '--host-app' && next) { out.hostApp = next; i++; }
    else if (a === '--globals' && next) { out.globals = next; i++; }
    else if (!a.startsWith('--') && !out.target) out.target = a;
    else {
      console.error('Usage: node install.mjs <path to a git repository> [--skills-dir .claude/skills] [--harness claude|cursor|codex|all] [--host-app <path>] [--globals <path>]');
      process.exit(1);
    }
  }
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function detectRepoKind(target) {
  if (fs.existsSync(path.join(target, 'apps', 'mercato'))) return 'monorepo';
  const pkg = readJson(path.join(target, 'package.json'));
  if (pkg) {
    const name = String(pkg.name || '');
    const deps = { ...(pkg.dependencies || {}), ...(pkg.peerDependencies || {}), ...(pkg.devDependencies || {}) };
    const mercatoDep = Object.keys(deps).some((d) => d === 'open-mercato' || d.startsWith('@open-mercato/'));
    const keywords = (pkg.keywords || []).map((k) => String(k).toLowerCase());
    const publishable = pkg.private !== true;
    if (mercatoDep || keywords.includes('open-mercato') || keywords.includes('mercato-module') || (publishable && (pkg.exports || pkg.main || name.startsWith('@open-mercato/')))) {
      return 'external-module';
    }
  }
  return 'app';
}

function detectValidationCommands(target) {
  const pkg = readJson(path.join(target, 'package.json')) || {};
  const scripts = pkg.scripts || {};
  const commands = [];
  if (scripts.typecheck) commands.push('npm run typecheck');
  else if (scripts['type-check']) commands.push('npm run type-check');
  if (scripts.build) commands.push('npm run build');
  if (scripts.test) commands.push('npm test');
  return commands;
}

function isPublishable(target) {
  const pkg = readJson(path.join(target, 'package.json'));
  return Boolean(pkg && pkg.private !== true);
}

function listedInNpmIgnore(target, name) {
  for (const file of ['.npmignore', '.gitignore']) {
    const body = fs.existsSync(path.join(target, file)) ? fs.readFileSync(path.join(target, file), 'utf8') : '';
    if (body.split('\n').some((line) => {
      const t = line.trim();
      return t === name || t === `${name}/` || t === `/${name}` || t === `/${name}/` || t === `${name}/**`;
    })) return true;
  }
  return false;
}

function packExcludesAgentDirs(target) {
  const pkg = readJson(path.join(target, 'package.json')) || {};
  const agentDirs = ['.ai', '.claude', '.cursor', '.codex'];
  if (Array.isArray(pkg.files) && pkg.files.length) {
    return agentDirs.every((dir) => !pkg.files.some((entry) => {
      const e = String(entry).replace(/^\.\//, '').replace(/\/$/, '');
      return e === dir || e.startsWith(dir + '/') || e === '*' || e === '**';
    }));
  }
  return agentDirs.every((dir) => listedInNpmIgnore(target, dir));
}

function skillDestinations(args) {
  if (args.skillsDir) return [args.skillsDir];
  const harness = args.harness || 'claude';
  if (harness === 'all') return Object.values(HARNESS_DIRS);
  if (!HARNESS_DIRS[harness]) {
    console.error('Unknown --harness. Use claude, cursor, codex or all.');
    process.exit(1);
  }
  return [HARNESS_DIRS[harness]];
}

function installSkills(target, skillsDir) {
  const dest = path.join(target, skillsDir);
  fs.mkdirSync(dest, { recursive: true });
  for (const retired of ['om-sdd-discover', 'om-sdd-secure', 'om-sdd-validate', 'om-sdd-archive']) {
    if (fs.existsSync(path.join(dest, retired))) {
      fs.rmSync(path.join(dest, retired), { recursive: true, force: true });
      console.log(`Removed retired skill ${retired}`);
    }
  }
  for (const name of fs.readdirSync(path.join(here, 'skills'))) {
    fs.rmSync(path.join(dest, name), { recursive: true, force: true });
    fs.cpSync(path.join(here, 'skills', name), path.join(dest, name), { recursive: true });
  }
  return dest;
}

function persistConfig(target, patch) {
  const configPath = path.join(target, '.ai', 'agentic.config.json');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const current = readJson(configPath) || { baseBranch: 'main', validation: { commands: [] } };
  const next = { ...current, ...patch };
  if (patch.mockup) next.mockup = { ...(current.mockup || {}), ...patch.mockup };
  if (patch.locks) next.locks = { ...(current.locks || {}), ...patch.locks };
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2) + '\n');
  return next;
}

const args = parseArgs(process.argv.slice(2));
const target = args.target;

if (!target || !fs.existsSync(path.join(target, '.git'))) {
  console.error('Usage: node install.mjs <path to a git repository> [--skills-dir .claude/skills] [--harness claude|cursor|codex|all] [--host-app <path>] [--globals <path>]');
  process.exit(1);
}

const destinations = skillDestinations(args);
let lastDest = null;
for (const skillsDir of destinations) lastDest = installSkills(target, skillsDir);

const repoKind = detectRepoKind(target);
const detected = detectValidationCommands(target);
const configPath = path.join(target, '.ai', 'agentic.config.json');
const existing = readJson(configPath);
const hadCommands = Boolean(existing && existing.validation && (existing.validation.commands || []).length);

const patch = { repoKind };
if (args.hostApp) patch.hostAppPath = args.hostApp;
if (args.globals) patch.mockup = { globals: args.globals };
else if (args.hostApp) {
  const hostRoot = path.isAbsolute(args.hostApp) ? args.hostApp : path.resolve(target, args.hostApp);
  const hostGlobals = [
    path.join(hostRoot, 'apps/mercato/src/app/globals.css'),
    path.join(hostRoot, 'src/app/globals.css'),
  ].find((p) => fs.existsSync(p));
  if (hostGlobals) patch.mockup = { globals: hostGlobals };
}
if (!existing) {
  patch.baseBranch = 'main';
  patch.validation = { commands: detected };
} else if (!hadCommands && detected.length) {
  patch.validation = { ...(existing.validation || {}), commands: detected };
}

const config = persistConfig(target, patch);

const init = spawnSync('node', [path.join(lastDest, 'om-sdd', 'scripts', 'sdd.mjs'), 'init'], { cwd: target, encoding: 'utf8' });
if (init.status !== 0) { console.error(init.stdout + init.stderr); process.exit(1); }

console.log(`Skills installed in ${destinations.map((d) => path.join(target, d)).join(', ')}`);
console.log(`Repository kind: ${repoKind}`);
console.log('State script and conventions vendored in .ai/sdd/');
if (!(config.validation && (config.validation.commands || []).length)) {
  console.log('Next: list the commands CI runs in .ai/agentic.config.json under validation.commands. Implementation cannot be recorded without them.');
} else if (!hadCommands && detected.length) {
  console.log(`Detected validation.commands: ${detected.join(', ')}`);
}

if (isPublishable(target) && !packExcludesAgentDirs(target)) {
  console.warn('Warning: this package looks publishable, but .ai/, .claude/, .cursor/ or .codex/ may be included in npm pack. Exclude them with package.json "files" or .npmignore so agent state is not published.');
}

console.log('Commit .ai/ and the skills on your base branch, then start with the om-sdd skill.');
