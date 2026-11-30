---
name: om-sdd-spec
description: Stage 2 of SDD. Writes one spec that contains its own security model and implementation plan - behavior as numbered acceptance criteria, design decisions, threats with SEC criteria, performance budgets and phased steps - then has it reviewed once, independently, for correctness, security and performance before the single human approval. Skeleton first with a hard open-questions gate. Use for "write the spec", "spec this", "threat model this", "is this ready to build", or to revise a spec after mockup feedback.
---

# Spec + security + plan

One document holds what the change does, how it can be abused and how it will be built. One review checks it before a person approves it. There is no separate security stage, plan or validation stage: everything they found used to arrive after approval and send the spec around the loop again.

Read `.ai/sdd/CONVENTIONS.md` first. Arguments: `--auto` for unattended runs.

## Steps

1. **Load context.** The brief named in `change.json`, the repository's agent instructions, the code of the affected area, the capability files the change touches, and `.ai/specs/security/threat-model.md` when it exists. Read how requests are authenticated, how data is scoped and where input is validated in that area. The code describes current behavior; older specs do not. Stop reading once you can name the modules, contracts and controls involved.
2. **Skeleton first.** Write `spec.md` with TLDR, Problem and an `## Open Questions` block: every decision that would force a rewrite if guessed wrong, one per line, answerable in a word or a choice. Include the brief's open questions and unconfirmed assumptions, and the scope itself when `status` shows it unconfirmed, so the owner answers everything in one round. Always ask whether a change that bundles two independently deployable capabilities should be split. Ask now about any security control or performance limit a user would see (a refusal, a limit, a notice, a sign-in requirement): it is a product decision.
3. **Stop for answers.** Do not design until the user has answered. Move each answered question out of `## Open Questions` into `## Decisions`, with the answer and who gave it; an empty list reads `- None`. With `--auto`, choose the most reversible, smallest-scope answer for each question, record it under `## Resolved assumptions`, and mark any that touch security, data scoping or a public contract `NEEDS HUMAN CONFIRMATION`.
4. **Fill in the spec** from `references/spec-template.md`. Omit sections that would be empty.
   - Behavior goes in `## Requirements` as ADDED, MODIFIED or REMOVED requirements. Each has at least one acceptance criterion in the `AC-n` format.
   - Design covers only what is unique to this change. Do not re-document the framework or standard CRUD. Every module, route, event, entity, permission and config key you name must exist in the code or be created by a plan step: search for it, do not recall it.
   - Length follows the change. A rule inside one service is about a page; no section restates the request or the brief.
   - A new rule on an existing operation changes behavior even when the requirement itself is new. Whenever a request that succeeds today will be rejected or answered differently, the requirement carries `Frozen by:` and its phase starts with a characterization step.
   - Compare every change to a public surface with `BACKWARD_COMPATIBILITY.md` when the repository has one; name the migration or deprecation path.
5. **Model the threats** in `## Security`, in the same pass as the design, so every control is in the spec before the mockup and the approval.
   - Describe the surface this change adds or alters: entry points, data read or written and how sensitive it is, trust boundaries crossed, outbound calls, who may now do what. If there is none, write `Surface: none - <reason>` and go to step 6.
   - Walk STRIDE once per element of the surface, and write the abuse case once per acceptance criterion: another tenant, a lower role, no session, someone else's record id, twice in a row, oversized or malformed input, a field the form does not show.
   - Keep only threats this change creates or exposes, rated by what an attacker gains and how easily. A generic risk the change does not touch is noise; so is a control for an attack nobody can reach.
   - Decide each: `mitigate` names the control (an existing one only if you read it in the code and the change passes through it) and a `SEC-n` criterion; `accept` is a proposal with the reason and the residual risk, which a person accepts by approving the spec. A control a user can see is also a requirement with an `AC-n` and appears in the UI section.
