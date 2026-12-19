#!/usr/bin/env node
// Generates mockup/tokens.css from the application's design tokens, so the prototype kit renders in the
// product's real colors, radii and shadows in both themes. Never edit tokens.css by hand.
//
//   node sync-tokens.mjs [--check] <change folder>/mockup [--globals apps/mercato/src/app/globals.css]
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const SKILL_DIR = resolve(SCRIPT_DIR, '..')
export const DEFAULT_GLOBALS = 'apps/mercato/src/app/globals.css'
export const APP_GLOBALS = 'src/app/globals.css'
export const FALLBACK_GLOBALS = join(SKILL_DIR, 'prototype', 'default-globals.css')
const ASSETS_DIR = join(SKILL_DIR, 'prototype')
const THEME_PREFIXES = ['--shadow-', '--z-index-', '--radius-', '--font-size-']
const BUNDLED_STYLESHEETS = ['components.css', 'screens.css', 'prototype.css']

export function repoRoot(cwd = process.cwd()) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('Run this inside the git repository the mockup belongs to.')
  return r.stdout.trim()
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function readBlock(css, opener) {
  const escapedOpener = opener.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\n)\\s*${escapedOpener}\\s*\\{`).exec(css)
  if (!match) throw new Error(`Could not find the ${opener} block in globals.css.`)
  const openingBrace = match.index + match[0].length - 1

  let depth = 0
  for (let index = openingBrace; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    if (css[index] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(openingBrace + 1, index)
    }
  }
  throw new Error(`The ${opener} block in globals.css is not closed.`)
}

function parseDeclarations(body) {
  return body
    .split(';')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('--'))
    .map((line) => {
      const separator = line.indexOf(':')
      return { name: line.slice(0, separator).trim(), value: line.slice(separator + 1).trim() }
    })
}

function emitDeclarations(declarations, indent = '  ') {
  return declarations.map((declaration) => `${indent}${declaration.name}: ${declaration.value};`).join('\n')
}

function assertTokenGroup(label, declarations, minimum) {
  if (declarations.length < minimum) {
    throw new Error(
      `${label} produced ${declarations.length} tokens; expected at least ${minimum}. ` +
        'The globals.css structure may have changed.',
    )
  }
}

export function assertBundledVariablesResolve(generatedCss, assetsDirectory = ASSETS_DIR) {
  const bundledCss = BUNDLED_STYLESHEETS
    .map((filename) => readFileSync(join(assetsDirectory, filename), 'utf8'))
    .join('\n')
  const defined = new Set()
  const definitionPattern = /(--[A-Za-z0-9_-]+)\s*:/g
  for (const css of [generatedCss, bundledCss]) {
    for (const match of css.matchAll(definitionPattern)) defined.add(match[1])
  }

  const unresolved = new Set()
  for (const match of bundledCss.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)([^)]*)\)/g)) {
    const hasFallback = match[2].trimStart().startsWith(',')
    if (!hasFallback && !defined.has(match[1])) unresolved.add(match[1])
  }
  if (unresolved.size) {
    throw new Error(`Bundled styles reference undefined CSS variables: ${Array.from(unresolved).sort().join(', ')}`)
  }
}

function readAgenticConfig(root) {
  try { return JSON.parse(readFileSync(join(root, '.ai', 'agentic.config.json'), 'utf8')) } catch { return {} }
}

function posixRelative(from, to) {
  const rel = relative(from, to)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return rel.split('\\').join('/')
}

// Machine-specific absolute paths must never land in tokens.css: --check would
// then fail when the same file is named relatively on another machine.
export function displaySource(source, root, globalsPath) {
  if (root && globalsPath) {
    const rel = posixRelative(root, globalsPath)
    if (rel) return rel
  }
  if (source && !isAbsolute(source)) return String(source).split('\\').join('/')
  if (globalsPath) {
    const fallbackRel = posixRelative(SKILL_DIR, globalsPath)
    if (fallbackRel) return fallbackRel
    return basename(globalsPath)
  }
  return source ? basename(source) : DEFAULT_GLOBALS
}

function missingTokensError(source) {
  return new Error(`No design tokens at ${source}. Pass --globals <path to the app's globals.css>, or build the mockup in the app instead.`)
}

// Resolution: explicit --globals → config mockup.globals → monorepo path → app path → built-in fallback.
// An explicit path that does not exist still throws /Pass --globals/, matching the previous contract.
export function resolveGlobals({ explicit = null, root, config } = {}) {
  const cfg = config || (root ? readAgenticConfig(root) : {})
  if (explicit) {
    const abs = isAbsolute(explicit) ? explicit : resolve(root || process.cwd(), explicit)
    if (!existsSync(abs)) throw missingTokensError(explicit)
    return { path: abs, source: displaySource(explicit, root, abs), explicit: true, fallback: false }
  }
  const configured = cfg.mockup && typeof cfg.mockup.globals === 'string' ? cfg.mockup.globals.trim() : ''
  if (configured) {
    const abs = isAbsolute(configured) ? configured : resolve(root || process.cwd(), configured)
    if (!existsSync(abs)) throw missingTokensError(configured)
    return { path: abs, source: displaySource(configured, root, abs), explicit: false, fallback: false }
  }
  const candidates = [DEFAULT_GLOBALS, APP_GLOBALS]
  for (const candidate of candidates) {
    const abs = resolve(root || process.cwd(), candidate)
    if (existsSync(abs)) return { path: abs, source: candidate, explicit: false, fallback: false }
  }
  if (!existsSync(FALLBACK_GLOBALS)) throw missingTokensError(DEFAULT_GLOBALS)
  return {
    path: FALLBACK_GLOBALS,
    source: displaySource('prototype/default-globals.css', SKILL_DIR, FALLBACK_GLOBALS),
    explicit: false,
    fallback: true,
  }
}

