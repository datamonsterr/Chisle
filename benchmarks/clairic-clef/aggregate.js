#!/usr/bin/env node
'use strict';
// node aggregate.js <rawDir...> [--json]   cells = <rawDir>/*/cell.json
const fs = require('fs');
const path = require('path');
const { aggregate } = require('./lib');
const P = require('./policy');
const BD = require('./breakdown');

function loadCells(dirs) {
  const cells = [];
  for (const d of dirs) {
    if (!fs.existsSync(d)) { console.error(`no such dir: ${d}`); process.exit(2); }
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name, 'cell.json');
      if (!e.isDirectory() || !fs.existsSync(f)) continue;
      const calls = path.join(d, e.name, 'model-calls.jsonl');
      const cell = P.applyModelPolicy(JSON.parse(fs.readFileSync(f, 'utf8')), fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '');
      cell.metrics = BD.cellMetrics(path.join(d, e.name), cell);
      cells.push(cell);
    }
  }
  return cells;
}
// lib.aggregate plus model-call outcomes and the cost/context metrics, per arm and arm x task.
function buildAgg(cells) {
  const agg = aggregate(cells);
  const attach = (list, s) => { s.model_calls = P.mergeCounts(list.map((c) => c.model_calls)); s.metrics = BD.summarizeMetrics(list); };
  for (const a of Object.keys(agg.arms)) {
    attach(cells.filter((c) => c.arm === a), agg.arms[a]);
    for (const t of Object.keys(agg.armTasks[a])) attach(cells.filter((c) => c.arm === a && c.task === t), agg.armTasks[a][t]);
  }
  return agg;
}

const usd = (x) => (x == null ? '-' : '$' + x.toFixed(4));
const num = (x) => (x == null ? '-' : String(Math.round(x)));
const pct = (x) => (x == null ? '-' : (x * 100).toFixed(0) + '%');
const HEAD = ['runs', 'pass', 'pass rate', 'invalid', 'flaky', 'cost median', 'min-max', 'total', 'cost/task', 'in tok', 'out tok', 'cache read', 'cache write', 'Workers AI', 'model calls'];
const row = (s) => [s.runs, s.passes, pct(s.pass_rate), s.invalid, s.flaky, usd(s.cost_median), `${usd(s.cost_min)}-${usd(s.cost_max)}`, usd(s.cost_total), usd(s.cost_per_task),
  num(s.input_tokens_median), num(s.output_tokens_median), num(s.cache_read_tokens_median), num(s.cache_creation_tokens_median), usd(s.workers_ai_cost), P.fmtCounts(s.model_calls)];

const BREAK_HEAD = ['runs', 'input $ (%)', 'cache write $ (%)', 'cache read $ (%)', 'output $ (%)', 'other models $ (%)', 'LLM total', 'median LLM/run', 'thinking tok (med)', ...BD.MODELS.map((m) => `WAI ${m}`), 'WAI total', 'total LLM+WAI'];
const cell$ = (m, k) => `${usd(m.llm.total[k])} (${pct(m.llm.pct[k])})`;
const breakRow = (s) => {
  const m = s.metrics;
  const per = m.llm.median;
  return [m.runs, cell$(m, 'input'), cell$(m, 'cache_write'), cell$(m, 'cache_read'), cell$(m, 'output'), cell$(m, 'other'), usd(m.llm.total.all),
    usd(per.input + per.cache_write + per.cache_read + per.output + per.other), num(m.llm.thinking_median), ...BD.MODELS.map((x) => usd(m.workers_by_model[x])), usd(m.workers_total), usd(m.total)];
};
const CTX_HEAD = ['runs', 'API requests (med)', 'context peak tok (med)', 'context final tok (med)', 'tool output chars (med)', 'tool outputs (med)'];
const ctxRow = (s) => { const m = s.metrics; return [m.runs, num(m.requests_median), num(m.context_peak_median), num(m.context_final_median), num(m.tool_output_chars_median), num(m.tool_output_count_median)]; };

const tbl = (first, head, rows, fn) => [`| ${[first, ...head].join(' | ')} |`, `|${' --- |'.repeat(head.length + 1)}`, ...rows.map(([k, s]) => `| ${[k, ...fn(s)].join(' | ')} |`)].join('\n');

function render(agg) {
  const arms = Object.entries(agg.arms).sort();
  const rows = [];
  for (const a of Object.keys(agg.armTasks).sort()) for (const t of Object.keys(agg.armTasks[a]).sort()) rows.push([`${a} / ${t}`, agg.armTasks[a][t]]);
  const mism = arms.flatMap(([, s]) => s.metrics.recompute_mismatches);
  return [
    '### Per arm', '', tbl('arm', HEAD, arms, row), '',
    '### Per arm x task', '', tbl('arm / task', HEAD, rows, row), '',
    'pass = hidden tests and suite pass and run not invalid. cost/task = total cost of all runs (failed and invalid included) / passed runs. tokens are medians per run.', '',
    '### Cost breakdown per arm', '', tbl('arm', BREAK_HEAD, arms, breakRow), '',
    '### Cost breakdown per arm x task', '', tbl('arm / task', BREAK_HEAD, rows, breakRow), '',
    'LLM $ recomputed from result.json `modelUsage` at claude-sonnet-5-5 list prices (input $2/M, output $10/M incl. thinking, cache read $0.10/M, cache write 1h $4/M, 5m $2.50/M); percentages are of LLM total; "other models" = other models in the session (e.g. an internal haiku call) at Claude\'s reported cost. WAI = Workers AI. Totals are over all runs.',
    mism.length ? `\nWARNING: recomputed cost differs from total_cost_usd by more than $0.0001 for: ${mism.join(', ')}` : '', '',
    '### Context per arm', '', tbl('arm', CTX_HEAD, arms, ctxRow), '',
    '### Context per arm x task', '', tbl('arm / task', CTX_HEAD, rows, ctxRow), '',
    'Context = input + cache write + cache read tokens of one API request (each request counted once, from transcript.jsonl); tool output = tool_result content the agent received, after hooks. Medians per run.',
  ].join('\n');
}

module.exports = { loadCells, buildAgg, render };

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const dirs = args.filter((a) => !a.startsWith('--'));
  if (!dirs.length) { console.error('usage: aggregate.js <rawDir...> [--json]'); process.exit(2); }
  const agg = buildAgg(loadCells(dirs));
  console.log(json ? JSON.stringify(agg, null, 2) : render(agg));
}
