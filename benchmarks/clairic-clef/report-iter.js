#!/usr/bin/env node
'use strict';
// node report-iter.js <rawDir> --baseline raw/baseline [--log iterations.json] [--iter N] [--note "..."] [--no-append]
// Prints one markdown row comparing the iteration's arm C against the baseline's A and B,
// and appends an entry to iterations.json (spend = this dir's total cost).
const fs = require('fs');
const path = require('path');
const { loadCells } = require('./aggregate');
const P = require('./policy');

const a = process.argv.slice(2);
const arg = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const dir = a.find((x, i) => !x.startsWith('--') && !['--baseline', '--log', '--iter', '--note'].includes(a[i - 1]));
const baseline = arg('--baseline');
if (!dir || !baseline) { console.error('usage: report-iter.js <rawDir> --baseline <rawDir> [--log iterations.json] [--iter N] [--note text] [--no-append]'); process.exit(2); }
const log = path.resolve(arg('--log', path.join(__dirname, 'iterations.json')));

const r = P.buildReport(loadCells([dir]), loadCells([baseline]));
let list = [];
try { list = JSON.parse(fs.readFileSync(log, 'utf8')); } catch (_) {}
const iter = Number(arg('--iter', list.reduce((m, e) => Math.max(m, e.iter), 0) + 1));
console.log(P.renderReport(iter, r));
if (!a.includes('--no-append')) {
  list.push({ iter, commit: r.commit, raw_dir: dir, cost_per_task: r.cost_per_task, pass_rate: r.pass_rate, median_run_cost: r.median_run_cost, spend_usd: r.spend_usd, note: arg('--note', '') });
  fs.writeFileSync(log, JSON.stringify(list, null, 2) + '\n');
  console.log(`\nappended iteration ${iter} to ${path.relative(process.cwd(), log)}`);
}
