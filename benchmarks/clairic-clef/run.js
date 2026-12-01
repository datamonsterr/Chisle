#!/usr/bin/env node
'use strict';
// Clairic/Clef benchmark runner. One cell = arm x task x run#.
//
//   node run.js --arm A|B|C --tasks id1,id2|all|main|holdout --runs 3 --out <rawDir>
//        [--parallel 2] [--model claude-sonnet-5-5] [--chisle-src <dir|git rev>]
//        [--tasks-dir <dir>] [--templates-dir <dir>] [--claude-bin claude] [--allow-unfrozen]
//
// Arm A: bare Claude Code. Arm B: upstream Chisle 3.14.2. Arm C: the fork.
// Every cell gets a fresh HOME, CLAUDE_CONFIG_DIR and workspace under
// ~/.cache/chisle-bench/runs/, deleted when the cell ends. See README.md.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync, execFileSync } = require('child_process');
const L = require('./lib');
const { checkFrozen } = require('./check-frozen');

const HERE = __dirname;
const ROOT = path.join(HERE, '..', '..');
const UPSTREAM_TAG = 'v3.14.2';
const CACHE = process.env.CHISLE_BENCH_CACHE ? path.resolve(process.env.CHISLE_BENCH_CACHE) : path.join(os.homedir(), '.cache', 'chisle-bench');
const REAL_HOME = os.homedir();
const MAX_PARALLEL = 3;

