#!/usr/bin/env node
// chisle — stdio MCP proxy: tool-output compression for any MCP host.
//
// Most agents cannot rewrite a tool result from a hook (Windsurf, Cline,
// Kiro, Gemini, Qwen; Cursor only for MCP), but every one of them launches
// stdio MCP servers from a command line it does not inspect. Wrapping that
// command puts Chisle between host and server:
//
//   node chisle-mcp-proxy.js -- <original command> [args...]
//
// Bytes pass through untouched in both directions, except the JSON-RPC
// response to a `tools/call` request: its `content[]` text blocks go through
// the same scrub + elide core as every other harness (head/tail kept, error
// lines salvaged, full original spilled to disk). Everything else — init,
// tools/list, notifications, resources, malformed lines — is forwarded
// byte-identical. `npx chisle mcp wrap` rewrites host configs to use it.
//
// Deliberately absent:
//   - dedup markers: one server process can outlive a chat and serve the
//     next one, whose context never saw the earlier copy.
//   - read/edit-shaped tools (read_file, get_file_contents, edit_file, ...):
//     their output feeds exact-match edits. Skipped by name.
//   - structuredContent: left as-is; hosts that forward it get it unchanged.
//
// Optional model layer (hooks/chisle-model.js, only with Cloudflare credentials
// and CHISLE_MODEL_LAYER != off; otherwise none of this runs and the stream is
// byte-identical to the above): large tool results are selected for the task by
// Clairic/Clef instead of head/tail; tools/list gains `chisle_ask` (re-query a
// spill file) and, when the server lists more than CHISLE_TOOLS_PRUNE_MIN (12)
// tools, is pruned by Clef to the ones the task needs plus `chisle_all_tools`.
// Ordering: with the layer on, every server→host line goes through one FIFO
// promise chain, so a slow model call holds later lines and nothing (notably
// notifications) overtakes an earlier response. The two injected tools are
// answered locally as soon as they finish, never forwarded; their responses
// may pass other responses (JSON-RPC matches by id, not position).
//
// Never breaks the server: any compressor error forwards the original line.
// Tunables: CHISLE_COMPRESS=0, CHISLE_DEFAULT_MODE=off, CHISLE_COMPRESS_MAX_CHARS
// (+ HEAD/TAIL_LINES), CHISLE_COMPRESS_SPILL=0, CHISLE_STATE_DIR (spill + stats,
// default ~/.config/chisle).

'use strict';

const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');
const core = require('./chisle-compress-output');
const { getDefaultMode, getConfigDir } = require('./chisle-config');
let model = null;
try { model = require('./chisle-model'); } catch (e) {} // older install dir without it: layer stays off

const IS_WIN = process.platform === 'win32';

// Tool names whose output may feed a later exact-match edit, or is file
// content the model quotes back. Matched on the raw MCP tool name.
const UNSAFE_MCP_RE = /read|view|file|edit|write|patch|replace|insert/i;
const MAX_PENDING_LINE = 16 * 1024 * 1024; // drop observation of absurd lines

function mcpToolAllowed(name) {
  return typeof name === 'string' && !!name && !UNSAFE_MCP_RE.test(name);
}

function stateDir() {
  return process.env.CHISLE_STATE_DIR || getConfigDir();
}

// Compress one tools/call result in place. Returns chars saved (0 = untouched).
function compressResult(result, toolName) {
  if (!result || !Array.isArray(result.content)) return 0;
  const limits = core.limitsFor();
  let saved = 0;
  for (const block of result.content) {
    if (!block || block.type !== 'text' || typeof block.text !== 'string') continue;
    if (block.text.includes('[chisle:')) continue; // already compressed upstream
    const updated = core.transform(block.text, limits, 'mcp-' + toolName, stateDir());
    if (updated != null && updated.length < block.text.length) {
      saved += block.text.length - updated.length;
      block.text = updated;
    }
  }
  return saved;
}

// One server→host line. Returns the line to forward (original when untouched).
function rewriteLine(line, pending) {
  if (!pending.size || line.indexOf('"result"') === -1) return line;
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return line; }
  const msgs = Array.isArray(msg) ? msg : [msg];
  let saved = 0;
  for (const m of msgs) {
    if (!m || m.id == null || !('result' in m)) continue;
    const key = JSON.stringify(m.id);
    const tool = pending.get(key);
    if (tool === undefined) continue;
    pending.delete(key);
    if (!mcpToolAllowed(tool)) continue;
    saved += compressResult(m.result, tool);
  }
  if (!saved) return line;
  core.recordSavings(saved, stateDir());
  return JSON.stringify(msg);
}

