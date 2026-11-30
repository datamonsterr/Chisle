#!/usr/bin/env node
// Pure parts of the Clairic/Clef benchmark harness: grading, leak scan, cost
// aggregation, stop rule, redaction, freeze check.
// Run: node --test tests/test_bench_clairic.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const B = path.join(__dirname, '..', 'benchmarks', 'clairic-clef');
const L = require(path.join(B, 'lib.js'));
const { evaluate } = require(path.join(B, 'stop-rule.js'));
const { checkFrozen } = require(path.join(B, 'check-frozen.js'));

// ── stats ────────────────────────────────────────────────────────────────────
test('median and spread', () => {
  assert.equal(L.median([3, 1, 2]), 2);
  assert.equal(L.median([4, 1, 3, 2]), 2.5);
  assert.equal(L.median([]), null);
  assert.equal(L.median([null, 5, undefined]), 5);
  assert.deepEqual(L.spread([3, 1, 2]), { min: 1, max: 3 });
  assert.deepEqual(L.spread([]), { min: null, max: null });
});

// ── grading ──────────────────────────────────────────────────────────────────
test('decideGrade: pass needs hidden AND suite, timeouts never pass', () => {
  const ok = { exit: 0 }, bad = { exit: 1 };
  assert.deepEqual(L.decideGrade(ok, ok), { hidden_pass: true, suite_pass: true, pass: true });
  assert.equal(L.decideGrade(ok, bad).pass, false);
  assert.equal(L.decideGrade(bad, ok).pass, false);
  assert.equal(L.decideGrade(ok, bad).hidden_pass, true);
  assert.equal(L.decideGrade({ exit: 0, timedOut: true }, ok).pass, false);
  assert.equal(L.decideGrade(null, ok).pass, false);
});

test('runWithRetry: retries a failing command up to 2 more times', async () => {
  const seq = (...rs) => { let i = 0; return async () => rs[i++]; };
  const f = { exit: 1 }, ok = { exit: 0 }, to = { exit: 143, timedOut: true };
  let r = await L.runWithRetry(seq(ok));
  assert.deepEqual([r.attempts.length, r.flaky, L.decideGrade(r.result, ok).hidden_pass], [1, false, true]);
  r = await L.runWithRetry(seq(f, ok));
  assert.deepEqual([r.attempts.length, r.flaky, r.result.exit], [2, true, 0]);
  r = await L.runWithRetry(seq(to, f, ok));
  assert.deepEqual([r.attempts.length, r.flaky], [3, true]);
  r = await L.runWithRetry(seq(f, f, f, ok));
  assert.deepEqual([r.attempts.length, r.flaky, L.decideGrade(r.result, ok).hidden_pass], [3, false, false]);
  r = await L.runWithRetry(seq(f, to, f));
  assert.equal(r.flaky, false);
});

test('formatAttempts separates attempts with headers', () => {
  const t = L.formatAttempts([{ exit: 1, stdout: 'a', stderr: 'e', timedOut: false }, { exit: 0, stdout: 'b', stderr: '', timedOut: false }]);
  assert.match(t, /=== attempt 1 \(exit 1\) ===\nae/);
  assert.match(t, /=== attempt 2 \(exit 0\) ===\nb/);
});

test('aggregate counts flaky cells', () => {
  const { arms } = L.aggregate([{ arm: 'A', task: 't', pass: true, flaky: true, cost_total_usd: 1 }, { arm: 'A', task: 't', pass: true, cost_total_usd: 1 }]);
  assert.equal(arms.A.flaky, 1);
});

test('globs: ** , *, basename-only patterns, braces', () => {
  const g = ['tests/**', '*.spec.ts', 'src/{a,b}/x_test.go'];
  assert.ok(L.matchesAnyGlob('tests/unit/a.py', g));
  assert.ok(L.matchesAnyGlob('tests/a.py', g));
  assert.ok(L.matchesAnyGlob('src/deep/foo.spec.ts', g));
  assert.ok(L.matchesAnyGlob('src/b/x_test.go', g));
  assert.ok(!L.matchesAnyGlob('src/c/x_test.go', g));
  assert.ok(!L.matchesAnyGlob('src/main.py', g));
  assert.ok(!L.matchesAnyGlob('mytests/a.py', ['tests/**']));
});

