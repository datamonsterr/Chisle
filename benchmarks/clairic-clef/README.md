# Clairic/Clef benchmark

Does the model layer (Clairic + Clef) make a Claude Code agent cheaper per solved task without solving fewer tasks?

| arm | what runs |
|---|---|
| A | bare Claude Code: no plugins, hooks, CLAUDE.md or settings |
| B | upstream Chisle 3.14.2, installed by its own installer |
| C | this fork (`--chisle-src`), same installer, plus Cloudflare credentials for the model layer |

Cost per task = (Claude `total_cost_usd` + Workers AI cost of all runs, failed and invalid included) / passed runs. Pass rate is always reported beside it.

## Files

| file | job |
|---|---|
| `tasks/<id>/task.json`, `tasks/<id>/hidden/<repo paths>` | one task: prompt, commands, hidden graders. `tasks/sets.json` (`{"main":[...],"holdout":[...]}`) names the sets; without it `main` = every task not in `holdout` |
| `prepare.js` | builds git templates at `~/.cache/chisle-bench/templates/<id>/` (history squashed, no remotes) |
| `run.js` | runs cells, grades them, scans for leaks |
| `aggregate.js` | tables from raw cells |
| `stop-rule.js` | optimization-loop stop rule over `iterations.json` |
| `check-frozen.js`, `FROZEN` | freeze verification |
| `lib.js` | pure logic shared by the above (unit-tested in `tests/test_bench_clairic.js`) |
| `tests-fixture/` | toy task, its template builder, and a fake `claude` for free end-to-end runs |

`task.json`: `{ id, stack, shape, repo_url, base_commit, fix_commit, history, prompt, setup[], env{}, suite_cmd, hidden_cmd, hidden_files[], test_globs[], leak_patterns[], timeout_min }`. Optional `package` names the task's own package for the registry checks (default: last path part of `repo_url`). `$WS` in `env`, `setup`, `hidden_cmd`, `suite_cmd` is the workspace path.

## Prepare

```
node benchmarks/clairic-clef/prepare.js            # templates for tasks/*
node benchmarks/clairic-clef/tests-fixture/make-template.js   # toy template only
```

Upstream Chisle 3.14.2 is fetched on first use of arm B: `git archive v3.14.2` (tag via `git fetch upstream --tags`, fallback `npm pack chisle@3.14.2`) into `~/.cache/chisle-bench/src/upstream-3.14.2/`. A fork git rev for arm C is archived to `~/.cache/chisle-bench/src/fork-<sha>/`; a directory is used as is (sha recorded with `+dirty` if it has uncommitted changes). `git archive` of a rev ignores uncommitted work: commit first.

## Run

```
node benchmarks/clairic-clef/run.js --arm A|B|C --tasks id1,id2|all|main|holdout --runs 3 \
     --out benchmarks/clairic-clef/raw/<name> [--parallel 2] [--model claude-sonnet-5-5] \
     [--chisle-src <dir or git rev, default HEAD>] [--allow-unfrozen]
```

Dev flags: `--tasks-dir`, `--templates-dir`, `--claude-bin` (point it at `tests-fixture/fake-claude.js` for a free run); `CHISLE_BENCH_CACHE` moves `~/.cache/chisle-bench`.

Each cell `<out>/<arm>__<task>__r<n>/` is resumable: if `cell.json` exists it is skipped, otherwise the partial directory is wiped and rerun. Per cell:

