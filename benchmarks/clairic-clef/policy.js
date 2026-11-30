'use strict';
// Aggregation policy kept out of the frozen files (lib.js, run.js): model-layer
// availability, call-outcome counts, and the per-iteration report.
const { aggregate, sum } = require('./lib');

// Quota/auth failures mean the layer was unavailable, not that it was bad: the
// cell does not measure arm C. Timeouts/5xx are normal fail-open and stay valid.
const UNAVAILABLE = /^http_(429|401|403)$/;

function parseCalls(jsonl) {
  const out = [];
  for (const line of String(jsonl || '').split('\n')) {
    if (!line.trim()) continue;
    try { const r = JSON.parse(line); if (r && typeof r === 'object') out.push(r); } catch (_) {}
  }
  return out;
}
// { ok: n, http_429: n, ... }
function outcomeCounts(jsonl) {
  const c = {};
  for (const r of parseCalls(jsonl)) {
    const k = r.ok === false ? String(r.reason || 'error') : 'ok';
    c[k] = (c[k] || 0) + 1;
  }
  return c;
}
function mergeCounts(list) {
  const t = {};
  for (const c of list) for (const [k, v] of Object.entries(c || {})) t[k] = (t[k] || 0) + v;
  return t;
}
const fmtCounts = (c) => {
  const keys = Object.keys(c || {}).sort((a, b) => (a === 'ok' ? -1 : b === 'ok' ? 1 : a < b ? -1 : 1));
  return keys.length ? keys.map((k) => `${k} ${c[k]}`).join(', ') : '-';
};
// Returns the cell, marked invalid when the layer was unavailable. Cost is untouched.
function applyModelPolicy(cell, jsonl) {
  const counts = outcomeCounts(jsonl);
  const bad = Object.entries(counts).filter(([k]) => UNAVAILABLE.test(k));
  const out = { ...cell, model_calls: counts };
  if (cell.arm === 'C' && bad.length) {
    out.invalid = true;
    out.invalid_reasons = [...(cell.invalid_reasons || []), ...bad.map(([k, n]) => `model layer unavailable (${k} x ${n})`)];
  }
  return out;
}

// Compare an iteration's C cells against baseline A and B cells.
function buildReport(iterCells, baseCells) {
  const c = aggregate(iterCells.filter((x) => x.arm === 'C'));
  const base = aggregate(baseCells);
  const C = c.arms.C || null, A = base.arms.A || null, B = base.arms.B || null;
  const delta = (x, ref) => (x != null && ref != null && ref !== 0 ? (x - ref) / ref : null);
  const perTask = {};
  for (const [t, s] of Object.entries((c.armTasks.C) || {})) perTask[t] = `${s.passes}/${s.runs}`;
  const calls = mergeCounts(iterCells.filter((x) => x.arm === 'C').map((x) => x.model_calls));
  return {
    cost_per_task: C && C.cost_per_task, pass_rate: C && C.pass_rate, median_run_cost: C && C.cost_median,
    spend_usd: sum(iterCells.map((x) => x.cost_total_usd)),
    vs_A: delta(C && C.cost_per_task, A && A.cost_per_task), vs_B: delta(C && C.cost_per_task, B && B.cost_per_task),
    A_cost_per_task: A && A.cost_per_task, B_cost_per_task: B && B.cost_per_task,
    A_pass_rate: A && A.pass_rate, B_pass_rate: B && B.pass_rate,
    per_task: perTask, workers_ai_cost: C ? C.workers_ai_cost : 0, model_calls: calls,
    commit: (iterCells.find((x) => x.arm === 'C' && x.fork_sha) || {}).fork_sha || null,
  };
}
const usd = (x) => (x == null ? '-' : '$' + x.toFixed(4));
const pct = (x) => (x == null ? '-' : (x * 100).toFixed(0) + '%');
const dpct = (x) => (x == null ? '-' : (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + '%');
function renderReport(iter, r) {
  const pt = Object.entries(r.per_task).sort().map(([t, v]) => `${t} ${v}`).join('; ');
  return [
    '| iter | cost/task C | vs A | vs B | pass C | pass A | pass B | per-task pass (C) | Workers AI | model calls |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    `| ${iter} | ${usd(r.cost_per_task)} | ${dpct(r.vs_A)} | ${dpct(r.vs_B)} | ${pct(r.pass_rate)} | ${pct(r.A_pass_rate)} | ${pct(r.B_pass_rate)} | ${pt || '-'} | ${usd(r.workers_ai_cost)} | ${fmtCounts(r.model_calls)} |`,
  ].join('\n');
}

module.exports = { UNAVAILABLE, parseCalls, outcomeCounts, mergeCounts, fmtCounts, applyModelPolicy, buildReport, renderReport };
