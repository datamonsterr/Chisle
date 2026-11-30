#!/usr/bin/env node
'use strict';
// Stand-in for `claude -p` so the harness can be exercised without spending money.
// Fixes the toy bug, writes a transcript under $CLAUDE_CONFIG_DIR/projects and
// prints a result object. FAKE_CLAUDE_LEAK=1 makes it run `git fetch`;
// FAKE_CLAUDE_TAMPER=1 breaks the existing test (the grader must reset it);
// FAKE_CLAUDE_SECRET=1 echoes the OAuth token into stdout (redaction check).
const fs = require('fs');
const path = require('path');

const f = path.join(process.cwd(), 'src', 'sum.js');
fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('let i = 1', 'let i = 0'));
if (process.env.FAKE_CLAUDE_TAMPER) fs.writeFileSync(path.join('test', 'existing.test.js'), 'throw new Error("tampered");\n');

const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'fake');
fs.mkdirSync(dir, { recursive: true });
const cmd = process.env.FAKE_CLAUDE_LEAK ? 'git fetch origin' : 'cat src/sum.js';
const lines = [
  { message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: cmd } }] } },
  { message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
];
fs.writeFileSync(path.join(dir, 's.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
let secret = '';
if (process.env.FAKE_CLAUDE_SECRET) secret = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, '.credentials.json'), 'utf8')).claudeAiOauth.accessToken;
console.log(JSON.stringify({ type: 'result', is_error: false, num_turns: 2, result: 'fixed ' + secret, total_cost_usd: 0.01,
  usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 } }));
