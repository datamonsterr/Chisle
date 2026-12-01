#!/usr/bin/env node
// Model layer library tests. Every call goes to a local stub server through
// CHISLE_CF_API_BASE; nothing here touches the network.
// Run: node --test tests/test_model.js

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const M = require('../hooks/chisle-model');

const TOKEN = 'cf-secret-token-ABC123xyz';
const TRANSCRIPT = path.join(__dirname, 'fixtures', 'model-transcript.jsonl');

let tmp;
let savedXdg;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chisle-model-'));
  savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(tmp, 'xdg'); // never read the real credentials file
});
after(() => {
  if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = savedXdg;
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── stub server ──────────────────────────────────────────────────────────────

function envelope(result) { return { result, success: true, errors: [], messages: [] }; }

async function withStub(handler, fn, envExtra = {}) {
  const reqs = [];
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => { b += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(b); } catch (e) {}
      const r = { url: req.url, headers: req.headers, body, model: req.url.split('/').pop() };
      reqs.push(r);
      const json = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };
      handler(r, json, res);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const logPath = path.join(tmp, 'log-' + Math.random().toString(36).slice(2) + '.jsonl');
  const cfg = M.config({
    CLOUDFLARE_ACCOUNT_ID: 'acct1', CLOUDFLARE_API_TOKEN: TOKEN, CHISLE_CF_API_BASE: base,
    CHISLE_MODEL_LOG: logPath, CHISLE_MODEL_TIMEOUT_MS: '2000', CHISLE_MODEL_MIN_CHARS: '1000',
    ...envExtra,
  });
  try { return await fn({ cfg, reqs, logPath, base }); }
  finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
}

// ── config ───────────────────────────────────────────────────────────────────

test('config: defaults and env credentials', () => {
  const c = M.config({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' });
  assert.equal(c.enabled, true);
  assert.equal(c.accountId, 'a');
  assert.equal(c.token, 't');
  assert.equal(c.apiBase, 'https://api.cloudflare.com/client/v4');
  assert.equal(c.clairicModel, 'clairic');
  assert.equal(c.clefModel, 'clef');
  assert.equal(c.timeoutMs, 12000);
  assert.equal(c.minChars, 2500);
  assert.equal(c.clairicMinChars, 12000);
  assert.equal(c.minConf, 0.3);
  assert.equal(c.maxPNull, 0.5);
  assert.equal(c.keepP, 0.35);
  assert.match(c.logPath, /chisle-model[\\/]calls\.jsonl$/);
});

test('config: env overrides, model names mapped, bad values fall back', () => {
  const c = M.config({
    CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't', CHISLE_CF_API_BASE: 'http://x/y/',
    CHISLE_CLAIRIC_MODEL: 'clairic-flash', CHISLE_CLEF_MODEL: 'clef-flash',
    CHISLE_MODEL_TIMEOUT_MS: '500', CHISLE_MODEL_MIN_CHARS: '10', CHISLE_CLAIRIC_MIN_CHARS: '777', CHISLE_CLAIRIC_MIN_CONF: '0.6',
    CHISLE_CLAIRIC_MAX_PNULL: '0.2', CHISLE_CLEF_KEEP_P: '0.5', CHISLE_MODEL_LOG: '/tmp/zz.jsonl',
  });
  assert.equal(c.apiBase, 'http://x/y');
  assert.equal(c.clairicModel, 'clairic-flash');
  assert.equal(c.clefModel, 'clef-flash');
  assert.equal(c.timeoutMs, 500);
  assert.equal(c.minChars, 10);
  assert.equal(c.clairicMinChars, 777);
  assert.equal(c.minConf, 0.6);
  assert.equal(c.maxPNull, 0.2);
  assert.equal(c.keepP, 0.5);
  assert.equal(c.logPath, '/tmp/zz.jsonl');
  const bad = M.config({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't', CHISLE_CLEF_MODEL: 'gpt-9', CHISLE_MODEL_TIMEOUT_MS: 'abc' });
  assert.equal(bad.clefModel, 'clef');
  assert.equal(bad.timeoutMs, 12000);
});

test('config: credentials file parsing (comments, blanks, quotes)', () => {
  const dir = path.join(process.env.XDG_CONFIG_HOME, 'chisle');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cloudflare.env'),
    '# comment\n\nCLOUDFLARE_ACCOUNT_ID="acc-from-file"\nCLOUDFLARE_API_TOKEN=\'tok-from-file\'\nOTHER=1\n');
  try {
    const c = M.config({});
    assert.equal(c.enabled, true);
    assert.equal(c.accountId, 'acc-from-file');
    assert.equal(c.token, 'tok-from-file');
    // env wins over the file
    assert.equal(M.config({ CLOUDFLARE_API_TOKEN: 'envtok', CLOUDFLARE_ACCOUNT_ID: 'envacc' }).token, 'envtok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('config: disabled reasons', () => {
  const none = M.config({});
  assert.equal(none.enabled, false);
  assert.match(none.reason, /credential/i);
  const half = M.config({ CLOUDFLARE_ACCOUNT_ID: 'a' });
  assert.equal(half.enabled, false);
  const off = M.config({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't', CHISLE_MODEL_LAYER: 'off' });
  assert.equal(off.enabled, false);
  assert.match(off.reason, /CHISLE_MODEL_LAYER/);
});

// ── prices ───────────────────────────────────────────────────────────────────

test('costOf math', () => {
  assert.deepEqual(M.PRICES, { clairic: 0.24, 'clairic-flash': 0.10, clef: 0.24, 'clef-flash': 0.038 });
  assert.equal(M.costOf('clairic', 1e6), 0.24);
  assert.ok(Math.abs(M.costOf('clef-flash', 500000) - 0.019) < 1e-12);
  assert.ok(Math.abs(M.costOf('clef', 21253) - 0.00510072) < 1e-9);
  assert.equal(M.costOf('nope', 1e6), 0);
  assert.equal(M.costOf('clef', 0), 0);
});

// ── runModel ─────────────────────────────────────────────────────────────────

test('runModel: success posts the right request and logs', async () => {
  await withStub((r, json) => json(200, envelope({ answers: { a: { type: 'noul', noul: 0.5 } }, usage: { input_tokens: 1000 } })), async ({ cfg, reqs, logPath }) => {
    const out = await M.runModel('clef', { state: 's', questions: { a: { type: 'noul', instructions: 'q' } } }, cfg, 'unit');
    assert.equal(out.ok, true);
    assert.equal(out.result.answers.a.noul, 0.5);
    assert.equal(out.inputTokens, 1000);
    assert.ok(Math.abs(out.costUsd - 0.00024) < 1e-12);
    assert.equal(typeof out.ms, 'number');
    assert.equal(reqs[0].url, '/accounts/acct1/ai/run/@cf/cloudflare/clef');
    assert.equal(reqs[0].headers.authorization, 'Bearer ' + TOKEN);
    assert.equal(reqs[0].body.model, 'clef');
    assert.equal(reqs[0].body.state, 's');
    const line = JSON.parse(fs.readFileSync(logPath, 'utf8').trim());
    assert.equal(line.model, 'clef');
    assert.equal(line.purpose, 'unit');
    assert.equal(line.input_tokens, 1000);
    assert.equal(line.ok, true);
    assert.equal(typeof line.ts, 'string');
    assert.equal(typeof line.ms, 'number');
    assert.ok('cost_usd' in line && 'reason' in line);
  });
});

test('runModel: failure modes never throw and never leak the token', async () => {
  const cases = [
    ['http 500', (r, json) => json(500, { errors: [{ message: 'boom ' + TOKEN }] }), 'http_500'],
    ['http 403', (r, json) => json(403, {}), 'http_403'],
    ['bad json', (r, json) => json(200, 'not json {'), 'bad_json'],
    ['success false', (r, json) => json(200, { success: false, errors: [{ message: 'nope' }], result: {} }), 'api_error'],
    ['missing result', (r, json) => json(200, { success: true }), 'api_error'],
    ['timeout', () => {}, 'timeout'],
  ];
  for (const [name, handler, reason] of cases) {
    await withStub(handler, async ({ cfg, logPath }) => {
      const out = await M.runModel('clairic', { state: 's', fields: {} }, { ...cfg, timeoutMs: 150 }, 'fail');
      assert.equal(out.ok, false, name);
      assert.equal(out.reason, reason, name);
      assert.ok(!JSON.stringify(out).includes(TOKEN), name);
      const log = fs.readFileSync(logPath, 'utf8');
      assert.ok(!log.includes(TOKEN), name + ' log');
      assert.equal(JSON.parse(log.trim()).ok, false);
      assert.equal(JSON.parse(log.trim()).reason, reason);
    });
  }
});

test('runModel: network error', async () => {
  const cfg = M.config({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: TOKEN, CHISLE_CF_API_BASE: 'http://127.0.0.1:1', CHISLE_MODEL_LOG: path.join(tmp, 'net.jsonl') });
  const out = await M.runModel('clef', { state: 's', questions: {} }, cfg);
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'network');
  assert.ok(!JSON.stringify(out).includes(TOKEN));
  assert.ok(!fs.readFileSync(path.join(tmp, 'net.jsonl'), 'utf8').includes(TOKEN));
});

test('runModel: unwritable log path is ignored', async () => {
  await withStub((r, json) => json(200, envelope({ usage: { input_tokens: 1 } })), async ({ cfg }) => {
    const blocker = path.join(tmp, 'blocker');
    fs.writeFileSync(blocker, 'x');
    const out = await M.runModel('clef', { state: 's', questions: {} }, { ...cfg, logPath: path.join(blocker, 'sub', 'x.jsonl') });
    assert.equal(out.ok, true);
  });
});

// ── context ──────────────────────────────────────────────────────────────────

test('readContext extracts task, last prompt and reasoning from a transcript', () => {
  const c = M.readContext({ transcriptPath: TRANSCRIPT, stateDir: path.join(tmp, 'nostate'), now: Date.now() });
  assert.equal(c.task, 'Fix the date parser so leap days work.');
  assert.equal(c.lastPrompt, 'Also keep the old API working.');
  assert.equal(c.reasoning, 'Running the tests now.\nFeb 29 is the failing case.');
});

test('readContext caps lengths, keeping the end of reasoning', () => {
  const f = path.join(tmp, 'big-transcript.jsonl');
  const rows = [
    { type: 'user', message: { content: 'T'.repeat(5000) } },
    { type: 'user', message: { content: 'P'.repeat(3000) } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'a'.repeat(3000) + 'END' }] } },
  ];
  fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  const c = M.readContext({ transcriptPath: f, stateDir: path.join(tmp, 'nostate'), now: Date.now() });
  assert.equal(c.task.length, 2000);
  assert.equal(c.lastPrompt.length, 1000);
  assert.ok(c.reasoning.length <= 1500);
  assert.ok(c.reasoning.endsWith('END'));
});