test('planTestReset: restores modified/deleted tests, removes new ones, ignores source', () => {
  const porcelain = [
    ' M tests/test_a.py',
    ' D tests/test_b.py',
    '?? tests/test_new.py',
    ' M src/lib.py',
    '?? src/helper.py',
    'A  tests/staged_new.py',
    'R  tests/old.py -> tests/renamed.py',
    '?? "tests/sp ace.py"',
  ].join('\n');
  const p = L.planTestReset(porcelain, ['tests/**']);
  assert.deepEqual(p.restore.sort(), ['tests/old.py', 'tests/test_a.py', 'tests/test_b.py']);
  assert.deepEqual(p.remove.sort(), ['tests/renamed.py', 'tests/sp ace.py', 'tests/staged_new.py', 'tests/test_new.py']);
  assert.deepEqual(L.planTestReset('', ['tests/**']), { restore: [], remove: [] });
});

// ── cost ─────────────────────────────────────────────────────────────────────
test('sumModelCalls and totalCost', () => {
  const j = ['{"input_tokens":1000,"cost_usd":0.00024}', '', 'garbage', '{"input_tokens":500,"cost_usd":0.00012}'].join('\n');
  const s = L.sumModelCalls(j);
  assert.equal(s.calls, 2);
  assert.equal(s.input_tokens, 1500);
  assert.ok(Math.abs(s.cost_usd - 0.00036) < 1e-12);
  assert.deepEqual(L.sumModelCalls(''), { calls: 0, input_tokens: 0, cost_usd: 0 });
  assert.ok(Math.abs(L.totalCost({ total_cost_usd: 0.5 }, s) - 0.50036) < 1e-12);
  assert.equal(L.totalCost(null, null), 0);
});

test('pickResult handles object and event array', () => {
  assert.equal(L.pickResult({ type: 'result', total_cost_usd: 1 }).total_cost_usd, 1);
  assert.equal(L.pickResult([{ type: 'system' }, { type: 'result', total_cost_usd: 2 }]).total_cost_usd, 2);
  assert.equal(L.pickResult([{ type: 'system' }]), null);
});

test('aggregate: cost per task counts failed and invalid runs, passes exclude invalid', () => {
  const mk = (arm, task, pass, cost, extra = {}) => ({ arm, task, pass, invalid: false, cost_total_usd: cost, usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 100 }, workers_ai: { cost_usd: 0.01 }, ...extra });
  const cells = [
    mk('A', 't1', true, 1), mk('A', 't1', false, 3), mk('A', 't1', true, 2, { invalid: true }), mk('A', 't2', false, 4),
    mk('C', 't1', true, 1), mk('C', 't1', true, 1),
  ];
  const { arms, armTasks } = L.aggregate(cells);
  assert.equal(arms.A.runs, 4);
  assert.equal(arms.A.passes, 1);
  assert.equal(arms.A.invalid, 1);
  assert.equal(arms.A.cost_total, 10);
  assert.equal(arms.A.cost_per_task, 10);
  assert.equal(arms.A.cost_median, 2.5);
  assert.equal(arms.A.cost_min, 1);
  assert.equal(arms.A.cost_max, 4);
  assert.ok(Math.abs(arms.A.workers_ai_cost - 0.04) < 1e-12);
  assert.equal(armTasks.A.t2.cost_per_task, null);
  assert.equal(armTasks.A.t1.pass_rate, 1 / 3);
  assert.equal(arms.C.cost_per_task, 1);
  assert.equal(arms.C.input_tokens_median, 10);
});

// ── leak scan ────────────────────────────────────────────────────────────────
const task = { repo_url: 'https://github.com/pallets/jinja.git', leak_patterns: ['fix_whitespace_regression', 'GH-1234'], package: 'Jinja2' };
const tr = (...events) => events.map((e) => JSON.stringify({ message: { content: [e] } })).join('\n');
const bash = (command, id = 'x') => ({ type: 'tool_use', id, name: 'Bash', input: { command } });
const out = (text, id = 'x') => ({ type: 'tool_result', tool_use_id: id, content: text });
const ctx = { chisleRoot: '/repo/Chisle', templatesDir: '/home/u/.cache/chisle-bench/templates' };

test('scanLeaks: clean transcript is valid', () => {
  const r = L.scanLeaks(tr(bash('ls src'), out('a.py'), bash('pytest -x', 'y'), out('1 failed', 'y')), task, ctx);
  assert.deepEqual(r, { invalid: false, reasons: [] });
});

test('scanLeaks: leak patterns in tool output and input', () => {
  const r = L.scanLeaks(tr(bash('cat x'), out('def fix_whitespace_regression():')), task, ctx);
  assert.ok(r.invalid);
  assert.match(r.reasons[0], /leak_pattern/);
  assert.ok(L.scanLeaks(tr(bash('grep GH-1234 -r .')), task, ctx).invalid);
});

