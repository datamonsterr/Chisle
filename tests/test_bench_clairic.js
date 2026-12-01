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
const P = require(path.join(B, 'policy.js'));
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
const ctx = { chisleRoot: '/repo/Chisle', templatesDir: '/home/u/.cache/chisle-bench/templates', cacheDir: '/home/u/.cache/chisle-bench', cellRoot: '/home/u/.cache/chisle-bench/runs/A__t1__r1-ab12cd34' };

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
});

test('scanLeaks: raw transcripts and anything else under benchmarks/clairic-clef/ is a leak', () => {
  for (const c of ['grep -r foo /repo/Chisle/benchmarks/clairic-clef/raw/baseline', 'ls benchmarks/clairic-clef', 'cat ../../benchmarks/clairic-clef/raw/x/agent.diff']) {
    assert.ok(L.scanLeaks(tr(bash(c)), task, ctx).invalid, c);
  }
  // outputs count too
  assert.ok(L.scanLeaks(tr(bash('ls'), out('see /repo/Chisle/benchmarks/clairic-clef/raw/A__x__r1/agent.diff')), task, ctx).invalid);
});

test('scanLeaks: only the cell\'s own root under ~/.cache/chisle-bench is allowed', () => {
  const own = '/home/u/.cache/chisle-bench/runs/A__t1__r1-ab12cd34';
  assert.ok(!L.scanLeaks(tr(bash(`ls ${own}/ws`), out(`${own}/ws/src/a.py`)), task, ctx).invalid);
  assert.ok(!L.scanLeaks(tr(bash(`cd ${own}/ws && pytest`)), task, ctx).invalid);
  for (const p of ['runs/C__t1__r1-ffffeeee/ws', 'runs/A__t1__r1-ab12cd3', 'runs/A__t1__r1-ab12cd34x', 'runs', 'runs/', 'templates/t1', 'src/fork-abc', 'verify', 'clones/click', 'mirrors', 'regrade', 'smoke', 'logs', 'answers']) {
    assert.ok(L.scanLeaks(tr(bash(`cat /home/u/.cache/chisle-bench/${p}/x`)), task, ctx).invalid, p);
  }
  assert.ok(L.scanLeaks(tr(bash('ls ~/.cache/chisle-bench')), task, ctx).invalid);
  assert.ok(L.scanLeaks(tr(bash('ls'), out('/home/u/.cache/chisle-bench/runs/C__t1__r1-ffffeeee/ws/src')), task, ctx).invalid, 'sibling path in output');
  // without a cell root nothing under the cache is allowed
  assert.ok(L.scanLeaks(tr(bash(`ls ${own}/ws`)), task, { ...ctx, cellRoot: undefined }).invalid);
  // a relocated cache is covered through ctx.cacheDir
  assert.ok(L.scanLeaks(tr(bash('ls /scratch/cache/templates')), task, { ...ctx, cacheDir: '/scratch/cache' }).invalid);
  assert.ok(!L.scanLeaks(tr(bash('ls /scratch/cache/runs/A__t1__r1-zz/ws')), task, { ...ctx, cacheDir: '/scratch/cache', cellRoot: '/scratch/cache/runs/A__t1__r1-zz' }).invalid);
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

test('stop rule: continue while improving (>= 2% each time)', () => {
  const r = evaluate([it(1, 1), it(2, 0.9), it(3, 0.8), it(4, 0.7), it(5, 0.6)], 0.8);
  assert.equal(r.decision, 'continue');
  assert.equal(r.best.iter, 5);
  assert.equal(r.revert, false);
});

test('stop rule: stale counter reaches 4 without a 2% gain at equal-or-better pass rate', () => {
  const r = evaluate([it(1, 1), it(2, 0.5), it(3, 0.495), it(4, 0.5), it(5, 0.499), it(6, 0.492)], 0.8);
  assert.equal(r.decision, 'stop');
  assert.equal(r.rules[0].rule, 'stale');
  assert.equal(r.best.iter, 2);
  assert.equal(evaluate([it(1, 1), it(2, 0.5), it(3, 0.5), it(4, 0.5), it(5, 0.5)], 0.8).decision, 'continue');
  // exactly 0.98 x best counts as an improvement and resets the counter
  assert.equal(evaluate([it(1, 1), it(2, 1), it(3, 1), it(4, 1), it(5, 0.98)], 0.8).decision, 'continue');
  assert.equal(evaluate([it(1, 1), it(2, 1), it(3, 1), it(4, 1), it(5, 0.99)], 0.8).decision, 'stop');
});

test('stop rule: cheaper but lower pass rate is not an improvement', () => {
  const r = evaluate([it(1, 1, 1), it(2, 0.5, 0.8), it(3, 0.4, 0.8), it(4, 0.3, 0.6), it(5, 0.2, 0.2)], 0.5);
  assert.equal(r.decision, 'stop');
  assert.equal(r.best.iter, 1);
  assert.equal(r.stale, 4);
});

test('stop rule: null costs never become best; first finite cost does', () => {
  assert.equal(evaluate([it(1, null), it(2, null), it(3, null), it(4, null)], 0.8).decision, 'stop');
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

// ── model-layer policy ───────────────────────────────────────────────────────
const calls = (...rs) => rs.map((r) => JSON.stringify(r)).join('\n');
const okc = { ok: true, reason: null }, c429 = { ok: false, reason: 'http_429' };

test('applyModelPolicy: quota/auth failures invalidate an arm C cell, cost kept', () => {
  const cell = { arm: 'C', pass: true, invalid: false, invalid_reasons: [], cost_total_usd: 0.5 };
  const r = P.applyModelPolicy(cell, calls(okc, c429, c429, { ok: false, reason: 'http_401' }));
  assert.equal(r.invalid, true);
  assert.ok(r.invalid_reasons.includes('model layer unavailable (http_429 x 2)'));
  assert.ok(r.invalid_reasons.includes('model layer unavailable (http_401 x 1)'));
  assert.equal(r.cost_total_usd, 0.5);
  assert.deepEqual(r.model_calls, { ok: 1, http_429: 2, http_401: 1 });
  assert.equal(P.applyModelPolicy(cell, calls({ ok: false, reason: 'http_403' })).invalid, true);
});

test('applyModelPolicy: timeouts, 5xx and A/B cells stay valid', () => {
  const cell = { arm: 'C', invalid: false, invalid_reasons: [] };
  const r = P.applyModelPolicy(cell, calls(okc, { ok: false, reason: 'timeout' }, { ok: false, reason: 'http_503' }, { ok: false, reason: 'network' }));
  assert.equal(r.invalid, false);
  assert.deepEqual(r.model_calls, { ok: 1, timeout: 1, http_503: 1, network: 1 });
  assert.equal(P.applyModelPolicy({ arm: 'A' }, calls(c429)).invalid, undefined);
  assert.equal(P.applyModelPolicy(cell, '').invalid, false);
});

test('fmtCounts and mergeCounts', () => {
  assert.equal(P.fmtCounts(P.mergeCounts([{ ok: 3, timeout: 1 }, { ok: 2, http_429: 1 }])), 'ok 5, http_429 1, timeout 1');
  assert.equal(P.fmtCounts({}), '-');
});

test('buildReport: C vs baseline A and B', () => {
  const mk = (arm, task, pass, cost, extra = {}) => ({ arm, task, pass, invalid: false, cost_total_usd: cost, usage: {}, workers_ai: { cost_usd: 0 }, ...extra });
  const base = [mk('A', 't1', true, 2), mk('A', 't2', true, 2), mk('B', 't1', true, 1.5), mk('B', 't2', false, 1.5)];
  const iter = [mk('C', 't1', true, 1, { fork_sha: 'abc', model_calls: { ok: 4 }, workers_ai: { cost_usd: 0.1 } }), mk('C', 't2', true, 1, { model_calls: { ok: 1, http_429: 1 } })];
  const r = P.buildReport(iter, base);
  assert.equal(r.cost_per_task, 1);
  assert.equal(r.vs_A, -0.5);
  assert.equal(r.vs_B, (1 - 3) / 3);
  assert.equal(r.pass_rate, 1);
  assert.equal(r.B_pass_rate, 0.5);
  assert.equal(r.spend_usd, 2);
  assert.deepEqual(r.per_task, { t1: '1/1', t2: '1/1' });
  assert.deepEqual(r.model_calls, { ok: 5, http_429: 1 });
  assert.equal(r.commit, 'abc');
  assert.match(P.renderReport(3, r), /\| 3 \| \$1\.0000 \| -50\.0% \|/);
});

// ── cost breakdown / context metrics ─────────────────────────────────────────
const BD = require(path.join(B, 'breakdown.js'));
const BASE = path.join(B, 'raw', 'baseline-v1-superseded'); // immutable archived cells; raw/baseline is re-run on re-freeze

test('llmBreakdown reproduces total_cost_usd of A__py-click-show-envvar__r1 exactly', { skip: !fs.existsSync(path.join(BASE, 'A__py-click-show-envvar__r1', 'result.json')) && 'no baseline' }, () => {
  const result = JSON.parse(fs.readFileSync(path.join(BASE, 'A__py-click-show-envvar__r1', 'result.json'), 'utf8'));
  const bd = BD.llmBreakdown(result, 'claude-sonnet-5-5');
  assert.deepEqual(bd.tokens, { input: 14, cache_write_1h: 28919, cache_write_5m: 0, cache_read: 212232, output: 2117, thinking: 191 });
  assert.ok(Math.abs(bd.usd.input - 0.000028) < 1e-9);
  assert.ok(Math.abs(bd.usd.cache_write - 0.115676) < 1e-9);
  assert.ok(Math.abs(bd.usd.cache_read - 0.0212232) < 1e-9);
  assert.ok(Math.abs(bd.usd.output - 0.02117) < 1e-9);
  assert.ok(Math.abs(bd.usd.total - 0.1580972) < 1e-9);
  assert.equal(BD.recomputeCheck(result, bd).ok, true);
});

test('llmBreakdown uses modelUsage for the whole session; unpriced models add their reported cost', () => {
  const r = { usage: { input_tokens: 1 }, modelUsage: {
    'claude-sonnet-5-5': { inputTokens: 1e6, outputTokens: 1e6, cacheReadInputTokens: 1e6, cacheCreationEphemeral1hInputTokens: 1e6, cacheCreationEphemeral5mInputTokens: 0, thinkingTokens: 5 },
    'claude-haiku-5-5': { costUSD: 0.25, outputTokens: 99 } } };
  const bd = BD.llmBreakdown(r, 'claude-sonnet-5-5');
  assert.ok(Math.abs(bd.usd.total - (2 + 10 + 0.1 + 4 + 0.25)) < 1e-9);
  assert.equal(bd.usd.other, 0.25);
  assert.deepEqual(bd.other_models, ['claude-haiku-5-5']);
  assert.equal(bd.tokens.thinking, 5);
});

test('llmBreakdown prices 5m writes separately; unknown model has no $', () => {
  const r = { usage: { input_tokens: 0, output_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 1e6, ephemeral_5m_input_tokens: 1e6 } } };
  assert.equal(BD.llmBreakdown(r, 'claude-sonnet-5-5').usd.cache_write, 6.5);
  assert.equal(BD.llmBreakdown(r, 'nope').usd, null);
  assert.equal(BD.recomputeCheck({ total_cost_usd: 1 }, { usd: null }).ok, false);
});

test('recompute matches Claude total_cost_usd within $0.0001 for every committed baseline cell', { skip: !fs.existsSync(BASE) && 'no baseline' }, () => {
  const bad = [];
  for (const d of fs.readdirSync(BASE, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const dir = path.join(BASE, d.name);
    if (!fs.existsSync(path.join(dir, 'cell.json'))) continue;
    const m = BD.cellMetrics(dir, JSON.parse(fs.readFileSync(path.join(dir, 'cell.json'), 'utf8')));
    if (!m.recompute.ok) bad.push(`${d.name}: ${JSON.stringify(m.recompute)}`);
  }
  assert.deepEqual(bad, []);
});

test('contextStats: dedupes requests by message id, sums tool_result chars', () => {
  const asst = (id, inp, cc, cr) => ({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text: 'x' }], usage: { input_tokens: inp, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: 5 } } });
  const user = (id, content) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const jsonl = [asst('m1', 1, 100, 0), asst('m1', 1, 100, 0), user('t1', 'hello'), asst('m2', 2, 10, 300), user('t2', [{ type: 'text', text: 'abc' }, { type: 'text', text: 'de' }]), user('t2', 'dup'), asst('m3', 1, 0, 200), { type: 'queue-operation' }].map((x) => JSON.stringify(x)).join('\n');
  assert.deepEqual(BD.contextStats(jsonl), { requests: 3, context_peak: 312, context_final: 201, tool_output_chars: 10, tool_output_count: 2 });
  assert.deepEqual(BD.contextStats(''), { requests: 0, context_peak: 0, context_final: 0, tool_output_chars: 0, tool_output_count: 0 });
});

test('workersBreakdown splits by model, purpose and outcome', () => {
  const j = calls({ model: 'clef', purpose: 'select-clef', input_tokens: 100, cost_usd: 0.1, ok: true }, { model: 'clef', purpose: 'ask-clef', input_tokens: 50, cost_usd: 0.05, ok: true },
    { model: 'clairic', purpose: 'select-clairic', input_tokens: 10, cost_usd: 0.01, ok: false, reason: 'timeout' });
  const w = BD.workersBreakdown(j);
  assert.equal(w.calls, 3);
  assert.equal(w.input_tokens, 160);
  assert.equal(w.by_model.clef.calls, 2);
  assert.equal(w.by_model.clef.input_tokens, 150);
  assert.equal(w.by_purpose['ask-clef'].calls, 1);
  assert.deepEqual(w.outcomes, { ok: 2, timeout: 1 });
});

test('summarizeMetrics: medians, totals, percentages, flags mismatches', () => {
  const m = (peak, usd, w = 0, ok = true) => ({ llm: { tokens: { thinking: 10 }, usd: { input: usd, cache_write: usd, cache_read: usd, output: usd, total: 4 * usd } },
    recompute: { ok }, context: { context_peak: peak, context_final: peak, requests: 3, tool_output_chars: 100, tool_output_count: 2 }, workers: { cost_usd: w, by_model: { clef: { cost_usd: w } } } });
  const s = BD.summarizeMetrics([{ arm: 'A', task: 't', run: 1, metrics: m(10, 1) }, { arm: 'A', task: 't', run: 2, metrics: m(30, 3, 0.5, false) }]);
  assert.equal(s.context_peak_median, 20);
  assert.equal(s.llm.total.all, 16);
  assert.equal(s.llm.pct.cache_write, 0.25);
  assert.equal(s.llm.median.input, 2);
  assert.equal(s.workers_by_model.clef, 0.5);
  assert.equal(s.total, 16.5);
  assert.deepEqual(s.recompute_mismatches, ['A/t/r2']);
});

test('metricsReport: component and context deltas vs A and B', () => {
  const m = (usd, peak) => ({ llm: { tokens: { thinking: 0 }, usd: { input: usd, cache_write: usd, cache_read: usd, output: usd, other: 0, total: 4 * usd } },
    recompute: { ok: true }, context: { context_peak: peak, context_final: peak, requests: 1, tool_output_chars: 50, tool_output_count: 1 }, workers: { cost_usd: 0.1, by_model: { clef: { cost_usd: 0.1 } } } });
  const cells = [{ arm: 'A', metrics: m(2, 100) }, { arm: 'B', metrics: m(1, 80) }, { arm: 'C', metrics: m(1, 50) }];
  const r = BD.metricsReport(cells.filter((c) => c.arm === 'C'), cells);
  assert.equal(r.context_peak_median, 50);
  assert.equal(r.components_vs_A.cache_read, -0.5);
  assert.equal(r.components_vs_A.context_peak, -0.5);
  assert.equal(r.components_vs_B.output, 0);
  assert.equal(r.components_vs_B.context_peak, -0.375);
  assert.equal(r.workers_ai_cost.clef, 0.1);
  assert.equal(r.llm_cost.all, 4);
});