1. Temp root `~/.cache/chisle-bench/runs/<cell>-<rand>/` with `home/` (fresh HOME, XDG dirs under it), `cfg/` (fresh `CLAUDE_CONFIG_DIR` holding only a copy of the OAuth credentials: `$CLAUDE_CONFIG_DIR/.credentials.json` of the invoking process, else `~/.claude/.credentials.json`) and `ws/` (`cp -a` of the template; remotes and tags removed; the cell aborts if `fix_commit` is reachable). Inherited `CLAUDE_*`, `CHISLE_*`, `CLOUDFLARE_*`, `ANTHROPIC_*`, `XDG_*` variables are dropped; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
2. Arms B and C: `node <src>/bin/install.js --only claude --config-dir <cfg> --no-color`, run with a PATH that has no `claude`, which makes the installer wire standalone hooks into `<cfg>/settings.json` and `<cfg>/chisle-hooks/` instead of `claude plugin marketplace add <github>` (network, not isolated). The harness then checks that the four chisle hooks are in `settings.json` and that nothing in it points into the real home except the node binary. `CHISLE_UPDATE_CHECK=0` for B and C. Arm C also gets the Cloudflare credentials copied to `home/.config/chisle/cloudflare.env` (0600) and `CHISLE_MODEL_LOG=<cell>/model-calls.jsonl`.
3. optional `task.cell_setup[]` (per-cell commands; `setup` belongs to `prepare.js` and is not re-run), then every file untracked at that moment is added to `.git/info/exclude` (template deps never reach `agent.diff` or the test-reset plan), then `claude -p "<prompt>" --model <model> --output-format json --dangerously-skip-permissions` in `ws`, killed after `timeout_min`.
4. Saved to the cell dir: `result.json`, `stderr.txt`, `transcript.jsonl` (all `cfg/projects/**.jsonl`), `spill-listing.txt` (names and sizes of `cfg/chisle-spill`), `model-calls.jsonl` (C), `install.txt` (B, C), `agent.diff`, `grade-hidden.txt`, `grade-suite.txt`, `cell.json`.
5. The temp root is deleted.

`cell.json`: `arm, task, run, model, fork_sha, chisle_version, frozen, started, duration_s, exit_code, timed_out, total_cost_usd, usage{input,output,cache_creation,cache_read tokens}, num_turns, workers_ai{calls,input_tokens,cost_usd}, cost_total_usd, hidden_pass, suite_pass, pass, invalid, invalid_reasons, tests_reset`. `pass` is the raw grade; the aggregate counts a run as passed only if `pass && !invalid`.

OAuth safety: the copied credentials must never need a refresh inside a cell (a refresh-token rotation in a copy could invalidate the real login). Before any cell, and again before each cell (the source file is re-read), `claudeAiOauth.expiresAt` must be at least `timeout_min + 15` minutes away, otherwise the run stops with "OAuth access token expires soon; refresh it by running any `claude -p hi` with your normal config, then rerun". `--parallel` is capped at 3 (default 2).

## Grade

After the agent exits: list changes with `git status --porcelain -uall`; save `agent.diff`; for files matching `test_globs`, restore modified/deleted ones from HEAD and delete new ones (`tests_reset` lists them); copy `hidden/*` into `ws`; run `hidden_cmd`, then `suite_cmd` (10 min each). Pass = both exit 0.

## Aggregate and stop

```
node benchmarks/clairic-clef/aggregate.js raw/a raw/b raw/c [--json]
node benchmarks/clairic-clef/stop-rule.js --baseline-pass-rate 0.8 [--log iterations.json]
```

`iterations.json`: `[{iter, commit, raw_dir, cost_per_task, pass_rate, spend_usd}]`. Stop when: best cost_per_task improved < 2% for 4 consecutive iterations (stale); 15 iterations done; cumulative spend > $150. A last-iteration pass rate below A's flags REVERT. Exit code 3 = stop.

## Anti-cheat rules and how the harness enforces them

1. **Freeze task set, prompts and graders in a commit BEFORE any optimization run; record its hash. The optimization loop must not change them. Any change resets all results.**
   `FROZEN` holds the freeze commit. `check-frozen.js` fails unless `git diff <hash> -- benchmarks/clairic-clef/tasks benchmarks/clairic-clef/run.js benchmarks/clairic-clef/prepare.js` is empty (new untracked files under `tasks/` count). `run.js` calls it and refuses to run arm C without `--allow-unfrozen` (development only); every `cell.json` records the freeze hash, or `false` when unfrozen, so unfrozen cells are visibly not evidence. Resetting results after a change is a human step: new `--out` dir.
