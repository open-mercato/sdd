// End-to-end tests of the state script. Each test builds a throwaway git repository and drives
// sdd.mjs the way an agent and a human would.   Run: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'skills', 'om-sdd', 'scripts', 'sdd.mjs');

const SPEC = `# Export
## TLDR
x
## Requirements
### Capability: orders
#### ADDED Requirement: Export
##### AC-1: Filter respected
- WHEN filtered
- THEN only filtered rows
##### AC-2: Limit
- WHEN more than the limit
- THEN rejected
## Security
### Threats
#### T-1: Another organization exports orders (Information disclosure, high)
- Decision: mitigate
- Test: SEC-1
### Security criteria
##### SEC-1: Other organization gets 404
- WHEN a
- THEN b
## Plan
### Phase 1: API
1. filter - delivers AC-1, SEC-1 - test: test/a.test.js
### Phase 2: Limit
1. limit - delivers AC-2 - test: test/a.test.js
`;

function repo(commands = ['true']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-'));
  const sh = (cmd, opts = {}) => spawnSync(cmd, { shell: true, cwd: dir, encoding: 'utf8', ...opts });
  sh('git init -q -b main . && git config user.email t@example.test && git config user.name T');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'test'));
  fs.mkdirSync(path.join(dir, '.ai'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(dir, '.ai', 'agentic.config.json'), JSON.stringify({ baseBranch: 'main', validation: { commands } }));
  sh(`node ${SCRIPT} init`);
  sh('git add -A && git commit -qm init');
  const sdd = (args, extra = {}) => {
    const r = spawnSync('node', [path.join(dir, '.ai', 'sdd', 'sdd.mjs'), ...args], { cwd: extra.cwd || dir, encoding: 'utf8', env: { ...process.env, ...(extra.env || {}) } });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
  };
  const api = {
    dir, sh, sdd,
    change: () => fs.readdirSync(path.join(dir, '.ai', 'specs')).find((n) => /^\d{4}-/.test(n)),
    file: (name, body) => { const f = path.join(dir, '.ai', 'specs', api.change(), name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); },
    state: () => JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'specs', api.change(), 'change.json'), 'utf8')),
    approve: (stage) => sdd(['approve', stage, '--by', 'tester'], { env: { SDD_NONINTERACTIVE_APPROVAL: api.change() } }),
    commit: (msg = 'wip') => sh(`git add -A && git commit -qm "${msg}"`),
  };
  return api;
}

// Writes the spec and its review and records the spec stage, waiting for approval.
function specced(r, spec = SPEC) {
  r.file('spec.md', spec);
  r.file('review.md', 'Verdict: go\n');
  const out = r.sdd(['done', 'spec']);
  assert.equal(out.code, 0, out.out);
}

// Brings a no-UI feature to an approved spec: spec, security and review done.
function validated(r) {
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  specced(r);
  assert.equal(r.approve('spec').code, 0);
  r.commit('spec');
}

function implemented(r) {
  validated(r);
  fs.writeFileSync(path.join(r.dir, 'src', 'a.js'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(r.dir, 'test', 'a.test.js'), "test('AC-1: filter', () => {});\ntest('AC-2: limit', () => {});\ntest('SEC-1: other org', () => {});\n");
  r.commit('step 1');
  assert.equal(r.sdd(['step', 'done', '1.1']).code, 0);
  r.commit('step 2');
  assert.equal(r.sdd(['step', 'done', '2.1']).code, 0);
  assert.equal(r.sdd(['run-gate']).code, 0);
  assert.equal(r.sdd(['done', 'implement']).code, 0);
}

test('new on the base branch creates the change branch and works from a subdirectory', () => {
  const r = repo();
  fs.mkdirSync(path.join(r.dir, 'packages', 'app'), { recursive: true });
  const out = r.sdd(['new', 'export', '--track', 'feature', '--no-ui'], { cwd: path.join(r.dir, 'packages', 'app') });
  assert.equal(out.code, 0, out.out);
  assert.equal(r.sh('git branch --show-current').stdout.trim(), 'feat/export');
  assert.equal(r.state().branch, 'feat/export');
  assert.equal(r.state().stages.mockup.status, 'skipped');
});

test('state cannot be recorded from another branch', () => {
  const r = repo();
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  r.file('spec.md', SPEC);
  r.sh('git switch -q -c other');
  const out = r.sdd(['done', 'spec']);
  assert.equal(out.code, 1);
  assert.match(out.out, /lives on branch "feat\/export"/);
});

test('approve needs a person: refused without a terminal, visible when non-interactive', () => {
  const r = repo();
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  specced(r);
  const refused = r.sdd(['approve', 'spec', '--by', 'agent']);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /human decision/);
  assert.equal(r.state().stages.spec.status, 'in_review');
  assert.equal(r.approve('spec').code, 0);
  assert.equal(r.state().stages.spec.via, 'non-interactive');
  assert.match(r.sdd(['status']).out, /non-interactive approval/);
});

