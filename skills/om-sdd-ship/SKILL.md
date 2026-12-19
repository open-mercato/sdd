---
name: om-sdd-ship
description: The last stage of every SDD track. After verification passes, makes the change ready to merge - folds its requirements into the living capability specs and its threats into the threat model, in the same pull request as the code, then finalizes the pull request and hands it to a human to merge. Use for "ship it", "ship the change", "archive the change", "update living specs", "get this ready to merge".
---

# Ship

Leave the pull request in a state a person can merge without reading anything else: the code, the tests and the updated description of the system, all on one branch. The dated spec stays as history; the capability files become the current truth at the moment of merge, never before.

Read `.ai/sdd/CONVENTIONS.md` first. Run `node .ai/sdd/sdd.mjs gate ship`; stop if it is closed.

## Steps

1. **Work on the pull request branch.** Everything this stage writes goes into the same pull request as the code. When several agents share the repository, acquire `pr:<number>` with `node .ai/sdd/sdd.mjs lock acquire` first and release it after `done ship`. The lock directory is shared by every worktree of the clone.
2. **Apply the requirements to `.ai/specs/capabilities/<capability>.md`,** one file per capability named in the change document (`### Capability: <slug>` in `spec.md`, or in a `change.md` that changes described behavior). A bug fix restores behavior the file already describes; when `bug.md` names a capability whose file does not cover that behavior, add the scenario its criterion proves. A change with no capability heading has nothing to apply. Otherwise:
   - ADDED: append the requirement with its criteria.
   - MODIFIED: replace the requirement of that exact name. If the file does not record it yet, add it.
   - REMOVED: delete the requirement of that exact name.

   Capability file shape:

   ```markdown
   # Capability: <slug>
   <One sentence: what this lets whom do.>

   ## Requirement: <name>
   The system SHALL <behavior>.
   Source: <change id>

   ### Scenario: <scenario name> (<change id> AC-3)
   - WHEN ...
   - THEN ...
   ```

   Criterion ids are unique within one change only, so a capability file always cites the change next to the id.

3. **Update the living threat model.** For a feature whose spec's `## Security` section lists threats, fold them into `.ai/specs/security/threat-model.md`: the surface this change added, each threat with its control and the test that proves it, and accepted risks with who accepted them. Cite the change id. Create the file if this is the first change to need it.
4. **Check the result reads as a whole.** A capability file describes current behavior, not a changelog: no "previously", no dangling references to removed requirements.
5. **Clean up.** Confirm no mockup route, fixture or `data-sdd-*` markup remains in application code. Update the changelog when the repository keeps one.
6. **Record the stage.** Run `node .ai/sdd/sdd.mjs done ship`; it refuses while verification has not passed for the current code, a capability file or the threat model does not cite this change, a `Frozen by:` test does not exist, or a bug's follow-up has no issue link. Commit and push to the pull request branch.
7. **Hand over the pull request.**
   - Update its body: what changed for whom, each `AC-n` and `SEC-n` with its test, and links to the change document, `verify.md` and the capability files. For a feature, also risks accepted at spec approval and who accepted them, and notes from `review.md` that were not acted on. For a bug, the root cause in one sentence, the blast radius and the follow-up issues.
   - Mark it ready for review, unless it depends on an assumption marked `NEEDS HUMAN CONFIRMATION`; then it stays a draft and you say which assumption blocks it.
   - Report the pull request link, the state of its checks (name any still running or failing), and that it is waiting for a human to merge.

## Rules

- Never merge, never enable auto-merge, never push to the base branch. Merging is a human decision.
- Never edit the change document (`spec.md`, `change.md`, `bug.md`). Any edit after implementation makes implementation and verification stale, and for a feature also the approvals.
- Code changed in this stage makes verification stale; the only code change allowed here is removing mockup leftovers, and then verification runs again.
- A change with no observable behavior (refactor, tooling) has no requirements to apply. Record that in one line and continue with the hand-over.
