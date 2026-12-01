#!/usr/bin/env node
'use strict';
// node report-iter.js <rawDir> --baseline raw/baseline [--log iterations.json] [--iter N] [--note "..."] [--no-append]
// Prints one markdown row comparing the iteration's arm C against the baseline's A and B,
// and appends an entry to iterations.json (spend = this dir's total cost).
const fs = require('fs');
const path = require('path');
const { loadCells } = require('./aggregate');
const P = require('./policy');
const BD = require('./breakdown');

const a = process.argv.slice(2);
const arg = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const dir = a.find((x, i) => !x.startsWith('--') && !['--baseline', '--log', '--iter', '--note'].includes(a[i - 1]));
const baseline = arg('--baseline');
if (!dir || !baseline) { console.error('usage: report-iter.js <rawDir> --baseline <rawDir> [--log iterations.json] [--iter N] [--note text] [--no-append]'); process.exit(2); }
const log = path.resolve(arg('--log', path.join(__dirname, 'iterations.json')));

const iterCells = loadCells([dir]), baseCells = loadCells([baseline]);
const r = P.buildReport(iterCells, baseCells);
const x = BD.metricsReport(iterCells, baseCells);
let list = [];
try { list = JSON.parse(fs.readFileSync(log, 'utf8')); } catch (_) {}
const iter = Number(arg('--iter', list.reduce((m, e) => Math.max(m, e.iter), 0) + 1));
console.log(P.renderReport(iter, r));
const d = (v) => (v == null ? '-' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%');
const row = (n, o) => `| ${n} | ${d(o.input)} | ${d(o.cache_write)} | ${d(o.cache_read)} | ${d(o.output)} | ${d(o.context_peak)} |`;
console.log(`\ncontext peak median (C): ${Math.round(x.context_peak_median || 0)} tok (A ${Math.round(x.A_context_peak_median || 0)}, B ${Math.round(x.B_context_peak_median || 0)}); tool output median ${Math.round(x.tool_output_chars_median || 0)} chars\n`);
console.log('| per-run median delta | input $ | cache write $ | cache read $ | output $ | context peak |\n| --- | --- | --- | --- | --- | --- |');
console.log(row('C vs A', x.components_vs_A));
console.log(row('C vs B', x.components_vs_B));
if (!a.includes('--no-append')) {
  list.push({ iter, commit: r.commit, raw_dir: dir, cost_per_task: r.cost_per_task, pass_rate: r.pass_rate, median_run_cost: r.median_run_cost, context_peak_median: x.context_peak_median, tool_output_chars_median: x.tool_output_chars_median, llm_cost: x.llm_cost, workers_ai_cost: x.workers_ai_cost, spend_usd: r.spend_usd, note: arg('--note', '') });
  fs.writeFileSync(log, JSON.stringify(list, null, 2) + '\n');
  console.log(`\nappended iteration ${iter} to ${path.relative(process.cwd(), log)}`);
}
