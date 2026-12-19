#!/usr/bin/env node
// Starts a static, clickable prototype in a change's mockup/ folder from the Open Mercato backend kit:
// page template, kit stylesheets, navigation engine and tokens generated from the app's globals.css.
//
//   node init-prototype.mjs --change <change folder> [--globals apps/mercato/src/app/globals.css]
//
// Refuses to overwrite a prototype that exists: reviewers' comments are anchored to its screens.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildTokens, repoRoot, resolveGlobals } from './sync-tokens.mjs'

const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ASSETS_DIR = join(SKILL_DIR, 'prototype')
const COPIED = ['components.css', 'screens.css', 'prototype.css', 'prototype.js']
const RENDERED = ['index.html']

export function parseInitArguments(args) {
  const out = { change: null, globals: null }
  for (let i = 0; i < args.length; i += 1) {
    const value = args[i + 1]
    if ((args[i] === '--change' || args[i] === '--globals') && value && !value.startsWith('--')) {
      out[args[i].slice(2)] = value
      i += 1
    } else throw new Error('Usage: init-prototype.mjs --change <change folder> [--globals <globals.css>]')
  }
  if (!out.change) throw new Error('Usage: init-prototype.mjs --change <change folder> [--globals <globals.css>]')
  return out
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
}

function render(filename, replacements) {
  let content = readFileSync(join(ASSETS_DIR, filename), 'utf8')
  for (const [placeholder, value] of Object.entries(replacements)) content = content.replaceAll(`{{${placeholder}}}`, value)
  return content
}

export function initializePrototype({ change, globals = null }, options = {}) {
  const root = options.root || repoRoot()
  const changeDir = resolve(change)
  const stateFile = join(changeDir, 'change.json')
  if (!existsSync(stateFile)) throw new Error(`Not a change folder (no change.json): ${change}`)
  const inside = relative(realpathSync(root), realpathSync(changeDir))
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('The change folder must be inside the repository.')

  const state = JSON.parse(readFileSync(stateFile, 'utf8'))
  const id = state.id || basename(changeDir)
  const mockupDir = join(changeDir, 'mockup')
  mkdirSync(mockupDir, { recursive: true })
  const existing = [...COPIED, ...RENDERED, 'tokens.css'].filter((f) => existsSync(join(mockupDir, f)))
  if (existing.length) throw new Error(`A prototype already exists in ${relative(root, mockupDir)} (${existing.join(', ')}). Edit it; do not start over.`)

  const resolved = options.globalsPath
    ? { path: options.globalsPath, source: globals || options.globalsPath }
    : resolveGlobals({ explicit: globals, root })
  const tokens = (options.buildTokens || buildTokens)(resolved.path, ASSETS_DIR, resolved.source, {
    root,
    hintGlobals: resolved.fallback ? null : (globals ? resolved.source : (resolved.source !== 'apps/mercato/src/app/globals.css' ? resolved.source : null)),
  })
  const replacements = {
    CHANGE: escapeHtml(id),
    TITLE: escapeHtml(state.title || id),
    SPEC: escapeHtml(relative(root, join(changeDir, 'spec.md'))),
  }

  // Write everything into a staging folder first, so a failure never leaves half a prototype behind.
  const staging = mkdtempSync(join(mockupDir, '.staging-'))
  try {
    for (const f of COPIED) copyFileSync(join(ASSETS_DIR, f), join(staging, f))
    for (const f of RENDERED) writeFileSync(join(staging, f), render(f, replacements), 'utf8')
    writeFileSync(join(staging, 'tokens.css'), tokens, 'utf8')
    for (const f of [...COPIED, ...RENDERED, 'tokens.css']) renameSync(join(staging, f), join(mockupDir, f))
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return relative(root, mockupDir)
}

function isCli() {
  if (!process.argv[1]) return false
  try { return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url)) }
  catch { return resolve(process.argv[1]) === fileURLToPath(import.meta.url) }
}

if (isCli()) {
  try {
    const dir = initializePrototype(parseInitArguments(process.argv.slice(2)))
    console.log(`Prototype ready: ${dir}/index.html`)
    console.log('Next: read references/screen-patterns.md, then build one .screen section per screen in the inventory.')
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
}
