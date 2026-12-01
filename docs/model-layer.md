# Model layer (Clairic + Clef), design and API notes

Optional. Off unless Cloudflare credentials are present; `CHISLE_MODEL_LAYER=off`
turns it off even then. Every model failure path returns what the rule
pipeline (`transform()` in `hooks/chisle-compress-output.js`) would have
returned, so with the layer off or broken Chisle behaves exactly as before.

## Workers AI facts (verified against the live API on 2026-12-01)

REST: `POST https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run/<model-id>`,
headers `Authorization: Bearer $CLOUDFLARE_API_TOKEN`, `Content-Type: application/json`.
Response envelope: `{ "result": {...}, "success": true, "errors": [], "messages": [] }`.

| model id | body `model` | context | $ / M input tokens (output free) |
|---|---|---|---|
| `@cf/cloudflare/clairic` | `"clairic"` | 65,273 tokens, oversized requests rejected | 0.24 |
| `@cf/cloudflare/clairic-flash` | `"clairic-flash"` | same | 0.10 |
| `@cf/cloudflare/clef` | `"clef"` | 65,536, longer `state` silently truncated | 0.24 |
| `@cf/cloudflare/clef-flash` | `"clef-flash"` | 24,576, longer `state` silently truncated | 0.038 |

Clairic request `{model, state, fields}`; `state` is the text to read, `fields`
maps a name (`^[A-Za-z_][A-Za-z0-9_.\-]{0,63}$`) to `{type, instructions, ...}`.
Text answers are spans of `state`: `answers.<f> = {type:"text", value, span:[start,end] | null, confidence, p_null, valid, complete}`.
Lists: `{value:[...], spans:[...], confidences:[...], p_nulls:[...], confidence, p_null}`.
`result.truncated` is true when any answer is invalid/incomplete.
`result.usage = {state_tokens, schema_tokens, input_tokens, output_tokens, passes}`;
`input_tokens` (billed) counts every pass: each `text` field is its own pass over the whole state.

Clef request `{model, state, questions}`, 1–64 questions, each `{type, instructions, criteria?}`:
`noul` → `{type:"noul", noul: P(yes)}`; `choice` (criteria = map option → description, 2–255)
→ `{choice, probabilities, confidence}`; `score` (criteria = ordered array, 2–10)
→ `{score, legend, probabilities, confidence}`. `result.usage = {input_tokens, output_tokens}`.

Probe results on a 13.5k-char jest log with one failure (`/benchmarks/clairic-clef/probes.md` has the raw numbers):

- Clairic, two `text` fields (failure excerpt, summary): exact spans, confidence 0.81 / 0.93, 6.2 s, 21k input tokens.
- Clairic `list` of text excerpts: found 1 of 2 failures; `list` of line numbers: wrong and 36 s. Do not use lists for recall.
- Clef, one `noul` per 9-line block (38 blocks): failing blocks 0.96, others ≤ 0.25, 1.4 s, 11k tokens.
  Clef-flash on the same: failing block only 0.27. Use full Clef for block scoring.

## Pipeline for one oversized tool output

```
text ──rules (command filter + scrub)──► filtered ──elide──► ruleOut      (today's output)
                                   │
            filtered.length > CHISLE_MODEL_MIN_CHARS ?  no ──► ruleOut
                                   │ yes
       ┌─────────── in parallel ───┴──────────────┐
  Clef (blocks of filtered + "verbatim?" gate)   Clairic (text spans: key excerpt, outcome)
       └───────────────┬──────────────────────────┘
        union of: kept Clef blocks, Clairic spans (whole lines), must-keep lines,
        first/last lines; gaps marked; trailer with spill path + ask command
                       │
        shorter than ruleOut and safety checks pass ? ──► model output, else ruleOut
```

Safety rules (each is a test):

1. Any of: layer off, no credentials, HTTP error, `success:false`, timeout
   (`CHISLE_MODEL_TIMEOUT_MS`), malformed answer → `ruleOut` unchanged.
2. Clef gate `verbatim` (agent needs the whole output, e.g. file contents to edit) with P ≥ 0.5 → `ruleOut`.
3. Clairic answer with `confidence < CHISLE_CLAIRIC_MIN_CONF` or `p_null > CHISLE_CLAIRIC_MAX_PNULL`,
   `valid:false`, or a span whose text does not match `state` → that answer ignored.
   Clef block answers decide the output only when Clef succeeded; if neither model gave usable
   answers → `ruleOut`.
4. Must-keep: every line of `filtered` that the rules treat as signal — `SALVAGE_RE` error-like
   lines, stack frames (`at x (file:line)`, `File "x", line N`, Rust ` --> path:l:c`, Go
   `\tfile.go:N`, `path:l:c: error|warning|note`, `panicked at path:l:c`), test failure headers —
   is kept regardless of model answers. A bare `path:line` is not signal. If these lines alone
   overflow the cap (80), the selection is not trustworthy → `ruleOut`.
   The model can add lines, never remove these.
