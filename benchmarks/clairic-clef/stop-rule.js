#!/usr/bin/env node
'use strict';
// Stop rule for the optimization loop.
//   node stop-rule.js --baseline-pass-rate 0.8 [--log iterations.json]
// iterations.json: [{iter, commit, raw_dir, cost_per_task, pass_rate, spend_usd}]
// Exit 0 = continue, 3 = stop. Prints the decision, the rule that fired and the revert flag.
const fs = require('fs');
const path = require('path');

const RULES = { maxIterations: 15, budgetUsd: 150, staleWindow: 4, staleImprovement: 0.02 };

function evaluate(iterations, baselinePassRate, rules = RULES) {
  const its = [...iterations].sort((a, b) => a.iter - b.iter);
  const fired = [];
  let revert = false;
  if (!its.length) return { decision: 'continue', rules: [], revert, detail: ['no iterations yet'] };

  const spend = its.reduce((s, i) => s + (Number(i.spend_usd) || 0), 0);
  if (spend > rules.budgetUsd) fired.push({ rule: 'budget', why: `cumulative spend $${spend.toFixed(2)} > $${rules.budgetUsd}` });
  if (its.length >= rules.maxIterations) fired.push({ rule: 'max-iterations', why: `${its.length} iterations done (max ${rules.maxIterations})` });

  // Stale: the running best cost_per_task improved < 2% in each of the last 4 iterations.
  // A null cost (no run passed) is infinitely bad; it never improves the best.
  const cost = (i) => (typeof i.cost_per_task === 'number' && Number.isFinite(i.cost_per_task) ? i.cost_per_task : Infinity);
  const best = []; let b = Infinity;
  for (const i of its) { b = Math.min(b, cost(i)); best.push(b); }
  if (its.length > rules.staleWindow) {
    let stale = true;
    for (let k = its.length - rules.staleWindow; k < its.length; k++) {
      const prev = best[k - 1], cur = best[k];
      const improved = prev === Infinity ? cur < Infinity : (prev - cur) / prev >= rules.staleImprovement;
      if (improved) { stale = false; break; }
    }
    if (stale) fired.push({ rule: 'stale', why: `best cost_per_task improved < ${rules.staleImprovement * 100}% for ${rules.staleWindow} consecutive iterations (best $${best[best.length - 1] === Infinity ? 'n/a' : best[best.length - 1].toFixed(4)})` });
  }

  const last = its[its.length - 1];
  if (typeof baselinePassRate === 'number' && typeof last.pass_rate === 'number' && last.pass_rate < baselinePassRate) revert = true;

  return {
    decision: fired.length ? 'stop' : 'continue',
    rules: fired,
    revert,
    detail: [`iterations ${its.length}`, `spend $${spend.toFixed(2)}`, `last pass_rate ${last.pass_rate} vs baseline A ${baselinePassRate}`],
  };
}

module.exports = { evaluate, RULES };

if (require.main === module) {
  const a = process.argv.slice(2);
  const arg = (n, d) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
  const log = path.resolve(arg('--log', path.join(__dirname, 'iterations.json')));
  const base = arg('--baseline-pass-rate');
  if (base === undefined) { console.error('usage: stop-rule.js --baseline-pass-rate <0..1> [--log iterations.json]'); process.exit(2); }
  const r = evaluate(JSON.parse(fs.readFileSync(log, 'utf8')), Number(base));
  console.log(`decision: ${r.decision}`);
  for (const f of r.rules) console.log(`rule: ${f.rule} (${f.why})`);
  if (r.revert) console.log('flag: REVERT, pass rate of C is below baseline A');
  console.log(r.detail.join('; '));
  process.exit(r.decision === 'stop' ? 3 : 0);
}
