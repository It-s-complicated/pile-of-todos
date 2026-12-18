---
name: todo-review
description: Review Pile of Todos changes for correctness and simplicity. Use before marking work ready and when reviewing a diff or PR.
---

# Todo review

Start with the requested behavior, the diff, and the PR description (or draft).
Review the assigned role independently. If working alone, finish one pass before starting the other.

## A — Correctness

- What must change, and what must stay true? Check the normal path and plausible failures (offline, a stale tab after a deploy, a retried mutation) against those guarantees.
- Look for regressions in callers, saved data, migrations, and access boundaries where relevant.
- What observable regression would each test catch? Check the verification evidence and flag important gaps.

## B — Simplicity

- What can we remove without losing a requirement? Look for duplicated logic, speculative safeguards, and layers that only forward calls.
- Check the platform, the installed APIs (Solid, the router, the Solid Vite plugin, Valibot, Drizzle, `vite-plugin-pwa`) and existing app code before accepting a custom solution or proposing a replacement. Name the simpler option and verify it covers the same behavior.
- Compare the diff with **Simplicity exceptions** in the PR body. For each custom alternative, new dependency, or substantial abstraction (such as a new sync or coordination layer), check the simpler option, the concrete gap, and the benefit versus maintenance cost. A justification is not a waiver for avoidable complexity.
- Would the tests still pass after a different implementation of the same behavior? Reject assertions about private steps and expected values calculated by copying production logic. For example, verify that a todo added offline reaches the server after reconnecting, not that a particular queue function ran.

## Verdict

Give **Approve** or **Request changes** for each role reviewed. Either role can block approval.
For each blocker, cite the location, the unmet requirement or avoidable cost, and the smallest correction.
Request changes for missing or unsupported exception rationales and implementation-coupled tests.
Before a PR exists, flag what its description must cover. Keep optional suggestions separate.
