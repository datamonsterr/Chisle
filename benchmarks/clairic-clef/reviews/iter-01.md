# Rule 7 review — iteration 1 (ffabd73: search-result passthrough, stack-frame-only must-keep; d0a70cd reverted)

Reviewer: independent Sonnet subagent, read-only. Scope: `git diff a1a3539 ffabd73 -- hooks/ bin/ .claude-plugin/ docs/ README.md`
plus all of `hooks/chisle-model.js`, checked against all 11 task.json files (ids, URLs, prompts, suite/hidden commands).

VERDICT: PASS

- `SEARCH_PROGS` (grep, egrep, fgrep, rg, ag, ack, find, fd, ls, tree) + `git grep` / `git ls-files`: standard search and
  listing tools; none appears in any task prompt, suite_cmd or hidden_cmd (those use pytest, jest, vitest, node --test,
  cargo test, python3 .bench/check.py).
- Grep-hit shape detection `^[^\s:]+:\d+[:-]`: generic, no file names or extensions.
- New must-keep regexes: rustc `-->`, Go frames, `file:l:c: error|warning|note`, Rust `panicked at`: language-wide formats;
  the old broad `\S+\.\w+:\d+` was removed. No benchmark identifiers in the file.
- Observations (not violations): Go frame regex is unused by the benchmark; the cap-overflow fallback may make the layer pass
  big `cargo test` failure dumps through uncompressed.

Superseded: the earlier `iter-01.md` reviewed d0a70cd (threshold change), which was reverted before being benchmarked and is
deferred to iteration 2.