// ── optional model layer ─────────────────────────────────────────────────────

const ASK_TOOL = {
  name: 'chisle_ask',
  description: 'Re-query a Chisle spill file (the full original of an elided tool output) for more detail. Give the file path from the [chisle: ...] note and a question.',
  inputSchema: { type: 'object', properties: { file: { type: 'string', description: 'Spill file path from the [chisle: ...] note' }, question: { type: 'string' } }, required: ['file', 'question'] },
};
const ALL_TOOLS_TOOL = {
  name: 'chisle_all_tools',
  description: 'Some tools were hidden as irrelevant to the current task. Call this to restore the full tool list.',
  inputSchema: { type: 'object', properties: {} },
};
const LIST_CHANGED = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
const SPILL_RE = /Full output: (.+?) \(grep it/;

function pruneMin() {
  const raw = process.env.CHISLE_TOOLS_PRUNE_MIN;
  const n = Number(raw);
  return raw !== undefined && raw !== '' && Number.isFinite(n) && n >= 0 ? n : 12;
}

function contextTs() {
  try { return JSON.parse(fs.readFileSync(path.join(stateDir(), 'chisle-model', 'context.json'), 'utf8')).ts || 0; } catch (e) { return 0; }
}

const toolText = (id, text, isError) => JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: !!isError } });

// Rule output first (same as without the layer), then the model's pick if it is shorter.
async function compressResultModel(result, toolName, args, cfg) {
  if (!result || !Array.isArray(result.content)) return 0;
  const limits = core.limitsFor();
  let saved = 0;
  for (const block of result.content) {
    if (!block || block.type !== 'text' || typeof block.text !== 'string') continue;
    const text = block.text;
    if (text.includes('[chisle:')) continue;
    const rule = core.transform(text, limits, 'mcp-' + toolName, stateDir());
    let out = rule != null && rule.length < text.length ? rule : text;
    if (text.length > cfg.minChars) {
      const spill = (out.match(SPILL_RE) || [])[1] || null;
      const picked = await model.selectForTask({
        filtered: core.scrub(text), ruleOut: out, toolName,
        command: (toolName + ' ' + JSON.stringify(args || {})).slice(0, 500),
        context: model.readContext({ stateDir: stateDir() }), spillPath: spill, cfg,
        askCmd: spill ? 'call the chisle_ask tool with file "' + spill + '" and your question' : null,
      });
      if (picked != null && picked.length < out.length) out = picked;
    }
    if (out !== text) { saved += text.length - out.length; block.text = out; }
  }
  return saved;
}

