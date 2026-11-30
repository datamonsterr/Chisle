#!/usr/bin/env node
// Live Workers AI smoke test. Skipped unless CHISLE_LIVE_TEST=1 or credentials exist
// (CLOUDFLARE_API_TOKEN in the environment or <configDir>/cloudflare.env).
// Quota/auth failures (http_429/401/403) skip: an account state, not a contract break.
// Two tiny calls (well under 2k input tokens). Run: node --test tests/test_model_live.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const M = require('../hooks/chisle-model');
const UNAVAILABLE = /^http_(429|401|403)$/;
const { getConfigDir } = require('../hooks/chisle-config');

const haveCreds = process.env.CHISLE_LIVE_TEST === '1' || !!process.env.CLOUDFLARE_API_TOKEN || fs.existsSync(path.join(getConfigDir(), 'cloudflare.env'));

test('live: one Clef noul call and one Clairic text call', { skip: !haveCreds && 'no Cloudflare credentials' }, async (t) => {
  const cfg = { ...M.config(), logPath: path.join(os.tmpdir(), 'chisle-model-live-' + process.pid + '.jsonl'), timeoutMs: 30000 };
  assert.equal(cfg.enabled, true, cfg.reason);

  const clef = await M.runModel('clef', {
    state: '[b0]\nall tests passed\n[b1]\nTypeError: x is undefined at app.js:3',
    questions: {
      b0: { type: 'noul', instructions: 'Does this block report an error?' },
      b1: { type: 'noul', instructions: 'Does this block report an error?' },
    },
  }, cfg, 'live-test');
  if (!clef.ok && UNAVAILABLE.test(clef.reason)) return t.skip('Workers AI unavailable: ' + clef.reason);
  assert.equal(clef.ok, true, clef.reason);
  assert.equal(typeof clef.result.answers.b0.noul, 'number');
  assert.equal(typeof clef.result.answers.b1.noul, 'number');
  assert.ok(clef.result.answers.b1.noul > clef.result.answers.b0.noul);

  const state = 'build started\nTypeError: x is undefined at app.js:3\nbuild finished';
  const clairic = await M.runModel('clairic', {
    state,
    fields: { key_excerpt: { type: 'text', instructions: 'Quote the error line verbatim.' } },
  }, cfg, 'live-test');
  if (!clairic.ok && UNAVAILABLE.test(clairic.reason)) return t.skip('Workers AI unavailable: ' + clairic.reason);
  assert.equal(clairic.ok, true, clairic.reason);
  const a = clairic.result.answers.key_excerpt;
  assert.equal(a.type, 'text');
  assert.ok(Array.isArray(a.span) && a.span.length === 2);
  assert.equal(state.slice(a.span[0], a.span[1]), a.value);
  try { fs.unlinkSync(cfg.logPath); } catch (e) {}
});
