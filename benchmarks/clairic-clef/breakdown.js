'use strict';
// Per-cell metrics derived from result.json, transcript.jsonl and model-calls.jsonl:
// LLM cost breakdown, context-window usage, Workers AI breakdown. Pure functions
// plus a small loader; no frozen files are touched.
const fs = require('fs');
const path = require('path');
const { median, sum, pickResult } = require('./lib');
const { parseCalls } = require('./policy');

// First-party list prices, $ per million tokens (claude-sonnet-5-5).
const PRICES = {
  'claude-sonnet-5-5': { input: 2, output: 10, cache_read: 0.1, write_1h: 4, write_5m: 2.5 },
};
const priceFor = (model) => PRICES[model] || null;

// Per-model usage -> tokens and $ per component. result.usage can cover only the final
// iteration, so result.modelUsage (whole session, per model) is the source when present.
// Models with known prices are recomputed; any other model (e.g. an internal haiku call)
// contributes Claude's own costUSD as `other`. Output $ includes thinking tokens (billed as
// output); `thinking` is reported separately.
function llmBreakdown(result, defaultModel) {
  const tokens = { input: 0, cache_write_1h: 0, cache_write_5m: 0, cache_read: 0, output: 0, thinking: 0 };
  const usd = { input: 0, cache_write: 0, cache_read: 0, output: 0, other: 0, total: 0 };
  const other_models = [];
  const m = 1e-6;
  const add = (model, t, reportedCost) => {
    const p = priceFor(model);
    if (!p) { usd.other += Number(reportedCost) || 0; if (model) other_models.push(model); return false; }
    for (const k of Object.keys(tokens)) tokens[k] += t[k];
    usd.input += t.input * p.input * m;
    usd.cache_write += (t.cache_write_1h * p.write_1h + t.cache_write_5m * p.write_5m) * m;
    usd.cache_read += t.cache_read * p.cache_read * m;
    usd.output += t.output * p.output * m;
    return true;
  };
  const mu = result && result.modelUsage && typeof result.modelUsage === 'object' ? result.modelUsage : null;
  if (mu) {
    for (const [model, u] of Object.entries(mu)) {
      const split = u.cacheCreationEphemeral1hInputTokens !== undefined || u.cacheCreationEphemeral5mInputTokens !== undefined;
      add(model, {
        input: u.inputTokens || 0, output: u.outputTokens || 0, cache_read: u.cacheReadInputTokens || 0, thinking: u.thinkingTokens || 0,
        cache_write_1h: split ? u.cacheCreationEphemeral1hInputTokens || 0 : u.cacheCreationInputTokens || 0, // no split: assume 1h
        cache_write_5m: split ? u.cacheCreationEphemeral5mInputTokens || 0 : 0,
      }, u.costUSD);
    }
  } else {
    const u = (result && result.usage) || {};
    const cc = u.cache_creation || null;
    const known = add(defaultModel, {
      input: u.input_tokens || 0, output: u.output_tokens || 0, cache_read: u.cache_read_input_tokens || 0,
      thinking: (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0,
      cache_write_1h: cc ? cc.ephemeral_1h_input_tokens || 0 : u.cache_creation_input_tokens || 0,
      cache_write_5m: cc ? cc.ephemeral_5m_input_tokens || 0 : 0,
    }, null);
    if (!known) return { tokens, usd: null, other_models };
  }
  usd.total = usd.input + usd.cache_write + usd.cache_read + usd.output + usd.other;
  return { tokens, usd, other_models };
}
// Recomputed cost must match Claude's own total_cost_usd.
function recomputeCheck(result, bd, tol = 1e-4) {
  const reported = Number(result && result.total_cost_usd);
  if (!bd.usd || !Number.isFinite(reported)) return { ok: false, reported: reported || null, recomputed: bd.usd && bd.usd.total, diff: null };
  const diff = bd.usd.total - reported;
  return { ok: Math.abs(diff) <= tol, reported, recomputed: bd.usd.total, diff };
}

// Each API request once (assistant lines repeat per content block with the same
// message id; the last one carries the final usage).
function contextStats(jsonl) {
  const byId = new Map();
  const seenResults = new Set();
  let chars = 0;
  for (const line of String(jsonl || '').split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    const msg = r && r.message;
    if (!msg || !Array.isArray(msg.content) && r.type !== 'assistant') continue;
    if (r.type === 'assistant' && msg.usage) byId.set(msg.id || r.uuid || byId.size, msg.usage);
    if (Array.isArray(msg.content)) {
      for (const b of msg.content) {
        if (!b || b.type !== 'tool_result') continue;
        if (b.tool_use_id && seenResults.has(b.tool_use_id)) continue;
        if (b.tool_use_id) seenResults.add(b.tool_use_id);
        const c = b.content;
        chars += typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((s, x) => s + (typeof x === 'string' ? x.length : (x && typeof x.text === 'string' ? x.text.length : 0)), 0) : 0;
      }
    }
  }
  const sizes = [...byId.values()].map((u) => (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0));
  return {
    requests: sizes.length,
    context_peak: sizes.length ? Math.max(...sizes) : 0,
    context_final: sizes.length ? sizes[sizes.length - 1] : 0,
    tool_output_chars: chars,
    tool_output_count: seenResults.size,
  };
}

function workersBreakdown(jsonl) {
  const out = { calls: 0, input_tokens: 0, cost_usd: 0, by_model: {}, by_purpose: {}, outcomes: {} };
  const add = (m, k, r) => { const e = (m[k] = m[k] || { calls: 0, input_tokens: 0, cost_usd: 0 }); e.calls++; e.input_tokens += Number(r.input_tokens) || 0; e.cost_usd += Number(r.cost_usd) || 0; };
  for (const r of parseCalls(jsonl)) {
    out.calls++; out.input_tokens += Number(r.input_tokens) || 0; out.cost_usd += Number(r.cost_usd) || 0;
    add(out.by_model, String(r.model || '?'), r); add(out.by_purpose, String(r.purpose || '?'), r);
    const o = r.ok === false ? String(r.reason || 'error') : 'ok';
    out.outcomes[o] = (out.outcomes[o] || 0) + 1;
  }
  return out;
}

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
// Everything for one cell directory.
function cellMetrics(dir, cell) {
  let result = null;
  try { result = pickResult(JSON.parse(read(path.join(dir, 'result.json')))); } catch (_) {}
  const bd = llmBreakdown(result, cell.model);
  return {
    llm: bd, recompute: recomputeCheck(result, bd),
    context: contextStats(read(path.join(dir, 'transcript.jsonl'))),
    workers: workersBreakdown(read(path.join(dir, 'model-calls.jsonl'))),
  };
}

// ── aggregation over cells that carry .metrics ──────────────────────────────
const MODELS = ['clef', 'clef-flash', 'clairic', 'clairic-flash'];
function summarizeMetrics(cells) {
  const ms = cells.map((c) => c.metrics).filter(Boolean);
  const usdOk = ms.filter((m) => m.llm.usd);
  const comp = (k) => usdOk.map((m) => m.llm.usd[k]);
  const total = (k) => sum(comp(k));
  const llmTotal = sum(usdOk.map((m) => m.llm.usd.total));
  const pct = (k) => (llmTotal ? total(k) / llmTotal : null);
  const wai = {};
  for (const m of MODELS) wai[m] = sum(ms.map((x) => (x.workers.by_model[m] || {}).cost_usd));
  const waiTotal = sum(ms.map((x) => x.workers.cost_usd));
  return {
    runs: ms.length,
    context_peak_median: median(ms.map((m) => m.context.context_peak)),
    context_final_median: median(ms.map((m) => m.context.context_final)),
    requests_median: median(ms.map((m) => m.context.requests)),
    tool_output_chars_median: median(ms.map((m) => m.context.tool_output_chars)),
    tool_output_count_median: median(ms.map((m) => m.context.tool_output_count)),
    llm: {
      median: { input: median(comp('input')), cache_write: median(comp('cache_write')), cache_read: median(comp('cache_read')), output: median(comp('output')), other: median(comp('other')) },
      total: { input: total('input'), cache_write: total('cache_write'), cache_read: total('cache_read'), output: total('output'), other: total('other'), all: llmTotal },
      pct: { input: pct('input'), cache_write: pct('cache_write'), cache_read: pct('cache_read'), output: pct('output'), other: pct('other') },
      thinking_median: median(ms.map((m) => m.llm.tokens.thinking)),
    },
    workers_by_model: wai, workers_total: waiTotal,
    total: llmTotal + waiTotal,
    recompute_mismatches: cells.filter((c) => c.metrics && !c.metrics.recompute.ok).map((c) => `${c.arm}/${c.task}/r${c.run}`),
  };
}

module.exports = { PRICES, priceFor, llmBreakdown, recomputeCheck, contextStats, workersBreakdown, cellMetrics, summarizeMetrics, MODELS };

// Iteration view: C's context and cost components, with per-run-median component deltas vs A and B.
const COMPONENTS = ['input', 'cache_write', 'cache_read', 'output'];
function metricsReport(iterCells, baseCells) {
  const C = summarizeMetrics(iterCells.filter((c) => c.arm === 'C'));
  const sumArm = (arm) => summarizeMetrics(baseCells.filter((c) => c.arm === arm));
  const delta = (ref) => {
    const o = {};
    for (const k of COMPONENTS) { const r = ref.llm.median[k], x = C.llm.median[k]; o[k] = r ? (x - r) / r : null; }
    o.context_peak = ref.context_peak_median ? (C.context_peak_median - ref.context_peak_median) / ref.context_peak_median : null;
    return o;
  };
  const A = sumArm('A'), Bm = sumArm('B');
  return {
    context_peak_median: C.context_peak_median, tool_output_chars_median: C.tool_output_chars_median,
    llm_cost: { ...C.llm.total }, llm_cost_median: { ...C.llm.median }, workers_ai_cost: { ...C.workers_by_model },
    components_vs_A: delta(A), components_vs_B: delta(Bm),
    A_context_peak_median: A.context_peak_median, B_context_peak_median: Bm.context_peak_median,
  };
}
module.exports.metricsReport = metricsReport;
