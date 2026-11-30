#!/usr/bin/env node
'use strict';
// One tiny live Clef-flash call with the real credentials. Exit 1 with the reason
// if it is not ok (quota, auth, network); run before each iteration.
const path = require('path');
const M = require(path.join(__dirname, '..', '..', 'hooks', 'chisle-model.js'));

(async () => {
  const cfg = M.config();
  if (!cfg.enabled) { console.error(`precheck FAILED: ${cfg.reason}`); process.exit(1); }
  cfg.logPath = null; // do not write to any model-call log
  const r = await M.runModel('clef-flash', { state: 'The build finished without errors.', questions: { q0: { type: 'noul', instructions: 'Does the text report a failure?' } } }, cfg, 'precheck');
  if (!r.ok) { console.error(`precheck FAILED: ${r.reason}`); process.exit(1); }
  console.log(`precheck ok (clef-flash, ${r.ms} ms, ${r.inputTokens} input tokens)`);
})();
