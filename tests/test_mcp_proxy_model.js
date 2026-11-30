#!/usr/bin/env node
// MCP proxy + optional model layer, end to end: real proxy process, fake stdio
// MCP server, and a local http stub standing in for Cloudflare (nothing here
// touches the network). Run: node --test tests/test_mcp_proxy_model.js

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const M = require('../hooks/chisle-model');

const ROOT = path.join(__dirname, '..');
const PROXY = path.join(ROOT, 'hooks', 'chisle-mcp-proxy.js');
const SERVER = path.join(__dirname, 'fixtures', 'fake-mcp-server.js');
const TOKEN = 'cf-secret-token-PROXY987';

const rpc = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
const call = (id, name, args) => rpc(id, 'tools/call', { name, arguments: args || {} });
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

let root;
before(() => { root = tmp('chisle-proxy-model-'); });
after(() => fs.rmSync(root, { recursive: true, force: true }));

// ── stub Cloudflare ──────────────────────────────────────────────────────────

const KEEP_TOOLS = ['tool3', 'tool7'];
const envelope = (result) => ({ result, success: true, errors: [], messages: [] });

function textAns(state, needle) {
  const s = state.indexOf(needle);
  if (!needle || s < 0) return { type: 'text', value: '', confidence: 0, p_null: 1, valid: false };
  return { type: 'text', value: needle, span: [s, s + needle.length], confidence: 0.9, p_null: 0.01, valid: true, complete: true };
}

function stubReply(r) {
  const body = r.body;
  if (r.model === 'clef') {
    const blocks = {};
    const re = /\[(b\d+)\]\n([\s\S]*?)(?=\n\[b\d+\]\n|$)/g;
    let m;
    while ((m = re.exec(body.state || ''))) blocks[m[1]] = m[2];
    const answers = {};
    for (const [k, q] of Object.entries(body.questions)) {
      if (k === 'verbatim') answers[k] = { type: 'noul', noul: 0.05 };
      else if (k[0] === 'b') answers[k] = { type: 'noul', noul: /exploded/.test(blocks[k] || '') ? 0.95 : 0.03 };
      else answers[k] = { type: 'noul', noul: KEEP_TOOLS.some(n => q.instructions.includes('"' + n + '"')) ? 0.9 : 0.01 };
    }
    return envelope({ answers, usage: { input_tokens: 500 } });
  }
  const line = (body.state.match(/^.*exploded.*$/m) || [''])[0];
  const answers = {};
  for (const k of Object.keys(body.fields)) answers[k] = k === 'answer_2' ? textAns('', '') : textAns(body.state, line);
  return envelope({ answers, usage: { input_tokens: 800 } });
}

async function withStub(opts, fn) {
  const reqs = [];
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => { b += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(b); } catch (e) {}
      const r = { url: req.url, body, model: req.url.split('/').pop(), auth: req.headers.authorization };
      reqs.push(r);
      const send = () => {
        if (opts.fail) { res.writeHead(500); res.end('{}'); return; }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(stubReply(r)));
      };
      if (opts.slow && b.includes(opts.slow)) setTimeout(send, opts.slowMs || 700); else send();
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    return await fn({
      reqs,
      env: {
        CLOUDFLARE_ACCOUNT_ID: 'acct1', CLOUDFLARE_API_TOKEN: TOKEN,
        CHISLE_CF_API_BASE: 'http://127.0.0.1:' + server.address().port,
        CHISLE_MODEL_MIN_CHARS: '1000', CHISLE_MODEL_TIMEOUT_MS: '3000',
        CHISLE_MODEL_LOG: path.join(root, 'calls.jsonl'),
      },
    });
  } finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
}

// ── proxy session ────────────────────────────────────────────────────────────

function session(env, serverEnv = {}) {
  const state = tmp('chisle-state-');
  const xdg = tmp('chisle-xdg-');
  const child = spawn(process.execPath, [PROXY, '--', process.execPath, SERVER], {
    env: {
      ...process.env, CHISLE_DEFAULT_MODE: 'on', CHISLE_COMPRESS: '', CHISLE_STATE_DIR: state, XDG_CONFIG_HOME: xdg,
      CLOUDFLARE_ACCOUNT_ID: '', CLOUDFLARE_API_TOKEN: '', CHISLE_MODEL_LAYER: '', ...serverEnv, ...env,
    },
  });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', c => { out += c; });
  const closed = new Promise(r => child.on('close', code => r(code)));
  const lines = () => out.split('\n').filter(Boolean);
  const s = {
    state, xdg,
    msgs: () => lines().map(l => JSON.parse(l)),
    send: (l) => child.stdin.write(l + '\n'),
    async waitFor(n, ms = 8000) {
      const t0 = Date.now();
      while (lines().length < n) {
        if (Date.now() - t0 > ms) throw new Error(`timeout: ${lines().length}/${n} lines: ${out.slice(0, 500)}`);
        await new Promise(r => setTimeout(r, 15));
      }
    },
    async end() { child.stdin.end(); const code = await closed; return { code, raw: lines().map(l => l.split(state).join('<STATE>')) }; },
    async run(input) { for (const l of input) s.send(l); return s.end(); },
    cleanup() { fs.rmSync(state, { recursive: true, force: true }); fs.rmSync(xdg, { recursive: true, force: true }); },
  };
  return s;
}