// State and handlers for one proxy process. send(line) queues a line for the
// host behind everything already queued; hold(promise) keeps exit waiting.
function createLayer(cfg, pending, send, hold) {
  const st = { prune: true, hidden: new Set(), servedTs: null };
  const meta = new Map(); // request id -> { method, name, args, cursor }

  const notify = () => send(LIST_CHANGED);
  const restore = () => { st.prune = false; st.hidden.clear(); st.servedTs = null; notify(); };

  async function answerAsk(id, args) {
    const file = args && args.file, question = args && args.question;
    if (typeof file !== 'string' || typeof question !== 'string' || !file || !question) return toolText(id, 'chisle_ask needs string "file" and "question".', true);
    const dir = path.join(stateDir(), 'chisle-spill');
    let real;
    try { real = fs.realpathSync(file); } catch (e) { return toolText(id, 'cannot read file', true); }
    let root = dir;
    try { root = fs.realpathSync(dir); } catch (e) {}
    if (!real.startsWith(root + path.sep)) return toolText(id, 'chisle_ask only reads Chisle spill files under ' + dir, true);
    const r = await model.ask({ file: real, question, cfg, context: model.readContext({ stateDir: stateDir() }) });
    return toolText(id, r.ok ? r.text : r.reason, !r.ok);
  }

  // Host→server line. Returns true when answered locally (do not forward).
  function onHost(line) {
    if (!/tools\/(call|list)|"initialize"|notifications\/cancelled/.test(line)) return false;
    let m;
    try { m = JSON.parse(line); } catch (e) { return false; }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
    const p = m.params || {};
    if (m.method === 'notifications/cancelled' && p.requestId != null) meta.delete(JSON.stringify(p.requestId));
    if (m.id == null) return false;
    const key = JSON.stringify(m.id);
    if (m.method === 'initialize' || m.method === 'tools/list') { meta.set(key, { method: m.method, cursor: p.cursor }); return false; }
    if (m.method !== 'tools/call') return false;
    const name = typeof p.name === 'string' ? p.name : '';
    if (name === 'chisle_ask') {
      hold(answerAsk(m.id, p.arguments).catch(() => toolText(m.id, 'chisle_ask failed', true)).then(send));
      return true;
    }
    if (name === 'chisle_all_tools') {
      send(toolText(m.id, 'Full tool list restored; re-list tools to see every tool.'));
      restore();
      return true;
    }
    if (st.servedTs !== null) { // list was pruned: ask the host to re-list once the task context moved on
      const ts = contextTs();
      if (ts > st.servedTs) { st.servedTs = ts; notify(); }
    }
    if (st.prune && st.hidden.has(name)) restore();
    meta.set(key, { method: m.method, name, args: p.arguments });
    return false;
  }

  async function listed(r, info) {
    if (!r || !Array.isArray(r.tools) || r.nextCursor != null) return false; // not the last page: untouched
    let tools = r.tools;
    let pruned = false;
    if (!info.cursor && st.prune && tools.length > pruneMin()) {
      const ctx = model.readContext({ stateDir: stateDir() });
      if (ctx.task || ctx.lastPrompt) {
        const ts = contextTs();
        const keep = await model.rankTools({ tools, context: ctx, cfg });
        if (keep && keep.size > 0 && keep.size < tools.length) {
          st.hidden = new Set(tools.filter(t => !keep.has(t.name)).map(t => t.name));
          st.servedTs = ts;
          tools = tools.filter(t => keep.has(t.name));
          pruned = true;
        }
      }
    }
    if (!pruned) { st.hidden.clear(); st.servedTs = null; }
    tools = tools.slice();
    if (!tools.some(t => t.name === ASK_TOOL.name)) tools.push(ASK_TOOL);
    if (pruned) tools.push(ALL_TOOLS_TOOL);
    r.tools = tools;
    return true;
  }

  // Server→host line. Returns the line to forward.
  async function onServer(line) {
    if (line.indexOf('"result"') === -1) return line;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { return line; }
    if (!msg || Array.isArray(msg) || msg.id == null || !('result' in msg)) return rewriteLine(line, pending);
    const key = JSON.stringify(msg.id);
    const info = meta.get(key);
    if (!info) return rewriteLine(line, pending);
    meta.delete(key);
    pending.delete(key);
    let changed = false;
    if (info.method === 'initialize') {
      const caps = msg.result && msg.result.capabilities;
      if (caps && caps.tools && typeof caps.tools === 'object') { caps.tools.listChanged = true; changed = true; }
    } else if (info.method === 'tools/list') {
      changed = await listed(msg.result, info);
    } else if (mcpToolAllowed(info.name)) {
      const saved = await compressResultModel(msg.result, info.name, info.args, cfg);
      if (saved) core.recordSavings(saved, stateDir());
      changed = saved > 0;
    }
    return changed ? JSON.stringify(msg) : line;
  }

  return { onHost, onServer };
}

// One host→server line: remember which request ids are tool calls.
function observeRequest(line, pending) {
  if (line.indexOf('tools/call') === -1 && line.indexOf('notifications/cancelled') === -1) return;
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return; }
  for (const m of Array.isArray(msg) ? msg : [msg]) {
    if (m && m.method === 'tools/call' && m.id != null) {
      pending.set(JSON.stringify(m.id), m.params && typeof m.params.name === 'string' ? m.params.name : '');
    }
    // A cancelled call never gets a result; forget it.
    if (m && m.method === 'notifications/cancelled' && m.params && m.params.requestId != null) {
      pending.delete(JSON.stringify(m.params.requestId));
    }
  }
}

// Splits a byte stream into lines, calling onLine(lineWithoutNewline, eol).
function lineSplitter(onLine) {
  let buf = '';
  return {
    push(chunk) {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) !== -1) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const cr = raw.endsWith('\r');
        onLine(cr ? raw.slice(0, -1) : raw, cr ? '\r\n' : '\n');
      }
    },
    rest() { const r = buf; buf = ''; return r; },
    get size() { return buf.length; },
  };
}