test('readContext tolerates missing transcript and junk lines', () => {
  const c = M.readContext({ transcriptPath: path.join(tmp, 'absent.jsonl'), stateDir: path.join(tmp, 'nostate'), now: Date.now() });
  assert.deepEqual(c, { task: '', lastPrompt: '', reasoning: '' });
  const f = path.join(tmp, 'junk.jsonl');
  fs.writeFileSync(f, 'not json\n{"type":"user","message":{"content":"hello task"}}\n{broken\n');
  assert.equal(M.readContext({ transcriptPath: f, stateDir: tmp, now: Date.now() }).task, 'hello task');
});

test('recordContext writes context.json that readContext reads without a transcript; stale ignored', () => {
  const sd = path.join(tmp, 'state1');
  M.recordContext(sd, { sessionId: 's1', transcriptPath: TRANSCRIPT, prompt: 'newest prompt' });
  const file = path.join(sd, 'chisle-model', 'context.json');
  assert.ok(fs.existsSync(file));
  assert.equal(fs.readdirSync(path.join(sd, 'chisle-model')).filter(f => f.endsWith('.tmp')).length, 0);
  const c = M.readContext({ stateDir: sd, now: Date.now() });
  assert.equal(c.task, 'Fix the date parser so leap days work.');
  assert.equal(c.lastPrompt, 'newest prompt');
  assert.match(c.reasoning, /failing case/);
  const stale = M.readContext({ stateDir: sd, now: Date.now() + 2 * 3600 * 1000 + 60000 });
  assert.deepEqual(stale, { task: '', lastPrompt: '', reasoning: '' });
});

