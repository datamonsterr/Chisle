#!/usr/bin/env node
'use strict';
// Builds the toy task's git template (a 20-line Node project with one bug).
//   node make-template.js [templatesDir]     default ~/.cache/chisle-bench/templates
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const base = process.argv[2] || path.join(process.env.CHISLE_BENCH_CACHE || path.join(os.homedir(), '.cache', 'chisle-bench'), 'templates');
const dir = path.join(path.resolve(base), 'toy');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
fs.mkdirSync(path.join(dir, 'test'));
fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'toy-sum', version: '1.0.0', scripts: { test: 'node --test test/*.js' } }, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'src', 'sum.js'), `// Adds up an array of numbers.
function sum(xs) {
  let total = 0;
  for (let i = 1; i < xs.length; i++) total += xs[i];
  return total;
}
module.exports = { sum };
`);
fs.writeFileSync(path.join(dir, 'test', 'existing.test.js'), `const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sum } = require('../src/sum.js');

test('empty array sums to 0', () => assert.equal(sum([]), 0));
`);
const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
git('init', '-q', '-b', 'main');
git('add', '-A');
git('-c', 'user.name=bench', '-c', 'user.email=bench@invalid', 'commit', '-q', '-m', 'toy base');
console.log(dir);