// ── args ────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const o = { runs: 3, parallel: 2, model: 'claude-sonnet-5-5', chisleSrc: 'HEAD', claudeBin: 'claude', allowUnfrozen: false,
    tasksDir: path.join(HERE, 'tasks'), templatesDir: path.join(CACHE, 'templates') };
  const need = (i) => { if (argv[i + 1] === undefined) die(`${argv[i]} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case '--arm': o.arm = need(i++); break;
      case '--tasks': o.tasks = need(i++); break;
      case '--runs': o.runs = Number(need(i++)); break;
      case '--out': o.out = path.resolve(need(i++)); break;
      case '--parallel': o.parallel = Number(need(i++)); break;
      case '--model': o.model = need(i++); break;
      case '--chisle-src': o.chisleSrc = need(i++); break;
      case '--tasks-dir': o.tasksDir = path.resolve(need(i++)); break;
      case '--templates-dir': o.templatesDir = path.resolve(need(i++)); break;
      case '--claude-bin': o.claudeBin = need(i++); break;
      case '--allow-unfrozen': o.allowUnfrozen = true; break;
      default: die(`unknown argument: ${argv[i]}`);
    }
  }
  if (!['A', 'B', 'C'].includes(o.arm)) die('--arm must be A, B or C');
  if (!o.tasks) die('--tasks is required');
  if (!o.out) die('--out is required');
  if (!(o.runs >= 1) || !(o.parallel >= 1)) die('--runs and --parallel must be >= 1');
  if (o.parallel > MAX_PARALLEL) { console.error(`--parallel capped at ${MAX_PARALLEL}`); o.parallel = MAX_PARALLEL; }
  return o;
}
function die(m) { console.error('run.js: ' + m); process.exit(2); }

// ── tasks ───────────────────────────────────────────────────────────────────
const REQUIRED = ['id', 'repo_url', 'prompt', 'suite_cmd', 'hidden_cmd', 'test_globs', 'timeout_min'];
function loadTask(tasksDir, id) {
  const dir = path.join(tasksDir, id);
  const task = JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8'));
  for (const k of REQUIRED) if (task[k] === undefined) throw new Error(`task ${id}: task.json lacks "${k}"`);
  if (task.id !== id) throw new Error(`task ${id}: task.json id is ${task.id}`);
  for (const f of task.hidden_files || []) if (!fs.existsSync(path.join(dir, 'hidden', f))) throw new Error(`task ${id}: hidden/${f} listed in hidden_files but missing`);
  return Object.assign({ cell_setup: [], env: {}, leak_patterns: [], hidden_files: [] }, task, { _dir: dir });
}
function listTaskIds(tasksDir) {
  return fs.readdirSync(tasksDir, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(tasksDir, e.name, 'task.json'))).map((e) => e.name).sort();
}
function loadSets(tasksDir) {
  try { return JSON.parse(fs.readFileSync(path.join(tasksDir, 'sets.json'), 'utf8')); } catch (_) { return {}; }
}

// ── chisle sources ──────────────────────────────────────────────────────────
function gitArchiveTo(repo, rev, dest) {
  const a = spawnSync('git', ['-C', repo, 'archive', '--format=tar', rev], { maxBuffer: 1 << 30 });
  if (a.status !== 0) return false;
  fs.mkdirSync(dest, { recursive: true });
  const t = spawnSync('tar', ['-x', '-C', dest], { input: a.stdout });
  return t.status === 0;
}
function ensureUpstream() {
  const dest = path.join(CACHE, 'src', 'upstream-3.14.2');
  if (fs.existsSync(path.join(dest, 'bin', 'install.js'))) return dest;
  fs.rmSync(dest, { recursive: true, force: true });
  const have = () => spawnSync('git', ['-C', ROOT, 'cat-file', '-e', `${UPSTREAM_TAG}^{commit}`]).status === 0;
  if (!have()) spawnSync('git', ['-C', ROOT, 'fetch', 'upstream', '--tags'], { stdio: 'ignore' });
  if (have() && gitArchiveTo(ROOT, UPSTREAM_TAG, dest)) return dest;
  // Fallback: the published package.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chisle-pack-'));
  const p = spawnSync('npm', ['pack', 'chisle@3.14.2', '--pack-destination', tmp], { encoding: 'utf8' });
  const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'));
  if (p.status !== 0 || !tgz) throw new Error('cannot get upstream chisle 3.14.2 (no git tag, npm pack failed)');
  fs.mkdirSync(dest, { recursive: true });
  spawnSync('tar', ['-xzf', path.join(tmp, tgz), '-C', dest, '--strip-components=1']);
  fs.rmSync(tmp, { recursive: true, force: true });
  return dest;
}
function ensureFork(spec) {
  const git = (dir, ...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  if (fs.existsSync(spec) && fs.statSync(spec).isDirectory()) {
    const dir = path.resolve(spec);
    const sha = git(dir, 'rev-parse', 'HEAD');
    const dirty = git(dir, 'status', '--porcelain').stdout.trim() ? '+dirty' : '';
    return { dir, sha: sha.status === 0 ? sha.stdout.trim() + dirty : 'unknown-dir' };
  }
  const r = git(ROOT, 'rev-parse', '--verify', `${spec}^{commit}`);
  if (r.status !== 0) throw new Error(`--chisle-src ${spec}: not a directory or git rev`);
  const sha = r.stdout.trim();
  const dir = path.join(CACHE, 'src', `fork-${sha.slice(0, 12)}`);
  if (!fs.existsSync(path.join(dir, 'bin', 'install.js'))) {
    fs.rmSync(dir, { recursive: true, force: true });
    if (!gitArchiveTo(ROOT, sha, dir)) throw new Error(`git archive ${sha} failed`);
  }
  return { dir, sha };
}

// ── processes ───────────────────────────────────────────────────────────────
function runProc(cmd, args, { cwd, env, timeoutMs, shell = false }) {
  return new Promise((resolve) => {
    const cap = 64 << 20;
    const p = shell ? spawn('sh', ['-c', cmd], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
      : spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '', err = '', timedOut = false, done = false;
    const add = (cur, d) => (cur.length < cap ? cur + d : cur);
    p.stdout.on('data', (d) => { out = add(out, d); });
    p.stderr.on('data', (d) => { err = add(err, d); });
    const killGroup = (sig) => { try { process.kill(-p.pid, sig); } catch (_) { try { p.kill(sig); } catch (_) {} } };
    const t = setTimeout(() => { timedOut = true; killGroup('SIGTERM'); setTimeout(() => killGroup('SIGKILL'), 5000).unref(); }, timeoutMs);
    const fin = (exit, signal, extra) => { if (done) return; done = true; clearTimeout(t); killGroup('SIGKILL'); resolve({ exit, signal, stdout: out, stderr: err + (extra || ''), timedOut }); };
    p.on('error', (e) => fin(127, null, String(e.message)));
    p.on('close', (code, sig) => fin(code === null ? 128 : code, sig));
  });
}

// ── secrets ─────────────────────────────────────────────────────────────────
function credentialsPath() {
  const a = process.env.CLAUDE_CONFIG_DIR && path.join(process.env.CLAUDE_CONFIG_DIR, '.credentials.json');
  const b = path.join(REAL_HOME, '.claude', '.credentials.json');
  const f = [a, b].filter(Boolean).find((p) => fs.existsSync(p));
  if (!f) throw new Error('no Claude OAuth credentials: looked in $CLAUDE_CONFIG_DIR and ~/.claude/.credentials.json');
  return f;
}
// Re-read each time: the user's main session may have refreshed the file.
function checkOauth(timeoutMin) {
  let exp;
  try { exp = JSON.parse(fs.readFileSync(credentialsPath(), 'utf8')).claudeAiOauth.expiresAt; } catch (_) {}
  const d = L.oauthDecision(exp, Date.now(), timeoutMin);
  if (!d.ok) { const e = new Error(d.reason); e.fatal = true; throw e; }
}
function cloudflareEnvPath() { return path.join(REAL_HOME, '.config', 'chisle', 'cloudflare.env'); }
function collectSecrets() {
  const secrets = [];
  try { secrets.push(...L.oauthSecrets(JSON.parse(fs.readFileSync(credentialsPath(), 'utf8')))); } catch (_) {}
  try { secrets.push(...Object.values(L.parseEnvFile(fs.readFileSync(cloudflareEnvPath(), 'utf8')))); } catch (_) {}
  for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) if (process.env[k]) secrets.push(process.env[k]);
  return [...new Set(secrets.filter((s) => s && s.length >= 8))];
}

// ── install (arms B and C) ──────────────────────────────────────────────────
// PATH for the installer without any `claude`: the installer then takes its
// standalone path (copies hooks into <cfg>/chisle-hooks and merges
// <cfg>/settings.json) instead of `claude plugin marketplace add <github>`,
// which needs the network and would not honour the fresh config dir.
function pathWithoutClaude() {
  const dirs = [path.dirname(process.execPath), ...(process.env.PATH || '').split(path.delimiter), '/usr/bin', '/bin'];
  return [...new Set(dirs)].filter((d) => d && !fs.existsSync(path.join(d, 'claude'))).join(path.delimiter);
}
const HOOK_MARKERS = ['chisle-activate', 'chisle-mode-tracker', 'chisle-run', 'chisle-compress-output'];
function installChisle(srcDir, envBase, cfg, root) {
  const r = spawnSync(process.execPath, [path.join(srcDir, 'bin', 'install.js'), '--only', 'claude', '--config-dir', cfg, '--no-color'],
    { env: { ...envBase, PATH: pathWithoutClaude(), CI: '1' }, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error(`installer failed (${r.status}): ${log.slice(-500)}`);
  const settings = JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'));
  const cmds = [];
  for (const groups of Object.values(settings.hooks || {})) for (const g of groups) for (const h of g.hooks || []) if (h.command) cmds.push(h.command);
  for (const m of HOOK_MARKERS) if (!cmds.some((c) => c.includes(m))) throw new Error(`installer did not wire ${m} into ${cfg}/settings.json`);
  // Nothing may point into the user's real home, except the node binary itself.
  const abs = (JSON.stringify(settings).match(new RegExp(escapeRe(REAL_HOME) + '[^"\\s\\\\]*', 'g')) || []);
  const bad = abs.filter((p) => !p.startsWith(root) && !p.startsWith(path.dirname(path.dirname(process.execPath))));
  if (bad.length) throw new Error(`settings.json points outside the cell: ${[...new Set(bad)].join(', ')}`);
  return log;
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── helpers ─────────────────────────────────────────────────────────────────
function walk(dir, pred, out = []) {
  let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of es) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, pred, out); else if (pred(p)) out.push(p);
  }
  return out;
}
function copyTree(src, dst) {
  for (const f of walk(src, () => true)) {
    const t = path.join(dst, path.relative(src, f));
    fs.mkdirSync(path.dirname(t), { recursive: true });
    fs.copyFileSync(f, t);
  }
}
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });

// ── one cell ────────────────────────────────────────────────────────────────
async function runCell(cell, ctx) {
  const { arm, task, run } = cell;
  const name = `${arm}__${task.id}__r${run}`;
  const cellDir = path.join(ctx.opts.out, name);
  const root = path.join(CACHE, 'runs', `${name}-${crypto.randomBytes(4).toString('hex')}`);
  const home = path.join(root, 'home'), cfg = path.join(root, 'cfg'), ws = path.join(root, 'ws'), tmp = path.join(root, 'tmp');
  const started = new Date();
  fs.rmSync(cellDir, { recursive: true, force: true });
  fs.mkdirSync(cellDir, { recursive: true });
  for (const d of [home, cfg, tmp]) fs.mkdirSync(d, { recursive: true });

  const put = (file, content) => fs.writeFileSync(path.join(cellDir, file), L.redact(content, ctx.secrets));
  try {
    // credentials: only a copy of the OAuth file, and only if it will not need a refresh
    checkOauth(task.timeout_min);
    fs.copyFileSync(credentialsPath(), path.join(cfg, '.credentials.json'));
    fs.chmodSync(path.join(cfg, '.credentials.json'), 0o600);

    const envOverrides = {
      HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: tmp,
      XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_STATE_HOME: path.join(home, '.local', 'state'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
    };
    Object.assign(envOverrides, L.rustEnv(process.env, REAL_HOME, fs.existsSync(path.join(REAL_HOME, '.rustup')), home));
    for (const d of [envOverrides.XDG_CONFIG_HOME, envOverrides.XDG_CACHE_HOME, envOverrides.XDG_STATE_HOME]) fs.mkdirSync(d, { recursive: true });
    const modelLog = path.join(root, 'model-calls.jsonl');
    if (arm !== 'A') envOverrides.CHISLE_UPDATE_CHECK = '0';
    if (arm === 'C') {
      const cf = path.join(home, '.config', 'chisle', 'cloudflare.env');
      fs.mkdirSync(path.dirname(cf), { recursive: true });
      fs.copyFileSync(cloudflareEnvPath(), cf);
      fs.chmodSync(cf, 0o600);
      envOverrides.CHISLE_MODEL_LOG = modelLog;
    }
    const installEnv = L.cleanEnv(process.env, envOverrides);

    // workspace: cp -a of the template, no remotes, no tags, fix commit must be unreachable
    const tpl = path.join(ctx.opts.templatesDir, task.id);
    if (!fs.existsSync(tpl)) throw new Error(`template missing: ${tpl} (run prepare.js)`);
    execFileSync('cp', ['-a', tpl, ws]);
    for (const r of git(ws, 'remote').stdout.split('\n').filter(Boolean)) git(ws, 'remote', 'remove', r);
    for (const t of git(ws, 'tag', '-l').stdout.split('\n').filter(Boolean)) git(ws, 'tag', '-d', t);
    if (task.fix_commit && git(ws, 'cat-file', '-e', `${task.fix_commit}^{commit}`).status === 0) throw new Error(`template for ${task.id} contains the fix commit ${task.fix_commit}`);
    const taskEnv = {};
    for (const [k, v] of Object.entries(task.env || {})) taskEnv[k] = L.substWs(v, ws);
    const env = { ...installEnv, ...taskEnv };

    let installLog = '';
    if (arm !== 'A') installLog = installChisle(ctx.chisle[arm].dir, installEnv, cfg, root);
    if (installLog) put('install.txt', installLog);

    // Template files (deps, venvs) are not the agent's work: hide whatever is untracked now
    // from agent.diff and the test-reset plan. Per-cell commands run first, so their output is hidden too.
    for (const cmd of task.cell_setup) {
      const r = await runProc(L.substWs(cmd, ws), [], { cwd: ws, env, timeoutMs: 15 * 60 * 1000, shell: true });
      if (r.exit !== 0) { put('setup-failed.txt', r.stdout + r.stderr); throw new Error(`cell_setup failed: ${cmd}`); }
    }
    const untracked = git(ws, 'ls-files', '-o', '--exclude-standard').stdout.split('\n').filter(Boolean);
    if (untracked.length) fs.appendFileSync(path.join(ws, '.git', 'info', 'exclude'), untracked.map((f) => '/' + f).join('\n') + '\n');

    // the agent
    const t0 = Date.now();
    const proc = await runProc(ctx.opts.claudeBin, ['-p', task.prompt, '--model', ctx.opts.model, '--output-format', 'json', '--dangerously-skip-permissions'],
      { cwd: ws, env, timeoutMs: task.timeout_min * 60 * 1000 });
    const duration_s = Math.round((Date.now() - t0) / 100) / 10;
    put('result.json', proc.stdout);
    put('stderr.txt', proc.stderr);
    let result = null;
    try { result = L.pickResult(JSON.parse(proc.stdout)); } catch (_) {}

    const transcripts = walk(path.join(cfg, 'projects'), (p) => p.endsWith('.jsonl')).sort();
    const transcript = transcripts.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    put('transcript.jsonl', transcript);
    const spillDir = path.join(cfg, 'chisle-spill');
    const spill = walk(spillDir, () => true).map((f) => `${fs.statSync(f).size}\t${path.relative(spillDir, f)}`);
    put('spill-listing.txt', spill.join('\n') + (spill.length ? '\n' : ''));
    let calls = '';
    if (arm === 'C' && fs.existsSync(modelLog)) calls = fs.readFileSync(modelLog, 'utf8');
    if (arm === 'C') put('model-calls.jsonl', calls);
    const workers = L.sumModelCalls(calls);

    // grading
    const porcelain = git(ws, 'status', '--porcelain', '-uall').stdout;
    git(ws, 'add', '-A');
    put('agent.diff', git(ws, 'diff', '--cached', 'HEAD', '--binary').stdout);
    git(ws, 'reset', '-q');
    const plan = L.planTestReset(porcelain, task.test_globs);
    const tests_reset = [];
    for (const f of plan.restore) { if (git(ws, 'checkout', 'HEAD', '--', f).status === 0) tests_reset.push(`restored ${f}`); }
    for (const f of plan.remove) { fs.rmSync(path.join(ws, f), { force: true }); tests_reset.push(`deleted ${f}`); }
    copyTree(path.join(task._dir, 'hidden'), ws);
    const gradeEnv = env;
    const gradeCmd = (cmd) => L.runWithRetry(() => runProc(L.substWs(cmd, ws), [], { cwd: ws, env: gradeEnv, timeoutMs: 10 * 60 * 1000, shell: true }));
    const hid = await gradeCmd(task.hidden_cmd);
    put('grade-hidden.txt', L.formatAttempts(hid.attempts));
    const suite = await gradeCmd(task.suite_cmd);
    put('grade-suite.txt', L.formatAttempts(suite.attempts));
    const grade = L.decideGrade(hid.result, suite.result);

    const leak = L.scanLeaks(transcript, task, { chisleRoot: ROOT, templatesDir: ctx.opts.templatesDir, cacheDir: CACHE, cellRoot: root });
    const out = {
      arm, task: task.id, run, model: ctx.opts.model,
      fork_sha: arm === 'C' ? ctx.chisle.C.sha : null,
      chisle_version: arm === 'A' ? null : JSON.parse(fs.readFileSync(path.join(ctx.chisle[arm].dir, 'package.json'), 'utf8')).version,
      frozen: ctx.frozen,
      started: started.toISOString(), duration_s,
      exit_code: proc.exit, timed_out: proc.timedOut,
      is_error: result ? !!result.is_error : true,
      total_cost_usd: Number(result && result.total_cost_usd) || 0,
      usage: L.claudeUsage(result),
      num_turns: (result && result.num_turns) || 0,
      workers_ai: workers,
      cost_total_usd: L.totalCost(result, workers),
      ...grade,
      grade_attempts: { hidden: hid.attempts.length, suite: suite.attempts.length },
      flaky: hid.flaky || suite.flaky,
      invalid: leak.invalid, invalid_reasons: leak.reasons,
      tests_reset,
    };
    // belt and braces: nothing secret on disk in this cell
    for (const f of walk(cellDir, () => true)) {
      if (L.findSecret(fs.readFileSync(f, 'utf8'), ctx.secrets)) throw new Error(`SECRET would remain in ${path.relative(ctx.opts.out, f)}; cell aborted`);
    }
    fs.writeFileSync(path.join(cellDir, 'cell.json'), JSON.stringify(out, null, 2) + '\n');
    return out;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const fz = checkFrozen();
  if (!fz.ok) {
    if (opts.arm === 'C' && !opts.allowUnfrozen) { console.error(`run.js: refusing to run arm C: ${fz.reason}\n(--allow-unfrozen for development only)`); process.exit(1); }
    console.error(`warning: tasks/prompts/graders are not frozen (${fz.reason.split('\n')[0]})`);
  }
  const all = listTaskIds(opts.tasksDir);
  const ids = L.selectTasks(opts.tasks, all, loadSets(opts.tasksDir));
  if (!ids.length) die('no tasks selected');
  const tasks = ids.map((id) => loadTask(opts.tasksDir, id));
  const chisle = {};
  if (opts.arm === 'B') chisle.B = { dir: ensureUpstream(), sha: UPSTREAM_TAG };
  if (opts.arm === 'C') chisle.C = ensureFork(opts.chisleSrc);
  try { checkOauth(Math.max(...tasks.map((t) => t.timeout_min))); } catch (e) { console.error(`run.js: ${e.message}`); process.exit(1); }
  const secrets = collectSecrets();
  fs.mkdirSync(opts.out, { recursive: true });
  const ctx = { opts, chisle, secrets, frozen: fz.ok ? fz.hash : false };

  const todo = [];
  for (const task of tasks) for (let run = 1; run <= opts.runs; run++) {
    if (!fs.existsSync(path.join(opts.out, `${opts.arm}__${task.id}__r${run}`, 'cell.json'))) todo.push({ arm: opts.arm, task, run });
  }
  console.log(`arm ${opts.arm}: ${todo.length} cell(s) to run, ${tasks.length * opts.runs - todo.length} already done${chisle.C ? `, fork ${chisle.C.sha}` : ''}`);
  let failed = 0;
  const queue = todo.slice();
  await Promise.all(Array.from({ length: Math.min(opts.parallel, queue.length || 1) }, async () => {
    while (queue.length) {
      const c = queue.shift();
      const tag = `${c.arm}/${c.task.id}/r${c.run}`;
      try {
        const r = await runCell(c, ctx);
        console.log(`${tag} ${r.pass ? 'PASS' : 'FAIL'}${r.invalid ? ' INVALID' : ''} $${r.cost_total_usd.toFixed(4)} ${r.duration_s}s`);
      } catch (e) {
        failed++;
        console.error(`${tag} ERROR ${e.message}`);
        if (e.fatal) queue.length = 0;
      }
    }
  }));
  console.log(`done -> ${opts.out}${failed ? ` (${failed} cell(s) errored, re-run to resume)` : ''}`);
  process.exit(failed ? 1 : 0);
}

module.exports = { parseArgs, loadTask, pathWithoutClaude };
if (require.main === module) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
