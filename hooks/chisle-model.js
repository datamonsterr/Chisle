#!/usr/bin/env node
// chisle — optional model layer (Clairic + Clef on Workers AI). Pure library:
// no hook wiring. Design and API facts: docs/model-layer.md.
//
// Every failure path degrades to "the caller uses the rule pipeline's output":
// functions here never throw and return null / { ok:false } instead.

const fs = require('fs');
const path = require('path');
const { getConfigDir, getClaudeDir } = require('./chisle-config');
const { SALVAGE_RE, safeAtomicWrite, safeReadText } = require('./chisle-compress-output');

const DEFAULT_API_BASE = 'https://api.cloudflare.com/client/v4';
const MODEL_NAMES = ['clairic', 'clairic-flash', 'clef', 'clef-flash'];
const PRICES = { clairic: 0.24, 'clairic-flash': 0.10, clef: 0.24, 'clef-flash': 0.038 }; // USD / M input tokens

const MIN_WIN = 64;               // output must beat ruleOut by this many chars
const VERBATIM_P = 0.5;
const MAX_BLOCKS = 60;
const CLAIRIC_MAX_CHARS = 120000; // logs tokenize at ~2.5 chars/token; Clairic rejects > 65,273 tokens
// Clef silently truncates `state` past its context (65,536 / 24,576 tokens), so
// keep the state under a per-model char budget (header included).
const CLEF_BUDGETS = { clef: 100000, 'clef-flash': 40000 };
const CLEF_LABEL_OVERHEAD = 40;   // "[bN]\n" + truncation note, per block
const MUST_KEEP_CAP = 80;
const TRANSCRIPT_HEAD = 64 * 1024;
const TRANSCRIPT_TAIL = 256 * 1024;
const CONTEXT_TTL_MS = 2 * 3600 * 1000;
const CAP_TASK = 2000, CAP_LAST = 1000, CAP_REASON = 1500;
const MAX_ASK_FILE = 20 * 1024 * 1024;

// ── config ───────────────────────────────────────────────────────────────────