export function regenerateHint(target = '<change folder>/mockup', globals = null) {
  const custom = globals && globals !== DEFAULT_GLOBALS
  return `scripts/sync-tokens.mjs ${target}${custom ? ` --globals ${globals}` : ''}`
}

export function buildTokens(globalsPath, assetsDirectory = ASSETS_DIR, source = DEFAULT_GLOBALS, options = {}) {
  if (!existsSync(globalsPath)) throw missingTokensError(source)
  const css = stripComments(readFileSync(globalsPath, 'utf8'))
  const root = parseDeclarations(readBlock(css, ':root'))
  const dark = parseDeclarations(readBlock(css, '.dark'))
  const scales = parseDeclarations(readBlock(css, '@theme inline')).filter((declaration) =>
    THEME_PREFIXES.some((prefix) => declaration.name.startsWith(prefix)),
  )

  assertTokenGroup(':root', root, 60)
  assertTokenGroup('.dark', dark, 40)
  assertTokenGroup('@theme inline', scales, 15)
  if (!root.some((declaration) => declaration.name === '--status-error-bg')) {
    throw new Error('The :root block does not define --status-error-bg.')
  }
  if (!dark.some((declaration) => declaration.name === '--background')) {
    throw new Error('The .dark block does not define --background.')
  }

  const label = displaySource(source, options.root, globalsPath)
  const hintGlobals = options.hintGlobals || (source && source !== DEFAULT_GLOBALS ? source : null)
  const generated = [
    '/* GENERATED — do not edit by hand.',
    ` * Source: ${label}`,
    ` * Regenerate with the om-sdd-mockup skill: ${regenerateHint('<change folder>/mockup', hintGlobals)}`,
    ' */',
    '',
    ':root {',
    '  color-scheme: light;',
    emitDeclarations(root),
    '',
    emitDeclarations(scales),
    '}',
    '',
    '.dark {',
    '  color-scheme: dark;',
    emitDeclarations(dark),
    '}',
    '',
  ].join('\n')
  assertBundledVariablesResolve(generated, assetsDirectory)
  return generated
}

export function parseSyncArguments(args) {
  const out = { checkOnly: false, target: null, globals: null }
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--check') out.checkOnly = true
    else if (args[i] === '--globals' && args[i + 1] && !args[i + 1].startsWith('--')) out.globals = args[++i]
    else if (!args[i].startsWith('--') && !out.target) out.target = args[i]
    else throw new Error('Usage: sync-tokens.mjs [--check] <change folder>/mockup [--globals <globals.css>]')
  }
  if (!out.target) throw new Error('Usage: sync-tokens.mjs [--check] <change folder>/mockup [--globals <globals.css>]')
  return out
}

// The target is a real directory inside the repository, never a symbolic link out of it.
export function resolveMockupTarget(targetArgument, root) {
  const target = resolve(targetArgument)
  if (!existsSync(target) || !statSync(target).isDirectory()) throw new Error(`Mockup directory does not exist: ${targetArgument}`)
  if (lstatSync(target).isSymbolicLink()) throw new Error('Mockup directory must not be a symbolic link.')
  const inside = relative(realpathSync(root), realpathSync(target))
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('Mockup directory must be inside the repository.')
  return realpathSync(target)
}

function tokensComparable(css) {
  return String(css || '').replace(/^\s*\* Source: .*$/m, ' * Source:')
}

function isCli() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  }
}

function main() {
  try {
    const { checkOnly, target: targetArgument, globals: explicitGlobals } = parseSyncArguments(process.argv.slice(2))
    const root = repoRoot()
    const target = resolveMockupTarget(targetArgument, root)
    const outputPath = join(target, 'tokens.css')
    const resolved = resolveGlobals({ explicit: explicitGlobals, root })
    const generated = buildTokens(resolved.path, ASSETS_DIR, resolved.source, {
      root,
      hintGlobals: resolved.fallback ? null : (explicitGlobals ? resolved.source : (resolved.source !== DEFAULT_GLOBALS ? resolved.source : null)),
    })

    if (checkOnly) {
      const current = existsSync(outputPath) ? readFileSync(outputPath, 'utf8') : ''
      if (tokensComparable(current) !== tokensComparable(generated) && current !== generated) {
        const hint = regenerateHint(targetArgument, explicitGlobals || (resolved.source !== DEFAULT_GLOBALS ? resolved.source : null))
        throw new Error(`tokens.css is out of date: ${outputPath}\nRegenerate with: ${hint}`)
      }
      console.log('tokens.css is current.')
      return
    }

    writeFileSync(outputPath, generated, 'utf8')
    const count = (generated.match(/^\s+--/gm) || []).length
    console.log(`Wrote ${outputPath} (${count} tokens).`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
}

if (isCli()) {
  main()
}