test('a spec with open questions, no criteria or an uncovered criterion cannot be approved', () => {
  const r = repo();
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  r.file('spec.md', SPEC.replace('## Requirements', '## Open Questions\n- Q1: which columns?\n## Requirements'));
  assert.match(r.approve('spec').out, /open question/);
  r.file('spec.md', SPEC.replace('1. limit - delivers AC-2 - test: test/a.test.js', '1. limit - test: test/a.test.js'));
  assert.match(r.approve('spec').out, /AC-2 is not covered/);
  r.file('spec.md', SPEC.replace(/### Phase 1[\s\S]*$/, '- do everything\n'));
  assert.match(r.approve('spec').out, /no numbered steps/);
});

test('editing the spec after approval makes every later stage stale', () => {
  const r = repo();
  validated(r);
  assert.equal(r.sdd(['gate', 'implement']).code, 0);
  r.file('spec.md', SPEC + '\n<!-- edited -->\n');
  const gate = r.sdd(['gate', 'implement']);
  assert.equal(gate.code, 1);
  assert.match(gate.out, /spec is stale/);
  assert.match(r.sdd(['status']).out, /spec\s+stale/);
});

test('a pinned requirements document that changes makes the spec stale until it is approved again', () => {
  const r = repo();
  fs.mkdirSync(path.join(r.dir, 'docs'));
  fs.writeFileSync(path.join(r.dir, 'docs', 'prd.md'), '# PRD v1\n');
  assert.match(r.sdd(['new', 'export', '--track', 'quick', '--source', 'docs/prd.md']).out, /--source belongs to a feature/);
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui', '--source', 'docs/prd.md']);
  specced(r);
  assert.equal(r.approve('spec').code, 0);
  fs.writeFileSync(path.join(r.dir, 'docs', 'prd.md'), '# PRD v2\n');
  assert.match(r.sdd(['status']).out, /spec\s+stale/);
  assert.equal(r.sdd(['gate', 'implement']).code, 1);
  assert.equal(r.approve('spec').code, 0);
  assert.match(r.sdd(['status']).out, /spec\s+approved/);
});

test('the spec stage needs a complete Security section with every SEC criterion planned', () => {
  const r = repo();
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  r.file('review.md', 'Verdict: go\n');
  r.file('spec.md', SPEC.replace(/## Security[\s\S]*?## Plan/, '## Plan').replace(', SEC-1', ''));
  assert.match(r.sdd(['done', 'spec']).out, /no "## Security" section/);
  r.file('spec.md', SPEC.replace('- Test: SEC-1', '- Control: none yet'));
  assert.match(r.sdd(['done', 'spec']).out, /names no SEC criterion/);
  r.file('spec.md', SPEC.replace(', SEC-1', ''));
  assert.match(r.sdd(['done', 'spec']).out, /SEC-1 is not covered by any step/);
  r.file('spec.md', SPEC.replace(/## Security[\s\S]*?## Plan/, '## Security\nSurface: none - read-only report on existing data\n## Plan').replace(', SEC-1', ''));
  assert.equal(r.sdd(['done', 'spec']).code, 0);
});

test('an accepted risk is approved together with the spec', () => {
  const r = repo();
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  specced(r, SPEC.replace('### Security criteria', '#### T-2: Slow export (Denial of service, low)\n- Decision: accept\n- Reason: internal\n### Security criteria'));
  const out = r.approve('spec');
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /accepts the risks in T-2/);
  assert.deepEqual(r.state().stages.spec.accepted, ['T-2']);
});

test('the spec stage needs a review whose verdict is not no-go', () => {
  const r = repo();
  r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  r.file('spec.md', SPEC);
  assert.match(r.sdd(['done', 'spec']).out, /review\.md is missing/);
  r.file('review.md', '**Verdict: no-go.** One Critical left after two rounds.\n');
  assert.match(r.sdd(['done', 'spec']).out, /says no-go/);
  r.file('review.md', 'Verdict: conditional\n- add an index on orders.org_id\n');
  assert.equal(r.sdd(['done', 'spec']).code, 0);
  assert.equal(r.state().stages.spec.review, 'conditional');
  assert.equal(r.approve('spec').code, 0);
  assert.equal(r.state().stages.spec.review, 'conditional');
  assert.match(r.sdd(['status']).out, /Next: om-sdd-implement/);
});


test('steps are recorded in phase order and implement needs every step and a green gate', () => {
  const r = repo();
  validated(r);
  assert.match(r.sdd(['step', 'done', '2.1']).out, /earlier phase first/);
  r.commit('one');
  assert.equal(r.sdd(['step', 'done', '1.1']).code, 0);
  assert.match(r.sdd(['done', 'implement']).out, /plan steps still open: 2\.1/);
  assert.equal(r.sdd(['step', 'done', '2.1']).code, 0);
  assert.match(r.sdd(['done', 'implement']).out, /no green validation run/);
  assert.equal(r.sdd(['run-gate']).code, 0);
  assert.equal(r.sdd(['done', 'implement']).code, 0);
});

test('a gate recorded for older code does not count', () => {
  const r = repo();
  implemented(r);
  fs.writeFileSync(path.join(r.dir, 'src', 'a.js'), 'export const a = 3;\n');
  assert.match(r.sdd(['status']).out, /gate not green for the current code/);
});

test('an interrupted gate run continues from the first command that has not passed', () => {
  const r = repo(['true', 'test -f go.flag', 'true']);
  validated(r);
  const first = r.sdd(['run-gate']);
  assert.equal(first.code, 1);
  fs.writeFileSync(path.join(r.dir, 'go.flag'), '');
  r.sh('echo go.flag >> .git/info/exclude');
  const second = r.sdd(['run-gate']);
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /recorded earlier for this code/);
});

test('a branch cannot shorten its own gate', () => {
  const r = repo(['true', 'true']);
  validated(r);
  fs.writeFileSync(path.join(r.dir, '.ai', 'agentic.config.json'), JSON.stringify({ baseBranch: 'main', validation: { commands: ['true'] } }));
  const out = r.sdd(['run-gate']);
  assert.equal(out.code, 1);
  assert.match(out.out, /differ from main/);
  assert.match(r.sdd(['diff-signals']).out, /gate configuration was changed/);
});

test('evidence needs a test naming each acceptance and security criterion', () => {
  const r = repo();
  implemented(r);
  assert.equal(r.sdd(['evidence']).code, 0);
  fs.writeFileSync(path.join(r.dir, 'test', 'a.test.js'), "test('AC-1: filter', () => {});\n");
  const out = r.sdd(['evidence']);
  assert.equal(out.code, 1);
  assert.match(out.out, /Missing evidence: AC-2, SEC-1/);
});

test('verify pass is refused without evidence and must match verify.md', () => {
  const r = repo();
  implemented(r);
  r.commit('impl');
  assert.match(r.sdd(['done', 'verify', '--verdict', 'pass']).out, /missing or states no verdict/);
  r.file('verify.md', 'Verdict: pass\n');
  assert.equal(r.sdd(['done', 'verify', '--verdict', 'pass']).code, 0);
});

test('a failed verify sends the change back to implement', () => {
  const r = repo();
  implemented(r);
  r.file('verify.md', 'Verdict: fail\n');
  assert.equal(r.sdd(['done', 'verify', '--verdict', 'fail']).code, 0);
  assert.equal(r.state().stages.implement.status, 'in_progress');
  assert.match(r.sdd(['status']).out, /Next: om-sdd-implement/);
});

test('a spec edited after implementation blocks verify and ship', () => {
  const r = repo();
  implemented(r);
  r.file('spec.md', SPEC + '\n<!-- changed -->\n');
  const out = r.sdd(['gate', 'verify']);
  assert.equal(out.code, 1);
  assert.match(out.out, /spec is stale/);
});

test('code changed after verification blocks ship', () => {
  const r = repo();
  implemented(r);
  r.file('verify.md', 'Verdict: pass\n');
  assert.equal(r.sdd(['done', 'verify', '--verdict', 'pass']).code, 0);
  assert.match(r.sdd(['gate', 'ship']).out, /Gate open/);
  fs.writeFileSync(path.join(r.dir, 'src', 'a.js'), 'export const a = 99;\n');
  assert.match(r.sdd(['gate', 'ship']).out, /changed after verification/);
});

test('ship needs the capability file and the threat model to cite the change', () => {
  const r = repo();
  implemented(r);
  r.file('verify.md', 'Verdict: pass\n');
  r.sdd(['done', 'verify', '--verdict', 'pass']);
  const out = r.sdd(['done', 'ship']);
  assert.match(out.out, /capabilities\/orders\.md is missing/);
  assert.match(out.out, /threat-model\.md is missing/);
  const specs = path.join(r.dir, '.ai', 'specs');
  fs.mkdirSync(path.join(specs, 'security'), { recursive: true });
  fs.writeFileSync(path.join(specs, 'capabilities', 'orders.md'), `# Capability: orders\nSource: ${r.change()}\n`);
  fs.writeFileSync(path.join(specs, 'security', 'threat-model.md'), `# Threat model\nSource: ${r.change()}\n`);
  assert.equal(r.sdd(['done', 'ship']).code, 0);
  assert.match(r.sdd(['status']).out, /the change is shipped/);
});


test('diff-signals reports what the branch added, and skill files are not noise', () => {
  const r = repo();
  fs.mkdirSync(path.join(r.dir, '.claude', 'skills'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'skills'), path.join(r.dir, '.claude', 'skills'), { recursive: true });
  r.commit('skills');
  validated(r);
  assert.doesNotMatch(r.sdd(['diff-signals']).out, /blocker|major/);
  fs.writeFileSync(path.join(r.dir, 'src', 'b.js'), 'export function b() { console.log(1); }\nconst apiKey = "sk_live_abcdefghijklmnop1234";\n');
  fs.writeFileSync(path.join(r.dir, 'src', 'View.jsx'), '<button data-sdd-id="orders.export">Export</button>\n');
  const out = r.sdd(['diff-signals']).out;
  assert.match(out, /\[blocker\] Mockup markup/);
  assert.match(out, /\[blocker\] Possible secret/);
  assert.match(out, /\[major\] Source changed but no test file/);
  assert.match(out, /\[minor\] Debug output/);
});

test('a plan rewritten after steps were recorded resets progress', () => {
  const r = repo();
  validated(r);
  r.commit('one');
  r.sdd(['step', 'done', '1.1']);
  r.file('spec.md', SPEC.replace('1. filter - delivers AC-1', '1. filter differently - delivers AC-1'));
  assert.match(r.sdd(['plan']).out, /earlier progress no longer counts/);
  assert.match(r.sdd(['plan']).out, /0\/2 steps done/);
});

test('a verifier can correct its report and record again while the code is unchanged', () => {
  const r = repo();
  implemented(r);
  r.file('verify.md', 'Verdict: fail\n');
  assert.equal(r.sdd(['done', 'verify', '--verdict', 'fail']).code, 0);
  r.file('verify.md', 'Verdict: fail\n\nWording corrected.\n');
  assert.equal(r.sdd(['done', 'verify', '--verdict', 'fail']).code, 0);
});

// ---------- tracks ----------

const CHANGE = `# Move the export button
## Why
Users miss it below the table.
##### AC-1 (ui): Export sits in the page header
- WHEN the orders list opens
- THEN Export is in the header actions
`;

const BUG = `# Export ignores the status filter
## Reproduction
Filter by status, export: all statuses come back. test/bug.test.js
## Root cause
src/a.js builds the query before the filter is applied.
## Blast radius
Searched for the same query builder: only the export uses it.
##### AC-1: Export respects the status filter
- WHEN the list is filtered by status and exported
- THEN only rows with that status are exported
## Follow-ups
- None
`;

test('a change needs a track, and the track names the branch and the next skill', () => {
  const r = repo();
  assert.match(r.sdd(['new', 'export']).out, /--track quick\|feature\|bug/);
  assert.equal(r.sdd(['new', 'export-fix', '--track', 'bug']).code, 0);
  assert.equal(r.sh('git branch --show-current').stdout.trim(), 'fix/export-fix');
  assert.match(r.sdd(['status']).out, /Next: om-sdd-fix/);
  assert.deepEqual(Object.keys(r.state().stages), ['diagnose', 'implement', 'verify', 'ship']);
});

test('a quick change goes from change.md to shipped with no approval', () => {
  const r = repo();
  r.sdd(['new', 'move-export', '--track', 'quick']);
  assert.match(r.sdd(['status']).out, /Next: om-sdd-quick/);
  r.file('change.md', CHANGE.replace('##### AC-1', '##### AC-2: a\n##### AC-3: b\n##### AC-4: c\n##### AC-1'));
  assert.match(r.sdd(['check']).out, /at most 3: run escalate feature/);
  r.file('change.md', CHANGE);
  fs.writeFileSync(path.join(r.dir, 'src', 'a.js'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(r.dir, 'test', 'a.test.js'), "test('AC-1: export in header', () => {});\n");
  r.commit('move');
  assert.equal(r.sdd(['run-gate']).code, 0);
  const done = r.sdd(['done', 'implement']);
  assert.equal(done.code, 0, done.out);
  assert.match(r.approve('spec').out, /no approval stage/);
  r.file('verify.md', 'Verdict: pass\n');
  assert.match(r.sdd(['done', 'verify', '--verdict', 'pass']).out, /no evidence for AC-1/, 'a (ui) criterion needs its screenshot');
  r.file('screenshots/AC-1-header.png', 'png');
  assert.equal(r.sdd(['done', 'verify', '--verdict', 'pass']).code, 0);
  assert.equal(r.sdd(['done', 'ship']).code, 0);
  assert.match(r.sdd(['status']).out, /the change is shipped/);
});

test('a quick change that touches a risk area must become a feature, and keeps its code', () => {
  const r = repo();
  r.sdd(['new', 'move-export', '--track', 'quick']);
  r.file('change.md', CHANGE);
  fs.mkdirSync(path.join(r.dir, 'src', 'auth'));
  fs.writeFileSync(path.join(r.dir, 'src', 'auth', 'session.js'), 'export const s = 1;\n');
  fs.writeFileSync(path.join(r.dir, 'test', 'a.test.js'), "test('AC-1: x', () => {});\n");
  r.commit('move');
  assert.equal(r.sdd(['run-gate']).code, 0);
  const out = r.sdd(['done', 'implement']);
  assert.equal(out.code, 1);
  assert.match(out.out, /not a quick change: it touches a risk area .*src\/auth\/session\.js/);
  assert.match(out.out, /escalate feature/);
  assert.equal(r.sdd(['escalate', 'feature']).code, 0);
  assert.equal(r.state().track, 'feature');
  assert.equal(r.state().escalatedFrom, 'quick');
  const status = r.sdd(['status']).out;
  assert.match(status, /feature \(escalated from quick\)/);
  assert.match(status, /Next: om-sdd-spec/);
  assert.ok(fs.existsSync(path.join(r.dir, 'src', 'auth', 'session.js')));
});

test('a bug is reproduced red before the fix and green after it', () => {
  const r = repo();
  r.sdd(['new', 'export-filter', '--track', 'bug']);
  assert.match(r.sdd(['done', 'diagnose']).out, /bug\.md is missing/);
  r.file('bug.md', BUG.replace(/## Root cause\n.*\n/, ''));
  assert.match(r.sdd(['done', 'diagnose']).out, /no "## Root cause" section/);
  r.file('bug.md', BUG);
  assert.match(r.sdd(['done', 'diagnose']).out, /no failing reproduction recorded/);
  assert.match(r.sdd(['gate', 'implement']).out, /diagnose is not done/);
  fs.writeFileSync(path.join(r.dir, 'ok.flag'), '');
  assert.match(r.sdd(['repro', '--command', 'test -f ok.flag']).out, /does not show the bug/);
  fs.rmSync(path.join(r.dir, 'ok.flag'));
  assert.match(r.sdd(['repro', '--command', 'test -f fixed.flag']).out, /Reproduced/);
  assert.equal(r.sdd(['done', 'diagnose']).code, 0);
  assert.match(r.sdd(['repro']).out, /Still failing/);
  fs.writeFileSync(path.join(r.dir, 'fixed.flag'), '');
  fs.writeFileSync(path.join(r.dir, 'test', 'a.test.js'), "test('AC-1: status filter', () => {});\n");
  assert.match(r.sdd(['repro']).out, /passes on the current code/);
  assert.equal(r.sdd(['run-gate']).code, 0);
  r.file('bug.md', BUG.replace('- None', '- The CSV import has the same builder'));
  assert.match(r.sdd(['done', 'implement']).out, /follow-up without an issue link: The CSV import/);
  r.file('bug.md', BUG.replace('- None', '- The CSV import has the same builder: #42'));
  const done = r.sdd(['done', 'implement']);
  assert.equal(done.code, 0, done.out);
  assert.match(r.sdd(['status']).out, /red before the fix, green now/);
  assert.match(r.sdd(['repro', '--command', 'true']).out, /already under way/);
});

test('a bug that cannot be reproduced says so, with what was tried', () => {
  const r = repo();
  r.sdd(['new', 'flaky-export', '--track', 'bug']);
  r.file('bug.md', BUG);
  assert.match(r.sdd(['done', 'diagnose', '--unreproducible']).out, /needs --reason/);
  assert.equal(r.sdd(['done', 'diagnose', '--unreproducible', '--reason', 'tried 3 browsers and seed data']).code, 0);
  assert.match(r.sdd(['status']).out, /not reproduced \(tried 3 browsers and seed data\)/);
  assert.match(r.sdd(['plan']).out, /no plan/);
});

test('repro rejects exit 127 and 126 so a missing command is not a reproduction', () => {
  const r = repo();
  r.sdd(['new', 'missing-cmd', '--track', 'bug']);
  r.file('bug.md', BUG);
  const missing = r.sdd(['repro', '--command', 'sdd-definitely-not-a-command-xyz']);
  assert.equal(missing.code, 1);
  assert.match(missing.out, /could not be executed \(exit 127/);
  assert.equal(r.state().repro, undefined);
  fs.writeFileSync(path.join(r.dir, 'norexec.sh'), '#!/bin/sh\nexit 0\n');
  fs.chmodSync(path.join(r.dir, 'norexec.sh'), 0o644);
  const denied = r.sdd(['repro', '--command', './norexec.sh']);
  assert.equal(denied.code, 1);
  assert.match(denied.out, /could not be executed \(exit 126/);
  assert.equal(r.state().repro, undefined);
});

test('new refuses a non-base branch unless --here is passed', () => {
  const r = repo();
  r.sh('git switch -q -c feat/already-going');
  const refused = r.sdd(['new', 'export', '--track', 'feature', '--no-ui']);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /not the base branch/);
  assert.match(refused.out, /--here/);
  assert.equal(r.sh('git branch --show-current').stdout.trim(), 'feat/already-going');
  const attached = r.sdd(['new', 'export', '--track', 'feature', '--no-ui', '--here']);
  assert.equal(attached.code, 0, attached.out);
  assert.equal(r.state().branch, 'feat/already-going');
});

test('new warns when the working tree is dirty before creating a branch', () => {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'src', 'a.js'), 'export const a = 9;\n');
  const out = r.sdd(['new', 'export', '--track', 'quick', '--no-ui']);
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /uncommitted changes/);
  assert.match(out.out, /src\/a\.js/);
});

test('locks.enforce refuses a mutating command without a matching lock-id', () => {
  const r = repo();
  const cfg = JSON.parse(fs.readFileSync(path.join(r.dir, '.ai', 'agentic.config.json'), 'utf8'));
  cfg.locks = { enforce: true };
  fs.writeFileSync(path.join(r.dir, '.ai', 'agentic.config.json'), JSON.stringify(cfg));
  r.commit('enforce');
  const refused = r.sdd(['new', 'export', '--track', 'quick', '--no-ui']);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /locks\.enforce is true/);
  const acquired = r.sdd(['lock', 'acquire', 'change:export', '--owner', 'tester', '--ttl', '60']);
  assert.equal(acquired.code, 0, acquired.out);
  const id = (acquired.out.match(/lock-id: (\S+)/) || [])[1];
  const started = r.sdd(['new', 'export', '--track', 'quick', '--no-ui', '--lock-id', id]);
  assert.equal(started.code, 0, started.out);
});

test('a quick change that adds a permission check in an ordinary file is not quick either', () => {
  const r = repo();
  r.sdd(['new', 'rename-company', '--track', 'quick', '--no-ui']);
  r.file('change.md', '# Rename\n##### AC-1: managers rename companies\n- WHEN a\n- THEN b\n');
  fs.writeFileSync(path.join(r.dir, 'src', 'a.js'), "export const a = 1;\nexport function rename(ctx) { requireFeature(ctx, 'orders.manage'); }\n");
  fs.writeFileSync(path.join(r.dir, 'test', 'a.test.js'), "test('AC-1: rename', () => {});\n");
  r.commit('rename');
  assert.equal(r.sdd(['run-gate']).code, 0);
  assert.match(r.sdd(['done', 'implement']).out, /touches a risk area .*src\/a\.js/);
});