function parseEnvFile(file) {
  const out = {};
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return out; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

function num(v, fallback, { min = 0, max = Infinity } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

function modelName(v, fallback) {
  const s = String(v || '').trim().toLowerCase().replace(/^@cf\/cloudflare\//, '');
  return MODEL_NAMES.includes(s) ? s : fallback;
}

function config(env = process.env) {
  let accountId = env.CLOUDFLARE_ACCOUNT_ID || '';
  let token = env.CLOUDFLARE_API_TOKEN || '';
  if (!accountId || !token) {
    const file = parseEnvFile(path.join(getConfigDir(), 'cloudflare.env'));
    accountId = accountId || file.CLOUDFLARE_ACCOUNT_ID || '';
    token = token || file.CLOUDFLARE_API_TOKEN || '';
  }
  let enabled = true;
  let reason = null;
  if (String(env.CHISLE_MODEL_LAYER || '').toLowerCase() === 'off') { enabled = false; reason = 'disabled by CHISLE_MODEL_LAYER=off'; }
  else if (!accountId || !token) { enabled = false; reason = 'missing Cloudflare credentials'; }
  return {
    enabled, reason, accountId, token,
    apiBase: String(env.CHISLE_CF_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, ''),
    clairicModel: modelName(env.CHISLE_CLAIRIC_MODEL, 'clairic'),
    clefModel: modelName(env.CHISLE_CLEF_MODEL, 'clef'),
    timeoutMs: num(env.CHISLE_MODEL_TIMEOUT_MS, 12000, { min: 1 }),
    minChars: num(env.CHISLE_MODEL_MIN_CHARS, 2500),
    clairicMinChars: num(env.CHISLE_CLAIRIC_MIN_CHARS, 12000),
    minConf: num(env.CHISLE_CLAIRIC_MIN_CONF, 0.3, { max: 1 }),
    maxPNull: num(env.CHISLE_CLAIRIC_MAX_PNULL, 0.5, { max: 1 }),
    keepP: num(env.CHISLE_CLEF_KEEP_P, 0.35, { max: 1 }),
    toolsKeepP: num(env.CHISLE_TOOLS_KEEP_P, 0.2, { max: 1 }),
    logPath: env.CHISLE_MODEL_LOG || path.join(getClaudeDir(), 'chisle-model', 'calls.jsonl'),
  };
}

function costOf(model, inputTokens) {
  const p = PRICES[model];
  const n = Number(inputTokens);
  return p && n > 0 ? (n / 1e6) * p : 0;
}

// ── runModel ─────────────────────────────────────────────────────────────────

function logCall(cfg, entry) {
  if (!cfg || !cfg.logPath) return;
  try {
    fs.mkdirSync(path.dirname(cfg.logPath), { recursive: true, mode: 0o700 });
    fs.appendFileSync(cfg.logPath, JSON.stringify(entry) + '\n', { mode: 0o600 });
  } catch (e) {}
}

// Never throws. The token only ever goes into the Authorization header: error
// text from fetch/the API is never copied into the result or the log.
async function runModel(model, body, cfg, purpose) {
  const t0 = Date.now();
  let reason = null;
  let result = null;
  let inputTokens = 0;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), cfg.timeoutMs || 12000);
  try {
    if (!/^[a-z0-9-]+$/.test(String(model))) throw Object.assign(new Error('bad model'), { chisleReason: 'api_error' });
    const res = await fetch(`${cfg.apiBase}/accounts/${encodeURIComponent(cfg.accountId)}/ai/run/@cf/cloudflare/${model}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, model }),
      signal: ac.signal,
      redirect: 'error',
    });
    if (!res.ok) {
      reason = 'http_' + res.status;
      try { await res.body.cancel(); } catch (e) {}
    } else {
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch (e) {}
      if (!json || typeof json !== 'object') reason = 'bad_json';
      else if (json.success === false || !json.result || typeof json.result !== 'object') reason = 'api_error';
      else {
        result = json.result;
        inputTokens = Number(result.usage && result.usage.input_tokens) || 0;
      }
    }
  } catch (e) {
    reason = e && e.chisleReason ? e.chisleReason : ac.signal.aborted ? 'timeout' : 'network';
  } finally {
    clearTimeout(timer);
  }
  const ok = reason === null;
  const ms = Date.now() - t0;
  const costUsd = ok ? costOf(model, inputTokens) : 0;
  logCall(cfg, {
    ts: new Date().toISOString(), model, purpose: purpose || null,
    input_tokens: inputTokens, cost_usd: costUsd, ms, ok, reason,
  });
  return { ok, result: ok ? result : null, reason, inputTokens, costUsd, ms };
}

// ── task context ─────────────────────────────────────────────────────────────

const EMPTY_CTX = () => ({ task: '', lastPrompt: '', reasoning: '' });

function readSlice(file, start, length) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, start);
    return buf.toString('utf8', 0, n);
  } finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch (e) {} } }
}

function parseJsonl(text, dropFirst, dropLast) {
  const lines = text.split('\n');
  if (dropFirst) lines.shift();
  if (dropLast) lines.pop();
  const rows = [];
  for (const l of lines) {
    if (!l.trim()) continue;
    try { rows.push(JSON.parse(l)); } catch (e) {}
  }
  return rows;
}

function promptText(row) {
  if (!row || row.type !== 'user' || row.isMeta || !row.message) return null;
  const c = row.message.content;
  let text;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) text = c.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n');
  else return null;
  text = text.trim();
  if (!text || text.startsWith('<command-') || text.startsWith('<local-command')) return null;
  return text;
}

function assistantTexts(row) {
  if (!row || row.type !== 'assistant' || !row.message || !Array.isArray(row.message.content)) return [];
  const out = [];
  for (const b of row.message.content) {
    if (!b) continue;
    if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) out.push(b.text.trim());
    else if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) out.push(b.thinking.trim());
  }
  return out;
}

function contextFromTranscript(file) {
  const ctx = EMPTY_CTX();
  let size;
  try { size = fs.statSync(file).size; } catch (e) { return ctx; }
  try {
    const headText = readSlice(file, 0, Math.min(size, TRANSCRIPT_HEAD));
    for (const row of parseJsonl(headText, false, size > TRANSCRIPT_HEAD)) {
      const t = promptText(row);
      if (t) { ctx.task = t; break; }
    }
    const tailStart = Math.max(0, size - TRANSCRIPT_TAIL);
    const tailRows = parseJsonl(readSlice(file, tailStart, size - tailStart), tailStart > 0, false);
    let last = '';
    const blocks = [];
    for (const row of tailRows) {
      const t = promptText(row);
      if (t) last = t;
      for (const a of assistantTexts(row)) blocks.push(a);
    }
    ctx.lastPrompt = last.slice(0, CAP_LAST);
    const reasoning = blocks.slice(-2).join('\n');
    ctx.reasoning = reasoning.length > CAP_REASON ? reasoning.slice(-CAP_REASON) : reasoning;
    if (!ctx.task && tailStart === 0) ctx.task = '';
    ctx.task = ctx.task.slice(0, CAP_TASK);
  } catch (e) {}
  return ctx;
}

function contextFile(stateDir) { return path.join(stateDir, 'chisle-model', 'context.json'); }

function readStoredContext(stateDir, now) {
  try {
    const { text } = safeReadText(contextFile(stateDir));
    if (!text) return null;
    const j = JSON.parse(text);
    if (!j || typeof j.ts !== 'number' || (now - j.ts) > CONTEXT_TTL_MS) return null;
    return {
      sessionId: j.sessionId || '',
      task: String(j.task || ''), lastPrompt: String(j.lastPrompt || ''), reasoning: String(j.reasoning || ''),
    };
  } catch (e) { return null; }
}

function recordContext(stateDir, { sessionId, transcriptPath, prompt } = {}) {
  try {
    if (!stateDir) return false;
    const ctx = transcriptPath ? contextFromTranscript(transcriptPath) : EMPTY_CTX();
    const prev = readStoredContext(stateDir, Date.now());
    const samePrev = prev && prev.sessionId === (sessionId || '');
    if (prompt) ctx.lastPrompt = String(prompt).slice(0, CAP_LAST);
    if (!ctx.task) ctx.task = (samePrev && prev.task) || (prompt ? String(prompt).slice(0, CAP_TASK) : '');
    if (!ctx.lastPrompt && samePrev) ctx.lastPrompt = prev.lastPrompt;
    if (!ctx.reasoning && samePrev) ctx.reasoning = prev.reasoning;
    return safeAtomicWrite(contextFile(stateDir), JSON.stringify({ ts: Date.now(), sessionId: sessionId || '', ...ctx }), stateDir);
  } catch (e) { return false; }
}

function readContext({ transcriptPath, stateDir, now } = {}) {
  const base = EMPTY_CTX();
  try {
    const stored = stateDir ? readStoredContext(stateDir, now === undefined ? Date.now() : now) : null;
    if (stored) { base.task = stored.task; base.lastPrompt = stored.lastPrompt; base.reasoning = stored.reasoning; }
    if (transcriptPath) {
      const t = contextFromTranscript(transcriptPath);
      for (const k of Object.keys(base)) if (t[k]) base[k] = t[k];
    }
  } catch (e) {}
  return base;
}

function contextHeader(context, toolName, command) {
  const c = context || {};
  const parts = [];
  if (c.task) parts.push('Task: ' + c.task);
  if (c.lastPrompt && c.lastPrompt !== c.task) parts.push('Latest request: ' + c.lastPrompt);
  if (c.reasoning) parts.push('Recent reasoning: ' + c.reasoning);
  if (toolName) parts.push('Tool: ' + toolName);
  if (command) parts.push('Command: ' + String(command).slice(0, 500));
  return parts.join('\n');
}

function contextBrief(context) {
  const c = context || {};
  return [c.task && 'Task: ' + c.task, c.lastPrompt && c.lastPrompt !== c.task && 'Latest request: ' + c.lastPrompt, c.reasoning && 'Recent reasoning: ' + c.reasoning]
    .filter(Boolean).join(' ');
}

// ── mustKeep ─────────────────────────────────────────────────────────────────

const FRAME_RES = [
  /^\s+at .+[:(]\d+/,
  /File ".+", line \d+/,
  /^\s*--> .+:\d+/,
  /^\s+\S+\.go:\d+/,
  /\S+:\d+(:\d+)?: (error|warning|note)\b/,
  /panicked at .+:\d+:\d+/,
];
const FAIL_RES = [/^(FAIL|FAILED|ERROR|not ok)\b/, /^_{3,} .* _{3,}$/, /--- FAIL:/];

function mustKeep(lines) {
  const isDiff = lines.some(l => l.startsWith('diff --git'));
  const all = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (SALVAGE_RE.test(l) || FRAME_RES.some(r => r.test(l)) || FAIL_RES.some(r => r.test(l)) ||
        (isDiff && (l.startsWith('diff --git') || l.startsWith('@@')))) all.push(i);
  }
  return { idx: all.slice(0, MUST_KEEP_CAP), dropped: Math.max(0, all.length - MUST_KEEP_CAP) };
}

// ── search / listing passthrough ─────────────────────────────────────────────

const SEARCH_PROGS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'find', 'fd', 'ls', 'tree']);
const RUNNERS = new Set(['sudo', 'time', 'nice', 'nohup', 'env', 'command', 'exec']);
const GREP_LINE_RES = [/^[^\s:]+:\d+[:-]/, /^[^\s:]+[:-]\d+[:-]/];

function topSegments(cmd) {
  const segs = [];
  let cur = '', q = '';
  const flush = () => { segs.push(cur); cur = ''; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { if (c === q) q = ''; cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ';' || c === '|' || c === '&' || c === '\n') { flush(); continue; }
    cur += c;
  }
  flush();
  return segs;
}

function isSearchCommand(cmd) {
  for (const seg of topSegments(String(cmd || ''))) {
    const w = seg.trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < w.length && (/^\w+=/.test(w[i]) || RUNNERS.has(w[i]) || (i > 0 && RUNNERS.has(w[i - 1]) && w[i].startsWith('-')))) i++;
    if (i >= w.length) continue;
    const prog = w[i].replace(/^.*\//, '');
    if (SEARCH_PROGS.has(prog)) return true;
    if (prog === 'git') {
      for (let j = i + 1; j < w.length; j++) {
        if (w[j] === '-C' || w[j] === '-c') { j++; continue; }
        if (w[j].startsWith('-')) continue;
        if (w[j] === 'grep' || w[j] === 'ls-files') return true;
        break;
      }
    }
  }
  return false;
}

function looksLikeSearchOutput(lines) {
  const ne = lines.filter(l => l.trim());
  return ne.length > 0 && ne.filter(l => GREP_LINE_RES.some(r => r.test(l))).length * 2 >= ne.length;
}

// ── shared helpers ───────────────────────────────────────────────────────────

function lineStarts(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

function lineOf(starts, offset) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// A Clairic text answer is usable only when it clears the gates and its text
// really is in `state` (by span, else located by value).
function usableSpan(ans, state, cfg) {
  if (!ans || typeof ans !== 'object' || ans.valid === false) return null;
  if (typeof ans.value !== 'string' || !ans.value) return null;
  if (typeof ans.confidence !== 'number' || ans.confidence < cfg.minConf) return null;
  if (typeof ans.p_null === 'number' && ans.p_null > cfg.maxPNull) return null;
  const sp = ans.span;
  if (Array.isArray(sp) && Number.isInteger(sp[0]) && Number.isInteger(sp[1]) && sp[0] >= 0 && sp[1] > sp[0] && sp[1] <= state.length &&
      state.slice(sp[0], sp[1]) === ans.value) return [sp[0], sp[1]];
  const at = state.indexOf(ans.value);
  return at >= 0 ? [at, at + ans.value.length] : null;
}

function splitBlocks(lines) {
  const size = Math.max(1, Math.ceil(lines.length / MAX_BLOCKS));
  const blocks = [];
  for (let i = 0; i < lines.length; i += size) blocks.push({ from: i, to: Math.min(lines.length, i + size) });
  return blocks;
}

function numericAnswers(result, ids) {
  const a = result && result.answers;
  if (!a) return null;
  const out = {};
  for (const id of ids) {
    const v = a[id] && a[id].noul;
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    out[id] = v;
  }
  return out;
}

function blockState(lines, blocks, cap) {
  return blocks.map((b, i) => {
    let t = lines.slice(b.from, b.to).join('\n');
    if (cap && t.length > cap) t = t.slice(0, cap) + '\n[... block truncated]';
    return `[b${i}]\n${t}`;
  }).join('\n');
}

// Labelled block view that fits the Clef model's char budget: full when it
// fits, else every block cut to floor((budget - head) / blocks) chars.
// Returns { body, truncated }; `head` is the text that will precede the body.
function clefBlockView(model, head, lines, blocks) {
  const budget = CLEF_BUDGETS[model] || CLEF_BUDGETS.clef;
  const full = blockState(lines, blocks, 0);
  if (head.length + full.length <= budget) return { body: full, truncated: false };
  const cap = Math.max(100, Math.floor((budget - head.length) / blocks.length) - CLEF_LABEL_OVERHEAD);
  return { body: blockState(lines, blocks, cap), truncated: true };
}

// ── selectForTask ────────────────────────────────────────────────────────────

const VERBATIM_Q = 'Does the agent need the complete, exact output (for example the full contents of a file or document it is about to edit or quote) rather than a selection of the relevant parts?';
const BLOCK_Q = 'Does this block contain anything the agent needs for its current task: an error or failure with its details, a result or summary, a value or name it will act on, or context needed to understand those? Answer low for routine progress, passing or repetitive lines.';

async function selectForTask({ filtered, ruleOut, toolName, command, context, spillPath, cfg, askCmd }) {
  try {
    if (!cfg || !cfg.enabled || typeof filtered !== 'string' || typeof ruleOut !== 'string') return null;
    if (filtered.length <= cfg.minChars) return null;
    const lines = filtered.split('\n');
    if (isSearchCommand(command) || looksLikeSearchOutput(lines)) return null;
    const mk = mustKeep(lines);
    if (mk.dropped > 0) return null; // signal lines alone overflow the cap: selection untrustworthy
    const skipClairic = filtered.length > CLAIRIC_MAX_CHARS || filtered.length < cfg.clairicMinChars;
    let blocks = splitBlocks(lines);
    if (blocks.length > MAX_BLOCKS) blocks = blocks.slice(0, MAX_BLOCKS);
    const header = contextHeader(context, toolName, command);

    const questions = { verbatim: { type: 'noul', instructions: VERBATIM_Q } };
    blocks.forEach((b, i) => { questions['b' + i] = { type: 'noul', instructions: BLOCK_Q }; });
    const intro = header + '\n\nThe tool output below is split into labelled blocks [b0], [b1], ... of whole lines. ';
    const NOTE = 'The output is very long: each block shows only its beginning (truncated).\n';
    let view = clefBlockView(cfg.clefModel, intro + '\n', lines, blocks);
    if (view.truncated) view = clefBlockView(cfg.clefModel, intro + NOTE + '\n', lines, blocks);
    const clefState = intro + (view.truncated ? NOTE : '') + '\n' + view.body;

    const brief = contextBrief(context);
    const fields = {
      key_excerpt: { type: 'text', instructions: 'Quote verbatim the excerpt the agent most needs next: the first error or failure with its message, expected and actual values, the code frame and the stack, if present. ' + (brief ? 'Agent context: ' + brief : '') },
      outcome: { type: 'text', instructions: 'Quote verbatim the final result or summary lines of the output. ' + (brief ? 'Agent context: ' + brief : '') },
    };

    const [clef, clairic] = await Promise.all([
      runModel(cfg.clefModel, { state: clefState, questions }, cfg, 'select-clef'),
      skipClairic ? Promise.resolve(null) : runModel(cfg.clairicModel, { state: filtered, fields }, cfg, 'select-clairic'),
    ]);

    const keep = new Set();
    let usable = false;

    if (clef.ok) {
      const ids = ['verbatim'].concat(blocks.map((b, i) => 'b' + i));
      const probs = numericAnswers(clef.result, ids);
      if (probs) {
        if (probs.verbatim >= VERBATIM_P) return null;
        usable = true;
        blocks.forEach((b, i) => {
          if (probs['b' + i] >= cfg.keepP) for (let l = b.from; l < b.to; l++) keep.add(l);
        });
      }
    }

    if (clairic && clairic.ok) {
      const starts = lineStarts(filtered);
      for (const name of ['key_excerpt', 'outcome']) {
        const sp = usableSpan(clairic.result.answers && clairic.result.answers[name], filtered, cfg);
        if (!sp) continue;
        usable = true;
        for (let l = lineOf(starts, sp[0]); l <= lineOf(starts, sp[1] - 1); l++) keep.add(l);
      }
    }
    if (!usable) return null;

    mk.idx.forEach(i => keep.add(i));
    for (let i = 0; i < Math.min(2, lines.length); i++) keep.add(i);
    for (let i = Math.max(0, lines.length - 3); i < lines.length; i++) keep.add(i);

    const sorted = [...keep].sort((a, b) => a - b);
    const out = [];
    let prev = -1;
    for (const i of sorted) {
      if (i > prev + 1) out.push(`... [chisle: ${i - prev - 1} lines omitted] ...`);
      out.push(lines[i]);
      prev = i;
    }
    if (prev < lines.length - 1) out.push(`... [chisle: ${lines.length - 1 - prev} lines omitted] ...`);

    let trailer = `[chisle: model layer kept ${sorted.length.toLocaleString('en-US')} of ${lines.length.toLocaleString('en-US')} lines for the task.`;
    if (spillPath) trailer += ` Full output: ${spillPath} (grep it, do not re-run).`;
    if (askCmd) trailer += ` Ask for more: ${askCmd}`;
    trailer += ']';
    out.push(trailer);

    const result = out.join('\n');
    return result.length <= ruleOut.length - MIN_WIN ? result : null;
  } catch (e) { return null; }
}

// ── ask ──────────────────────────────────────────────────────────────────────

function grepHint(file, question) {
  const words = [...new Set(String(question || '').toLowerCase().match(/[a-z0-9_]{4,}/g) || [])].slice(0, 4);
  return `grep -n -i ${words.length ? '-E ' + JSON.stringify(words.join('|')) + ' ' : ''}${JSON.stringify(file)}`;
}

function askFail(reason, file, question) {
  return { ok: false, text: '', reason: `${reason}. Fall back to: ${grepHint(file, question)}` };
}

async function ask({ file, question, cfg, context }) {
  try {
    if (!cfg || !cfg.enabled) return askFail('model layer unavailable' + (cfg && cfg.reason ? ' (' + cfg.reason + ')' : ''), file, question);
    let size;
    try { size = fs.statSync(file).size; } catch (e) { return { ok: false, text: '', reason: 'cannot read file' }; }
    if (size > MAX_ASK_FILE) return askFail('file too large for the model layer', file, question);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { ok: false, text: '', reason: 'cannot read file' }; }

    const brief = contextBrief(context);
    const allLines = text.split('\n');
    let lineNo = allLines.map((_, i) => i + 1);
    let lines = allLines;

    if (text.length > CLAIRIC_MAX_CHARS) {
      const blocks = splitBlocks(allLines);
      const qs = {};
      blocks.forEach((b, i) => { qs['b' + i] = { type: 'noul', instructions: 'Does this block contain information that helps answer this question: ' + question } });
      const head = (brief ? brief + '\n' : '') + 'Question: ' + question + '\n\nThe file below is split into labelled blocks of whole lines';
      const view = clefBlockView(cfg.clefModel, head + '; each block is truncated.\n\n', allLines, blocks);
      const state = head + (view.truncated ? '; each block is truncated.' : '.') + '\n\n' + view.body;
      const clef = await runModel(cfg.clefModel, { state, questions: qs }, cfg, 'ask-clef');
      if (!clef.ok) return askFail(clef.reason, file, question);
      const probs = numericAnswers(clef.result, blocks.map((b, i) => 'b' + i));
      if (!probs) return askFail('bad_answer', file, question);
      const pick = blocks.map((b, i) => ({ b, p: probs['b' + i] })).sort((x, y) => y.p - x.p).slice(0, 3).sort((x, y) => x.b.from - y.b.from);
      lines = []; lineNo = [];
      let used = 0;
      for (const { b } of pick) {
        for (let l = b.from; l < b.to; l++) {
          used += allLines[l].length + 1;
          if (used > 100000) break;
          lines.push(allLines[l]); lineNo.push(l + 1);
        }
      }
      text = lines.join('\n');
    }

    const hint = (brief ? 'Agent context: ' + brief + ' ' : '');
    const fields = {
      answer: { type: 'text', instructions: `${hint}Quote verbatim the excerpt that best answers this question: ${question}` },
      answer_2: { type: 'text', instructions: `${hint}Quote verbatim a second, different excerpt that is also relevant to this question: ${question}` },
    };
    const r = await runModel(cfg.clairicModel, { state: text, fields }, cfg, 'ask-clairic');
    if (!r.ok) return askFail(r.reason, file, question);

    const starts = lineStarts(text);
    const picked = new Set();
    for (const name of ['answer', 'answer_2']) {
      const sp = usableSpan(r.result.answers && r.result.answers[name], text, cfg);
      if (!sp) continue;
      for (let l = lineOf(starts, sp[0]); l <= lineOf(starts, sp[1] - 1); l++) picked.add(l);
    }
    if (!picked.size) return askFail('no confident answer', file, question);

    const out = [];
    let prev = null;
    for (const l of [...picked].sort((a, b) => a - b)) {
      if (prev !== null && lineNo[l] !== lineNo[prev] + 1) out.push('...');
      out.push(`${lineNo[l]}| ${lines[l]}`);
      prev = l;
    }
    return { ok: true, text: out.join('\n'), reason: null };
  } catch (e) { return askFail('error', file, question); }
}

// ── rankTools ────────────────────────────────────────────────────────────────

async function rankTools({ tools, context, cfg }) {
  try {
    if (!cfg || !cfg.enabled || !Array.isArray(tools) || !tools.length || tools.length > 63) return null;
    const c = context || {};
    if (!c.task && !c.lastPrompt) return null;
    const questions = {};
    tools.forEach((t, i) => {
      questions['t' + i] = { type: 'noul', instructions: `Is the tool "${t.name}" (${String(t.description || '').slice(0, 300)}) likely to be needed for the agent's task?` };
    });
    const r = await runModel(cfg.clefModel, { state: contextHeader(c), questions }, cfg, 'rank-tools');
    if (!r.ok) return null;
    const probs = numericAnswers(r.result, tools.map((t, i) => 't' + i));
    if (!probs) return null;
    const keepP = typeof cfg.toolsKeepP === 'number' ? cfg.toolsKeepP : 0.2;
    return new Set(tools.filter((t, i) => probs['t' + i] >= keepP).map(t => t.name));
  } catch (e) { return null; }
}

module.exports = {
  config, PRICES, costOf, runModel,
  recordContext, readContext,
  mustKeep, isSearchCommand, selectForTask, ask, rankTools,
};
