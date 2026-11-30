#!/usr/bin/env node
'use strict';
// node aggregate.js <rawDir...> [--json]   cells = <rawDir>/*/cell.json
const fs = require('fs');
const path = require('path');
const { aggregate } = require('./lib');
const P = require('./policy');

function loadCells(dirs) {
  const cells = [];
  for (const d of dirs) {
    if (!fs.existsSync(d)) { console.error(`no such dir: ${d}`); process.exit(2); }
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name, 'cell.json');
      if (!e.isDirectory() || !fs.existsSync(f)) continue;
      const calls = path.join(d, e.name, 'model-calls.jsonl');
      cells.push(P.applyModelPolicy(JSON.parse(fs.readFileSync(f, 'utf8')), fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : ''));
    }
  }
  return cells;
}
const usd = (x) => (x == null ? '-' : '$' + x.toFixed(4));
const num = (x) => (x == null ? '-' : String(Math.round(x)));
const pct = (x) => (x == null ? '-' : (x * 100).toFixed(0) + '%');
const HEAD = ['runs', 'pass', 'pass rate', 'invalid', 'flaky', 'cost median', 'min-max', 'total', 'cost/task', 'in tok', 'out tok', 'cache read', 'cache write', 'Workers AI', 'model calls'];
const row = (s) => [s.runs, s.passes, pct(s.pass_rate), s.invalid, s.flaky, usd(s.cost_median), `${usd(s.cost_min)}-${usd(s.cost_max)}`, usd(s.cost_total), usd(s.cost_per_task),
  num(s.input_tokens_median), num(s.output_tokens_median), num(s.cache_read_tokens_median), num(s.cache_creation_tokens_median), usd(s.workers_ai_cost), P.fmtCounts(s.model_calls)];
const table = (first, rows) => [`| ${[first, ...HEAD].join(' | ')} |`, `|${' --- |'.repeat(HEAD.length + 1)}`, ...rows.map(([k, s]) => `| ${[k, ...row(s)].join(' | ')} |`)].join('\n');

function render(agg) {
  const out = ['### Per arm', '', table('arm', Object.entries(agg.arms).sort()), '', '### Per arm x task', ''];
  const rows = [];
  for (const a of Object.keys(agg.armTasks).sort()) for (const t of Object.keys(agg.armTasks[a]).sort()) rows.push([`${a} / ${t}`, agg.armTasks[a][t]]);
  out.push(table('arm / task', rows), '', 'pass = hidden tests and suite pass and run not invalid. cost/task = total cost of all runs (failed and invalid included) / passed runs. tokens are medians per run.');
  return out.join('\n');
}

module.exports = { loadCells, render };

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const dirs = args.filter((a) => !a.startsWith('--'));
  if (!dirs.length) { console.error('usage: aggregate.js <rawDir...> [--json]'); process.exit(2); }
  const cells = loadCells(dirs);
  const agg = aggregate(cells);
  const attach = (list) => P.mergeCounts(list.map((c) => c.model_calls));
  for (const a of Object.keys(agg.arms)) {
    agg.arms[a].model_calls = attach(cells.filter((c) => c.arm === a));
    for (const t of Object.keys(agg.armTasks[a])) agg.armTasks[a][t].model_calls = attach(cells.filter((c) => c.arm === a && c.task === t));
  }
  console.log(json ? JSON.stringify(agg, null, 2) : render(agg));
}
