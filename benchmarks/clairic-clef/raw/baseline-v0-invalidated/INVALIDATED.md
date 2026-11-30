# Invalidated: baseline v0 (graders frozen at b7617ae)

Kept for transparency; not used in any result.

Reason: grader flake. `ts-remeda-funnel-pending` arm A r1/r2 were graded FAIL because a timing-sensitive
runtime test (`funnel.test.ts > non-trivial (>0ms) timer duration > both timers > delay and maxBurstDurationMs
are equal`) failed under load (6 concurrent agents) right after the same file had passed in the hidden run.
Re-grading A r1's `agent.diff` on a fresh template copy passed the full suite 3/3.

Fix: a failing grader command is retried up to 2 more times (all attempts kept, `flaky` recorded). Because this
changes a frozen grader (run.js/lib.js), anti-cheat rule 1 applies: all results reset, tasks re-frozen, and the
baseline was re-run from scratch. Tasks, prompts and hidden tests are unchanged.