test('recordContext with only a prompt uses it as task and last prompt', () => {
  const sd = path.join(tmp, 'state2');
  M.recordContext(sd, { sessionId: 's2', prompt: 'do the thing' });
  const c = M.readContext({ stateDir: sd, now: Date.now() });
  assert.equal(c.task, 'do the thing');
  assert.equal(c.lastPrompt, 'do the thing');
});

// ── mustKeep ─────────────────────────────────────────────────────────────────

test('mustKeep finds error lines, frames, failure headers; sorted', () => {
  const lines = [
    'all good',                                  // 0
    'Error: something broke',                    // 1
    '    at run (src/a.js:10:5)',                // 2
    '  File "app.py", line 12, in main',         // 3
    '\tmain.go:42 +0x1d',                        // 4
    'fine again',                                // 5
    'FAIL tests/x.test.js',                      // 6
    '___ test_it ___',                            // 7
    '--- FAIL: TestX (0.00s)',                   // 8
    'not ok 3 - thing',                          // 9
    '@@ -1,3 +1,3 @@',                          // 10 (not a diff: ignored)
    'ordinary',                                  // 11
  ];
  const { idx, dropped } = M.mustKeep(lines);
  assert.deepEqual(idx, [1, 2, 3, 4, 6, 7, 8, 9]);
  assert.equal(dropped, 0);
});

test('mustKeep treats diff headers as signal only in diffs', () => {
  const diff = ['diff --git a/x b/x', 'index 1..2', '@@ -1 +1 @@', '-a', '+b'];
  assert.deepEqual(M.mustKeep(diff).idx, [0, 2]);
  assert.deepEqual(M.mustKeep(['@@ -1 +1 @@', 'x']).idx, []);
});

test('mustKeep caps at 80 and reports the rest', () => {
  const lines = Array.from({ length: 100 }, (_, i) => 'error number ' + i);
  const { idx, dropped } = M.mustKeep(lines);
  assert.equal(idx.length, 80);
  assert.equal(idx[0], 0);
  assert.equal(idx[79], 79);
  assert.equal(dropped, 20);
});

