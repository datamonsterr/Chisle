#!/usr/bin/env node
// Model layer wired into the hooks: compress-output (async path), chisle-run,
// mode tracker, chisle-ask, installer file lists. Every model call goes to a
// local stub through CHISLE_CF_API_BASE; nothing here touches the network.
// Run: node --test tests/test_model_hooks.js

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const HOOKS = path.join(ROOT, 'hooks');
const TRANSCRIPT = path.join(__dirname, 'fixtures', 'model-transcript.jsonl');
const TOKEN = 'cf-secret-token-ABC123xyz';

let tmp;
const saved = {};
const ENV_KEYS = ['XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'CHISLE_MODEL_LAYER',
  'CHISLE_CF_API_BASE', 'CHISLE_MODEL_LOG', 'CHISLE_MODEL_TIMEOUT_MS', 'CHISLE_MODEL_MIN_CHARS', 'CHISLE_CLAIRIC_MIN_CHARS'];
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chisle-mhooks-'));
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  for (const k of ENV_KEYS.slice(1)) delete process.env[k];
  process.env.XDG_CONFIG_HOME = path.join(tmp, 'xdg'); // never read real credentials
  process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
  fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, '.chisle-active'), 'on');
});
after(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(tmp, { recursive: true, force: true });
});

const C = require('../hooks/chisle-compress-output');

// ── stub + fixtures ──────────────────────────────────────────────────────────

function envelope(result) { return { result, success: true, errors: [], messages: [] }; }
function clefReply(body) {
  const blocks = {};
  const re = /\[(b\d+)\]\n([\s\S]*?)(?=\n\[b\d+\]\n|$)/g;
  let m;
  while ((m = re.exec(body.state))) blocks[m[1]] = m[2];
  const answers = {};
  for (const k of Object.keys(body.questions)) {
    answers[k] = { type: 'noul', noul: k === 'verbatim' ? 0.05 : (/FAILMARK/.test(blocks[k] || '') ? 0.95 : 0.03) };
  }
  return envelope({ answers, usage: { input_tokens: 500 } });
}
function textAns(state, needle) {
  const s = state.indexOf(needle);
  return { type: 'text', value: needle, span: [s, s + needle.length], confidence: 0.9, p_null: 0.01, valid: true, complete: true };
}
function clairicReply(body) {
  return envelope({ answers: {
    key_excerpt: textAns(body.state, 'the interesting detail SPANMARK here'),
    outcome: textAns(body.state, 'Tests: 1 failed, 299 passed OUTCOMEMARK'),
  }, usage: { input_tokens: 4000 } });
}
const goodHandler = (r, json) => json(200, r.model === 'clef' ? clefReply(r.body) : clairicReply(r.body));

async function withStub(handler, fn) {
  const reqs = [];
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => { b += c; });
    req.on('end', () => {
      let body = {}; try { body = JSON.parse(b); } catch (e) {}
      const r = { url: req.url, body, model: req.url.split('/').pop() };
      reqs.push(r);
      handler(r, (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); }, res);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const env = {
    CLOUDFLARE_ACCOUNT_ID: 'acct1', CLOUDFLARE_API_TOKEN: TOKEN, CHISLE_CF_API_BASE: 'http://127.0.0.1:' + server.address().port,
    CHISLE_MODEL_LOG: path.join(tmp, 'calls.jsonl'), CHISLE_MODEL_TIMEOUT_MS: '1500', CHISLE_MODEL_MIN_CHARS: '1000', CHISLE_CLAIRIC_MIN_CHARS: '1000',
  };
  try { return await fn({ env, reqs }); }
  finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
}

function withEnv(env, fn) {
  const prev = {};
  for (const k of Object.keys(env)) { prev[k] = process.env[k]; process.env[k] = env[k]; }
  const restore = () => { for (const k of Object.keys(env)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } };
  return Promise.resolve().then(fn).finally(restore);
}

function bigOutput() {
  const lines = [];
  for (let i = 0; i < 300; i++) lines.push(`PASS suite/file${i}.test.js ok ok ok ok ok ok ok ok ok`);
  lines[100] = 'FAIL suite/date.test.js';
  lines[101] = '  expected 2024-02-29 received 2024-03-01 FAILMARK';
  lines[102] = '    at parse (src/date.js:42:7)';
  lines[200] = 'ERROR: unrelated fixture noise ERRMARK';
  lines[220] = 'the interesting detail SPANMARK here';
  lines[280] = 'Tests: 1 failed, 299 passed OUTCOMEMARK';
  return lines.join('\n');
}
const BIG = bigOutput();
const bashPayload = (stdout, extra = {}) => ({
  tool_name: 'Bash', tool_input: { command: 'cat results.log' }, tool_response: { stdout, stderr: '' },
  session_id: 's1', tool_use_id: 'u1', transcript_path: TRANSCRIPT, ...extra,
});

