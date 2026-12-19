# Open Mercato SDD

A spec-driven development workflow for coding agents: eight skills and one state script. A request goes in; a verified pull request and an updated description of the system come out. How much process it gets depends on what it is: a moved button, a bug or a feature.

**Status: preview.** The state script and the review server are covered by automated tests. The skills have been exercised by agents on a small example repository only; see [docs/test-results.md](docs/test-results.md) for what was and was not tested.

## Three tracks

The entry skill `om-sdd` reads the request and the code, picks a track and starts the change on its own branch.

| Track | When | Stages | Human steps |
|-------|------|--------|-------------|
| quick | small, no risk area: a moved button, a label, a style fix | implement (`om-sdd-quick`, a few-line `change.md`) → verify → ship | merge |
| bug | existing behavior differs from what was intended | diagnose (`om-sdd-fix`: failing test, root cause, blast radius) → implement (`om-sdd-fix`) → verify → ship | merge |
| feature | everything else | spec (`om-sdd-spec`) → mockup (`om-sdd-mockup`) → implement (`om-sdd-implement`) → verify → ship | approve spec, approve mockup, merge |

`om-sdd-verify` and `om-sdd-ship` serve all three.

- **The quick track is checked, not trusted.** The script refuses to record a quick change whose diff touches authentication, permissions, tenancy, money or migrations, changes a schema or dependencies, removes a public export, or spans more than eight source files. `escalate feature` moves it to the feature track; the code stays.
- **A bug is red before green.** `repro` records a failing reproduction before the fix and requires it to pass after. `bug.md` names the root cause and where else the same cause occurs; what the fix leaves needs an issue before the change is recorded.
- **A feature is one spec.** Scope, acceptance criteria, threats with `SEC-n` criteria, a performance budget and the plan are one document, reviewed once for correctness, security and performance, with fixed severities and at most two rounds, then approved once. Separate discovery, threat-modeling and readiness stages used to send approved specs around a loop for hours.

## Install

```
node install.mjs /path/to/your/repo
node install.mjs /path/to/module --harness cursor --host-app /path/to/open-mercato
```

This copies the skills into `.claude/skills/` (or `.cursor/skills` / `.codex/skills` with `--harness`), vendors the state script and the conventions into `.ai/sdd/`, and creates `.ai/agentic.config.json` if there is none. The installer records `repoKind` (`monorepo`, `external-module` or `app`), optional `hostAppPath` and `mockup.globals`, and fills empty `validation.commands` from `typecheck`, `build` and `test` scripts when they exist. A publishable `package.json` that would pack `.ai/` or the harness folders gets a warning. Then:

1. List the commands CI runs under `validation.commands` in `.ai/agentic.config.json`. Optional `security.commands` (dependency audit, secret scan) run after them.
2. Commit `.ai/` and the skills on your base branch.
3. Ask your agent to use the `om-sdd` skill.

External Open Mercato modules use the same skills. Point `--host-app` or `mockup.globals` at the host app's `globals.css` when you have it; otherwise the mockup kit falls back to its built-in Open Mercato tokens.

## What a person does

The agent does the stage work. `sdd.mjs` holds the state and the gates with no model involved, so a gate cannot be talked past.

On the feature track, two commands belong to a person, typed in a terminal and confirmed with the change id:

```
node .ai/sdd/sdd.mjs approve spec
node .ai/sdd/sdd.mjs approve mockup
```

Outside a terminal `approve` is refused. Automation that must approve sets `SDD_NONINTERACTIVE_APPROVAL=<change id>`; the approval is then recorded and shown in `status` as non-interactive. Merging is always a human decision.

## What the script enforces

| Command | Guarantee |
|---------|-----------|
| `new --track` | one track and one branch per change; state cannot be recorded from another branch. On a non-base branch it refuses unless `--here`. A dirty tree is listed before a branch is created |
| `done implement` (quick) | the diff touches no risk area, schema, dependency or public export and at most eight source files; otherwise `escalate feature` |
| `repro` | a bug's reproduction fails before the fix and passes after it, on the current code. Exit 126 or 127 (not executable / not found) is an error, never "reproduced" |
| `lock` | OS-atomic exclusive locks (`pr:<n>`, `change:<id>`, `area:<scope>`) shared by every worktree of the repository |
| `approve` | pinned to the content of `spec.md`, security included; a later edit makes spec and mockup stale; accepted risks are named and recorded |
| `new --source <file>` | a requirements document is pinned; when it changes, the spec is stale until approved again |
| `plan`, `step next`, `step done` | progress with commits, resumable, phases in order |
| `run-gate` | runs the base branch's validation commands, records the result for the current code, continues after an interruption |
| `diff-signals` | removed exports, destructive migrations, source without tests, silenced checks, possible secrets, leftover mockup markup, a changed gate |
| `evidence` | a test in the branch naming each `AC-n` and `SEC-n`; a screenshot for each `(ui)` criterion |
| `done <stage>` | refuses an incomplete threat model, a criterion or `SEC-n` with no plan step, a missing or no-go review, open steps, a stale gate, missing evidence, a verdict that differs from its report, missing capability files |

## Mockup review

For Open Mercato backend screens, `om-sdd-mockup` builds a static, clickable prototype in the change folder from its kit: tokens generated from the app's `globals.css` (or the built-in fallback when the repository is an external module) and stylesheets that reproduce the backend AppShell, DataTable, CrudForm and Kanban anatomy. It needs no running app and leaves nothing in application code. Other surfaces get a dev-only route built from the app's real components. Either way, one script tag adds the review overlay.

```
node .claude/skills/om-sdd-mockup/scripts/init-prototype.mjs --change .ai/specs/<change>
```
 Reviewers press `C`, click any element and type. Comments land in `mockup/feedback.json` and `mockup/feedback.md` in the change folder, where the agent picks them up: cosmetic comments are fixed in the mockup, anything that changes behavior goes back to the spec.

```
node .claude/skills/om-sdd-mockup/review/server.mjs --change .ai/specs/<change>
```

## Repository layout

```
skills/            the eight skills (SKILL.md each), the state script, the review overlay and server
test/              automated tests of the state script and the review server
examples/mini-erp/ a small multi-tenant app used as a target for agent runs
scenarios/         agent test scenarios: prompts, setups, expected outcomes
docs/              test results
site/              the landing page
install.mjs        installs the skills into a repository
```

## Test

```
npm test                      # state script, locks, installer, mockup kit and review server, 60 tests
```

Agent runs are described in [scenarios/README.md](scenarios/README.md).

## Not covered

This set covers the path from request to verified pull request. It does not cover issue triage, merge queues, dependency audits or pipeline setup, and the threat model in the spec stage is design-level, not a penetration test.