test('mustKeep: rust, go, diagnostic and panic frames; bare path:line text is not signal', () => {
  const lines = [
    '  --> src/lib.rs:12:5',                      // 0
    'thread main panicked at src/x.rs:3:9:',      // 1
    'src/a.c:10:3: note: declared here',          // 2
    'lib/b.c:7: warning: unused',                 // 3
    'see foo.rs:12 for details',                  // 4 no
    'src/a.rs:44:    let x = 1;',                 // 5 no (grep -n style)
    'src/a.rs-45-    let y = 2;',                 // 6 no
  ];
  assert.deepEqual(M.mustKeep(lines).idx, [0, 1, 2, 3]);
});

// ── selectForTask ────────────────────────────────────────────────────────────

const FAIL_FROM = 150;
function makeFiltered() {
  const lines = [];
  for (let i = 0; i < 300; i++) lines.push(`PASS suite/file${i}.test.js ok ok ok ok ok ok ok ok ok`);
  lines[FAIL_FROM] = 'FAIL suite/date.test.js';
  lines[FAIL_FROM + 1] = '  expected 2024-02-29 received 2024-03-01 FAILMARK';
  lines[FAIL_FROM + 2] = '    at parse (src/date.js:42:7)';
  lines[200] = 'ERROR: unrelated fixture noise ERRMARK';
  lines[220] = 'the interesting detail SPANMARK here';
  lines[280] = 'Tests: 1 failed, 299 passed OUTCOMEMARK';
  return lines.join('\n');
}
const FILTERED = makeFiltered();
const RULE_OUT = 'r'.repeat(9000);
const CTX = { task: 'fix the date parser', lastPrompt: 'run the tests', reasoning: 'checking leap days' };

function clefReply(body, { relevant = t => t.includes('FAILMARK'), verbatim = 0.05 } = {}) {
  const blocks = {};
  const re = /\[(b\d+)\]\n([\s\S]*?)(?=\n\[b\d+\]\n|$)/g;
  let m;
  while ((m = re.exec(body.state))) blocks[m[1]] = m[2];
  const answers = {};
  for (const k of Object.keys(body.questions)) {
    answers[k] = { type: 'noul', noul: k === 'verbatim' ? verbatim : (relevant(blocks[k] || '') ? 0.95 : 0.03) };
  }
  return envelope({ answers, usage: { input_tokens: 500 } });
}
function textAns(state, needle, over = {}) {
  const s = state.indexOf(needle);
  return { type: 'text', value: needle, span: [s, s + needle.length], confidence: 0.9, p_null: 0.01, valid: true, complete: true, ...over };
}
function clairicReply(body, over = {}) {
  const answers = {
    key_excerpt: textAns(body.state, 'the interesting detail SPANMARK here', over.key),
    outcome: textAns(body.state, 'Tests: 1 failed, 299 passed OUTCOMEMARK', over.outcome),
  };
  return envelope({ answers, usage: { input_tokens: 4000 } });
}
function defaultHandler(opts = {}) {
  return (r, json) => {
    if (r.model === 'clef') json(200, clefReply(r.body, opts.clef));
    else json(200, clairicReply(r.body, opts.clairic));
  };
}
function sel(cfg, over = {}) {
  return M.selectForTask({ filtered: FILTERED, ruleOut: RULE_OUT, toolName: 'Bash', command: 'npm test', context: CTX, spillPath: '/s/spill.txt', cfg, askCmd: 'node "/x/chisle-ask.js" "/s/spill.txt" "<question>"', ...over });
}

test('selectForTask happy path', async () => {
  await withStub(defaultHandler(), async ({ cfg, reqs }) => {
    const out = await sel(cfg);
    assert.equal(typeof out, 'string');
    assert.ok(out.length <= RULE_OUT.length - 64);
    assert.ok(out.includes('FAILMARK'), 'failing block');
    assert.ok(out.includes('FAIL suite/date.test.js'));
    assert.ok(out.includes('SPANMARK'), 'Clairic key_excerpt line');
    assert.ok(out.includes('OUTCOMEMARK'), 'Clairic outcome line');
    assert.ok(out.includes('ERRMARK'), 'must-keep error line');
    assert.ok(out.includes('src/date.js:42:7'), 'stack frame');
    assert.ok(out.startsWith('PASS suite/file0.test.js'));
    assert.ok(out.includes('PASS suite/file1.test.js'));
    assert.ok(out.includes('suite/file299.test.js'), 'last lines kept');
    assert.match(out, /\.\.\. \[chisle: \d+ lines omitted\] \.\.\./);
    assert.ok(!out.includes('suite/file10.test.js'), 'irrelevant lines dropped');
    const last = out.split('\n').pop();
    assert.match(last, /^\[chisle: model layer kept \d+ of 300 lines for the task\. Full output: \/s\/spill\.txt \(grep it, do not re-run\)\. Ask for more: node "\/x\/chisle-ask\.js" "\/s\/spill\.txt" "<question>"\]$/);
    // one Clef + one Clairic call, in the documented shape
    const clef = reqs.find(r => r.model === 'clef');
    const clairic = reqs.find(r => r.model === 'clairic');
    assert.equal(reqs.length, 2);
    assert.ok(Object.keys(clef.body.questions).includes('verbatim'));
    assert.ok(Object.keys(clef.body.questions).length <= 61);
    assert.ok(clef.body.state.includes('fix the date parser'));
    assert.ok(clef.body.state.includes('npm test'));
    assert.equal(clairic.body.state, FILTERED);
    assert.deepEqual(Object.keys(clairic.body.fields).sort(), ['key_excerpt', 'outcome']);
    assert.ok(clairic.body.fields.key_excerpt.instructions.includes('fix the date parser'));
  });
});