// ── processPayloadAsync ──────────────────────────────────────────────────────

test('async: layer off or no credentials → identical to processPayload, no model calls', async () => {
  await withStub(goodHandler, async ({ env, reqs }) => {
    const payloads = [
      bashPayload(BIG, { session_id: 'off1', tool_use_id: 'a' }),
      bashPayload('short output', { session_id: 'off2', tool_use_id: 'b' }),
      bashPayload('x'.repeat(20000), { session_id: 'off3', tool_use_id: 'c' }),
      bashPayload(BIG, { session_id: 'off4', tool_use_id: 'd', tool_input: { command: 'git status' } }),
      { tool_name: 'Read', tool_input: {}, tool_response: { content: BIG }, session_id: 'off5' },
      null, {},
    ];
    for (const cfgEnv of [{ ...env, CHISLE_MODEL_LAYER: 'off' }, { ...env, CLOUDFLARE_API_TOKEN: '' }]) {
      await withEnv(cfgEnv, async () => {
        for (const p of payloads) {
          const want = C.processPayload(p, 'on');
          assert.equal(await C.processPayloadAsync(p, 'on'), want);
        }
        assert.equal(await C.processPayloadAsync(payloads[0], 'off'), null);
      });
    }
    assert.equal(reqs.length, 0);
  });
});

test('async: enabled → model selection with trailer, ask command, spill, error lines kept', async () => {
  await withStub(goodHandler, async ({ env, reqs }) => {
    await withEnv(env, async () => {
      const p = bashPayload(BIG, { session_id: 'on1', tool_use_id: 'e1' });
      const ruleOut = C.processPayload({ ...p, session_id: 'on1b', tool_use_id: 'e1b' }, 'on');
      assert.ok(ruleOut);
      const out = await C.processPayloadAsync(p, 'on');
      assert.ok(out.length < ruleOut.length, 'model output is smaller than the rule output');
      for (const m of ['FAILMARK', 'SPANMARK', 'OUTCOMEMARK', 'ERRMARK']) assert.ok(out.includes(m), m);
      const last = out.split('\n').pop();
      assert.match(last, /^\[chisle: model layer kept \d+ of \d+ lines for the task\. Full output: .+ \(grep it, do not re-run\)\. Ask for more: ".+" ".+chisle-ask\.js" ".+\.txt" "<question>"\]$/);
      const spillFile = /Full output: (\S+\.txt)/.exec(last)[1];
      assert.equal(fs.readFileSync(spillFile, 'utf8'), BIG, 'spill holds the original');
      assert.ok(last.includes(`Ask for more: "${process.execPath}" "`), 'ask command uses process.execPath');
      assert.ok(path.isAbsolute(/chisle-ask\.js/.test(last) && /"([^"]+chisle-ask\.js)"/.exec(last)[1]));
      assert.equal(reqs.length, 2);
      // context came from the transcript
      assert.ok(reqs.find(r => r.model === 'clef').body.state.includes('Fix the date parser'));
    });
  });
});

test('async: stub 500, timeout, bad answers → exactly the rule output', async () => {
  const handlers = {
    500: (r, json) => json(500, 'boom'),
    timeout: () => {},
    bad: (r, json) => json(200, envelope({ answers: {} })),
    garbage: (r, json) => json(200, 'not json'),
  };
  for (const [name, h] of Object.entries(handlers)) {
    await withStub(h, async ({ env }) => {
      await withEnv({ ...env, CHISLE_MODEL_TIMEOUT_MS: name === 'timeout' ? '300' : '1500' }, async () => {
        const p = (id) => bashPayload(BIG, { session_id: 'f-' + name + id, tool_use_id: id });
        const want = C.processPayload(p('w'), 'on');
        assert.equal(await C.processPayloadAsync(p('g'), 'on'), want, name);
      });
    });
  }
});

