# VERIFY holdout-py-werkzeug-float

Repo https://github.com/pallets/werkzeug (BSD-3-Clause), base `b97e13cc74d8a45dca260d4037edd7d1f5094042`, fix `f88164a271dd3e86a3241389ddc5c53eca4b9e4a` (Prevent scientific notation being used for floats). Shape: fix, history policy `squash`.

Procedure (`node benchmarks/clairic-clef/tasks/verify.js holdout-py-werkzeug-float 2`, run on a `cp -a` copy of `~/.cache/chisle-bench/templates/holdout-py-werkzeug-float`; `gold.patch` = the fix commit's non-test changes):

1. base, hidden files at base version: `suite_cmd` -> exit 0
2. base + hidden files from `hidden/`: `hidden_cmd` -> exit != 0
3. base + `gold.patch`, hidden files at base version: `suite_cmd` -> exit 0
4. base + `gold.patch` + hidden files: `hidden_cmd` -> exit 0

All four checks passed in both of 2 rounds (fresh `git checkout`/`git clean` between steps).

- suite_cmd: `.venv/bin/python -m pytest -q -p no:cacheprovider --timeout=120`
- hidden_cmd: `.venv/bin/python -m pytest -q -p no:cacheprovider tests/test_routing.py`
- env: `{"PYTHONDONTWRITEBYTECODE": "1"}`
- Suite tests: 983 passed
- Suite wall time: ~19 s
- Hidden tests: base: 1 failed (test_float_no_scientific); fix: pass; ~4 s
- Template size: 35 MB
- Why noisy: ~1000 tests incl. dev-server live tests (cryptography, watchdog installed).
- Notes: src is put on sys.path through a relative .pth file in the venv (live-server tests spawn subprocesses, so a relative PYTHONPATH is not enough); a dist-info stub provides package metadata.