5. Search passthrough: output of the agent's own search/listing (any top-level segment of the
   command runs grep/egrep/rg/ag/ack/find/fd/ls/tree/`git grep`/`git ls-files`, or at least half the
   non-empty lines look like `path:line:` / `path-line-` grep hits, which also covers MCP proxy
   calls) is never trimmed → `ruleOut`.
6. Result must be shorter than `ruleOut` by `MIN_WIN`, else `ruleOut`.
7. Never applied to tools the rules never compress (Read/Edit/Write..., MCP read/edit-shaped tools).

Output shape:

```
<kept lines, in original order>
... [chisle: 412 lines omitted] ...
<kept lines>
[chisle: model layer kept 38 of 1,204 lines for the task. Full output: <spill> (grep it, do not re-run). Ask for more: node "<abs>/chisle-ask.js" "<spill>" "<question>"]
```

## Task state

The models need the task. `state` for Clef and `instructions` context for Clairic come from:

1. Claude Code hook payloads carry `transcript_path`: first user prompt (the task), latest user
   prompt, last assistant text/thinking (recent reasoning), capped.
2. Any hook that sees a payload (UserPromptSubmit `prompt`, PreToolUse/PostToolUse
   `transcript_path`) records it in `<stateDir>/chisle-model/context.json`, so processes without
   a payload (`chisle-run.js` runner, MCP proxy) can read the latest context (ignored when older
   than 2 h).
3. Always: tool name and command/arguments.

## Hook wiring

- `chisle-compress-output.js`: `main()` runs `processPayloadAsync` (Claude/Pi payloads; Copilot and
  OpenCode stay on the sync rules). It spills the original, calls `selectForTask` on the
  pre-elision text, and falls back to `processPayload`'s result. It also records context, only
  when the layer is enabled, so a disabled layer writes no extra state.
- `chisle-run.js`: the PreToolUse branch records context; the runner (`-- cmd`) runs the same
  selection on stdout+stderr combined. A selection goes to stdout with stderr empty; the exit
  code never changes.
- `chisle-mode-tracker.js` records context with the prompt; its output is unchanged.
- `chisle-ask.js <file> <question...>`: the command named in the trailer. Exit 0 with numbered
  lines, or exit 1 with the reason and a grep hint. Only regular files.
- Timeouts: the PostToolUse compress hook is 30 s (two parallel calls of up to
  `CHISLE_MODEL_TIMEOUT_MS`); the Bash PreToolUse hook stays 5 s (the runner runs inside the Bash call).
- Installed copies (Claude standalone, Antigravity, Copilot, OpenCode) include `chisle-model.js`;
  Claude standalone and Antigravity also include `chisle-ask.js`. The model is `require`d lazily,
  so a layout without it behaves as the layer being off.

## Clef tool selection (MCP proxy)

When the layer is on and a server's `tools/list` has more than `CHISLE_TOOLS_PRUNE_MIN` tools,
the proxy asks Clef one `noul` per tool ("needed for this task?") with the task context as
state, and lists only tools with P ≥ `CHISLE_TOOLS_KEEP_P` plus an added `chisle_all_tools`
tool. Calling `chisle_all_tools` (or any hidden tool by name) restores the full list and sends
`notifications/tools/list_changed`. No context, any Clef failure, or a hidden tool called by
name → full list. The proxy also adds `chisle_ask` (re-query a spill file; it only reads files
under the spill dir). Paginated lists are never pruned (the last page still gains `chisle_ask`).
With the layer on, `initialize` advertises `tools.listChanged`, and the next `tools/call` after
the stored task context is updated sends one `notifications/tools/list_changed` so the host
re-lists. Large `tools/call` results go through `selectForTask`; server→host lines are held in
order while a model call is pending.

Claude Code's built-in tool schemas cannot be changed from a hook, so in Claude Code Clef is
used for the compress/pass-through decision only.

## Config

| env | default | meaning |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | from `<configDir>/cloudflare.env` | credentials; absent → layer off |
| `CHISLE_MODEL_LAYER` | `on` when credentials exist | `off` disables |
| `CHISLE_MODEL_MIN_CHARS` | 2500 | filtered output size that triggers the models |
| `CHISLE_CLAIRIC_MIN_CHARS` | 12000 | below this filtered size only Clef runs (no Clairic call); at or above, Clef + Clairic in parallel |
| `CHISLE_MODEL_TIMEOUT_MS` | 12000 | per model call |
| `CHISLE_CLAIRIC_MODEL` / `CHISLE_CLEF_MODEL` | `clairic` / `clef` | model choice |
| `CHISLE_CLAIRIC_MIN_CONF`, `CHISLE_CLAIRIC_MAX_PNULL` | 0.3, 0.5 | Clairic answer gates |
| `CHISLE_CLEF_KEEP_P` | 0.35 | Clef block keep threshold |
| `CHISLE_MODEL_LOG` | `<stateDir>/chisle-model/calls.jsonl` | per-call log: ts, model, input_tokens, cost_usd, ms, outcome. Never the token. |
