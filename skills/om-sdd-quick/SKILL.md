---
name: om-sdd-quick
description: The quick track of SDD. Implements a small, low-risk change - a moved button, a label, a style fix, a default value - from a few-line change.md straight to a pull request, with a test or screenshot per criterion and a recorded green gate. No spec, no approval; the state script checks the diff and sends anything bigger to the feature track. Use for "small change", "quick fix", "just move this", "rename this label".
---

# Quick change

Small changes should take minutes, not an afternoon of approvals. What keeps this safe is not the agent's opinion of the change but the diff: the script refuses to record a quick change that touches a risk area.

Read `.ai/sdd/CONVENTIONS.md` first. Run `node .ai/sdd/sdd.mjs gate implement`; stop if it is closed.

## Steps

1. **Read the code first.** Find where the change goes and what renders or calls it. If you already see that it needs a new field, route, permission, migration or dependency, stop: run `node .ai/sdd/sdd.mjs escalate feature` and hand over to `om-sdd-spec`.
2. **Write `change.md`** in the change folder. Ten lines, not a spec:

   ```markdown
   # <What changes>
   ## Why
   One or two sentences: who asked and what is wrong today.
   ##### AC-1 (ui): <scenario>
   - WHEN ...
   - THEN ...
   ```

   One to three criteria, in the same format as a spec. `(ui)` when a person sees the result. Add `### Capability: <slug>` above a criterion only when it changes behavior a capability file describes. When the request leaves a real choice open (which page, which wording), ask once in an interactive run; in an unattended one take the smallest reading and note it under `## Why`.
3. **Implement it** on the change's branch. Reuse what exists. Write or update a test named with the criterion id (`AC-1: ...`) for every behavior; a purely visual criterion is proven by a screenshot instead. Re-read the diff and remove anything the criteria did not ask for.
4. **Check your UI in a browser** for every `(ui)` criterion, and save `screenshots/AC-<n>-<slug>.png` in the change folder.
5. **Run the gate.** `node .ai/sdd/sdd.mjs run-gate`. Never call anything green without it.
6. **Record it.** Commit, push, open a **draft** pull request whose body links `change.md`, then `node .ai/sdd/sdd.mjs done implement --pr <number>`.
   - When it refuses with "this is not a quick change", do not trim the diff to get under the limit. Run `escalate feature`, report what triggered it, and hand over to `om-sdd-spec`. The code stays on the branch.
7. **Hand over** to `om-sdd-verify`, in a fresh context.

## Rules

- No scope beyond `change.md`. Something else you notice becomes a note in the pull request.
- Never split a change into several quick changes to stay under the limits.
- Never delete, skip or loosen a test, and never silence a check, to get green.
- Merging is a human decision, after ship.
