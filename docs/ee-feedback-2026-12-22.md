# MackDin — EE feedback, 2026-12-22

**No open findings.** Five rounds of hands-on testing gave 28 findings, EE-1 to EE-28, and all are fixed.

- **Tests:** each finding has a regression test. EE-1 to EE-22 and EE-24 to EE-27 are in `tests/ee-round1.test.ts`, `ee-round2`, `ee-round3` and `ee-round5`. EE-23 and EE-28 need a browser, so they are in `e2e/app.spec.ts` ("a sweep of two values…").
- **Missing features** the engineer asked for are in the [open items](ee-review-notes.md).
- **The full report**, with steps, causes and hand calculations, is in git history:

  ```bash
  git show 2701100:docs/ee-feedback-2026-12-22.md
  ```

## Known limits of the fixes

- **EE-27:** moving a part can still leave a wire across a symbol when the part is dropped on top of a wire's end, where no way round exists, or on a wire that isn't its own. Among 3,656 single moves of the examples, 3 others remain: branch wires whose joining point moved. There were 128 before the fix.
- **EE-18:** transistor models have no breakdown, so the warning is right but the simulated peak voltage isn't realistic.
- **EE-6:** a circuit that oscillates by itself, such as a 555, is averaged over the second half of the run, not over whole cycles.