test('async: no model call for dedup markers, small outputs or tools the rules skip', async () => {
  await withStub(goodHandler, async ({ env, reqs }) => {
    await withEnv(env, async () => {
      const p = bashPayload(BIG, { session_id: 'dd', tool_use_id: 'd1' });
      await C.processPayloadAsync(p, 'on');
      const before = reqs.length;
      const second = await C.processPayloadAsync({ ...p, tool_use_id: 'd2' }, 'on');
      assert.match(second, /chisle/);
      assert.equal(reqs.length, before, 'dedup marker needs no model');
      await C.processPayloadAsync(bashPayload('tiny', { session_id: 'dd2' }), 'on');
      await C.processPayloadAsync({ tool_name: 'Read', tool_input: {}, tool_response: { content: BIG }, session_id: 'dd3' }, 'on');
      assert.equal(reqs.length, before);
    });
  });
});

test('async: Copilot-shaped payloads stay on the rule pipeline', async () => {
  await withStub(goodHandler, async ({ env, reqs }) => {
    await withEnv(env, async () => {
      const p = { toolName: 'bash', toolArgs: { command: 'cat x' }, toolResult: { resultType: 'success', textResultForLlm: BIG }, sessionId: 'cp' };
      assert.equal(await C.processPayloadAsync(p, 'on'), C.processPayload(p, 'on'));
      assert.equal(reqs.length, 0);
    });
  });
});

// ── main() ───────────────────────────────────────────────────────────────────

function run(script, args, { input, env, cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env }, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', status => resolve({ status, stdout, stderr }));
    child.stdin.end(input || '');
  });
}

function freshDir(name) {
  const d = fs.mkdtempSync(path.join(tmp, name + '-'));
  fs.writeFileSync(path.join(d, '.chisle-active'), 'on');
  return d;
}

test('main: uses the model when enabled, records context, counts savings; no state when off', async () => {
  await withStub(goodHandler, async ({ env, reqs }) => {
    const input = JSON.stringify(bashPayload(BIG));
    const offDir = freshDir('off');
    const off = await run(path.join(HOOKS, 'chisle-compress-output.js'), [], { input, env: { ...env, CHISLE_MODEL_LAYER: 'off', CLAUDE_CONFIG_DIR: offDir } });
    assert.equal(off.status, 0);
    const offOut = JSON.parse(off.stdout).hookSpecificOutput.updatedToolOutput;
    assert.equal(reqs.length, 0);
    assert.equal(fs.existsSync(path.join(offDir, 'chisle-model')), false, 'disabled layer leaves no state');
    assert.doesNotMatch(offOut.stdout, /model layer/);

    const onDir = freshDir('on');
    const on = await run(path.join(HOOKS, 'chisle-compress-output.js'), [], { input, env: { ...env, CLAUDE_CONFIG_DIR: onDir } });
    const onOut = JSON.parse(on.stdout).hookSpecificOutput.updatedToolOutput;
    assert.match(onOut.stdout, /model layer kept/);
    assert.equal(onOut.stderr, '');
    assert.ok(onOut.stdout.length < offOut.stdout.length);
    const stats = JSON.parse(fs.readFileSync(path.join(onDir, '.chisle-compress-stats.json'), 'utf8'));
    assert.equal(stats.savedChars, BIG.length - onOut.stdout.length);
    const ctx = JSON.parse(fs.readFileSync(path.join(onDir, 'chisle-model', 'context.json'), 'utf8'));
    assert.equal(ctx.sessionId, 's1');
    assert.match(ctx.task, /Fix the date parser/);
  });
});

// ── chisle-run ───────────────────────────────────────────────────────────────

function toolShim(dir, body, code) {
  const script = path.join(dir, 'tool.js');
  fs.writeFileSync(script, `process.stdout.write(${JSON.stringify(body)}); process.stderr.write('warn: flaky\\n'); process.exit(${code});`);
  const shim = path.join(dir, 'mytool');
  fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${script}"\n`, { mode: 0o755 });
  return { PATH: `${dir}${path.delimiter}${process.env.PATH}` };
}