function quoteWin(a) {
  if (a === '' || /[\s"&|<>^()%!]/.test(a)) return '"' + String(a).replace(/\\(?=\\*"|$)/g, '\\\\').replace(/"/g, '\\"') + '"';
  return a;
}

function main(argv) {
  const sep = argv.indexOf('--');
  const cmd = sep === -1 ? argv : argv.slice(sep + 1);
  if (!cmd.length) {
    process.stderr.write('usage: chisle-mcp-proxy -- <command> [args...]\n');
    process.exit(2);
  }

  // Windows MCP commands are usually npx/uvx shims (.cmd), which Node refuses
  // to spawn without a shell; elsewhere spawn directly, no shell parsing.
  const child = IS_WIN
    ? cp.spawn(cmd.map(quoteWin).join(' '), [], { stdio: ['pipe', 'pipe', 'inherit'], shell: true, windowsHide: true })
    : cp.spawn(cmd[0], cmd.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] });

  const enabled = process.env.CHISLE_COMPRESS !== '0' && getDefaultMode() !== 'off';
  const pending = new Map();

  child.on('error', (e) => {
    process.stderr.write('chisle-mcp-proxy: cannot start ' + cmd[0] + ': ' + e.message + '\n');
    process.exit(127);
  });
  child.stdin.on('error', () => {}); // server gone; exit handler reports it
  process.stdout.on('error', () => { try { child.kill(); } catch (e) {} process.exit(0); }); // host gone

  const emit = (str) => {
    if (!process.stdout.write(str)) {
      child.stdout.pause();
      process.stdout.once('drain', () => child.stdout.resume());
    }
  };

  // Model layer on: host lines are parsed per line (injected tools answered
  // here), server lines go through one FIFO chain. Off: the raw paths below.
  let chain = Promise.resolve();
  const held = new Set();
  let layer = null;
  if (enabled && model) {
    let cfg = null;
    try { cfg = model.config(); } catch (e) {}
    if (cfg && cfg.enabled) {
      layer = createLayer(cfg, pending, (l) => { chain = chain.then(() => emit(l + '\n')); }, (p) => {
        held.add(p);
        p.then(() => held.delete(p), () => held.delete(p));
      });
    }
  }

  const decoder = new StringDecoder('utf8');
  if (layer) {
    const hostLines = lineSplitter((line, eol) => {
      try { observeRequest(line, pending); if (layer.onHost(line)) return; } catch (e) {}
      child.stdin.write(line + eol);
    });
    process.stdin.on('data', (chunk) => {
      hostLines.push(decoder.write(chunk));
      if (hostLines.size > MAX_PENDING_LINE) child.stdin.write(hostLines.rest());
    });
    process.stdin.on('end', () => {
      const r = hostLines.rest() + decoder.end();
      if (r) child.stdin.write(r);
      child.stdin.end();
    });
  } else {
    // Host → server: forward raw, observe tool calls on the side.
    const reqLines = lineSplitter(line => observeRequest(line, pending));
    process.stdin.on('data', (chunk) => {
      child.stdin.write(chunk);
      if (!enabled) return;
      reqLines.push(decoder.write(chunk));
      if (reqLines.size > MAX_PENDING_LINE) reqLines.rest();
    });
    process.stdin.on('end', () => child.stdin.end());
  }

  // Server → host: rewrite only tool-call responses. Paused while the host is
  // slow to read so a chatty server cannot balloon this process.
  if (!enabled) {
    child.stdout.pipe(process.stdout);
  } else {
    const resLines = lineSplitter((line, eol) => {
      if (layer) {
        chain = chain.then(async () => {
          let out = line;
          try { out = await layer.onServer(line); } catch (e) { out = line; }
          emit(out + eol);
        });
        return;
      }
      let out = line;
      try { out = rewriteLine(line, pending); } catch (e) { out = line; }
      emit(out + eol);
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => resLines.push(chunk));
    child.stdout.on('end', () => {
      const r = resLines.rest();
      if (!r) return;
      if (layer) chain = chain.then(() => { process.stdout.write(r); });
      else process.stdout.write(r);
    });
  }

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => { try { child.kill(sig); } catch (e) {} });
  }

  child.on('close', (code, signal) => {
    const status = code != null ? code : (signal ? 128 + (require('os').constants.signals[signal] || 1) : 1);
    const drain = async () => { while (held.size) await Promise.all([...held]).catch(() => {}); await chain; };
    drain().then(() => process.stdout.write('', () => process.exit(status)));
  });
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { mcpToolAllowed, compressResult, rewriteLine, observeRequest, lineSplitter };
