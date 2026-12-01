# Ablation: fork rules-only

Fork at a1a3539 (same code as baseline arm C) with the model layer forced off: `hooks/chisle-model.js` config()
patched to `if (true) { /* ABLATION */ enabled = false; ... }` in an archived copy at
~/.cache/chisle-bench/src/fork-a1a3539-layer-off (not committed). Isolates upstream drift (10 commits after v3.14.2,
incl. chisle-run.js/chisle-config.js changes) from the model layer: B vs this = drift, this vs C = layer.