test('runner: model on keeps the exit code, writes selection to stdout; off/failing model → today output', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'runner-'));
  const shimEnv = toolShim(dir, BIG + '\n', 3);
  const runner = path.join(HOOKS, 'chisle-run.js');
  const offDir = freshDir('roff');
  await withStub(goodHandler, async ({ env, reqs }) => {
    const off = await run(runner, ['--', 'mytool'], { env: { ...env, ...shimEnv, CHISLE_MODEL_LAYER: 'off', CLAUDE_CONFIG_DIR: offDir } });
    assert.equal(off.status, 3);
    assert.equal(reqs.length, 0);
    assert.equal(off.stderr, 'warn: flaky\n');
    assert.doesNotMatch(off.stdout, /model layer/);

    // seed context the way a PreToolUse hook would
    const onDir = freshDir('ron');
    const pre = await run(runner, [], { input: JSON.stringify({ tool_name: 'Bash', session_id: 's9', transcript_path: TRANSCRIPT, permission_mode: 'default', tool_input: { command: 'ls' } }), env: { ...env, CLAUDE_CONFIG_DIR: onDir } });
    assert.equal(pre.status, 0);
    assert.equal(pre.stdout, '', 'PreToolUse output unchanged (not bypass mode)');
    assert.match(JSON.parse(fs.readFileSync(path.join(onDir, 'chisle-model', 'context.json'), 'utf8')).task, /Fix the date parser/);

    const on = await run(runner, ['--', 'mytool'], { env: { ...env, ...shimEnv, CLAUDE_CONFIG_DIR: onDir } });
    assert.equal(on.status, 3, 'exit code preserved');
    assert.match(on.stdout, /FAILMARK/);
    assert.match(on.stdout, /model layer kept/);
    assert.equal(on.stderr, '', 'stderr folded into the selection');
    assert.ok(on.stdout.length < off.stdout.length);
    const clef = reqs.find(r => r.model === 'clef').body.state;
    assert.ok(clef.includes('Fix the date parser'));
    assert.ok(clef.includes('mytool'));
  });
  for (const h of [(r, json) => json(500, 'boom'), () => {}]) {
    await withStub(h, async ({ env }) => {
      const failing = await run(runner, ['--', 'mytool'], { env: { ...env, ...shimEnv, CHISLE_MODEL_TIMEOUT_MS: '300', CLAUDE_CONFIG_DIR: freshDir('rfail') } });
      const plain = await run(runner, ['--', 'mytool'], { env: { ...env, ...shimEnv, CHISLE_MODEL_LAYER: 'off', CLAUDE_CONFIG_DIR: freshDir('rfail2') } });
      assert.equal(failing.status, 3);
      assert.equal(failing.stdout, plain.stdout);
      assert.equal(failing.stderr, 'warn: flaky\n');
    });
  }
});

// ── mode tracker ─────────────────────────────────────────────────────────────

test('tracker: records context best effort without changing its output', async () => {
  await withStub(goodHandler, async ({ env }) => {
    const input = JSON.stringify({ prompt: 'please fix the flaky parser', session_id: 'sT', transcript_path: TRANSCRIPT });
    const offDir = freshDir('toff');
    const onDir = freshDir('ton');
    const tracker = path.join(HOOKS, 'chisle-mode-tracker.js');
    const off = await run(tracker, [], { input, env: { ...env, CHISLE_MODEL_LAYER: 'off', CLAUDE_CONFIG_DIR: offDir } });
    const on = await run(tracker, [], { input, env: { ...env, CLAUDE_CONFIG_DIR: onDir } });
    assert.ok(off.stdout.includes('CHISLE ACTIVE'));
    assert.equal(on.stdout, off.stdout);
    assert.equal(fs.existsSync(path.join(offDir, 'chisle-model')), false);
    const ctx = JSON.parse(fs.readFileSync(path.join(onDir, 'chisle-model', 'context.json'), 'utf8'));
    assert.equal(ctx.lastPrompt, 'please fix the flaky parser');
    const bad = await run(tracker, [], { input: JSON.stringify({ prompt: 'hi', transcript_path: '/no/such/file' }), env: { ...env, CLAUDE_CONFIG_DIR: freshDir('tbad') } });
    assert.equal(bad.status, 0);
    assert.ok(bad.stdout.includes('CHISLE ACTIVE'));
  });
});

// ── chisle-ask ───────────────────────────────────────────────────────────────

