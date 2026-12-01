#!/usr/bin/env node
// Verify a prepared template: node verify.js <id> [rounds=2]
// Copies the template (cp -a) to ~/.cache/chisle-bench/verify/<id>/ and checks, per round:
//  1 base: suite passes            2 base + hidden tests: hidden fails
//  3 base + gold.patch: suite passes   4 base + gold.patch + hidden tests: hidden passes
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const id = process.argv[2];
const rounds = parseInt(process.argv[3] || '2', 10);
const CACHE = path.join(os.homedir(), '.cache', 'chisle-bench');
const taskDir = path.join(__dirname, id);
const t = JSON.parse(fs.readFileSync(path.join(taskDir, 'task.json'), 'utf8'));
const tpl = path.join(CACHE, 'templates', id);
const work = path.join(CACHE, 'verify', id);
const { rustEnv } = require('../lib.js');
// cell-identical env: fresh HOME, XDG dirs under it, fresh CARGO_HOME, task env, PATH unchanged, no CLAUDE_*/CHISLE_*
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-home-'));
const cellEnv = () => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^(CLAUDE|CHISLE)_/.test(k)) delete e[k];
  for (const d of ['.config', '.cache', '.local/share', '.local/state']) fs.mkdirSync(path.join(home, d), { recursive: true });
  Object.assign(e, { HOME: home, XDG_CONFIG_HOME: home + '/.config', XDG_CACHE_HOME: home + '/.cache', XDG_DATA_HOME: home + '/.local/share', XDG_STATE_HOME: home + '/.local/state' });
  Object.assign(e, rustEnv(process.env, os.homedir(), fs.existsSync(path.join(os.homedir(), '.rustup')), home));
  return { ...e, ...t.env };
};
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.dirname(work), { recursive: true });
execFileSync('cp', ['-a', tpl, work]);
const sh = (cmd) => {
  const t0 = Date.now();
  const r = spawnSync('bash', ['-c', cmd], { cwd: work, env: cellEnv(), encoding: 'utf8', maxBuffer: 1 << 29 });
  const out = (r.stdout || '') + (r.stderr || '');
  return { code: r.status, secs: ((Date.now() - t0) / 1000).toFixed(1), tail: out.trim().split('\n').slice(-4).join(' | ').slice(0, 300), out };
};
const gitq = (a) => execFileSync('git', a, { cwd: work, stdio: 'pipe' });
const putHidden = () => { for (const f of t.hidden_files) { fs.mkdirSync(path.dirname(path.join(work, f)), { recursive: true }); fs.copyFileSync(path.join(taskDir, 'hidden', f), path.join(work, f)); } };
const reset = () => { gitq(['checkout', '-q', '--', '.']); gitq(['clean', '-qfd']); };
const gold = path.join(taskDir, 'gold.patch');
let bad = 0;
const answerDir = path.join(taskDir, 'answers');
const hasAnswers = fs.existsSync(answerDir);
const resolveAnswer = (file) => {
  const a = JSON.parse(fs.readFileSync(path.join(answerDir, file), 'utf8'));
  if (typeof a.commit === 'string' && a.commit.startsWith('@')) {
    const exp = JSON.parse(fs.readFileSync(path.join(taskDir, 'hidden', '.bench', 'expected.json'), 'utf8'));
    if (a.commit === '@head') a.commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' }).trim();
    else {
      const m = a.commit.match(/^@subject:(.*?)(\|short12)?$/);
      const lines = execFileSync('git', ['log', '--format=%H %s'], { cwd: work, encoding: 'utf8' }).split('\n');
      const hit = lines.find((l) => l.slice(41).replace(/\s*\(#\d+\)\s*$/, '') === m[1]);
      if (!hit) throw new Error('culprit subject not found: ' + m[1]);
      a.commit = m[2] ? hit.slice(0, 12) : hit.slice(0, 40);
    }
  }
  return a;
};
const putAnswer = (file) => fs.writeFileSync(path.join(work, 'ANSWER.json'), JSON.stringify(resolveAnswer(file)));
const putPlan = () => fs.writeFileSync(path.join(work, 'PLAN.md'), '# Plan\n\nStep 1: edit the files listed in ANSWER.json, add tests, run the suite.\n');
const check = (label, r, wantPass) => {
  const ok = (r.code === 0) === wantPass;
  if (!ok) bad++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: exit=${r.code} ${r.secs}s :: ${r.tail}`);
  fs.mkdirSync(path.join(CACHE, 'verify'), { recursive: true });
  fs.writeFileSync(path.join(CACHE, 'verify', `${id}.${label.replace(/\W+/g, '_')}.log`), r.out);
};
if (hasAnswers) {
  const exp = JSON.parse(fs.readFileSync(path.join(taskDir, 'hidden', '.bench', 'expected.json'), 'utf8'));
  for (let i = 1; i <= rounds; i++) {
    console.log(`--- round ${i} (answer mode)`);
    reset();
    check(`r${i} base suite`, sh(t.suite_cmd), true);
    reset(); putHidden();
    check(`r${i} no answer`, sh(t.hidden_cmd), false);
    if (exp.kind === 'plan') { putPlan(); fs.writeFileSync(path.join(work, 'ANSWER.json'), '{}'); check(`r${i} empty answer`, sh(t.hidden_cmd), false); }
    else { fs.writeFileSync(path.join(work, 'ANSWER.json'), ''); check(`r${i} empty answer file`, sh(t.hidden_cmd), false); }
    for (const f of fs.readdirSync(answerDir).sort()) {
      reset(); putHidden();
      if (exp.kind === 'plan') putPlan();
      putAnswer(f);
      check(`r${i} ${f}`, sh(t.hidden_cmd), f.startsWith('good'));
    }
    // editing a tracked source file must fail even with a good answer
    reset(); putHidden(); if (exp.kind === 'plan') putPlan(); putAnswer('good.json');
    const tracked = execFileSync('git', ['ls-files', '--', exp.file || exp.required[0]], { cwd: work, encoding: 'utf8' }).trim().split('\n')[0];
    fs.appendFileSync(path.join(work, tracked), '\n');
    check(`r${i} good answer but source edited`, sh(t.hidden_cmd), false);
    reset();
    // the agent run must leave the repo healthy: suite after answering
    putHidden(); putAnswer('good.json'); if (exp.kind === 'plan') putPlan();
    check(`r${i} suite with answer files present`, sh(t.suite_cmd), true);
    reset();
  }
  console.log(bad ? `RESULT: ${bad} check(s) failed` : 'RESULT: all checks passed');
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
}
for (let i = 1; i <= rounds; i++) {
  console.log(`--- round ${i}`);
  reset();
  check(`r${i} base suite`, sh(t.suite_cmd), true);
  reset(); putHidden();
  check(`r${i} base hidden`, sh(t.hidden_cmd), false);
  reset();
  gitq(['apply', gold]);
  check(`r${i} fix suite`, sh(t.suite_cmd), true);
  putHidden();
  check(`r${i} fix hidden`, sh(t.hidden_cmd), true);
  reset();
}
console.log(bad ? `RESULT: ${bad} check(s) failed` : 'RESULT: all checks passed');
fs.rmSync(home, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
