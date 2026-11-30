#!/usr/bin/env node
'use strict';
// Verifies the freeze: FROZEN holds a commit hash, and the task set, the
// runner and the preparer are byte-identical to that commit.
//   node check-frozen.js            exit 0 = frozen, 1 = not
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const PATHS = ['benchmarks/clairic-clef/tasks', 'benchmarks/clairic-clef/run.js', 'benchmarks/clairic-clef/prepare.js', 'benchmarks/clairic-clef/lib.js'];

function checkFrozen(root = path.join(HERE, '..', '..'), frozenFile = path.join(root, 'benchmarks/clairic-clef/FROZEN')) {
  let hash;
  try { hash = fs.readFileSync(frozenFile, 'utf8').trim(); } catch (_) { return { ok: false, reason: `${path.relative(root, frozenFile)} missing: nothing has been frozen` }; }
  if (!/^[0-9a-f]{7,40}$/i.test(hash)) return { ok: false, reason: `FROZEN does not hold a commit hash: ${JSON.stringify(hash.slice(0, 40))}` };
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try { git('cat-file', '-e', `${hash}^{commit}`); } catch (_) { return { ok: false, reason: `FROZEN commit ${hash} not found in this repo` }; }
  let diff;
  try { diff = git('diff', '--stat', hash, '--', ...PATHS); } catch (e) { return { ok: false, reason: `git diff failed: ${String(e.message).slice(0, 200)}` }; }
  // Untracked files under tasks/ are changes too (git diff ignores them).
  let untracked = '';
  try { untracked = git('ls-files', '--others', '--exclude-standard', '--', ...PATHS).trim(); } catch (_) {}
  if (diff.trim() || untracked) {
    return { ok: false, reason: `frozen files changed since ${hash}:\n${diff.trim()}${untracked ? '\nuntracked:\n' + untracked : ''}` };
  }
  return { ok: true, hash };
}

module.exports = { checkFrozen, PATHS };

if (require.main === module) {
  const r = checkFrozen();
  if (r.ok) console.log(`frozen at ${r.hash}`);
  else console.error(`NOT FROZEN: ${r.reason}`);
  process.exit(r.ok ? 0 : 1);
}
