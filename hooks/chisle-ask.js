#!/usr/bin/env node
// chisle — ask a question about a spilled tool output (optional model layer).
//   node chisle-ask.js <file> <question...>
// Prints the matching lines (numbered), exit 0; on failure prints the reason and
// a grep fallback, exit 1.

const fs = require('fs');
const { getClaudeDir } = require('./chisle-config');

async function main(argv) {
  const [file, ...words] = argv;
  const question = words.join(' ').trim();
  if (!file || !question) { process.stderr.write('usage: chisle-ask.js <file> <question...>\n'); return 1; }
  let st;
  try { st = fs.statSync(file); } catch (e) { st = null; }
  if (!st || !st.isFile()) { process.stderr.write(`chisle-ask: not a regular file: ${file}\n`); return 1; }
  try {
    const M = require('./chisle-model');
    const r = await M.ask({
      file, question, cfg: M.config(),
      context: M.readContext({ stateDir: process.env.CHISLE_STATE_DIR || getClaudeDir() }),
    });
    if (r.ok) { process.stdout.write(r.text + '\n'); return 0; }
    process.stdout.write(`chisle-ask: ${r.reason}\n`);
    return 1;
  } catch (e) {
    process.stdout.write(`chisle-ask: error. Fall back to: grep -n -i ${JSON.stringify(file)}\n`);
    return 1;
  }
}

if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; });

module.exports = { main };
