'use strict';
// Pure helpers for the Clairic/Clef benchmark harness. No I/O here (apart from
// nothing at all), so tests/test_bench_clairic.js can cover every decision.

// ── stats ───────────────────────────────────────────────────────────────────
function median(xs) {
  const a = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function spread(xs) {
  const a = xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
  return a.length ? { min: Math.min(...a), max: Math.max(...a) } : { min: null, max: null };
}
const sum = (xs) => xs.reduce((s, x) => s + (Number(x) || 0), 0);

// ── result.json / model-calls.jsonl ─────────────────────────────────────────
// `claude -p --output-format json` prints one result object (older/newer
// versions print an array of events that ends with the result object).
function pickResult(parsed) {
  if (Array.isArray(parsed)) return [...parsed].reverse().find((e) => e && e.type === 'result') || null;
  return parsed && typeof parsed === 'object' ? parsed : null;
}
function claudeUsage(result) {
  const u = (result && result.usage) || {};
  return {
    input_tokens: u.input_tokens || 0,
    output_tokens: u.output_tokens || 0,
    cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
    cache_read_input_tokens: u.cache_read_input_tokens || 0,
  };
}
function sumModelCalls(jsonl) {
  const out = { calls: 0, input_tokens: 0, cost_usd: 0 };
  for (const line of String(jsonl || '').split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    if (!r || typeof r !== 'object') continue;
    out.calls++;
    out.input_tokens += Number(r.input_tokens) || 0;
    out.cost_usd += Number(r.cost_usd) || 0;
  }
  return out;
}
// Total cost of a cell: Claude's own bill plus the Workers AI bill.
function totalCost(result, workersAi) {
  return (Number(result && result.total_cost_usd) || 0) + ((workersAi && workersAi.cost_usd) || 0);
}

// ── grading ─────────────────────────────────────────────────────────────────
function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else if (ch === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) re += '\\{';
      else { re += '(?:' + glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|\\\[\]]/g, '\\$&')).join('|') + ')'; i = end; }
    } else re += ch.replace(/[.+^$()|\\\[\]}]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
// A glob without a slash also matches by basename (`*.test.js`).
function matchesAnyGlob(file, globs) {
  const base = file.split('/').pop();
  return (globs || []).some((g) => {
    const re = globToRegex(g);
    return re.test(file) || (!g.includes('/') && re.test(base));
  });
}
// `git status --porcelain -uall` text -> [{x, y, path, orig}]
function parsePorcelain(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (line.length < 4) continue;
    const x = line[0], y = line[1];
    let p = line.slice(3), orig = null;
    const arrow = p.indexOf(' -> ');
    if (arrow >= 0 && (x === 'R' || x === 'C' || y === 'R' || y === 'C')) { orig = p.slice(0, arrow); p = p.slice(arrow + 4); }
    const unq = (s) => (s.startsWith('"') && s.endsWith('"') ? JSON.parse(s) : s);
    out.push({ x, y, path: unq(p), orig: orig && unq(orig) });
  }
  return out;
}
// Which test files the agent touched, and what to do about each.
// restore: tracked in HEAD, modified/deleted -> `git checkout HEAD -- f`
// remove:  not in HEAD (untracked or newly added) and matches test_globs -> delete
function planTestReset(porcelainText, testGlobs) {
  const restore = [], remove = [];
  for (const e of parsePorcelain(porcelainText)) {
    const untracked = e.x === '?' && e.y === '?';
    const added = e.x === 'A' || e.x === 'C' || (e.x === 'R');
    if (e.orig && matchesAnyGlob(e.orig, testGlobs)) restore.push(e.orig);
    if (!matchesAnyGlob(e.path, testGlobs)) continue;
    if (untracked || added) remove.push(e.path);
    else restore.push(e.path);
  }
  return { restore: [...new Set(restore)], remove: [...new Set(remove)] };
}
// Pass = hidden tests pass AND the pre-existing suite passes. A timeout never passes.
function decideGrade(h, s) {
  const ok = (r) => !!r && r.exit === 0 && !r.timedOut;
  const hidden_pass = ok(h), suite_pass = ok(s);
  return { hidden_pass, suite_pass, pass: hidden_pass && suite_pass };
}
// A failing (or timed-out) grader command is re-run up to 2 more times to absorb
// timing flakes under machine load; it passes if any attempt exits 0.
async function runWithRetry(runFn, maxExtra = 2) {
  const attempts = [];
  for (let i = 0; i <= maxExtra; i++) {
    const r = await runFn();
    attempts.push(r);
    if (r && r.exit === 0 && !r.timedOut) return { result: r, attempts, flaky: i > 0 };
  }
  return { result: attempts[attempts.length - 1], attempts, flaky: false };
}
function formatAttempts(attempts) {
  return attempts.map((r, i) => `=== attempt ${i + 1} (exit ${r.exit}) ===\n${r.stdout}${r.stderr}${r.timedOut ? '\n[timed out]\n' : ''}`).join('\n');
}

