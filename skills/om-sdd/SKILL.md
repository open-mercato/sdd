---
name: om-sdd
description: Entry point for spec-driven development. Sets up SDD in a repository, routes new work to the quick, feature or bug track, shows where a change stands and which skill runs next. Use for "start a change", "fix this bug", "small change", "sdd status", "what's next", or when unsure which om-sdd-* skill applies.
---

# SDD

Three tracks, one change folder, one state file. This skill sets things up and routes; the track skills do the work. The point of routing is that a small change costs a small amount of time: a button that moves does not get a threat model.

## Steps

1. **Set up once per repository.** When `.ai/sdd/sdd.mjs` is missing, run `node <this skill>/scripts/sdd.mjs init`. It vendors the state script and `CONVENTIONS.md` into `.ai/sdd/` so every skill and every teammate uses the same copy. Commit both.
2. **Read `.ai/sdd/CONVENTIONS.md`.**
3. **Existing work:** `node .ai/sdd/sdd.mjs status [change]`, then go to step 5.
4. **New work: choose the track.** Read the request and the code it touches first; the code answers most of these questions.

   - **bug**: something that exists behaves differently from what was intended, documented or clearly expected. The fix restores that behavior.
   - **quick**: a small change where all of these hold: no new entity, field, migration, route or endpoint; nothing in authentication, permissions, tenant scoping or money; no public export removed or renamed; no new dependency; one module; the behavior fits in one to three acceptance criteria. Moving a button, rewording a label, a style fix, a default value, a small validation message.
   - **feature**: everything else. A new field is a feature (it needs a migration). So is any change to who may do what, and any change to a contract other code relies on.

   A "bug" whose fix changes a contract someone relies on is a feature. When unsure between quick and feature, choose feature in an unattended run; in an interactive run, state the track with one sentence of reasoning and continue unless the user changes it. Do not ask a question to choose a track.

   Start it: `node .ai/sdd/sdd.mjs new <slug> --track <quick|feature|bug> --title "<title>"`. Run on the base branch, it creates the change's branch (`fix/<slug>` for a bug, `feat/<slug>` otherwise); every later stage works and commits there. On any other branch it refuses unless you pass `--here`. Add `--no-ui` when nothing a person sees changes. For a feature whose requirements already exist as a document in the repository, add `--source <path>`. When several agents share the repository, acquire `change:<slug>` (then `change:<id>`) with `sdd.mjs lock acquire` before mutating state; see `CONVENTIONS.md`.
5. **Route.** Run the skill named on the `Next:` line. When the line says `blocked`, relay the blockers and stop. When a feature waits for human approval, give the user the exact command: `node .ai/sdd/sdd.mjs approve spec|mockup --by <name>`.

## Tracks

| Track | Stages | Document | Human steps |
|-------|--------|----------|-------------|
| quick | implement → verify → ship | `change.md`, a few lines | merge |
| bug | diagnose → implement → verify → ship | `bug.md`: reproduction, root cause, blast radius | merge |
| feature | spec → mockup → implement → verify → ship | `spec.md` with security, performance and plan; `review.md` | approve spec, approve mockup, merge |

A quick change or a bug that turns out bigger is moved up with `escalate feature`: its code stays on the branch and its document becomes the spec's input. The script makes that decision for a quick change by itself: it refuses `done implement` when the diff touches a risk area, a schema, dependencies or a public export, or too many files.

## Rules

- Never skip a stage. The only stage that may be skipped is a feature's mockup, with `skip mockup --reason "..."`, for a change with no user interface.
- Never choose a lower track to avoid a gate, and never move a change down. There is no command for it.
- Never run `approve` yourself, and never set anything that makes it run without a person. It records a human decision; give the owner the command and stop.
- The same skills run in the Open Mercato monorepo, in an external module, and in a standalone app. `install.mjs --harness claude|cursor|codex|all` chooses the skills directory.