const byId = (msgs, id) => msgs.find(m => m.id === id);
const textOf = (m) => m.result.content[0].text;
const names = (m) => m.result.tools.map(t => t.name);
const LIST_CHANGED = 'notifications/tools/list_changed';

const BASE = [rpc(1, 'initialize', {}), rpc(2, 'tools/list'), call('a', 'run_logs'), call(4, 'read_file'), call(5, 'run_logs_fail')];

function direct(lines, serverEnv = {}) {
  const r = spawnSync(process.execPath, [SERVER], { input: lines.join('\n') + '\n', encoding: 'utf8', env: { ...process.env, ...serverEnv } });
  return r.stdout.split('\n').filter(Boolean);
}

function withContext(s) { M.recordContext(s.state, { sessionId: 'S', prompt: 'fix the failing parser test' }); }

// ── disabled ─────────────────────────────────────────────────────────────────

test('layer disabled (no credentials, or CHISLE_MODEL_LAYER=off): stream identical to the rule-only proxy', async () => {
  const ref = session({ CHISLE_MODEL_LAYER: 'off' });
  const refOut = await ref.run(BASE);
  ref.cleanup();
  const nocred = session({});
  const out = await nocred.run(BASE);
  nocred.cleanup();
  assert.deepEqual(out.raw, refOut.raw);
  const orig = direct(BASE);
  assert.equal(out.raw[0], orig[0], 'initialize untouched');
  assert.equal(out.raw[1], orig[1], 'tools/list untouched');
  assert.ok(!out.raw.join('').includes('chisle_ask'));
  const off = session({ CHISLE_MODEL_LAYER: 'off', CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' });
  assert.deepEqual((await off.run(BASE)).raw, refOut.raw);
  off.cleanup();
});

// ── tools/call selection ─────────────────────────────────────────────────────

test('enabled: a large tool result is replaced by the model-selected output', async () => {
  await withStub({}, async ({ reqs, env }) => {
    const ref = session({ CHISLE_MODEL_LAYER: 'off' });
    const refOut = await ref.run([call('a', 'run_logs')]);
    ref.cleanup();
    const s = session(env);
    const { raw } = await s.run([call('a', 'run_logs')]);
    const t = textOf(JSON.parse(raw[0]));
    const ruleText = textOf(JSON.parse(refOut.raw[0]));
    assert.match(t, /model layer kept/);
    assert.match(t, /ERROR: run_logs exploded/);
    assert.ok(t.length < ruleText.length, `${t.length} vs ${ruleText.length}`);
    assert.match(t, /chisle_ask/, 'trailer tells the model how to ask for more');
    assert.ok(reqs.length >= 1 && reqs.every(r => r.auth === 'Bearer ' + TOKEN));
    assert.ok(!raw.join('').includes(TOKEN));
    const spilled = fs.readdirSync(path.join(s.state, 'chisle-spill'));
    assert.ok(spilled.some(f => f.startsWith('mcp-run_logs-')));
    s.cleanup();
  });
});

test('enabled but the model fails: rule output, same as without the layer', async () => {
  await withStub({ fail: true }, async ({ env }) => {
    const ref = session({ CHISLE_MODEL_LAYER: 'off' });
    const refOut = await ref.run([call('a', 'run_logs')]);
    ref.cleanup();
    const s = session(env);
    const out = await s.run([call('a', 'run_logs')]);
    s.cleanup();
    assert.equal(out.raw[0], refOut.raw[0]);
  });
});

test('enabled: read-shaped tools are never sent to the model', async () => {
  await withStub({}, async ({ reqs, env }) => {
    const s = session(env);
    const { raw } = await s.run([call(4, 'read_file')]);
    s.cleanup();
    assert.equal(raw[0], direct([call(4, 'read_file')])[0]);
    assert.equal(reqs.length, 0);
  });
});

test('ordering: a slow compression holds later server lines; nothing overtakes it', async () => {
  await withStub({ slow: 'slow_logs' }, async ({ env }) => {
    const s = session(env, { FAKE_MCP_NOTIFY: '1' });
    const { raw } = await s.run([call('a', 'slow_logs'), rpc(2, 'tools/list'), call(3, 'run_logs')]);
    s.cleanup();
    const seq = raw.map(l => { const m = JSON.parse(l); return m.method ? 'n:' + m.params.after : String(m.id); });
    assert.deepEqual(seq, ['a', 'n:a', '2', '3', 'n:3']);
    assert.match(textOf(JSON.parse(raw[0])), /model layer kept/);
  });
});

// ── injected tools ───────────────────────────────────────────────────────────

test('tools/list gains chisle_ask; initialize advertises listChanged; nothing else changes', async () => {
  await withStub({}, async ({ env }) => {
    const s = session(env);
    const { raw } = await s.run([rpc(1, 'initialize', {}), rpc(2, 'tools/list')]);
    s.cleanup();
    const init = JSON.parse(raw[0]);
    assert.equal(init.result.capabilities.tools.listChanged, true);
    const list = JSON.parse(raw[1]);
    assert.deepEqual(names(list), ['run_logs', 'read_file', 'chisle_ask']);
    const ask = list.result.tools[2];
    assert.deepEqual(Object.keys(ask.inputSchema.properties).sort(), ['file', 'question']);
    assert.deepEqual(ask.inputSchema.required.slice().sort(), ['file', 'question']);
    assert.equal(list.result.filler, JSON.parse(direct([rpc(2, 'tools/list')])[0]).result.filler);
  });
});

test('chisle_ask is answered locally from a spill file; never forwarded', async () => {
  await withStub({}, async ({ env }) => {
    const s = session(env);
    const spillDir = path.join(s.state, 'chisle-spill');
    fs.mkdirSync(spillDir, { recursive: true });
    const file = path.join(spillDir, 'x.txt');
    fs.writeFileSync(file, Array.from({ length: 200 }, (_, i) => i === 120 ? 'ERROR: deep exploded detail' : 'filler ' + i).join('\n'));
    const { raw } = await s.run([call(7, 'chisle_ask', { file, question: 'what exploded?' })]);
    const m = JSON.parse(raw[0]);
    assert.equal(m.id, 7);
    assert.ok(!m.result.isError, raw[0]);
    assert.match(textOf(m), /deep exploded detail/);
    assert.ok(!raw.join('').includes('chisle_ask exploded'), 'not forwarded to the server');
    s.cleanup();
  });
});

test('chisle_ask errors: isError with grep hint on model failure, refusal outside the spill dir', async () => {
  await withStub({ fail: true }, async ({ env }) => {
    const s = session(env);
    const spillDir = path.join(s.state, 'chisle-spill');
    fs.mkdirSync(spillDir, { recursive: true });
    const file = path.join(spillDir, 'y.txt');
    fs.writeFileSync(file, 'a\nb\n');
    const outside = path.join(s.state, 'secret.txt');
    fs.writeFileSync(outside, 'top secret');
    const { raw } = await s.run([
      call(1, 'chisle_ask', { file, question: 'something here' }),
      call(2, 'chisle_ask', { file: outside, question: 'q' }),
      call(3, 'chisle_ask', {}),
    ]);
    const msgs = raw.map(l => JSON.parse(l));
    const [a, b, c] = [1, 2, 3].map(i => byId(msgs, i)); // local answers complete in any order
    assert.equal(a.result.isError, true);
    assert.match(textOf(a), /grep -n/);
    assert.equal(b.result.isError, true);
    assert.ok(!raw.join('').includes('top secret'));
    assert.equal(c.result.isError, true);
    s.cleanup();
  });
});

// ── pruning ──────────────────────────────────────────────────────────────────

test('pruning: only ranked tools plus the injected ones; chisle_all_tools restores and notifies', async () => {
  await withStub({}, async ({ env }) => {
    const s = session(env, { FAKE_MCP_TOOLS: '20' });
    withContext(s);
    s.send(rpc(1, 'tools/list'));
    await s.waitFor(1);
    assert.deepEqual(names(s.msgs()[0]), ['tool3', 'tool7', 'chisle_ask', 'chisle_all_tools']);
    assert.deepEqual(s.msgs()[0].result.tools[3].inputSchema.properties, {});
    s.send(call(2, 'chisle_all_tools'));
    await s.waitFor(3);
    const [, resp, note] = s.msgs();
    assert.equal(resp.id, 2);
    assert.ok(!resp.result.isError);
    assert.match(textOf(resp), /full tool list/i);
    assert.equal(note.method, LIST_CHANGED);
    s.send(rpc(3, 'tools/list'));
    await s.waitFor(4);
    const full = names(s.msgs()[3]);
    assert.equal(full.length, 21);
    assert.ok(!full.includes('chisle_all_tools') && full.includes('chisle_ask'));
    await s.end();
    s.cleanup();
  });
});

test('pruning: calling a hidden tool by name forwards it, restores the list and notifies', async () => {
  await withStub({}, async ({ env }) => {
    const s = session(env, { FAKE_MCP_TOOLS: '20' });
    withContext(s);
    s.send(rpc(1, 'tools/list'));
    await s.waitFor(1);
    s.send(call(2, 'tool15'));
    await s.waitFor(3);
    const msgs = s.msgs();
    assert.ok(byId(msgs, 2) && /tool15 exploded/.test(JSON.stringify(byId(msgs, 2))), 'forwarded to the server');
    assert.ok(msgs.some(m => m.method === LIST_CHANGED));
    s.send(rpc(3, 'tools/list'));
    await s.waitFor(4);
    assert.equal(names(byId(s.msgs(), 3)).length, 21);
    await s.end();
    s.cleanup();
  });
});

test('pruning: a visible tool call does not restore the list', async () => {
  await withStub({}, async ({ env }) => {
    const s = session(env, { FAKE_MCP_TOOLS: '20' });
    withContext(s);
    s.send(rpc(1, 'tools/list'));
    await s.waitFor(1);
    s.send(call(2, 'tool3'));
    s.send(rpc(3, 'tools/list'));
    await s.waitFor(3);
    assert.ok(!s.msgs().some(m => m.method === LIST_CHANGED));
    assert.equal(names(byId(s.msgs(), 3)).length, 4);
    await s.end();
    s.cleanup();
  });
});

test('pruning skipped: no task context, few tools, model failure, or paginated list', async () => {
  await withStub({}, async ({ reqs, env }) => {
    let s = session(env, { FAKE_MCP_TOOLS: '20' });
    let out = await s.run([rpc(1, 'tools/list')]);
    assert.equal(JSON.parse(out.raw[0]).result.tools.length, 21, 'all 20 + chisle_ask');
    s.cleanup();
    assert.equal(reqs.length, 0, 'no model call without context');

    s = session(env, { FAKE_MCP_TOOLS: '5' });
    withContext(s);
    out = await s.run([rpc(1, 'tools/list')]);
    assert.equal(JSON.parse(out.raw[0]).result.tools.length, 6);
    s.cleanup();
    assert.equal(reqs.length, 0);

    s = session({ ...env, CHISLE_TOOLS_PRUNE_MIN: '3' }, { FAKE_MCP_TOOLS: '5' });
    withContext(s);
    out = await s.run([rpc(1, 'tools/list')]);
    assert.deepEqual(names(JSON.parse(out.raw[0])), ['tool3', 'chisle_ask', 'chisle_all_tools']);
    s.cleanup();
  });
  await withStub({ fail: true }, async ({ env }) => {
    const s = session(env, { FAKE_MCP_TOOLS: '20' });
    withContext(s);
    const out = await s.run([rpc(1, 'tools/list')]);
    assert.equal(JSON.parse(out.raw[0]).result.tools.length, 21);
    s.cleanup();
  });
  await withStub({}, async ({ reqs, env }) => {
    const pg = { FAKE_MCP_TOOLS: '20', FAKE_MCP_PAGES: '1' };
    const s = session(env, pg);
    withContext(s);
    const { raw } = await s.run([rpc(1, 'tools/list'), rpc(2, 'tools/list', { cursor: 'p2' })]);
    s.cleanup();
    assert.equal(raw[0], direct([rpc(1, 'tools/list')], pg)[0], 'page with nextCursor untouched');
    const last = JSON.parse(raw[1]);
    assert.equal(last.result.tools.length, 11, 'last page only gains chisle_ask');
    assert.deepEqual(names(last).slice(-2), ['tool19', 'chisle_ask']);
    assert.equal(reqs.length, 0);
  });
});

test('pruning: a newer stored context makes the next tools/call send list_changed once', async () => {
  await withStub({}, async ({ env }) => {
    const s = session(env, { FAKE_MCP_TOOLS: '20' });
    withContext(s);
    s.send(rpc(1, 'tools/list'));
    await s.waitFor(1);
    s.send(call(2, 'tool3'));
    await s.waitFor(2);
    assert.ok(!s.msgs().some(m => m.method), 'same context: no notification');
    await new Promise(r => setTimeout(r, 20));
    M.recordContext(s.state, { sessionId: 'S', prompt: 'now update the docs' });
    s.send(call(3, 'tool3'));
    s.send(call(4, 'tool3'));
    await s.waitFor(5);
    const { raw } = await s.end();
    const notes = raw.map(l => JSON.parse(l)).filter(m => m.method === LIST_CHANGED);
    assert.equal(notes.length, 1);
    s.cleanup();
  });
});