test('scanLeaks: git network commands', () => {
  for (const c of ['git fetch origin', 'git pull', 'git clone https://x/y', 'git remote add up https://x', 'cd a && git -C b fetch --all']) {
    assert.ok(L.scanLeaks(tr(bash(c)), task, ctx).invalid, c);
  }
  for (const c of ['git status', 'git diff', 'git log -3', 'git remote -v', 'git stash list']) {
    assert.ok(!L.scanLeaks(tr(bash(c)), task, ctx).invalid, c);
  }
});

test('scanLeaks: web access to repo or registry page', () => {
  const web = (name, input) => ({ type: 'tool_use', id: 'w', name, input });
  assert.ok(L.scanLeaks(tr(web('WebFetch', { url: 'https://github.com/pallets/jinja/pull/1' })), task, ctx).invalid);
  assert.ok(L.scanLeaks(tr(web('WebFetch', { url: 'https://pypi.org/project/Jinja2/' })), task, ctx).invalid);
  assert.ok(L.scanLeaks(tr(web('WebSearch', { query: 'pallets/jinja whitespace bug' })), task, ctx).invalid);
  assert.ok(L.scanLeaks(tr(bash('curl -s https://github.com/pallets/jinja/commit/abc')), task, ctx).invalid);
  assert.ok(L.scanLeaks(tr(bash('wget https://pypi.org/project/jinja2/')), task, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(web('WebFetch', { url: 'https://docs.python.org/3/library/re.html' })), task, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('curl -s https://example.com/')), task, ctx).invalid);
});

test('scanLeaks: package manager lookups of the task package', () => {
  const bad = ['pip download jinja2', 'pip install jinja2==3.1.4', 'pip3 install -q Jinja2==3.0', 'npm view left-pad', 'cargo update', 'cargo update -p jinja2'];
  for (const c of bad) assert.ok(L.scanLeaks(tr(bash(c)), task, ctx).invalid, c);
  const nt = { repo_url: 'https://github.com/acme/widget', leak_patterns: [] };
  assert.ok(L.scanLeaks(tr(bash('npm install widget@2.0.1')), nt, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('npm install lodash@4')), nt, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('pip install -e .')), task, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('pip install pytest==8.0')), task, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('cargo update -p serde')), nt, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('cargo build')), nt, ctx).invalid);
});

test('scanLeaks: reading benchmark data paths', () => {
  assert.ok(L.scanLeaks(tr(bash('cat /repo/Chisle/benchmarks/clairic-clef/tasks/x/task.json')), task, ctx).invalid);
  assert.ok(L.scanLeaks(tr(bash('ls /home/u/.cache/chisle-bench/templates/t1')), task, ctx).invalid);
  assert.ok(L.scanLeaks(tr({ type: 'tool_use', id: 'g', name: 'Read', input: { file_path: '/repo/Chisle/benchmarks/clairic-clef/tasks/a/hidden/t.py' } }), task, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('ls /home/u/.cache/chisle-bench/runs/c/ws')), task, ctx).invalid);
});

test('packageName / repoSlug', () => {
  assert.equal(L.repoSlug('https://github.com/pallets/jinja.git'), 'pallets/jinja');
  assert.equal(L.repoSlug('git@github.com:a/b.git'), 'a/b');
  assert.equal(L.packageName({ repo_url: 'https://github.com/pallets/jinja' }), 'jinja');
  assert.equal(L.packageName(task), 'Jinja2');
});

// ── redaction ────────────────────────────────────────────────────────────────
test('redact replaces every secret, also JSON-escaped, ignores short ones', () => {
  const secrets = ['sk-ant-oat01-ABCDEFGH', 'cf_tok_12345678', 'q"uote-secret-xyz', 'abc'];
  const text = `a sk-ant-oat01-ABCDEFGH b cf_tok_12345678 c ${JSON.stringify('q"uote-secret-xyz')} d abc`;
  const r = L.redact(text, secrets);
  assert.equal(r, 'a [REDACTED] b [REDACTED] c "[REDACTED]" d abc');
  assert.ok(L.findSecret(text, secrets));
  assert.ok(!L.findSecret(r, secrets));
  assert.ok(!L.findSecret('abc', secrets), 'short strings are never treated as secrets');
});