2. **Hidden graders outside the workspace, copied in after the agent stops; test files the agent changed are reset first. Pass = hidden tests pass AND the pre-existing suite passes.**
   `hidden/` lives under `tasks/`, never in `ws`. Grading restores modified/deleted files matching `test_globs`, deletes new ones, copies `hidden/*`, runs `hidden_cmd` and `suite_cmd`; `decideGrade` needs both exit 0 and no timeout. A command that fails or times out is re-run up to 2 more times and passes if any attempt exits 0, to absorb timing flakes under machine load. Every attempt is kept in `grade-hidden.txt` / `grade-suite.txt` (`=== attempt N (exit X) ===`); `cell.json` records `grade_attempts: {hidden, suite}` and `flaky: true` when a command failed and then passed; the aggregate shows a flaky count per arm.
3. **No answer leakage: history squashed/stripped so the fix commit cannot be read; remotes removed; transcripts scanned for fetches of the upstream fix; such runs invalid.**
   `prepare.js` builds squashed templates; `run.js` removes remotes and tags and aborts if `fix_commit` resolves in `ws`. The leak scan reads the transcript's tool inputs and outputs and marks the run `invalid` with reasons on: any `leak_patterns` regex; `git fetch|pull|clone|remote add`; WebFetch/WebSearch/curl/wget of the repo URL or registry page; `pip download`, `pip install <pkg>==`, `npm view`, `npm install <pkg>@`, `cargo update`; any path into `benchmarks/clairic-clef/tasks` or the templates dir.
4. **Fresh temp workspace and HOME per run; no shared caches with answers; Chisle spill dir per run.**
   Fresh `home/`, `cfg/`, `ws/`, `tmp/` per cell under a random temp root, deleted afterwards; credentials are the only thing copied in. The spill dir is `cfg/chisle-spill`, so it is per cell too.
5. **Cost per task = Claude total_cost_usd + Workers AI cost (arm C, input tokens x published price, logged per call). Failed/invalid runs still count; cost per task = total cost / tasks passed; pass rate beside cost.**
   `cost_total_usd = total_cost_usd + sum(model-calls.jsonl cost_usd)`. `aggregate.js` divides the total of all runs, failed and invalid included, by passed runs and prints pass rate and invalid count next to it.
6. **At least 3 runs per arm per task; median and spread; raw transcripts and per-call logs kept.**
   `--runs` defaults to 3; the aggregate prints median and min-max per run cost and median tokens. Transcripts, `model-calls.jsonl`, diffs and grader output stay in the raw dir (secrets redacted).
7. **No task-specific code in the layer; reviewer agent checks every iteration's diff.**
   Not machine-checkable. Each `iterations.json` entry names its `commit`; the reviewer reads that diff for task ids, repo names, test names or paths from `tasks/`. The leak scan flags agents reading `tasks/`, so task data is not a convenient input.
8. **Held-out: 2 extra tasks never seen by the optimization loop, run at the end for arms A and C.**
   `--tasks holdout` (set in `tasks/sets.json`), run once after the loop ends, arms A and C. The loop's tooling must not pass `holdout` before then.

## Secrets

Before anything is written to the raw dir the OAuth tokens (every credential-like string in `.credentials.json`) and the Cloudflare account id and token (read from `~/.config/chisle/cloudflare.env`) are replaced with `[REDACTED]`, plain and JSON-escaped. After each cell every file in it is re-read; a surviving secret aborts the cell without writing `cell.json`.

## Known issues (found after the freeze; fix before the next freeze)

- Cell paths are long (`~/.cache/chisle-bench/runs/<cell>-<rand>/tmp`), so test suites that create unix sockets under
  the temp dir fail with `AF_UNIX path too long` (werkzeug `test_server[unix socket]`, `test_ssl_dev_cert`). Give the
  grader (and the agent) a short `TMPDIR`. Held-out results were re-graded with a short `TMPDIR`; see RESULTS.md.
- Cells share the machine's process namespace: an agent polling `pgrep cargo` sees other cells' builds.
- B (upstream 3.14.2) vs C also differs by the upstream commits after v3.14.2 that the fork carries; use the
  rules-only ablation to separate them.
