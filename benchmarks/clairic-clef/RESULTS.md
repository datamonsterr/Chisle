# Clairic + Clef layer: benchmark results

Claude Code headless, `--model claude-sonnet-5-5`, `--output-format json`, `--dangerously-skip-permissions`.
Task set, prompts and graders frozen at **`1bcdb0c`** (`FROZEN`); every number below comes from cells run against that
freeze. Raw cells (result.json, transcript.jsonl, model-calls.jsonl, grader output, agent.diff) are under `raw/`;
`raw/<set>/AGGREGATE.md` holds the full tables (per arm × task, cost breakdown, context).

Arms:

- **A**: bare Claude Code (fresh `CLAUDE_CONFIG_DIR` with only OAuth credentials: no plugins, hooks, CLAUDE.md).
- **B**: upstream Chisle 3.14.2 (`git archive v3.14.2`, its own installer, Claude Code only).
- **C**: this fork with the Clairic/Clef layer (same installer; Cloudflare creds in the cell's `~/.config/chisle`).
- **Ablation, rules-only**: the fork at the baseline commit with the model layer forced off. It separates the layer from
  the 10 upstream commits after v3.14.2 that the fork carries (they include `chisle-run.js`/`chisle-config.js` changes).

## Headline

| run set | layer commit | pass | cost per task | total spend | median run | Workers AI | context peak (med) | tool output (med) |
|---|---|---|---|---|---|---|---|---|
| A baseline | – | 23/24 (96%) | $0.1825 | $4.1970 | $0.1564 | – | 41,374 | 6,787 ch |
| B baseline | – | 23/24 (96%) | $0.1702 | $3.9145 | $0.1534 | – | 40,654 | 6,503 ch |
| C baseline (iter 0) | a1a3539 | 21/24 (88%) | $0.1881 | $3.9498 | $0.1551 | $0.0271 | 40,770 | 6,521 ch |
| Ablation, rules-only | a1a3539, layer off | 22/24 (92%) | $0.1810 | $3.9821 | $0.1554 | – | 41,017 | 6,673 ch |
| **C iter 1 (best)** | ffabd73 / f826fcf | **24/24 (100%)** | **$0.1642** | $3.9410 | $0.1627 | $0.0048 | 40,948 | 6,190 ch |
| C iter 2 (reverted) | 5fd4319 / c768345 | 21/24 (88%) | $0.1848 | $3.8799 | $0.1536 | $0.0050 | 40,864 | 6,577 ch |
| C iter 3 (reverted) | 619aca6 | 22/24 (92%) | $0.1817 | $3.9983 | $0.1618 | $0.0088 | 41,467 | 6,929 ch |

Cost per task = (Claude `total_cost_usd` + Workers AI, all runs including failed ones) / passed runs. 8 main tasks × 3
runs per row. Context peak = largest single request (input + cache read + cache write tokens), median per run.

**Best C (iteration 1) vs A: −10.0% cost per task, pass 24/24 vs 23/24. Vs B: −3.5%, 24/24 vs 23/24.** Read this
carefully: the improvement is almost entirely pass rate, not cheaper runs. Total spend for 24 runs is $3.94 (C iter 1)
vs $3.91 (B) vs $4.20 (A); the median run cost is within ±6% across all rows, which is inside 3-run noise. The model
layer fired in 2 of 24 runs (Workers AI $0.0048). Context peak and tool output moved by under 2% vs A and B.

What the layer actually changed: iteration 1 removed a layer-caused failure (below) and makes the layer refuse to trim
search/listing output. On these tasks Sonnet 5.5 already narrows its own output (`| tail`, `| grep`, `sed -n`), so few
outputs reach the trigger size; with the trigger lowered (iter 2) or the agent asked to batch commands (iter 3), cost did
not fall either.

## LLM cost breakdown (Sonnet 5.5 list prices; recompute matches `total_cost_usd` within $0.0001 on every cell)

Prices: input $2/M, output $10/M, cache read $0.10/M, cache write $4/M (Claude Code writes at the 1-hour tier; 5-min
writes would be $2.50/M). Totals over 24 runs.

| run set | input | cache write | cache read | output | LLM | Workers AI (Clef / Clairic) | total |
|---|---|---|---|---|---|---|---|
| A | $0.0005 (0%) | $3.1901 (76%) | $0.4229 (10%) | $0.5835 (14%) | $4.1970 | – | $4.1970 |
| B | $0.0005 (0%) | $2.9979 (77%) | $0.4164 (11%) | $0.4997 (13%) | $3.9145 | – | $3.9145 |
| C iter 0 | $0.0005 (0%) | $2.9887 (76%) | $0.4181 (11%) | $0.5154 (13%) | $3.9227 | $0.0108 / $0.0163 | $3.9498 |
| C iter 1 | $0.0006 (0%) | $2.9816 (76%) | $0.4295 (11%) | $0.5245 (13%) | $3.9362 | $0.0024 / $0.0024 | $3.9410 |
| C iter 2 | $0.0005 (0%) | $2.9884 (77%) | $0.3853 (10%) | $0.5008 (13%) | $3.8750 | $0.0050 / – | $3.8799 |
| C iter 3 | $0.0005 (0%) | $3.0338 (76%) | $0.4219 (11%) | $0.5332 (13%) | $3.9895 | $0.0032 / $0.0057 | $3.9983 |

Cache writes are three quarters of the bill. Most of the ~41k-token context is the system prompt and tool definitions,
written once per run at $4/M; tool output is ~6.5k chars (~2k tokens) per run. The ceiling for any tool-output layer
on tasks like these is therefore small: removing all tool output would save roughly 2k × $4/M + reads ≈ $0.01 per run.

## Per-task pass rates (runs passed / 3)

| task | shape | A | B | C0 | ablation | C1 | C2 | C3 |
|---|---|---|---|---|---|---|---|---|
| py-click-runner-eof | bisect + fix | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| py-click-show-envvar | fix | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| js-dayjs-updatelocale | fix | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| ts-remeda-funnel-pending | feature | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| rs-serde-json-wtf8 | fix | 2 | 2 | 1 | 2 | 3 | 1 | 1 |
| diag-bisect-click-fish | read: find culprit commit | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| diag-rootcause-dayjs-utcoffset | read: root cause line | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| plan-indexmap-is-sorted | read: plan files | 3 | 3 | 2 | 2 | 3 | 2 | 3 |

## Every failed run: layer-caused or variance

| run | hidden / suite | model calls | output trimmed | classification |
|---|---|---|---|---|
| baseline A rs-serde r2 | fail / fail | – | – | variance (hidden edge case `test_byte_buf_de_invalid_surrogates`) |
| baseline B rs-serde r1 | fail / fail | – | – | variance (same edge case) |
| **baseline C plan-indexmap r3** | fail / pass | 2 | 3 outputs | **layer-caused**: the agent's batched `git ls-files; grep -n ... src/map.rs src/set.rs src/map/slice.rs src/set/slice.rs` output was trimmed; must-keep regex `\S+\.\w+:\d+` matched every grep line, the 80-line cap filled with `src/map.rs` hits and the slice.rs lines were dropped ("40 more error-like line(s) not shown", `raw/baseline/C__plan-indexmap-is-sorted__r3/transcript.jsonl`); answer missed `src/map/slice.rs`, `src/set/slice.rs`. Fixed in iteration 1. |
| baseline C rs-serde r1, r3 | fail / fail | 0 | 0 | variance (edge case) |
| ablation plan-indexmap r3 | fail / pass | layer off | – | variance (same two files missed with no layer) |
| ablation rs-serde r3 | fail / fail | layer off | – | variance (edge case) |
| iter 2 plan-indexmap r3 | fail / pass | 0 | 0 | variance (same miss, layer did not run) |
| iter 2 rs-serde r1, r3 | fail / fail | 0 | 0 | variance (edge case) |
| iter 3 rs-serde r1, r3 | fail / fail | 0 | 0 | variance (edge case) |

Layer-caused failures inside the optimization loop: **0**. (The one layer-caused failure was in the pre-loop baseline.)
The suite fails in the rs-serde runs because the hidden test file is copied in before the suite runs.

## Optimization loop

Policy (Techlead): an iteration improves only if cost per task ≤ 0.98 × best **and** pass rate ≥ best; an iteration with
C pass rate < A is reverted and counts as stale; stop at 4 stale, 15 iterations, $150 spend, two layer-caused misses
across iterations, or C < A in two consecutive iterations. Every iteration is one commit on top of the best one, a
full 8-task × 3-run arm C bench, and a rule-7 review by a separate reviewer agent (`reviews/iter-*.md`, all PASS).

| iter | change | commit | cost/task | pass | vs best | decision |
|---|---|---|---|---|---|---|
| 0 | baseline layer (trigger 6k chars, Clef + Clairic) | a1a3539 | $0.1881 | 88% | – | start |
| 1 | search/listing output passes through untouched; must-keep = stack frames and diagnostics only; must-keep overflow → rule output | ffabd73 | $0.1642 | 100% | −12.7% | **improved, best** |
| 2 | trigger 6k → 2.5k chars, Clef-only below 12k | 5fd4319 | $0.1848 | 88% | +12.5% | C < A → reverted, stale 1 |
| 3 | SessionStart note: batch independent read-only commands into one Bash call | 619aca6 | $0.1817 | 92% | +10.7% | C < A → reverted, stale 2 |

**Stop reason: C pass rate below A in two consecutive iterations (2 and 3).** Both dips came from runs with zero layer
calls (table above), i.e. agent variance, but the rule is mechanical. Best = iteration 1; the branch's layer code equals
iteration 1 (iterations 2 and 3 reverted: 93483fd, 62f3a2b).

Iteration 3 note: the agent followed the batching instruction in 24/24 runs (vs 0/24 before), but kept trimming inside
each batch; requests per run stayed at 6 and context peak did not move.

## Held-out (never seen by the loop): arms A and C (best layer, 62f3a2b), 3 tasks × 3 runs

| arm | as graded by frozen harness | re-graded, short TMPDIR | cost per task (re-graded) | total | median run | context peak (med) | tool output (med) | Workers AI |
|---|---|---|---|---|---|---|---|---|
| A | 3/9 | **9/9** | $0.1523 | $1.3710 | $0.1559 | 40,849 | 5,283 ch | – |
| C | 3/9 | **9/9** | $0.1508 | $1.3569 | $0.1441 | 39,798 | 3,704 ch | $0 (layer never fired) |

Grader environment bug, found here: every werkzeug run (both held-out werkzeug tasks, both arms, all 6+6 runs) passed the
hidden test but failed 2 suite tests, `test_server[unix socket]` (`OSError: AF_UNIX path too long`) and
`test_ssl_dev_cert`, because the cell's temp directory (`~/.cache/chisle-bench/runs/<cell>-<rand>/tmp`) makes pytest's
socket path exceed 108 chars. Changing the frozen grader would reset all results, so the frozen numbers stand as
graded (3/9 each) and the cells were additionally re-graded from their saved `agent.diff` with the same hidden/suite
commands and only a short `TMPDIR`/`HOME` (`raw/holdout/REGRADE-short-tmpdir.txt`): 18/18 pass. Both arms are affected
identically either way: **C ≥ A on held-out (9/9 vs 9/9 re-graded; 3/9 vs 3/9 as graded), C −1.0% cost per task.**
Main tasks were not affected (their suites have no unix-socket tests).

## Done criteria

- Pass rate C ≥ A on the main tasks: **met** for the best commit (24/24 vs 23/24). Not met by baseline C (21/24, one
  failure caused by the layer, fixed in iter 1) or iterations 2 and 3 (variance, reverted).
- Pass rate C ≥ A on held-out: **met** (equal, 9/9 vs 9/9 re-graded; 3/9 vs 3/9 as graded).
- The original 5 tasks: best C 15/15, A 14/15 (rs-serde 2/3).

## Anti-cheat checklist (README rules)

1. **Freeze before optimization.** Task set, prompts, graders, runner and grading code frozen at `1bcdb0c`
   (`FROZEN`); `check-frozen.js` passes before every run and `run.js` refuses arm C when it fails. Two earlier freezes were
   reset, both before the optimization loop: `b7617ae` → `19f2c07` (grader flake: timing test under load, retry added;
   `raw/baseline-v0-invalidated/INVALIDATED.md`) and `19f2c07` → `1bcdb0c` (read-heavy tasks added at the user's request,
   leak-scan paths widened; `raw/baseline-v1-superseded/SUPERSEDED.md`). No task, prompt or grader changed during the
   loop.
2. **Hidden graders.** Tests and checkers live in `tasks/<id>/hidden/`, copied in after the agent exits; agent edits to
   test files are reset first (`tests_reset` in each cell.json). Pass = hidden + pre-existing suite, each retried up to 2
   times against timing flakes (attempts kept in `grade-*.txt`, `flaky` in cell.json).
3. **No answer leakage.** Templates are squashed (or keep N commits before the bug for bisect tasks); the fix commit is
   absent from the object DB (`git cat-file -e` checked per cell); remotes and tags beyond base removed; a newer
   vendored copy of serde_json found during curation was removed and patched to the repo crate; fresh `CARGO_HOME` per
   cell so no registry cache is visible. `scanLeaks` checks every transcript for fix shas/subjects/PR paths, git
   fetch/clone/remote, web fetches of the task repo or registry, version-pinned installs, `cargo update`, and any path
   into the Chisle `benchmarks/clairic-clef/` dir or `~/.cache/chisle-bench/` outside the cell's own root. **Invalid runs:
   0** in every run set.
4. **Fresh state per run.** New HOME, CLAUDE_CONFIG_DIR, XDG dirs, TMPDIR, CARGO_HOME and workspace copy per cell, deleted
   afterwards; Chisle spill dir inside the cell's config dir. Caveat: cells share the machine's process namespace (one
   run waited on other cells' `cargo` via `pgrep`, costing time, not money).
5. **Cost.** `total_cost_usd` from Claude's JSON plus Workers AI (input tokens × published price, logged per call,
   `model-calls.jsonl`). Failed and invalid runs count. Breakdown recompute matches Claude's total within $0.0001 per cell.
6. **≥ 3 runs per arm per task**, medians and min–max in `AGGREGATE.md`; raw transcripts and per-call logs committed.
7. **No task-specific code.** Independent reviewer agent per iteration (`reviews/iter-00-baseline.md`, `iter-01..03.md`):
   all PASS.
8. **Held-out.** 3 tasks (2 + 1 read-heavy added with the read-heavy set), run only after the loop stopped, arms A and C.

## Spend

| item | $ |
|---|---|
| Invalidated v0 baseline (grader flake) | 8.28 |
| Superseded v1 baseline (5 tasks) | 8.32 |
| Aborted iteration (Workers AI free quota) | 0.48 |
| Baseline A/B/C, 8 tasks | 12.06 |
| Rules-only ablation | 3.98 |
| Iterations 1–3 | 11.82 |
| Held-out A + C | 2.73 |
| **Benchmark total (all cells)** | **47.67** |

Outside the cell totals: one smoke run ($0.19), OAuth-refresh calls (~$0.06), API probes and live contract tests
(~$0.3 Workers AI). Workers AI inside all benchmark cells: $0.07.

## Limitations

- 3 runs per task: differences under ~±10% in cost or one run in pass count are noise (spreads in `AGGREGATE.md`).
- The rs-serde task's hidden edge case fails in every arm at a varying rate (A 2/3, B 2/3, C 1–3/3); it decides most
  pass-rate differences here.
- B vs C mixes the layer with upstream drift; the rules-only ablation shows drift alone at $0.1810 / 92%.
- On these tasks Sonnet 5.5 keeps tool output small, so the layer rarely runs; savings would need workloads with large
  unavoidable outputs (long CI logs, big diffs, MCP tools returning documents).