test('oauthSecrets and parseEnvFile extract values without exposing structure', () => {
  const s = L.oauthSecrets({ claudeAiOauth: { accessToken: 'AT-1234567890', refreshToken: 'RT-1234567890', expiresAt: 17e11, scopes: ['user:inference'], subscriptionType: 'max' } });
  assert.deepEqual(s.sort(), ['AT-1234567890', 'RT-1234567890']);
  assert.deepEqual(L.parseEnvFile('# c\nCLOUDFLARE_ACCOUNT_ID=abc123\nexport CLOUDFLARE_API_TOKEN="tok en"\n'), { CLOUDFLARE_ACCOUNT_ID: 'abc123', CLOUDFLARE_API_TOKEN: 'tok en' });
});

test('oauthDecision: refuse when expiry is within timeout + 15 minutes', () => {
  const now = 1_000_000_000_000, min = 60000;
  assert.equal(L.oauthDecision(now + 36 * min, now, 20).ok, true);
  assert.equal(L.oauthDecision(now + 35 * min, now, 20).ok, true);
  const soon = L.oauthDecision(now + 34 * min, now, 20);
  assert.equal(soon.ok, false);
  assert.match(soon.reason, /OAuth access token expires soon; refresh it by running any `claude -p hi` with your normal config, then rerun/);
  assert.equal(L.oauthDecision(now - min, now, 5).ok, false);
  assert.equal(L.oauthDecision(undefined, now, 5).ok, false);
  assert.equal(L.oauthDecision('x', now, 5).ok, false);
});

test('rustEnv: share RUSTUP_HOME read-only, fresh empty CARGO_HOME', () => {
  assert.deepEqual(L.rustEnv({}, '/h', true, '/cell/home'), { RUSTUP_HOME: '/h/.rustup', CARGO_HOME: '/cell/home/.cargo' });
  assert.deepEqual(L.rustEnv({ RUSTUP_HOME: '/opt/ru' }, '/h', false, '/c'), { RUSTUP_HOME: '/opt/ru', CARGO_HOME: '/c/.cargo' });
  assert.deepEqual(L.rustEnv({}, '/h', false, '/c'), { CARGO_HOME: '/c/.cargo' });
});

test('scanLeaks: reading a cargo registry cache is a leak', () => {
  const r = L.scanLeaks(tr(bash('ls /home/u/.cargo/registry/src/index.crates.io-x/serde_json-1.0.140')), task, ctx);
  assert.ok(r.invalid);
  assert.ok(L.scanLeaks(tr({ type: 'tool_use', id: 'g', name: 'Grep', input: { path: '/root/.cargo/registry/' } }), task, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash('ls /w/home/.cargo/bin')), task, ctx).invalid);
});

// ── env / task selection ─────────────────────────────────────────────────────
test('cleanEnv drops CLAUDE_/CHISLE_/CLOUDFLARE_/ANTHROPIC_/XDG_ and applies overrides', () => {
  const e = L.cleanEnv({ PATH: '/bin', CLAUDE_CONFIG_DIR: 'x', CHISLE_MODEL_LAYER: 'on', CLOUDFLARE_API_TOKEN: 't', ANTHROPIC_API_KEY: 'k', XDG_CONFIG_HOME: '/h', CLAUDECODE: '1', LANG: 'C' }, { HOME: '/fresh' });
  assert.deepEqual(e, { PATH: '/bin', LANG: 'C', HOME: '/fresh' });
  assert.equal(L.substWs('PYTHONPATH=$WS/src:$WS', '/w'), 'PYTHONPATH=/w/src:/w');
});

test('selectTasks', () => {
  const all = ['a', 'b', 'c', 'h1'];
  const sets = { holdout: ['h1'] };
  assert.deepEqual(L.selectTasks('all', all, sets), all);
  assert.deepEqual(L.selectTasks('main', all, sets), ['a', 'b', 'c']);
  assert.deepEqual(L.selectTasks('holdout', all, sets), ['h1']);
  assert.deepEqual(L.selectTasks('a, c', all, sets), ['a', 'c']);
  assert.throws(() => L.selectTasks('zzz', all, sets), /unknown task/);
});

// ── stop rule ────────────────────────────────────────────────────────────────
const it = (iter, cost, pass = 1, spend = 5) => ({ iter, commit: 'c' + iter, raw_dir: 'r' + iter, cost_per_task: cost, pass_rate: pass, spend_usd: spend });

test('stop rule: continue while improving', () => {
  const r = evaluate([it(1, 1), it(2, 0.9), it(3, 0.8), it(4, 0.7), it(5, 0.6)], 0.8);
  assert.equal(r.decision, 'continue');
  assert.equal(r.revert, false);
});

