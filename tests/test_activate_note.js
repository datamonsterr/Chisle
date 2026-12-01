// SessionStart batching note: appended only when the model layer is enabled.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'chisle-activate.js');
const NOTE = 'Tool output: independent read-only commands (searches, git log/show/diff, listings, test or build runs) may be combined into one Bash call, each preceded by `echo \'== <label>\'`. Long output is trimmed to what your current task needs; the trailer gives the full-output file and a command to ask it more.';
let tmp;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chisle-note-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function runHook(extra) {
  const env = {
    PATH: process.env.PATH, HOME: tmp, XDG_CONFIG_HOME: path.join(tmp, 'xdg'),
    CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), CHISLE_UPDATE_CHECK: '0', ...extra,
  };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ source: 'startup' }), env, cwd: tmp, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const CREDS = { CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' };
const count = (s) => s.split(NOTE).length - 1;

test('note appears exactly once when the model layer is enabled', () => {
  assert.equal(count(runHook(CREDS)), 1);
});

test('no credentials: output has no note', () => {
  assert.equal(count(runHook({})), 0);
});

test('layer off: output is byte-identical to the credential-less output', () => {
  const base = runHook({});
  assert.equal(runHook({ ...CREDS, CHISLE_MODEL_LAYER: 'off' }), base);
});

test('enabled output is the disabled output plus the note only', () => {
  const base = runHook({});
  assert.equal(runHook(CREDS).replace('\n\n' + NOTE, ''), base);
});
