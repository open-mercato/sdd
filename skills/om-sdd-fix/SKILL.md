---
name: om-sdd-fix
description: The bug track of SDD. Reproduces a bug with a failing test first, finds its root cause, searches how far the same cause reaches in the application, fixes it with the reproduction turning green, and files follow-up issues for what the fix leaves. Both stages of the track, diagnose and implement. Use for "fix this bug", "this is broken", "investigate this error", "why does X happen".
---

# Fix a bug

A bug is fixed when it is shown to exist, its cause is understood, and it is shown to be gone. A fix without a reproduction guesses; a fix without the blast radius fixes one copy of the mistake and leaves the others.

Read `.ai/sdd/CONVENTIONS.md` first. `node .ai/sdd/sdd.mjs status` names the stage: diagnose, then implement.

## Diagnose

Run `node .ai/sdd/sdd.mjs gate diagnose`; stop if it is closed. Do not change application code in this stage.

1. **Reproduce.** Write the smallest test that fails because of the bug, named with the criterion it will prove (`AC-1: export respects the status filter`). Prefer a test at the level the user sees the bug: an API or integration test over a unit test of a guess. For a bug only visible in the browser, walk it and record the steps; then still try for an automated test.
2. **Record the failure.** `node .ai/sdd/sdd.mjs repro --command "<command that runs just that test>"`. The script runs it and refuses a command that passes: a reproduction that passes does not show the bug. Exit 126 or 127 means the command could not be executed; fix the command, do not treat that as red. Commit the test.
   - When you cannot reproduce it after a real attempt, say what you tried. Ask the reporter for what is missing (data, role, steps, version) in an interactive run. Only then, and with the reason, `done diagnose --unreproducible --reason "..."`. The fix is then a hypothesis, and the pull request says so.
3. **Find the root cause.** Follow the failure to the line that is wrong, not the line where it shows. Read that code's history (`git log -L`, blame) when it helps to know why it is written that way: the "bug" may be a decision.
4. **Measure the blast radius.** Search the application for the same cause: the same helper, the same query shape, the same missing check, the same copy-pasted block. List every place you found and how you searched (the exact grep or symbol). For each: affected (same cause, same consequence), possibly affected, or not affected and why.
5. **Write `bug.md`** in the change folder:

   ```markdown
   # <What is wrong, as the user sees it>
   ## Reproduction
   Steps or the test, the command recorded with repro, and what happens instead of what should.
   ## Root cause
   File and line, and why it produces the failure.
   ## Blast radius
   Where else the same cause occurs, how you searched, and the verdict for each place.
   ##### AC-1: <the correct behavior>
   - WHEN ...
   - THEN ...
   ## Follow-ups
   - None
   ```

   Criteria describe the correct behavior, one per place this fix will repair. They are what verification checks.
6. **Decide the scope.** Places with the same cause and a small, identical fix are repaired in this change, each with a criterion and a test. Anything else goes under Follow-ups: other causes, a larger refactor, a place you are not sure about. When the radius is large or reaches a risk area (permissions, tenant scoping, money, data already written wrong), stop and give the owner the options in an interactive run. When the correct fix changes behavior that callers or users rely on, it is not a bug fix: run `escalate feature`.
7. **Record it.** `node .ai/sdd/sdd.mjs done diagnose`.

## Implement

Run `node .ai/sdd/sdd.mjs gate implement`; stop if it is closed.

1. **Fix the cause** with the smallest change that makes the reproduction pass. Fix the places in scope the same way, each with its test. Data already written wrong is not fixed silently: it is a follow-up or a migration the owner decides on.
2. **Prove it.** `node .ai/sdd/sdd.mjs repro` runs the recorded command again and records it green for the current code. Then `node .ai/sdd/sdd.mjs run-gate`.
3. **File the follow-ups.** Open an issue for each item under Follow-ups (the repository's tracker, with the root cause and the places found) and put its link or number on the line. When you cannot open issues, list them in your report and leave the change unrecorded; the owner files them.
4. **Record it.** Commit, push, open a **draft** pull request whose body links `bug.md`, then `node .ai/sdd/sdd.mjs done implement --pr <number>`. It refuses while the reproduction is not green for the current code, the gate is not green, or a follow-up has no issue link.
5. **Hand over** to `om-sdd-verify`, in a fresh context.

## Rules

- Never fix before the failure is recorded. A test written after the fix is not evidence that it fixed anything.
- Never weaken, skip or delete the reproduction to get green, and never change it after it was recorded except to fix a mistake in the test itself; then record it again before touching the fix.
- No refactoring beyond the fix. Improvements you notice become follow-ups.
- Merging is a human decision, after ship.