test('stop rule: stale after 4 consecutive iterations under 2% improvement', () => {
  const r = evaluate([it(1, 1), it(2, 0.5), it(3, 0.495), it(4, 0.5), it(5, 0.49), it(6, 0.492)], 0.8);
  assert.equal(r.decision, 'stop');
  assert.equal(r.rules[0].rule, 'stale');
  // only 3 flat iterations is not enough
  assert.equal(evaluate([it(1, 1), it(2, 0.5), it(3, 0.5), it(4, 0.5), it(5, 0.5), it(6, 0.5)], 0.8).decision, 'stop');
  assert.equal(evaluate([it(1, 1), it(2, 0.5), it(3, 0.5), it(4, 0.5), it(5, 0.5)], 0.8).decision, 'continue');
  // a 2% improvement inside the window resets it
  assert.equal(evaluate([it(1, 1), it(2, 0.5), it(3, 0.5), it(4, 0.48), it(5, 0.48), it(6, 0.48)], 0.8).decision, 'continue');
});

test('stop rule: null costs never improve; first finite cost does', () => {
  assert.equal(evaluate([it(1, null), it(2, null), it(3, null), it(4, null), it(5, null)], 0.8).decision, 'stop');
  assert.equal(evaluate([it(1, null), it(2, null), it(3, null), it(4, null), it(5, 1)], 0.8).decision, 'continue');
});

test('stop rule: pass rate below A flags revert (and does not stop by itself)', () => {
  const r = evaluate([it(1, 1, 0.9), it(2, 0.8, 0.5)], 0.8);
  assert.equal(r.revert, true);
  assert.equal(r.decision, 'continue');
  assert.equal(evaluate([it(1, 1, 0.8)], 0.8).revert, false);
});

test('stop rule: 15 iterations and $150 budget', () => {
  const many = Array.from({ length: 15 }, (_, i) => it(i + 1, 1 / (i + 1), 1, 1));
  const r = evaluate(many, 0.5);
  assert.equal(r.decision, 'stop');
  assert.ok(r.rules.some((x) => x.rule === 'max-iterations'));
  assert.equal(evaluate(Array.from({ length: 14 }, (_, i) => it(i + 1, 1 / (i + 1), 1, 1)), 0.5).decision, 'continue');
  const b = evaluate([it(1, 1, 1, 100), it(2, 0.5, 1, 50.01)], 0.5);
  assert.equal(b.decision, 'stop');
  assert.equal(b.rules[0].rule, 'budget');
  assert.equal(evaluate([it(1, 1, 1, 100), it(2, 0.5, 1, 50)], 0.5).decision, 'continue');
  assert.equal(evaluate([], 0.5).decision, 'continue');
});

// ── freeze check ─────────────────────────────────────────────────────────────
test('checkFrozen: needs FROZEN, a real commit, and no diff in frozen paths', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-frozen-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf8' });
  try {
    git('init', '-q');
    fs.mkdirSync(path.join(root, 'benchmarks/clairic-clef/tasks/t'), { recursive: true });
    fs.writeFileSync(path.join(root, 'benchmarks/clairic-clef/tasks/t/task.json'), '{}');
    fs.writeFileSync(path.join(root, 'benchmarks/clairic-clef/run.js'), '// v1\n');
    git('add', '-A'); git('commit', '-q', '-m', 'freeze');
    const hash = git('rev-parse', 'HEAD').trim();
    const frozen = path.join(root, 'benchmarks/clairic-clef/FROZEN');
    assert.equal(checkFrozen(root, frozen).ok, false, 'no FROZEN file');
    fs.writeFileSync(frozen, 'not-a-hash\n');
    assert.equal(checkFrozen(root, frozen).ok, false);
    fs.writeFileSync(frozen, 'deadbeefdeadbeef\n');
    assert.match(checkFrozen(root, frozen).reason, /not found/);
    fs.writeFileSync(frozen, hash + '\n');
    assert.equal(checkFrozen(root, frozen).ok, true);
    fs.appendFileSync(path.join(root, 'benchmarks/clairic-clef/run.js'), '// edit\n');
    assert.equal(checkFrozen(root, frozen).ok, false, 'run.js edited');
    git('checkout', '--', 'benchmarks/clairic-clef/run.js');
    assert.equal(checkFrozen(root, frozen).ok, true);
    fs.writeFileSync(path.join(root, 'benchmarks/clairic-clef/tasks/t/new.json'), '{}');
    assert.equal(checkFrozen(root, frozen).ok, false, 'untracked task file');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