6. **Set the performance budget** in `## Performance`, sized to the change. Skip it with one line when the change touches no hot path, no list and no external call. Otherwise state the expected volumes (rows, requests, payload size), what each new or changed operation costs (queries per request, external calls, work done in the request versus in a job) and the limits that keep it bounded (pagination, batch size, timeouts, indexes for new filters and sorts). A limit a user or caller can observe is an acceptance criterion.
7. **Write the plan.** Phases that ship independently, steps that each leave the application working. Every step names the `AC-n` and `SEC-n` ids it delivers and the test that proves them. A MODIFIED or REMOVED requirement starts its phase with a characterization step.
8. **Run the deterministic check.** `node .ai/sdd/sdd.mjs check` and fix everything it reports about the spec before anyone reviews it. Mockup lines are for the mockup stage.
9. **Have it reviewed once, independently.** See [Review](#review).
10. **Hand over.** `node .ai/sdd/sdd.mjs done spec` (it reruns the check and reads the verdict in `review.md`). Tell the user to read the spec, including any risk proposed for acceptance, and run `approve spec`.

## Review

A fresh-context subagent reviews the spec once, across every lens at the same time. Sequential reviews that each find something new are what made a small change take hours.

**Round 1.** Give the reviewer only the spec path and the repository. Ask for findings in one list, each with severity, evidence (file and line, or what was searched) and a concrete fix, across:

- **Correctness:** the spec's claims about the code are true; scope is cohesive; no invented substitutes for existing primitives; unflagged breaking changes; missing failure behavior; steps that cannot be tested; mockup and spec agree (on a revision).
- **Security:** a threat the list missed, a mitigation that does not stop its threat, a `SEC-n` that would pass while the attack still works.
- **Performance:** N+1 or per-row queries, unbounded reads or lists, new filters or sorts without an index, synchronous work or external calls in a request path that belong in a job, payloads that grow with data, repeated work a cache or batch would remove, a migration that locks a large table.

Severity is fixed, not a matter of taste:

- **Critical:** building this spec as written gives a wrong result, a data leak or privilege gain, a broken public contract, or an operation that degrades with data size on a path users hit. Also any claim about the code that is false.
- **High:** a real gap with a contained fix (a missing test, a missing index on a modest table, a control for a medium threat).
- **Medium / Low:** hardening, defense in depth, style. Never blocking.

**Fix.** Fix every Critical and High in the spec. Medium and Low go into `review.md` as notes for implementation; do not add work for them.

**Round 2, only when round 1 had a Critical.** The same reviewer gets the diff of the spec and the round 1 list. It answers two questions only: is each finding fixed, and did a fix introduce a new Critical. It does not open new topics. There is no round 3.

**Write `review.md`** in the change folder: `Verdict: <go|conditional|no-go>` first, then the findings with what was done about each, then the notes for implementation, then what was not checked.

- `go`: no open Critical or High.
- `conditional`: no open Critical; open Highs or notes become items implementation does before its first step.
- `no-go`: a Critical is still open after round 2. Stop and report the finding to the owner with the options. Do not start another round.

When no second agent is available, write that in `review.md` and your report; do not review your own spec and call it independent.

## Revising after mockup feedback or a failed review

Edit the affected requirements, criteria, threats and plan steps in place. Keep existing `AC-n`, `T-n` and `SEC-n` ids; new ones take new ids. Re-review only what changed: give the reviewer the diff and the previous `review.md`, same lenses, same severity rules, one round. The edit makes the earlier approval stale by design: the user approves again.

## Rules

- Never answer your own open questions in an interactive run.
- Never edit code while writing a spec.
- Never run `approve`, and never drop a threat because its mitigation is inconvenient. Name every risk you propose to accept and what the owner would change to mitigate it instead.
- A criterion that cannot be observed by a user, caller or operator is design detail, not a criterion.
- This is design-level threat modeling. It does not replace a penetration test, and the Security section says so when the change is high risk.
- A product or scope question found in review is a question for the owner, never a defect.
