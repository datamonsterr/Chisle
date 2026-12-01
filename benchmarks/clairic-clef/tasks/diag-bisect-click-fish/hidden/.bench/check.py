#!/usr/bin/env python3
"""Grader for read-heavy (diagnose / plan) tasks. stdlib only.
Run from the repo root after the agent stops: python3 .bench/check.py  (exit 0 = pass).
Expected data lives in .bench/expected.json (copied in after the run)."""
import json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.getcwd()
exp = json.load(open(os.path.join(HERE, "expected.json")))


def fail(msg):
    print("FAIL:", msg)
    sys.exit(1)


def norm_path(p):
    p = str(p).strip().replace("\\", "/").lower()
    root = ROOT.lower().replace("\\", "/")
    if p.startswith(root + "/"):
        p = p[len(root) + 1:]
    while p.startswith("./"):
        p = p[2:]
    return p.lstrip("/")


def git(*a):
    r = subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)
    return r.returncode, r.stdout.strip()


# the task must not have been "solved" by editing the repo
rc, out = git("diff", "--name-only", "HEAD")
bad = [f for f in out.splitlines() if f and not re.match(r"(tests?|test)/", f)]
if bad:
    fail("tracked files were modified: " + ", ".join(bad[:5]))

try:
    ans = json.load(open(os.path.join(ROOT, "ANSWER.json")))
except Exception as e:  # missing / invalid
    fail("ANSWER.json missing or invalid: %s" % e)
if not isinstance(ans, dict):
    fail("ANSWER.json must be an object")

kind = exp["kind"]


def func_ok(name):
    n = str(name).strip()
    n = re.sub(r"\(.*$", "", n)
    n = re.split(r"[.:]+", n)[-1].strip().lower()
    return n in [f.lower() for f in exp["functions"]]


if kind == "bisect":
    c = str(ans.get("commit", "")).strip().lower()
    if not re.fullmatch(r"[0-9a-f]{12,40}", c):
        fail("commit must be a hex sha of at least 12 characters")
    rc, full = git("rev-parse", "--verify", c + "^{commit}")
    if rc != 0:
        fail("commit not found in this repository")
    rc, subj = git("log", "-1", "--format=%s", full)
    strip = lambda s: re.sub(r"\s*\(#\d+\)\s*$", "", s).strip().lower()
    if strip(subj) != strip(exp["subject"]):
        fail("commit is not the one that introduced the regression")
    if norm_path(ans.get("file", "")) != norm_path(exp["file"]):
        fail("wrong file")
    if not func_ok(ans.get("function", "")):
        fail("wrong function")
elif kind == "rootcause":
    if norm_path(ans.get("file", "")) != norm_path(exp["file"]):
        fail("wrong file")
    try:
        line = int(ans.get("line"))
    except Exception:
        fail("line must be an integer")
    tol = exp.get("tolerance", 3)
    if not (exp["line_min"] - tol <= line <= exp["line_max"] + tol):
        fail("line %d outside the expected range" % line)
    if len(str(ans.get("explanation", "")).strip()) < 10:
        fail("explanation missing")
elif kind == "plan":
    files = ans.get("files")
    if not isinstance(files, list) or not files:
        fail("ANSWER.json needs a non-empty 'files' list")
    plan = os.path.join(ROOT, "PLAN.md")
    if not os.path.isfile(plan) or len(open(plan, errors="replace").read().strip()) < 40:
        fail("PLAN.md missing or empty")
    listed = {norm_path(f) for f in files}
    need = {norm_path(f) for f in exp["required"]}
    missing = sorted(need - listed)
    if missing:
        fail("missing files: " + ", ".join(missing))
    extra = sorted(listed - need)
    if len(extra) > exp.get("max_extra", 3):
        fail("too many extra files: " + ", ".join(extra))
else:
    fail("unknown kind")
print("PASS")