test('selectForTask: below clairicMinChars makes the Clef call only', async () => {
  await withStub(defaultHandler(), async ({ cfg, reqs }) => {
    const out = await sel({ ...cfg, clairicMinChars: FILTERED.length + 1 });
    assert.equal(reqs.length, 1);
    assert.equal(reqs[0].model, 'clef');
    assert.equal(typeof out, 'string');
    assert.ok(out.length < FILTERED.length);
    assert.ok(out.includes('FAILMARK') && out.includes('ERRMARK') && out.includes('OUTCOMEMARK'));
    assert.ok(!out.includes('SPANMARK'));
    assert.ok(out.startsWith(FILTERED.split('\n')[0]));
  });
});

test('selectForTask: at or above clairicMinChars makes both calls', async () => {
  await withStub(defaultHandler(), async ({ cfg, reqs }) => {
    await sel({ ...cfg, clairicMinChars: FILTERED.length });
    assert.equal(reqs.length, 2);
  });
});

test('selectForTask: no spill path / ask command trims the trailer', async () => {
  await withStub(defaultHandler(), async ({ cfg }) => {
    const out = await sel(cfg, { spillPath: null, askCmd: null });
    assert.match(out.split('\n').pop(), /^\[chisle: model layer kept \d+ of 300 lines for the task\.\]$/);
  });
});

test('selectForTask: skipped when disabled or output is small', async () => {
  await withStub(defaultHandler(), async ({ cfg, reqs }) => {
    assert.equal(await sel(cfg, { filtered: 'short output' }), null);
    assert.equal(await sel({ ...cfg, enabled: false }), null);
    assert.equal(reqs.length, 0);
  });
});

test('selectForTask: error lines survive even when Clef calls every block irrelevant', async () => {
  const h = (r, json) => (r.model === 'clef' ? json(200, clefReply(r.body, { relevant: () => false })) : json(500, {}));
  await withStub(h, async ({ cfg }) => {
    const out = await sel(cfg);
    assert.equal(typeof out, 'string');
    for (const l of FILTERED.split('\n')) {
      if (/^ERROR:|^FAIL |\bfailed\b|:\d+:\d+/.test(l)) assert.ok(out.includes(l), 'missing: ' + l);
    }
  });
});

test('selectForTask: both models fail -> null (timeout, 500, success:false)', async () => {
  const hs = {
    timeout: () => {},
    http500: (r, json) => json(500, {}),
    apiError: (r, json) => json(200, { success: false, errors: [], result: {} }),
  };
  for (const [name, h] of Object.entries(hs)) {
    await withStub(h, async ({ cfg }) => {
      assert.equal(await sel({ ...cfg, timeoutMs: 150 }), null, name);
    });
  }
});

test('selectForTask: one model failing only loses that model', async () => {
  // Clef down, Clairic up: span lines still win
  await withStub((r, json) => (r.model === 'clef' ? json(500, {}) : json(200, clairicReply(r.body))), async ({ cfg }) => {
    const out = await sel(cfg);
    assert.ok(out.includes('SPANMARK'));
    assert.ok(out.includes('ERRMARK'));
  });
  // Clairic down, Clef up: failing block still wins
  await withStub((r, json) => (r.model === 'clairic' ? json(500, {}) : json(200, clefReply(r.body))), async ({ cfg }) => {
    const out = await sel(cfg);
    assert.ok(out.includes('FAILMARK'));
    assert.ok(!out.includes('SPANMARK'));
  });
});

test('selectForTask: low-confidence / high-p_null / invalid Clairic answers are ignored individually', async () => {
  const cases = [
    { key: { confidence: 0.1 } },
    { key: { p_null: 0.9 } },
    { key: { valid: false } },
    { key: { value: 'text that is not in the output', span: [0, 5] } },
  ];
  for (const clairic of cases) {
    await withStub(defaultHandler({ clairic }), async ({ cfg }) => {
      const out = await sel(cfg);
      assert.equal(typeof out, 'string', JSON.stringify(clairic));
      assert.ok(!out.includes('SPANMARK'), JSON.stringify(clairic));
      assert.ok(out.includes('OUTCOMEMARK'), 'other answer unaffected');
      assert.ok(out.includes('FAILMARK'));
    });
  }
  // Clairic unusable and Clef down -> nothing usable -> null
  const h = (r, json) => (r.model === 'clef' ? json(500, {}) : json(200, clairicReply(r.body, { key: { confidence: 0.01 }, outcome: { p_null: 0.99 } })));
  await withStub(h, async ({ cfg }) => assert.equal(await sel(cfg), null));
});

