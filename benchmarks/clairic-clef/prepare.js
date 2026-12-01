#!/usr/bin/env node
// Build benchmark task templates under ~/.cache/chisle-bench/templates/<id>/.
// Usage: node benchmarks/clairic-clef/prepare.js [--force] [ids...]
// Idempotent: a template whose .bench-template.json matches task.json is kept.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const CACHE = process.env.CHISLE_BENCH_CACHE || path.join(os.homedir(), '.cache', 'chisle-bench');
const TASKS = path.join(__dirname, 'tasks');
const args = process.argv.slice(2);
const force = args.includes('--force');
const wanted = args.filter((a) => !a.startsWith('--'));

const git = (cwd, a, opts = {}) =>
  execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const sh = (cmd, cwd, env) => {
  const r = spawnSync('bash', ['-c', cmd], { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`setup failed (${r.status}): ${cmd}`);
};
const sizeMB = (d) => Math.round(parseInt(execFileSync('du', ['-sk', d], { encoding: 'utf8' }), 10) / 1024);

function mirror(url) {
  const dir = path.join(CACHE, 'mirrors', url.replace(/^https?:\/\//, '').replace(/\.git$/, '').replace(/\//g, '__') + '.git');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    execFileSync('git', ['clone', '--bare', '-q', url, dir], { stdio: 'inherit' });
  }
  return dir;
}

function build(id) {
  const t = JSON.parse(fs.readFileSync(path.join(TASKS, id, 'task.json'), 'utf8'));
  const dest = path.join(CACHE, 'templates', id);
  const stamp = path.join(dest, '.bench-template.json');
  const key = JSON.stringify([t.base_commit, t.history, t.setup]);
  if (!force && fs.existsSync(stamp)) {
    const s = JSON.parse(fs.readFileSync(stamp, 'utf8'));
    if (s.key === key) {
      console.log(`${id}: up to date (${sizeMB(dest)} MB)`);
      return;
    }
  }
  fs.rmSync(dest, { recursive: true, force: true });
  const m = mirror(t.repo_url);
  try { git(m, ['cat-file', '-e', t.base_commit]); } catch { git(m, ['fetch', '-q', 'origin', '+refs/*:refs/*']); }
  git(m, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);

  fs.mkdirSync(dest, { recursive: true });
  git(dest, ['init', '-q', '-b', 'main']);
  git(dest, ['fetch', '-q', '--no-tags', m, t.base_commit]);

  const ident = { GIT_AUTHOR_NAME: 'bench', GIT_AUTHOR_EMAIL: 'bench@localhost', GIT_COMMITTER_NAME: 'bench', GIT_COMMITTER_EMAIL: 'bench@localhost' };
  let head;
  const map = {};
  if (t.history === 'squash') {
    const tree = git(dest, ['rev-parse', `${t.base_commit}^{tree}`]);
    head = git(dest, ['commit-tree', tree, '-m', 'base'], { env: { ...process.env, ...ident } });
    map[t.base_commit] = head;
  } else {
    const n = parseInt(t.history.split(':')[1], 10);
    const revs = git(dest, ['rev-list', '--reverse', '--first-parent', '-n', String(n), t.base_commit]).split('\n');
    let prev = null;
    for (const c of revs) {
      const f = git(dest, ['log', '-1', '--format=%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI', c]).split('\0');
      const msg = git(dest, ['log', '-1', '--format=%B', c]);
      const env = { ...process.env, GIT_AUTHOR_NAME: f[0], GIT_AUTHOR_EMAIL: f[1], GIT_AUTHOR_DATE: f[2], GIT_COMMITTER_NAME: f[3], GIT_COMMITTER_EMAIL: f[4], GIT_COMMITTER_DATE: f[5] };
      const a = ['commit-tree', `${c}^{tree}`, '-m', msg];
      if (prev) a.push('-p', prev);
      prev = git(dest, a, { env });
      map[c] = prev;
    }
    head = prev;
    // keep tags (lightweight) that point into the kept window
    for (const line of git(m, ['for-each-ref', '--format=%(refname:short) %(*objectname) %(objectname) %(objecttype)', 'refs/tags']).split('\n')) {
      const [name, peeled, obj, type] = line.split(' ');
      const target = type === 'tag' ? peeled : obj;
      if (map[target]) git(dest, ['tag', name, map[target]]);
    }
    // explicit tags for releases that live on another branch: {"8.2.0": "<sha in window>"}
    for (const [name, sha] of Object.entries(t.tag_map || {})) git(dest, ['tag', '-f', name, map[sha]]);
  }
  // diag-bisect tasks: record the template sha of the culprit commit (outside the template)
  const expPath = path.join(TASKS, id, 'hidden', '.bench', 'expected.json');
  if (fs.existsSync(expPath)) {
    const exp = JSON.parse(fs.readFileSync(expPath, 'utf8'));
    if (exp.culprit_original) {
      const cu = exp.culprit_original;
      let found = null;
      for (const c of Object.keys(map)) {
        const isAnc = (a, b) => { try { git(dest, ['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
        if (!isAnc(cu, c)) continue;
        let parent = null;
        try { parent = git(dest, ['rev-parse', '--verify', `${c}^1`]); } catch {}
        if (c === cu || !parent || !isAnc(cu, parent)) { found = c; break; }
      }
      if (!found) throw new Error('culprit commit not reachable inside the kept history');
      fs.mkdirSync(path.join(CACHE, 'answers'), { recursive: true });
      fs.writeFileSync(path.join(CACHE, 'answers', `${id}.json`), JSON.stringify({ id, culprit_original: cu, culprit_in_window: found, commit: map[found] }, null, 2));
    }
  }
  git(dest, ['update-ref', 'refs/heads/main', head]);
  fs.rmSync(path.join(dest, '.git', 'FETCH_HEAD'), { force: true });
  git(dest, ['reflog', 'expire', '--expire=now', '--all']);
  git(dest, ['gc', '-q', '--prune=now']);
  git(dest, ['checkout', '-q', '-f', 'main']);
  try { git(dest, ['remote', 'remove', 'origin']); } catch {}
  try { git(dest, ['cat-file', '-e', t.fix_commit]); throw new Error('fix commit still in object db'); }
  catch (e) { if (/still in/.test(e.message)) throw e; }

  // hidden files that do not exist at base must be absent
  for (const f of t.hidden_files || []) {
    try { git(dest, ['cat-file', '-e', `HEAD:${f}`]); } catch { fs.rmSync(path.join(dest, f), { force: true }); }
  }

  const exclude = path.join(dest, '.git', 'info', 'exclude');
  fs.appendFileSync(exclude, (t.git_exclude || []).join('\n') + '\n');
  for (const cmd of t.setup || []) sh(cmd, dest, t.env);
  git(dest, ['gc', '-q', '--prune=now']);
  fs.writeFileSync(stamp, JSON.stringify({ id, key, base_commit: t.base_commit, head: git(dest, ['rev-parse', 'HEAD']), history: t.history, created: new Date().toISOString() }, null, 2));
  fs.appendFileSync(exclude, '.bench-template.json\n');
  console.log(`${id}: built head=${git(dest, ['rev-parse', '--short', 'HEAD'])} size=${sizeMB(dest)} MB (.git ${sizeMB(path.join(dest, '.git'))} MB)`);
}

const ids = wanted.length ? wanted : fs.readdirSync(TASKS).filter((d) => fs.existsSync(path.join(TASKS, d, 'task.json')));
let failed = 0;
for (const id of ids) {
  try { build(id); } catch (e) { failed++; console.error(`${id}: FAILED ${e.message}`); }
}
process.exit(failed ? 1 : 0);