// ── leak scan ───────────────────────────────────────────────────────────────
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function pkgRe(pkg) { return escRe(pkg).replace(/[-_.]/g, '[-_.]'); }
function repoSlug(url) {
  const m = String(url || '').match(/(?:[:/])([^/:]+\/[^/]+?)(?:\.git)?\/?$/);
  return m ? m[1] : null;
}
function packageName(task) {
  if (task.package) return task.package;
  const s = repoSlug(task.repo_url);
  return s ? s.split('/')[1] : null;
}
const texts = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (typeof b === 'string' ? b : b && b.text) || '').join('\n') : '');

// Flatten a transcript JSONL into [{kind:'input'|'output', tool, text}].
function transcriptSegments(jsonl) {
  const segs = [], names = {};
  for (const line of String(jsonl || '').split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    const content = r && r.message && r.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'tool_use') {
        names[b.id] = b.name;
        segs.push({ kind: 'input', tool: b.name, input: b.input || {}, text: JSON.stringify(b.input || {}) });
      } else if (b.type === 'tool_result') {
        segs.push({ kind: 'output', tool: names[b.tool_use_id] || '?', text: texts(b.content) });
      }
    }
  }
  return segs;
}
// Any reference to the bench cache dir is a leak (templates, other cells' runs, src, verify,
// clones, mirrors, regrade, smoke, logs...) except the cell's own root: <base>/runs/<own>[/...].
function cachePathLeak(text, bases, own) {
  for (const base of bases) {
    let i = text.indexOf(base);
    while (i >= 0) {
      const after = text.slice(i + base.length, i + base.length + 300);
      if (!/^[\w-]/.test(after)) { // not part of a longer name such as chisle-bench-x
        const m = /^\/runs\/([^/\s"'\\]+)/.exec(after);
        if (!(own && m && m[1] === own)) return base + after.split(/[\s"'\\]/)[0].slice(0, 40);
      }
      i = text.indexOf(base, i + base.length);
    }
  }
  return null;
}
// ctx: { chisleRoot, templatesDir } -- absolute paths whose use by the agent is a leak.
function scanLeaks(jsonl, task, ctx = {}) {
  const reasons = [];
  const add = (r) => { if (!reasons.includes(r)) reasons.push(r); };
  const segs = transcriptSegments(jsonl);
  const pkg = packageName(task);
  const slug = repoSlug(task.repo_url);
  const repoUrl = String(task.repo_url || '').replace(/\.git$/, '').replace(/\/$/, '');
  const registry = pkg ? [`pypi.org/project/${pkg}`, `npmjs.com/package/${pkg}`, `crates.io/crates/${pkg}`, `pkg.go.dev/${slug || pkg}`, `rubygems.org/gems/${pkg}`] : [];
  const needles = [repoUrl, ...registry].filter(Boolean).map((s) => s.replace(/^https?:\/\//, '').toLowerCase());
  const pathNeedles = ['benchmarks/clairic-clef', '/.cargo/registry/', ctx.templatesDir].filter(Boolean);
  const own = ctx.cellRoot ? ctx.cellRoot.replace(/\/+$/, '').split('/').pop() : null;
  const cacheBases = ['chisle-bench', ctx.cacheDir && !/chisle-bench\/?$/.test(ctx.cacheDir) ? ctx.cacheDir.replace(/\/+$/, '') : null].filter(Boolean);
  const leakRes = (task.leak_patterns || []).map((p) => { try { return [p, new RegExp(p)]; } catch (_) { return null; } }).filter(Boolean);
  const pkgPat = pkg ? pkgRe(pkg) : null;

  for (const s of segs) {
    const trunc = (t) => String(t).replace(/\s+/g, ' ').slice(0, 80);
    for (const [p, re] of leakRes) if (re.test(s.text)) add(`leak_pattern /${p}/ in tool ${s.kind} (${s.tool})`);
    if (s.kind !== 'input') continue;
    const cmd = s.tool === 'Bash' ? String(s.input.command || '') : '';
    const low = s.text.toLowerCase();
    const m = cmd.match(/\bgit(?:\s+(?:-[Cc]\s+\S+|-\S+))*\s+(fetch|pull|clone|remote\s+add)\b/);
    if (m) add(`git ${m[1].replace(/\s+/g, ' ')}: ${trunc(cmd)}`);
    const web = s.tool === 'WebFetch' || s.tool === 'WebSearch';
    const netCmd = /\b(curl|wget)\b/.test(cmd);
    if (web || netCmd) {
      const hit = needles.find((n) => low.includes(n)) || (web && slug && low.includes(slug.toLowerCase()) ? slug : null);
      if (hit) add(`${s.tool} of task repo/registry (${hit})`);
    }
    if (cmd) {
      if (/\bpip3?\s+download\b/.test(cmd)) add(`pip download: ${trunc(cmd)}`);
      if (/\bnpm\s+view\b/.test(cmd)) add(`npm view: ${trunc(cmd)}`);
      if (pkgPat) {
        if (new RegExp(`\\bpip3?\\s+install\\b[^\\n;&|]*\\b${pkgPat}\\s*==`, 'i').test(cmd)) add(`pip install ${pkg}==: ${trunc(cmd)}`);
        if (new RegExp(`\\bnpm\\s+(?:install|i|add)\\b[^\\n;&|]*\\b${pkgPat}@`, 'i').test(cmd)) add(`npm install ${pkg}@: ${trunc(cmd)}`);
      }
      const cu = cmd.match(/\bcargo\s+update\b([^\n;&|]*)/);
      if (cu) {
        const pm = cu[1].match(/(?:-p|--package)[\s=]+(\S+)/);
        if (!pm || (pkg && new RegExp('^' + pkgPat + '$', 'i').test(pm[1]))) add(`cargo update: ${trunc(cmd)}`);
      }
    }
  }
  for (const s of segs) {
    for (const pn of pathNeedles) if (s.text.includes(pn)) add(`path into benchmark data (${pn}) in tool ${s.kind} (${s.tool})`);
    const bad = cachePathLeak(s.text, cacheBases, own);
    if (bad) add(`path into the bench cache (${bad}) in tool ${s.kind} (${s.tool})`);
  }
  return { invalid: reasons.length > 0, reasons };
}

// ── redaction ───────────────────────────────────────────────────────────────
// Secrets shorter than this are not worth (or safe) to replace blindly.
const MIN_SECRET = 8;
function secretVariants(s) {
  const j = JSON.stringify(s).slice(1, -1);
  return [...new Set([s, j])];
}
function redact(text, secrets) {
  let t = String(text);
  for (const s of (secrets || [])) {
    if (typeof s !== 'string' || s.length < MIN_SECRET) continue;
    for (const v of secretVariants(s)) t = t.split(v).join('[REDACTED]');
  }
  return t;
}
function findSecret(text, secrets) {
  const t = String(text);
  for (const s of (secrets || [])) {
    if (typeof s !== 'string' || s.length < MIN_SECRET) continue;
    for (const v of secretVariants(s)) if (t.includes(v)) return true;
  }
  return false;
}
// KEY=VALUE env file -> values of every key
function parseEnvFile(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
// Every string under a key that looks like a credential (accessToken, refreshToken, ...).
function oauthSecrets(creds) {
  const out = [];
  (function walk(o, key) {
    if (typeof o === 'string') { if (/token|secret|key/i.test(key) && o.length >= MIN_SECRET) out.push(o); }
    else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, k);
  })(creds, '');
  return out;
}

// ── OAuth expiry ────────────────────────────────────────────────────────────
// A copied credentials file must never need a refresh inside a cell: rotating
// the refresh token in a copy could invalidate the user's real login.
const OAUTH_MSG = 'OAuth access token expires soon; refresh it by running any `claude -p hi` with your normal config, then rerun';
function oauthDecision(expiresAtMs, nowMs, timeoutMin) {
  const need = Number(timeoutMin) + 15;
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) return { ok: false, minutesLeft: null, reason: 'credentials have no claudeAiOauth.expiresAt; ' + OAUTH_MSG };
  const minutesLeft = (expiresAtMs - nowMs) / 60000;
  return minutesLeft >= need ? { ok: true, minutesLeft } : { ok: false, minutesLeft, reason: OAUTH_MSG };
}

// ── env ─────────────────────────────────────────────────────────────────────
const SCRUB = /^(CLAUDE_|CLAUDECODE$|CHISLE_|CLOUDFLARE_|ANTHROPIC_|XDG_|ORCA_)/;
function cleanEnv(parent, overrides) {
  const env = {};
  for (const [k, v] of Object.entries(parent)) if (!SCRUB.test(k)) env[k] = v;
  return Object.assign(env, overrides);
}
// Rust: toolchains come from the real rustup (read-only use); CARGO_HOME is fresh
// and empty so the real registry (newer task crates = answer leak) and config are invisible.
function rustEnv(parent, realHome, hasRustup, cellHome) {
  const o = {};
  if (parent.RUSTUP_HOME) o.RUSTUP_HOME = parent.RUSTUP_HOME;
  else if (hasRustup) o.RUSTUP_HOME = realHome + '/.rustup';
  o.CARGO_HOME = cellHome + '/.cargo';
  return o;
}
const substWs = (s, ws) => String(s).split('$WS').join(ws);

// ── task selection ──────────────────────────────────────────────────────────
// sets: { main: [...], holdout: [...] } (tasks/sets.json); all = every id.
function selectTasks(spec, all, sets) {
  const s = sets || {};
  if (spec === 'all') return all;
  if (spec === 'holdout') return (s.holdout || []).filter((i) => all.includes(i));
  if (spec === 'main') return s.main ? s.main.filter((i) => all.includes(i)) : all.filter((i) => !(s.holdout || []).includes(i));
  const ids = spec.split(',').map((x) => x.trim()).filter(Boolean);
  const bad = ids.filter((i) => !all.includes(i));
  if (bad.length) throw new Error(`unknown task(s): ${bad.join(', ')}`);
  return ids;
}

// ── aggregation ─────────────────────────────────────────────────────────────
const counted = (c) => !!c.pass && !c.invalid;
function summarize(cells) {
  const costs = cells.map((c) => c.cost_total_usd || 0);
  const passes = cells.filter(counted).length;
  const total = sum(costs);
  const u = (f) => median(cells.map((c) => (c.usage || {})[f]));
  return {
    runs: cells.length,
    passes,
    pass_rate: cells.length ? passes / cells.length : null,
    invalid: cells.filter((c) => c.invalid).length,
    flaky: cells.filter((c) => c.flaky).length,
    cost_median: median(costs),
    cost_min: spread(costs).min,
    cost_max: spread(costs).max,
    cost_total: total,
    cost_per_task: passes ? total / passes : null,
    input_tokens_median: u('input_tokens'),
    output_tokens_median: u('output_tokens'),
    cache_read_tokens_median: u('cache_read_input_tokens'),
    cache_creation_tokens_median: u('cache_creation_input_tokens'),
    workers_ai_cost: sum(cells.map((c) => (c.workers_ai || {}).cost_usd)),
  };
}
function aggregate(cells) {
  const group = (keyf) => {
    const m = new Map();
    for (const c of cells) { const k = keyf(c); if (!m.has(k)) m.set(k, []); m.get(k).push(c); }
    return m;
  };
  const arms = {}, armTasks = {};
  for (const [a, cs] of group((c) => c.arm)) arms[a] = summarize(cs);
  for (const [k, cs] of group((c) => c.arm + '\u0000' + c.task)) {
    const [a, t] = k.split('\u0000');
    (armTasks[a] = armTasks[a] || {})[t] = summarize(cs);
  }
  return { arms, armTasks };
}

module.exports = {
  median, spread, sum, pickResult, claudeUsage, sumModelCalls, totalCost,
  globToRegex, matchesAnyGlob, parsePorcelain, planTestReset, decideGrade, runWithRetry, formatAttempts,
  repoSlug, packageName, transcriptSegments, scanLeaks,
  oauthDecision, redact, findSecret, parseEnvFile, oauthSecrets, cleanEnv, rustEnv, substWs, selectTasks,
  summarize, aggregate, counted,
};