test('selectForTask: wrong span but value found in state is relocated; wrong value dropped', async () => {
  await withStub(defaultHandler({ clairic: { key: { span: [0, 10] } } }), async ({ cfg }) => {
    const out = await sel(cfg);
    assert.ok(out.includes('SPANMARK'), 'relocated by indexOf');
  });
  await withStub(defaultHandler({ clairic: { key: { span: null } } }), async ({ cfg }) => {
    const out = await sel(cfg);
    assert.ok(out.includes('SPANMARK'), 'null span relocated by indexOf');
  });
});

test('selectForTask: verbatim gate high -> null', async () => {
  await withStub(defaultHandler({ clef: { verbatim: 0.8 } }), async ({ cfg }) => {
    assert.equal(await sel(cfg), null);
  });
});

test('selectForTask: result must be at least 64 chars shorter than ruleOut', async () => {
  await withStub(defaultHandler(), async ({ cfg }) => {
    const full = await sel(cfg);
    assert.equal(await sel(cfg, { ruleOut: 'r'.repeat(full.length + 63) }), null);
    assert.equal(typeof await sel(cfg, { ruleOut: 'r'.repeat(full.length + 64) }), 'string');
    assert.equal(await sel(cfg, { ruleOut: 'short' }), null);
  });
});

test('selectForTask: garbage Clef answer (missing blocks) counts as Clef failure', async () => {
  const h = (r, json) => (r.model === 'clef' ? json(200, envelope({ answers: { verbatim: { type: 'noul', noul: 0.1 } } })) : json(500, {}));
  await withStub(h, async ({ cfg }) => assert.equal(await sel(cfg), null));
});

test('selectForTask: huge output skips Clairic and truncates blocks for Clef', async () => {
  const big = Array.from({ length: 4000 }, (_, i) => `row ${i} ` + 'x'.repeat(60) + (i === 2000 ? ' FAILMARK' : '')).join('\n');
  assert.ok(big.length > 120000);
  await withStub(defaultHandler(), async ({ cfg, reqs }) => {
    const out = await sel(cfg, { filtered: big });
    assert.equal(reqs.filter(r => r.model === 'clairic').length, 0);
    const clef = reqs.find(r => r.model === 'clef');
    assert.ok(Object.keys(clef.body.questions).length <= 61);
    assert.match(clef.body.state, /truncated/i);
    assert.ok(clef.body.state.length < 60 * 2600 + 5000);
    assert.ok(out === null || out.length <= RULE_OUT.length - 64);
  });
});

test('selectForTask: Clef state is capped to the per-model budget; blocks are truncated and said so', async () => {
  // 50 blocks of ~4000 chars: full view is ~200k+, above the 100k clef budget but below the Clairic skip limit
  const mid = [];
  for (let b = 0; b < 50; b++) {
    for (let i = 0; i < 40; i++) mid.push(`blk${b} line ${i} ` + 'y'.repeat(90));
    mid.push('');
  }
  const text = mid.join('\n');
  assert.ok(text.length > 100000 && text.length < 120000 + 100000);
  for (const [model, budget] of [['clef', 100000], ['clef-flash', 40000]]) {
    await withStub((r, json) => json(200, r.model.startsWith('clef') ? clefReply(r.body) : clairicReply(r.body)), async ({ cfg, reqs }) => {
      await sel(cfg, { filtered: text });
      const clef = reqs.find(r => r.model === model);
      assert.ok(clef, 'called ' + model);
      assert.ok(clef.body.state.length <= budget, `${model} state ${clef.body.state.length} <= ${budget}`);
      assert.match(clef.body.state, /truncated/i);
    }, { CHISLE_CLEF_MODEL: model });
  }
});

test('selectForTask: Clairic is skipped above 120k chars', async () => {
  const big = Array.from({ length: 1300 }, (_, i) => `row ${i} ` + 'x'.repeat(100) + (i === 600 ? ' FAILMARK' : '')).join('\n');
  assert.ok(big.length > 120000 && big.length < 150000);
  await withStub(defaultHandler(), async ({ cfg, reqs }) => {
    await sel(cfg, { filtered: big });
    assert.equal(reqs.filter(r => r.model === 'clairic').length, 0);
  });
});

test('selectForTask: Clairic http_413 rejection still yields Clef blocks + must-keep', async () => {
  await withStub((r, json) => (r.model === 'clairic' ? json(413, { success: false, errors: [{ message: 'too large' }] }) : json(200, clefReply(r.body))), async ({ cfg }) => {
    const out = await sel(cfg);
    assert.ok(out, 'output produced');
    assert.ok(out.includes('FAILMARK'));
    assert.ok(out.includes('ERRMARK'));
    assert.ok(!out.includes('SPANMARK'));
  });
});

// ── ask ──────────────────────────────────────────────────────────────────────

function writeFile(name, text) { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p; }