test('ask CLI: answer + exit 0; failure prints reason + grep hint, exit 1; non-files refused', async () => {
  const ask = path.join(HOOKS, 'chisle-ask.js');
  const file = path.join(tmp, 'spill-ask.txt');
  fs.writeFileSync(file, BIG);
  await withStub((r, json) => json(200, envelope({ answers: {
    answer: textAns(r.body.state, 'the interesting detail SPANMARK here'),
    answer_2: { type: 'text', value: null, span: null, confidence: 0, p_null: 1, valid: true, complete: true },
  } })), async ({ env, reqs }) => {
    const ok = await run(ask, [file, 'the', 'interesting', 'detail'], { env: { ...env, CLAUDE_CONFIG_DIR: freshDir('ask') } });
    assert.equal(ok.status, 0);
    assert.match(ok.stdout, /221\| the interesting detail SPANMARK here/);
    assert.ok(reqs.length >= 1);
  });
  await withStub((r, json) => json(500, 'boom'), async ({ env }) => {
    const bad = await run(ask, [file, 'interesting', 'detail'], { env: { ...env, CLAUDE_CONFIG_DIR: freshDir('ask1') } });
    assert.equal(bad.status, 1);
    assert.match(bad.stdout + bad.stderr, /Fall back to: grep -n -i/);
  });
  const off = await run(ask, [file, 'anything', 'here'], { env: { CHISLE_MODEL_LAYER: 'off', CLAUDE_CONFIG_DIR: freshDir('ask3') } });
  assert.equal(off.status, 1);
  assert.match(off.stdout + off.stderr, /Fall back to: grep -n -i/);
  for (const bad of [tmp, path.join(tmp, 'nope.txt')]) {
    const r = await run(ask, [bad, 'q', 'text'], { env: { CHISLE_MODEL_LAYER: 'off' } });
    assert.equal(r.status, 1);
    assert.doesNotMatch(r.stdout + r.stderr, /Fall back to/);
  }
  const usage = await run(ask, [file], { env: { CHISLE_MODEL_LAYER: 'off' } });
  assert.equal(usage.status, 1);
  assert.match(usage.stdout + usage.stderr, /usage/i);
});

// ── installer ────────────────────────────────────────────────────────────────

function relativeRequires(dir) {
  const bad = [];
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js') || n.endsWith('.cjs'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/require\(\s*'(\.\/[^']+)'\s*\)/g)) {
      try { require.resolve(path.join(dir, m[1])); } catch (e) { bad.push(`${f} -> ${m[1]}`); }
    }
  }
  return bad;
}

test('installer: every relative require of every copied hook file resolves in each target dir', { skip: process.platform === 'win32' }, () => {
  const install = path.join(ROOT, 'bin', 'install.js');
  const home = fs.mkdtempSync(path.join(tmp, 'ihome-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'opencode'), `#!/bin/sh\n[ "$1" = "--version" ] && printf '1.19.5\\n'\n`, { mode: 0o755 });
  const baseEnv = { ...process.env, HOME: home, USERPROFILE: home, CHISLE_HOME: home, XDG_CONFIG_HOME: '', PATH: bin, COPILOT_HOME: path.join(home, '.copilot'), OPENCODE_CONFIG_DIR: '' };
  const cfg = path.join(home, 'claude');
  const proj = path.join(home, 'proj');
  fs.mkdirSync(cfg); fs.mkdirSync(proj); fs.mkdirSync(path.join(home, '.copilot'));
  const go = (args, cwd) => spawnSync(process.execPath, [install, ...args, '--no-color'], { cwd: cwd || home, env: baseEnv, encoding: 'utf8', timeout: 20000 });
  assert.equal(go(['--only', 'claude', '--config-dir', cfg]).status, 0);
  assert.equal(go(['--only', 'antigravity'], proj).status, 0);
  assert.equal(go(['--only', 'copilot-cli']).status, 0);
  assert.equal(go(['--only', 'opencode']).status, 0);
  const targets = [
    path.join(cfg, 'chisle-hooks'),
    path.join(proj, '.agents', 'chisle-hooks'),
    path.join(home, '.copilot', 'chisle-hooks'),
    path.join(home, '.config', 'opencode', 'plugins', 'chisle-hooks'),
  ];
  for (const d of targets) {
    assert.ok(fs.existsSync(d), 'installed: ' + d);
    assert.deepEqual(relativeRequires(d), [], d);
    assert.ok(fs.existsSync(path.join(d, 'chisle-model.js')), 'chisle-model.js in ' + d);
  }
  for (const d of [targets[0], targets[1]]) {
    assert.ok(fs.existsSync(path.join(d, 'chisle-ask.js')), 'chisle-ask.js in ' + d);
  }
  const settings = JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'));
  const post = settings.hooks.PostToolUse.flatMap(e => e.hooks).find(h => h.command.includes('chisle-compress-output'));
  assert.equal(post.timeout, 30);
  const pre = settings.hooks.PreToolUse.flatMap(e => e.hooks).find(h => h.command.includes('chisle-run'));
  assert.equal(pre.timeout, 5);
});

test('plugin.json: compress hook timeout is 30 s, Bash PreToolUse stays 5 s', () => {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(j.hooks.PostToolUse[0].hooks[0].timeout, 30);
  assert.equal(j.hooks.PreToolUse[0].hooks[0].timeout, 5);
});