test('ask happy path returns numbered whole lines', async () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line number ${i + 1} padding`);
  lines[39] = 'the retry limit is set to 7 here';
  lines[69] = 'see also backoff config in retries.js';
  const file = writeFile('ask1.txt', lines.join('\n'));
  const h = (r, json) => json(200, envelope({ answers: {
    answer: textAns(r.body.state, 'retry limit is set to 7'),
    answer_2: textAns(r.body.state, 'backoff config'),
  }, usage: { input_tokens: 300 } }));
  await withStub(h, async ({ cfg, reqs }) => {
    const out = await M.ask({ file, question: 'what is the retry limit?', cfg, context: CTX });
    assert.equal(out.ok, true);
    assert.ok(out.text.includes('40| the retry limit is set to 7 here'));
    assert.ok(out.text.includes('70| see also backoff config in retries.js'));
    assert.ok(out.text.indexOf('40|') < out.text.indexOf('70|'));
    assert.equal(reqs.length, 1);
    assert.equal(reqs[0].model, 'clairic');
    assert.ok(reqs[0].body.fields.answer.instructions.includes('retry limit'));
  });
});

test('ask: failure gives ok:false with a grep hint', async () => {
  const file = writeFile('ask2.txt', 'a\nb\nc');
  await withStub((r, json) => json(500, {}), async ({ cfg }) => {
    const out = await M.ask({ file, question: 'what is the retry limit?', cfg, context: CTX });
    assert.equal(out.ok, false);
    assert.match(out.reason, /http_500/);
    assert.match(out.reason, /grep/);
  });
  const dis = await M.ask({ file, question: 'q', cfg: M.config({}), context: CTX });
  assert.equal(dis.ok, false);
  const missing = await M.ask({ file: path.join(tmp, 'nope.txt'), question: 'q', cfg: M.config({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' }), context: CTX });
  assert.equal(missing.ok, false);
});

test('ask: low-confidence answers are not returned', async () => {
  const file = writeFile('ask3.txt', 'alpha\nbeta needle\ngamma');
  const h = (r, json) => json(200, envelope({ answers: { answer: textAns(r.body.state, 'needle', { confidence: 0.01 }), answer_2: textAns(r.body.state, 'needle', { p_null: 0.99 }) }, usage: { input_tokens: 5 } }));
  await withStub(h, async ({ cfg }) => {
    const out = await M.ask({ file, question: 'where is the needle', cfg, context: CTX });
    assert.equal(out.ok, false);
    assert.match(out.reason, /grep/);
  });
});

test('ask: files over 150k chars are narrowed by Clef first, line numbers stay original', async () => {
  const lines = Array.from({ length: 1500 }, (_, i) => `row ${i + 1} ` + 'y'.repeat(150));
  lines[1200] = 'row 1201 NEEDLE value is forty-two';
  const file = writeFile('ask4.txt', lines.join('\n'));
  assert.ok(fs.statSync(file).size > 150000);
  const h = (r, json) => {
    if (r.model === 'clef') return json(200, clefReply(r.body, { relevant: t => t.includes('NEEDLE') }));
    return json(200, envelope({ answers: {
      answer: textAns(r.body.state, 'NEEDLE value is forty-two'),
      answer_2: { type: 'text', value: null, span: null, confidence: 0, p_null: 1, valid: true, complete: true },
    }, usage: { input_tokens: 9 } }));
  };
  await withStub(h, async ({ cfg, reqs }) => {
    const out = await M.ask({ file, question: 'what is the value?', cfg, context: CTX });
    assert.equal(out.ok, true);
    assert.ok(out.text.includes('1201| row 1201 NEEDLE value is forty-two'));
    const clairic = reqs.find(r => r.model === 'clairic');
    assert.ok(clairic.body.state.length < 150000);
    assert.ok(Object.keys(reqs.find(r => r.model === 'clef').body.questions).length <= 60);
  });
});

// ── rankTools ────────────────────────────────────────────────────────────────

const TOOLS = [
  { name: 'read_file', description: 'Read a file from disk' },
  { name: 'send_email', description: 'Send an email' },
  { name: 'run_tests', description: 'Run the unit tests' },
];

test('rankTools keeps tools at or above the keep threshold', async () => {
  const h = (r, json) => {
    const answers = {};
    Object.entries(r.body.questions).forEach(([k, q]) => {
      answers[k] = { type: 'noul', noul: /send an email/i.test(q.instructions) ? 0.05 : 0.8 };
    });
    json(200, envelope({ answers, usage: { input_tokens: 100 } }));
  };
  await withStub(h, async ({ cfg, reqs }) => {
    const set = await M.rankTools({ tools: TOOLS, context: CTX, cfg });
    assert.ok(set instanceof Set);
    assert.deepEqual([...set].sort(), ['read_file', 'run_tests']);
    assert.equal(reqs.length, 1);
    assert.equal(reqs[0].model, 'clef');
    assert.equal(Object.keys(reqs[0].body.questions).length, 3);
    assert.ok(reqs[0].body.state.includes('fix the date parser'));
  });
});

test('rankTools returns null on failure, empty context, or too many tools', async () => {
  await withStub((r, json) => json(500, {}), async ({ cfg }) => {
    assert.equal(await M.rankTools({ tools: TOOLS, context: CTX, cfg }), null);
  });
  await withStub((r, json) => json(200, envelope({ answers: {}, usage: {} })), async ({ cfg, reqs }) => {
    assert.equal(await M.rankTools({ tools: TOOLS, context: CTX, cfg }), null, 'missing answers');
    const before = reqs.length;
    assert.equal(await M.rankTools({ tools: TOOLS, context: { task: '', lastPrompt: '', reasoning: '' }, cfg }), null);
    const many = Array.from({ length: 64 }, (_, i) => ({ name: 't' + i, description: 'd' }));
    assert.equal(await M.rankTools({ tools: many, context: CTX, cfg }), null);
    assert.equal(reqs.length, before, 'no call made');
  });
});


// ── search-result passthrough / must-keep overflow ───────────────────────────

function searchOutput() {
  const lines = ['Cargo.toml', 'src/a.rs', 'src/b.rs', 'src/c.rs', 'src/d.rs'];
  for (const f of ['a', 'b', 'c', 'd']) for (let i = 1; i <= 60; i++) lines.push(`src/${f}.rs:${i * 3}:    fn handler_${f}_${i}() { value_${i} }`);
  return lines.join('\n');
}
const irrelevantAll = { clef: { relevant: () => false } };

test('selectForTask: grep/ls-files exploration output is never trimmed', async () => {
  await withStub(defaultHandler(irrelevantAll), async ({ cfg, reqs }) => {
    const filtered = searchOutput();
    assert.ok(filtered.length > 1000);
    const cmd = 'git ls-files src; grep -n "handler" src/a.rs src/b.rs src/c.rs src/d.rs | head -120';
    assert.equal(await sel(cfg, { filtered, command: cmd }), null);
    assert.equal(reqs.length, 0);
  });
});

test('selectForTask: grep-shaped output passes through even for an unrecognised command (MCP proxy)', async () => {
  await withStub(defaultHandler(irrelevantAll), async ({ cfg }) => {
    assert.equal(await sel(cfg, { filtered: searchOutput(), toolName: 'mcp__x__search', command: 'mcp__x__search {"q":"handler"}' }), null);
  });
});

test('selectForTask: search programs are recognised in any top-level segment', () => {
  for (const c of ['grep -rn foo .', 'FOO=1 sudo rg x', 'cd a && find . -name x', 'cat f | git grep y', 'time ls -la', 'git ls-files; echo hi', 'fd x || tree']) {
    assert.equal(M.isSearchCommand(c), true, c);
  }
  for (const c of ['npm test', 'git status', 'cargo build', 'echo grep', '']) assert.equal(M.isSearchCommand(c), false, c);
});

test('selectForTask: a real stack trace is still kept', async () => {
  await withStub(defaultHandler({ clef: { relevant: () => false } }), async ({ cfg }) => {
    const filtered = FILTERED.replace('    at parse (src/date.js:42:7)', '    at parse (src/date.js:42:7)\n    at run (src/run.js:9:1)');
    const out = await sel(cfg, { filtered });
    assert.equal(typeof out, 'string');
    assert.ok(out.includes('at parse (src/date.js:42:7)') && out.includes('at run (src/run.js:9:1)'));
  });
});

test('selectForTask: rust --> and panicked at lines are kept', async () => {
  await withStub(defaultHandler(irrelevantAll), async ({ cfg }) => {
    const lines = Array.from({ length: 300 }, (_, i) => `compiling crate number ${i} ok ok ok ok ok ok ok ok`);
    lines[100] = '  --> src/lib.rs:12:5';
    lines[200] = "thread 'main' panicked at src/main.rs:7:9:";
    const out = await sel(cfg, { filtered: lines.join('\n'), command: 'cargo test' });
    assert.equal(typeof out, 'string');
    assert.ok(out.includes('--> src/lib.rs:12:5') && out.includes('panicked at src/main.rs:7:9'));
  });
});

test('selectForTask: generic path:line prose is not must-keep', async () => {
  await withStub(defaultHandler(irrelevantAll), async ({ cfg }) => {
    const lines = Array.from({ length: 300 }, (_, i) => `routine progress line number ${i} ok ok ok ok ok ok`);
    lines[100] = 'see foo.rs:12 for details';
    const out = await sel(cfg, { filtered: lines.join('\n'), command: 'make' });
    assert.equal(typeof out, 'string');
    assert.ok(!out.includes('foo.rs:12'));
  });
});

test('selectForTask: must-keep overflow -> null', async () => {
  await withStub(defaultHandler(), async ({ cfg }) => {
    const lines = Array.from({ length: 200 }, (_, i) => `error number ${i} something went wrong here`);
    assert.equal(await sel(cfg, { filtered: lines.join('\n'), command: 'make' }), null);
  });
});

test('selectForTask: non-search noisy log is still selected', async () => {
  await withStub(defaultHandler(), async ({ cfg }) => {
    assert.equal(typeof (await sel(cfg, { command: 'npm test' })), 'string');
  });
});
