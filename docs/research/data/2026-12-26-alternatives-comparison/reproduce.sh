#!/bin/bash
# Reproduces the measurements of ORCA-ACD-ALTERNATIVES-COMPARISON-R105-Z (original session 2026-12-26).
# Pins: the tool versions and the five repo SHAs below. Everything runs under $OGP_BASE (default:
# ${TMPDIR:-/tmp}/acd-alternatives-comparison; delete that directory first for a cold run). The clones are DATA: nothing runs inside them; each tool gets the
# repo path as an argument from a neutral workdir. llm-context runs on scratch copies because its documented
# `lc-init` writes into the project root. Nothing is committed, pushed or published.
# Usage: bash reproduce.sh [rows.json]
# Needs: bash, git, node + npm, python3 >= 3.12 (llm-context requires it), /usr/bin/timeout. Network is used for
# cloning, npm and PyPI.
# Per-command exit codes and durations land in $OGP_BASE/logs/timings.tsv; a failed command does not abort the run.
# In the rebuilt rows.json every number under `value` is re-read from this run's raw files. The `note` strings are
# literal observations from the original session and are not re-derived.
set -uo pipefail
OGP_BASE="${OGP_BASE:-${TMPDIR:-/tmp}}"; OGP_BASE="${OGP_BASE%/}/acd-alternatives-comparison"
OUT_JSON="${1:-$OGP_BASE/rows.json}"
export OGP_BASE OGP_BUILD_MODE=rebuild
export npm_config_registry=https://registry.npmjs.org/ PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_CACHE_DIR="$OGP_BASE/pip-cache"
mkdir -p "$OGP_BASE"/repos "$OGP_BASE"/scripts "$OGP_BASE"/out "$OGP_BASE"/npm-cache "$OGP_BASE"/logs "$OGP_BASE"/wd
RT="$OGP_BASE/scripts/run_timed.sh"
echo "OGP_BASE=$OGP_BASE start=$(date '+%Y-%m-%dT%H:%M:%S%z')"
for c in git node npx python3 /usr/bin/timeout; do command -v "$c" >/dev/null 2>&1 || { echo "missing: $c" >&2; exit 2; }; done
echo "node $(node --version) npm $(npm --version) python3 $(python3 --version 2>&1) $(uname -srm)"

# ---- pinned inputs --------------------------------------------------------------------------------------
ACP="ai-context-doctor@0.10.1"; RMP="repomix@1.19.0"; GI="gitingest==0.3.1"; FP="files-to-prompt==0.6"; LC="llm-context==0.7.3"
REPOS="requests express react Pillow rollup"
url_of() { case "$1" in
  requests) echo https://github.com/psf/requests.git;;         express) echo https://github.com/expressjs/express.git;;
  react)    echo https://github.com/facebook/react.git;;       Pillow)  echo https://github.com/python-pillow/Pillow.git;;
  rollup)   echo https://github.com/rollup/rollup.git;; esac; }
sha_of() { case "$1" in
  requests) echo 76dfda3dbbe33933fa68700320ad889a3b97aa6a;;    express) echo 43fca52d28a422c8be48fd489cbd4f2d6152bab6;;
  react)    echo 599f5cd016e136d27f191af4312be13d20284397;;    Pillow)  echo bdb90fd209a0e2cbbb82f55c7d2edcd22a68ccdc;;
  rollup)   echo ac5581e14b14487d07605cd0dcc569d5eeb6078f;; esac; }

# ---- helper scripts (identical to the ones used in the original session) --------------------------------
cat > "$OGP_BASE/scripts/run_timed.sh" <<'__OGP_EOF__'
#!/bin/bash
# usage: run_timed.sh <label> <timeout_secs> <workdir> -- <command...>
# Runs <command> in <workdir>, saves stdout/stderr under out/, appends a timing row to logs/timings.tsv.
# All timestamps come from `date`. Elapsed is whole seconds (macOS date has no %N).
BASE="$OGP_BASE"
label="$1"; to="$2"; wd="$3"; shift 4
[ -z "$label" ] || [ -z "$to" ] || [ -z "$wd" ] && { echo "usage: run_timed.sh label timeout workdir -- cmd" >&2; exit 2; }
mkdir -p "$wd" "$BASE/out" "$BASE/logs"
safe=$(echo "$label" | tr '/' '_')
t0=$(date '+%Y-%m-%dT%H:%M:%S%z'); e0=$(date +%s)
( cd "$wd" && /usr/bin/timeout -k 5 "$to" "$@" ) > "$BASE/out/$safe.out" 2> "$BASE/out/$safe.err"
rc=$?
e1=$(date +%s); t1=$(date '+%Y-%m-%dT%H:%M:%S%z')
printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$label" "$t0" "$t1" "$((e1-e0))" "$rc" "$to" "$*" >> "$BASE/logs/timings.tsv"
echo "$label elapsed=$((e1-e0))s rc=$rc"
__OGP_EOF__
chmod +x "$OGP_BASE/scripts/run_timed.sh"
cat > "$OGP_BASE/scripts/extract.py" <<'__OGP_EOF__'
#!/usr/bin/env python3
"""Extracts compact per-tool/per-repo values from the raw outputs in out/ and wd/. Read-only."""
import json, re, sys, os, subprocess
B = os.environ.get("OGP_BASE") or os.path.join(os.environ.get("TMPDIR", "/tmp").rstrip("/"), "acd-alternatives-comparison")
O, W = B + "/out", B + "/wd"
REPOS = ["requests", "express", "react", "Pillow", "rollup"]
def rd(p, default=""):
    try:
        return open(p, "rb").read().decode("utf-8", "replace")
    except FileNotFoundError:
        return default
def strip_ansi(s):
    return re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", s)
out = {}
tracked = {}
for r in REPOS:
    tracked[r] = int(subprocess.run(["git", "-C", f"{B}/repos/{r}", "ls-files", "-z"], capture_output=True).stdout.count(b"\0"))
    d = {}
    # ---- acd
    try:
        j = json.load(open(f"{O}/acd_json_{r}.out"))
        d["acd"] = {k: j.get(k) for k in ["scannedFiles","scannedBytes","healthScore","status","noisePercent","usefulPercent",
                   "effectiveScore","allowedBytes","allowedFiles","blockedBytes","blockedFiles","binaryBytes","gitMetadata"]}
        d["acd"].update({"review_n": len(j.get("review") or []), "suggestedRules": j.get("suggestedAiignore"),
                         "blockedPaths": [b.get("path") for b in (j.get("blocked") or [])][:40],
                         "blockedCategories": sorted({b.get("category") for b in (j.get("blocked") or [])}, key=str),
                         "tokenEstimate": j.get("tokenEstimate"), "largeFiles": j.get("largeFiles"),
                         "textImagePayloads": {k: v for k, v in (j.get("textImagePayloads") or {}).items() if k != "list"},
                         "textImageList": [x.get("path") if isinstance(x, dict) else x for x in (j.get("textImagePayloads") or {}).get("list", [])],
                         "topNoise": j.get("topNoise"), "unknownOutput": j.get("unknownOutput"),
                         "noiseBytes": [x.get("bytes") for x in (j.get("scoreBreakdown") or []) if x.get("id") == "noise"]})
    except Exception as e:
        d["acd"] = {"error": repr(e)}
    # ---- repomix
    t = strip_ansi(rd(f"{O}/repomix_default_{r}.out"))
    def num(pat, s, cast=int):
        m = re.search(pat, s)
        return cast(m.group(1).replace(",", "")) if m else None
    susp = re.search(r"(\d+) suspicious file\(s\) detected and excluded", t)
    d["repomix"] = {"totalFiles": num(r"Total Files:\s+([\d,]+) files", t), "totalTokens": num(r"Total Tokens:\s+([\d,]+) tokens", t),
                    "totalChars": num(r"Total Chars:\s+([\d,]+) chars", t),
                    "suspiciousFiles": int(susp.group(1)) if susp else (0 if "No suspicious files detected" in t else None),
                    "outputBytes": os.path.getsize(f"{W}/repomix/{r}/repomix-output.xml"),
                    "binaryByContent": num(r"(\d+) files? detected as binary by content inspection", t)}
    d["repomix"]["topFile"] = (re.search(r"1\.\s+(\S+) \(([\d,]+) tokens, ([\d,]+) chars", t) or [None]*4)[:0] if False else None
    m = re.search(r"1\.\s+(\S+) \(([\d,]+) tokens, ([\d,]+) chars", t)
    d["repomix"]["topFile"] = {"path": m.group(1), "tokens": m.group(2), "chars": m.group(3)} if m else None
    # ---- gitingest
    g = rd(f"{O}/gitingest_default_{r}.out"); ge = rd(f"{O}/gitingest_default_{r}.err")
    ms = re.findall(r'"total_files":(\d+),"total_directories":(\d+),"total_size_bytes":(\d+)', ge)
    d["gitingest"] = {"filesAnalyzed": num(r"Files analyzed:\s+(\d+)", g), "estimatedTokens": (re.search(r"Estimated tokens:\s*(\S+)", g) or [None, None])[1],
                      "digestBytes": os.path.getsize(f"{W}/gitingest/{r}/digest.txt"),
                      "logTotalFiles": int(ms[-1][0]) if ms else None, "logTotalBytes": int(ms[-1][2]) if ms else None,
                      "maxFilesWarnings": ge.count("Maximum file limit reached")}
    # ---- files-to-prompt
    fe = rd(f"{O}/f2p_default_{r}.err"); fo = rd(f"{O}/f2p_default_{r}.out")
    heads = len(re.findall(r"(?m)^\S.*\n---\n", fo))
    d["f2p"] = {"stdoutBytes": os.path.getsize(f"{O}/f2p_default_{r}.out"), "skipWarnings": fe.count("Warning: Skipping file"),
                "headerLikeBlocks": heads, "stderrOther": [l for l in fe.splitlines() if not l.startswith("Warning: Skipping file")][:3]}
    d["tracked"] = tracked[r]
    out[r] = d
print(json.dumps(out, indent=1, ensure_ascii=False))
__OGP_EOF__
chmod +x "$OGP_BASE/scripts/extract.py"
cat > "$OGP_BASE/scripts/build_rows.py" <<'__OGP_EOF__'
#!/usr/bin/env python3
"""Builds rows.json for ORCA-ACD-ALTERNATIVES-COMPARISON-R105-Z from the raw outputs recorded under $OGP_BASE.

Every number in the output is read from files that the measurement commands wrote this session (out/, wd/, logs/).
Qualitative dimensions (3-8) carry literal strings whose source is named in the `source` field:
  tool_output = printed by the tool this session; measured = wc/stat/git this session;
  readme = the tool's own README (URL + line in `evidence`); cli_help = the tool's --help this session;
  installed_source = the installed package's source, read as text this session.
Usage: OGP_BASE=<work dir> python3 -I build_rows.py <out.json>   (reproduce.sh sets OGP_BASE)
"""
import json, os, re, subprocess, sys

B = os.environ.get("OGP_BASE") or os.path.join(os.environ.get("TMPDIR", "/tmp").rstrip("/"), "acd-alternatives-comparison")
O, W = B + "/out", B + "/wd"
REPOS = ["requests", "express", "react", "Pillow", "rollup"]
REPO_INFO = {
    "requests": ("https://github.com/psf/requests", "76dfda3dbbe33933fa68700320ad889a3b97aa6a", "2026-12-26T20:09:37+0800", "2026-12-26T20:09:39+0800"),
    "express": ("https://github.com/expressjs/express", "43fca52d28a422c8be48fd489cbd4f2d6152bab6", "2026-12-26T20:09:39+0800", "2026-12-26T20:09:42+0800"),
    "react": ("https://github.com/facebook/react", "599f5cd016e136d27f191af4312be13d20284397", "2026-12-26T20:09:42+0800", "2026-12-26T20:09:51+0800"),
    "Pillow": ("https://github.com/python-pillow/Pillow", "bdb90fd209a0e2cbbb82f55c7d2edcd22a68ccdc", "2026-12-26T20:09:51+0800", "2026-12-26T20:10:01+0800"),
    "rollup": ("https://github.com/rollup/rollup", "ac5581e14b14487d07605cd0dcc569d5eeb6078f", "2026-12-26T20:10:01+0800", "2026-12-26T20:10:07+0800"),
}
ACD_README = "README.md inside the published npm tarball ai-context-doctor@0.10.1"
READMES = {
    "repomix": "https://github.com/yamadashy/repomix/blob/main/README.md",
    "gitingest": "https://github.com/coderamp-labs/gitingest/blob/main/README.md",
    "files-to-prompt": "https://github.com/simonw/files-to-prompt#readme",
    "llm-context": "https://github.com/cyberchitta/llm-context.py#readme",
}
README_ACCESSED = "2026-12-26"
TOOLS = {
    "ai-context-doctor": {"version": "0.10.1", "install": "npx -y ai-context-doctor@0.10.1", "ecosystem": "npm", "license": "Apache-2.0",
                          "source_repo": "WJDdidi-1/ai-context-doctor", "stars": 1, "pushed_at": "2026-12-26T07:53:11Z",
                          "release": "npm 0.10.1 published 2026-12-26T07:54:59Z (npm view time)"},
    "repomix": {"version": "1.19.0", "install": "npx -y repomix@1.19.0", "ecosystem": "npm", "license": "MIT",
                "source_repo": "yamadashy/repomix", "stars": 30149, "pushed_at": "2026-12-26T07:15:37Z",
                "release": "GitHub v1.19.0 published 2026-11-08T03:04:45Z"},
    "gitingest": {"version": "0.3.1", "install": "pip install gitingest==0.3.1", "ecosystem": "PyPI", "license": "MIT",
                  "source_repo": "coderamp-labs/gitingest", "stars": 16418, "pushed_at": "2026-12-23T22:32:05Z",
                  "release": "GitHub v0.3.1 published 2025-07-31T13:55:15Z; PyPI 0.3.1 uploaded 2025-07-31"},
    "files-to-prompt": {"version": "0.6", "install": "pip install files-to-prompt==0.6", "ecosystem": "PyPI", "license": "Apache-2.0",
                        "source_repo": "simonw/files-to-prompt", "stars": 2813, "pushed_at": "2025-02-19T05:57:43Z",
                        "release": "GitHub 0.6 published 2025-02-19T05:57:43Z"},
    "llm-context": {"version": "0.7.3", "install": "pip install llm-context==0.7.3", "ecosystem": "PyPI", "license": "Apache-2.0",
                    "source_repo": "cyberchitta/llm-context.py", "stars": 308, "pushed_at": "2026-12-24T14:20:12Z",
                    "release": "PyPI 0.7.3 uploaded 2026-12-24; GitHub releases/latest returns 404 (no GitHub release)"},
}
EXCLUDED_CANDIDATES = [
    {"name": "claude-context", "source_repo": "zilliztech/claude-context", "stars": 12797, "license": "MIT", "npm": "@zilliz/claude-context-mcp 0.1.16",
     "readme": "https://github.com/zilliztech/claude-context#readme", "accessed": README_ACCESSED,
     "reason": "README (lines 40 and 50) says it needs a Zilliz Cloud API key and an OpenAI API key, so it fails the no-account / no-API-key rule. Not installed, not run."},
    {"name": "code2prompt", "source_repo": "mufeedvh/code2prompt", "stars": 7802, "license": "MIT",
     "release": "GitHub v4.2.0 published 2025-12-11T21:02:21Z",
     "readme": "https://github.com/mufeedvh/code2prompt#readme", "accessed": README_ACCESSED,
     "reason": "README install paths are `cargo install code2prompt`, `brew install code2prompt` or `pip install code2prompt-rs` ('SDK with pip'). On PyPI, code2prompt-rs 3.2.1 (2025-03-20) is 'Python bindings for code2prompt' with only a manylinux_2_38_x86_64 wheel and an sdist. No CLI through npm or pip on this machine (darwin arm64); cargo is not installed. Not installed, not run."},
]
HINT_CORRECTIONS = [
    "gitingest is not on npm: `npm view gitingest` returned 404. It was installed from PyPI (gitingest==0.3.1).",
    "The npm package named `code2prompt` (1.1.4, puntorigen/code2prompt) and the PyPI package named `code2prompt` (0.8.1, raphaelmansuy/code2prompt) are different projects from mufeedvh/code2prompt.",
    "The npm package named `files-to-prompt` (0.1.1, akinmail) is a different project; the hinted tool is on PyPI as files-to-prompt==0.6 (simonw).",
    "`llm-context` is not under a GitHub user called `restated` (that user's public repos are breathe, chrysalis_cam, grow_slow, timelapse_2). PyPI `llm-context` 0.7.3 is cyberchitta/llm-context.py; the npm package `llm-context` 1.2.3 (colthreepv, UNLICENSED) is another project.",
    "claude-context's npm package is `@zilliz/claude-context-mcp`, not `claude-context`.",
]
DIMS = {1: "install_and_first_run", 2: "default_size_given_to_model", 3: "default_exclusions_and_reasons",
        4: "single_path_query", 5: "binary_generated_lockfile_detection", 6: "static_estimate_vs_actual_read",
        7: "ignore_mechanism_and_aiignore_interop", 8: "output_form_and_mcp"}


def rd(p, default=""):
    try:
        return open(p, "rb").read().decode("utf-8", "replace")
    except FileNotFoundError:
        return default


def strip_ansi(s):
    return re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", s)


timings = {}
if os.environ.get("OGP_BUILD_MODE") == "rebuild":  # a rebuild records its own clone times and SHAs
    for line in rd(B + "/logs/clone.log").splitlines():
        m = re.match(r"(\w+) start=(\S+) end=(\S+) sha=(\w+)", line)
        if m and m.group(1) in REPO_INFO:
            REPO_INFO[m.group(1)] = (REPO_INFO[m.group(1)][0], m.group(4), m.group(2), m.group(3))
for line in rd(B + "/logs/timings.tsv").splitlines():
    f = line.split("\t")
    if len(f) >= 7:
        timings[f[0]] = {"t0": f[1], "t1": f[2], "elapsed_s": int(f[3]), "exit_code": int(f[4]), "timeout_s": int(f[5]), "command": f[6]}


def num(pat, s, cast=int):
    m = re.search(pat, s)
    return cast(m.group(1).replace(",", "")) if m else None


S = json.load(open(B + "/out/extract_summary.json"))
rows = []


def add(tool, repo, dim, value, unit, source, command, timing, evidence, note=""):
    t = timings.get(timing) if timing else None
    info = REPO_INFO[repo] if repo in REPO_INFO else (None, None, None, None)
    rows.append({
        "tool": tool, "version": TOOLS[tool]["version"], "repo": repo, "repo_sha": info[1], "dimension": dim, "dimension_name": DIMS[dim],
        "value": value, "unit": unit, "source": source,
        "command": command, "started_at": t["t0"] if t else None, "finished_at": t["t1"] if t else None,
        "elapsed_s": t["elapsed_s"] if t else None, "exit_code": t["exit_code"] if t else None,
        "evidence": evidence, "note": note})


def explain(r):
    out = {}
    for kind in ("exclude", "keep", "between"):
        t = rd(f"{O}/acd_explain_{r}_{kind}.out")
        g = lambda k: (re.search(r"(?m)^" + k + r": (.*)$", t) or [None, None])[1]
        out[kind] = {"path": g("Path"), "verdict": g("Verdict"), "category": g("Category"), "why": g("Why"), "size": g("Size")}
    return out


EXPLAIN_PATHS = {
    "requests": "ext/requests-logo.ai (blocked, large) / src/requests/api.py (kept) / ext/requests-logo.svg (in between)",
    "express": ".npmrc / lib/application.js / History.md",
    "react": "yarn.lock (blocked, lockfile) / packages/react/index.js / compiler/apps/playground/__tests__/e2e/__snapshots__/page.spec.ts/01-user-output.txt",
    "Pillow": "Tests/images/hopper.jpg / src/PIL/Image.py / Tests/images/hopper.ppm",
    "rollup": "package-lock.json (blocked, lockfile) / src/Bundle.ts / test/cli/samples/dash-after-boolean-flag/-",
}
LC_LABEL = {r: f"lc_context_{r}_rule_lc_prm-developer" for r in REPOS}

for r in REPOS:
    v, tracked = S[r], S[r]["tracked"]
    a, rp, gi, fp = v["acd"], v["repomix"], v["gitingest"], v["f2p"]
    ex = explain(r)
    symlinks = int(subprocess.run(["git", "-C", f"{B}/repos/{r}", "ls-files", "-s"], capture_output=True).stdout.decode().count("\n120000 "))
    acd_cmd = f"npx -y ai-context-doctor@0.10.1 {B}/repos/{r}"

    # ---------------- ai-context-doctor@0.10.1
    add("ai-context-doctor", r, 1, f"first default scan on this repo: {timings['acd_default_' + r]['elapsed_s']} s (npx warm); cold install+--version with an empty npm cache took {timings['install_npx_cold_ai-context-doctor@0.10.1']['elapsed_s']} s", "seconds (date +%s, 1 s resolution)", "measured", acd_cmd, "acd_default_" + r,
        f"{O}/acd_default_{r}.out; {B}/logs/timings.tsv",
        "No interactive prompt observed. Network: each of the 11 retained npm debug logs under npm-cache/acd/_logs shows one `http fetch GET 200 https://registry.npmjs.org/ai-context-doctor`, including warm runs. The tool's own --help says 'No login. No API key. No files uploaded.'")
    add("ai-context-doctor", r, 2, {"scanned_files": a["scannedFiles"], "scanned_bytes": a["scannedBytes"], "allowed_files_at_strength_3": a["allowedFiles"],
                                     "allowed_bytes_let_through": a["allowedBytes"], "token_estimate_useful_min": a["tokenEstimate"]["useful"]["min"], "token_estimate_useful_max": a["tokenEstimate"]["useful"]["max"]},
        {"scanned_files": "files", "scanned_bytes": "bytes", "allowed_files_at_strength_3": "files", "allowed_bytes_let_through": "bytes (static-scan estimate, not what an agent reads)",
         "token_estimate_useful_min": "tokens (low end)", "token_estimate_useful_max": "tokens (high end); the range is bytes/4.32 to bytes/3.08 (lib/scan.js bytesPerTokenMin/Max), not a tokenizer"},
        "tool_output", acd_cmd + " --json", "acd_json_" + r, f"{O}/acd_json_{r}.out",
        f"git tracks {tracked} files; acd scanned {a['scannedFiles']}. No single 'context size' number: acd reports what its strength lets through and a token range.")
    add("ai-context-doctor", r, 3, {"blocked_files": a["blockedFiles"], "blocked_bytes": a["blockedBytes"], "blocked_categories": a["blockedCategories"],
                                     "review_before_sharing": a["review_n"], "suggested_aiignore_rules": a["suggestedRules"]},
        {"blocked_files": "files", "blocked_bytes": "bytes"}, "tool_output", acd_cmd + " --json", "acd_json_" + r, f"{O}/acd_json_{r}.out; {O}/acd_default_{r}.out",
        "The text report lists the first few blocked files with category and rule (react: 5 listed plus '... and 45 more blocked files: the full list is `blockedDetails` in the --json output'); --json lists all with category. " +
        (f"The report does not list the {tracked - a['scannedFiles']} tracked file(s) it did not scan; {symlinks} of the tracked files are symlinks." if tracked - a["scannedFiles"] else "scannedFiles equals the tracked file count."))
    add("ai-context-doctor", r, 4, ex, None, "tool_output", acd_cmd + " --explain <path>  (3 paths)", "acd_explain_" + r + "_exclude",
        f"{O}/acd_explain_{r}_exclude.out, _keep.out, _between.out", "Built in: `--explain <path>` prints Verdict, Rule, Category, Size and Score impact. Paths tried: " + EXPLAIN_PATHS[r])
    add("ai-context-doctor", r, 5,
        f"binary: by extension (explain: 'binary payload by extension'); lockfiles: blocked at strength 3 ({len([x for x in a['blockedPaths'] if x.endswith(('.lock', 'yarn.lock', 'package-lock.json'))])} lockfile-named paths among the blocked ones); generated output: 'build' category per README. On this repo blocked categories = {a['blockedCategories']}.",
        None, "tool_output", acd_cmd + " --json", "acd_json_" + r, f"{O}/acd_json_{r}.out; {O}/acd_explain_{r}_*.out",
        {"requests": "ext/requests-logo.svg (883,794 B): 'text-format image payload; not scored'. Small binaries such as ext/psf.png are not blocked; acd suggests `*.png`.",
         "express": ".npmrc -> 'ordinary source file'; History.md -> 'ordinary source file'.",
         "react": "e2e snapshot .txt -> 'ordinary source file'.",
         "Pillow": "Tests/images/hopper.jpg -> 'binary payload by extension', Verdict: not blocked. Tests/images/hopper.ppm is a P6 rawbits pixmap (`file`), acd calls it 'ordinary source file'.",
         "rollup": "a file named `-` (test/cli/samples/dash-after-boolean-flag/-) -> 'ordinary source file'; no argument-parsing problem."}[r])
    add("ai-context-doctor", r, 6,
        "README (published 0.10.1) line 18: 'It does not measure what an agent actually reads, and it does not claim a token saving: every score it prints is an estimate from a static scan of file names, sizes and git metadata'; line 111 calls `What reaches the model` 'a static-scan estimate, not what an agent actually reads'.",
        None, "readme", acd_cmd, "acd_default_" + r, f"{ACD_README} lines 18, 111, 515; {O}/acd_default_{r}.out",
        "The text report labels the number 'What reaches the model' and says 'Size: ... not scored: an agent reads a subset'; --help Notes: 'Results are heuristic, not a precise token or security analysis.' The static-estimate caveat is not printed next to the 'What reaches the model' label itself.")
    add("ai-context-doctor", r, 7,
        "Ignore file: .aiignore (gitignore-style syntax, README line 267) + .aiignore.policy.json for strength. .gitignore: not followed (README line 513: 'It is not a gitignore linter ... ignored files still show up').",
        None, "readme", acd_cmd, None, f"{ACD_README} lines 267, 513, 564-566; {O}/help_ai-context-doctor.out",
        "acd's own file is .aiignore; nothing was written into the repo (git status clean after all runs).")
    add("ai-context-doctor", r, 8, "stdout text report; --json; --explain; --write adds rules to .aiignore (not used); MCP: `ai-context-doctor mcp` (README 'Use it from an MCP client', README line 404-411; --help).", None, "readme",
        acd_cmd + " --json", "acd_json_" + r, f"{O}/help_ai-context-doctor.out; {ACD_README} line 404-411", "No file is written by default.")

    # ---------------- repomix@1.19.0
    rp_cmd = f"npx -y repomix@1.19.0 {B}/repos/{r}   (cwd = neutral workdir wd/repomix/{r})"
    add("repomix", r, 1, f"default run on this repo: {timings['repomix_default_' + r]['elapsed_s']} s (npx warm); cold install+--version with an empty npm cache took {timings['install_npx_cold_repomix@1.19.0']['elapsed_s']} s", "seconds (date +%s, 1 s resolution)", "measured", rp_cmd, "repomix_default_" + r,
        f"{O}/repomix_default_{r}.out; {B}/logs/timings.tsv",
        "No interactive prompt observed (stdin not a TTY). Network: npm debug logs under npm-cache/repomix/_logs show registry GETs for the packument and dependency tarballs on install, and `http fetch GET 200 https://registry.npmjs.org/repomix` in each of the 9 retained logs (warm runs included).")
    add("repomix", r, 2, {"total_files": rp["totalFiles"], "total_tokens": rp["totalTokens"], "total_chars": rp["totalChars"], "pack_file_bytes_measured": rp["outputBytes"]},
        {"total_tokens": "tokens, counted with tokenizer o200k_base (README Token Count Options: default o200k_base)", "total_chars": "chars", "pack_file_bytes_measured": "bytes of repomix-output.xml (stat, not self-reported)"},
        "tool_output", rp_cmd, "repomix_default_" + r, f"{O}/repomix_default_{r}.out; {W}/repomix/{r}/repomix-output.xml",
        f"Largest file in the pack: {rp['topFile']['path']} ({rp['topFile']['tokens']} tokens, {rp['topFile']['chars']} chars). git tracks {tracked} files.")
    add("repomix", r, 3, {"files_suspicious_and_excluded": rp["suspiciousFiles"], "binary_files_detected_by_content": rp["binaryByContent"]},
        {"files_suspicious_and_excluded": "files", "binary_files_detected_by_content": "files"}, "tool_output", rp_cmd, "repomix_default_" + r, f"{O}/repomix_default_{r}.out",
        "Security Check names each excluded file with an issue count; on Pillow a 'Binary Files Detected: N files detected as binary by content inspection' list is printed. " +
        ("Default-pattern and lock-file drops are not itemised in the console summary." ))
    add("repomix", r, 4, "none found: --help has no per-path query; README has no 'explain'/why-a-file section (grep)", None, "cli_help", "npx -y repomix@1.19.0 --help", "help_repomix", f"{O}/help_repomix.out; {READMES['repomix']} (accessed {README_ACCESSED})",
        "The default console summary does list which files the Security Check excluded, and which were detected as binary.")
    add("repomix", r, 5, f"binary: by content inspection ({rp['binaryByContent']} files listed on this repo); lock files: no `<file>` entry for the lock file in the pack; generated output: not determined (NOT_MEASURED).", None, "tool_output", rp_cmd, "repomix_default_" + r, f"{O}/repomix_default_{r}.out; {W}/repomix/{r}/repomix-output.xml",
        {"requests": "ext/requests-logo.svg (883,794 chars) IS in the pack: top file, 563,459 tokens (82.1% of the pack).",
         "express": "No binary or lock file in this repo.",
         "react": "yarn.lock: no `<file path=\"yarn.lock\">` entry and no line in the directory_structure section.",
         "Pillow": "Tests/images/hopper.jpg and hopper.ppm: no <file> entry; both listed by name in the directory structure.",
         "rollup": "package-lock.json: no `<file path=\"package-lock.json\">` entry."}[r] + " README line 1611: 'Binary files are not included in the packed output by default, but their paths are listed in the Repository Structure section'.")
    add("repomix", r, 6, "No statement found in the README that distinguishes a static estimate from what an agent actually reads (grep for 'actually read|agent reads|what the (model|agent) reads|static (scan|estimate)': 0 hits). The token count describes the generated pack file.", None, "readme", rp_cmd, None, f"{READMES['repomix']} (accessed {README_ACCESSED})", "README line 80: 'Provides token counts for each file and the entire repository, useful for LLM context limits.'")
    add("repomix", r, 7, "Follows .gitignore (default true), .ignore, .repomixignore, .git/info/exclude, built-in default patterns, custom patterns (README lines 1588-1608). .aiignore: 0 mentions in the README (grep).", None, "readme", "npx -y repomix@1.19.0 --help", "help_repomix", f"{READMES['repomix']} lines 83, 647-649, 1588-1608 (accessed {README_ACCESSED})",
        "Flags: --no-gitignore, --no-dot-ignore, --no-default-patterns, -i/--ignore.")
    add("repomix", r, 8, "File repomix-output.xml in the cwd by default (default style xml; --style xml|markdown|json|plain; --stdout); MCP: `repomix --mcp`, optional `--sandbox` (README lines 674-676, 929-946).", None, "readme", rp_cmd, "repomix_default_" + r, f"{O}/help_repomix.out; {W}/repomix/{r}/repomix-output.xml", "The pack file was written to the cwd, not into the repo (repo git status clean).")

    # ---------------- gitingest@0.3.1
    gi_cmd = f"venvs/gitingest/bin/gitingest {B}/repos/{r}   (cwd = neutral workdir wd/gitingest/{r})"
    add("gitingest", r, 1, f"default run on this repo: {timings['gitingest_default_' + r]['elapsed_s']} s; pip install gitingest==0.3.1 into a fresh venv took {timings['install_pip_gitingest']['elapsed_s']} s", "seconds (date +%s, 1 s resolution)", "measured", gi_cmd, "gitingest_default_" + r,
        f"{O}/gitingest_default_{r}.out; {B}/logs/timings.tsv",
        "No interactive prompt observed. Network: a 3,613,922-byte file appeared in tiktoken's data-gym-cache under $TMPDIR at 20:15, during the first run (requests, 69 s); consistent with downloading the encoding file. No traffic was intercepted. `gitingest --version` is not supported (exit 2); the version was confirmed with pip show / importlib.metadata.")
    add("gitingest", r, 2, {"estimated_tokens_as_printed": gi["estimatedTokens"], "files_analyzed": gi["filesAnalyzed"], "log_total_size_bytes": gi["logTotalBytes"], "digest_file_bytes_measured": gi["digestBytes"]},
        {"estimated_tokens_as_printed": "tokens as printed (k/M suffix), tiktoken encoding o200k_base (installed source output_formatter.py:196)", "log_total_size_bytes": "bytes (log line total_size_bytes)", "digest_file_bytes_measured": "bytes of digest.txt (stat, not self-reported)"},
        "tool_output", gi_cmd, "gitingest_default_" + r, f"{O}/gitingest_default_{r}.out; {W}/gitingest/{r}/digest.txt",
        "The summary prints only a rounded figure ('Estimated tokens: ...'). " + (f"HIT THE FILE CAP: 'Files analyzed: 10000' while git tracks {tracked} files; stderr has {gi['maxFilesWarnings']} 'Maximum file limit reached' warnings (config.py MAX_FILES = 10_000); the stdout summary does not mention it." if gi["maxFilesWarnings"] else "No file-cap warning on this repo."))
    add("gitingest", r, 3, f"No list of excluded files in the summary or the digest. Binary content is replaced by '[Binary file]'; .gitignore-matched files are skipped (README line 139).", None, "tool_output", gi_cmd, "gitingest_default_" + r, f"{O}/gitingest_default_{r}.out; {W}/gitingest/{r}/digest.txt",
        {"requests": "Absent from digest.txt although tracked: .gitignore, docs/_themes/.gitignore, ext/requests-logo-compressed.png, ext/requests-logo.png, ext/requests-logo.svg.",
         "express": "215 files analyzed vs 216 tracked; which one was dropped is not reported.",
         "react": f"{gi['filesAnalyzed']} files analyzed vs {tracked} tracked; which ones were dropped is not reported.",
         "Pillow": f"542 '[Binary file]' placeholders in digest.txt.",
         "rollup": "package-lock.json: 0 mentions in digest.txt."}[r])
    add("gitingest", r, 4, "none found: --help has no per-path query (options are size/include/exclude patterns, branch, gitignored, submodules, token, output)", None, "cli_help", "venvs/gitingest/bin/gitingest --help", "help_gitingest", f"{O}/help_gitingest.out", "")
    add("gitingest", r, 5, "binary: '[Binary file]' placeholder in the digest (by content or extension: NOT determined); lock files: not in the digest tree on this run; generated output: NOT_MEASURED.", None, "tool_output", gi_cmd, "gitingest_default_" + r, f"{W}/gitingest/{r}/digest.txt",
        {"requests": "ext/requests-logo.ai (2,189,478 B) is listed in the tree and its content shows '[Binary file]'.",
         "express": "No binary or lock file in this repo.",
         "react": "yarn.lock: 43 mentions, all inside other files' content; none in the tree.",
         "Pillow": "Tests/images/hopper.jpg and hopper.ppm are named in the digest; 542 '[Binary file]' placeholders in total.",
         "rollup": "package-lock.json absent from digest.txt."}[r])
    add("gitingest", r, 6, "No static-vs-actual-read statement found in the README (grep: 0 hits) or in --help.", None, "readme", gi_cmd, None, f"{READMES['gitingest']} (accessed {README_ACCESSED})", "README line 51 lists 'Token count' as an output; line 345: '[tiktoken] - Token estimation'.")
    add("gitingest", r, 7, "Follows .gitignore and .gitingestignore by default (--help: '--include-gitignored  Include files matched by .gitignore and .gitingestignore'; README line 139). .aiignore: 0 mentions in the README (grep).", None, "cli_help", "venvs/gitingest/bin/gitingest --help", "help_gitingest", f"{O}/help_gitingest.out; {READMES['gitingest']} lines 139-140 (accessed {README_ACCESSED})",
        "Other knobs: -s/--max-size (default 10485760 bytes), -e/--exclude-pattern, -i/--include-pattern.")
    add("gitingest", r, 8, "File digest.txt in the cwd by default ('-o -' for stdout); plain text digest. MCP: 0 mentions in the README (grep); no MCP option in --help.", None, "readme", gi_cmd, "gitingest_default_" + r, f"{O}/help_gitingest.out; {W}/gitingest/{r}/digest.txt", "digest.txt was written to the cwd, not into the repo.")

    # ---------------- files-to-prompt@0.6
    fp_cmd = f"venvs/files-to-prompt/bin/files-to-prompt {B}/repos/{r}   (stdout captured)"
    add("files-to-prompt", r, 1, f"default run on this repo: {timings['f2p_default_' + r]['elapsed_s']} s; pip install files-to-prompt==0.6 into a fresh venv took {timings['install_pip_files-to-prompt']['elapsed_s']} s", "seconds (date +%s, 1 s resolution)", "measured", fp_cmd, "f2p_default_" + r,
        f"{O}/f2p_default_{r}.out; {B}/logs/timings.tsv", "No interactive prompt observed. Network: nothing observed at run time (pip show lists only `click` as a requirement; no traffic interception was done).")
    add("files-to-prompt", r, 2, {"stdout_bytes_measured": fp["stdoutBytes"]}, {"stdout_bytes_measured": "bytes of stdout (stat, not self-reported)"}, "measured", fp_cmd, "f2p_default_" + r, f"{O}/f2p_default_{r}.out",
        "The tool reports no size and no token count (--help has no such option).")
    add("files-to-prompt", r, 3, {"files_skipped_with_warning": fp["skipWarnings"]}, {"files_skipped_with_warning": "files"}, "tool_output", fp_cmd, "f2p_default_" + r, f"{O}/f2p_default_{r}.err",
        "Each skip is a stderr line: 'Warning: Skipping file <path> due to UnicodeDecodeError'. Hidden files and folders are left out by default (README line 38) without a per-file message.")
    add("files-to-prompt", r, 4, "none found: --help has no per-path query.", None, "cli_help", "venvs/files-to-prompt/bin/files-to-prompt --help", "help_files-to-prompt", f"{O}/help_files-to-prompt.out", "")
    add("files-to-prompt", r, 5, "binary: skipped when it cannot be decoded as text (UnicodeDecodeError); lock files: included; generated output: no distinction (README has no mention of binary, token or MCP: grep 0 hits).", None, "tool_output", fp_cmd, "f2p_default_" + r, f"{O}/f2p_default_{r}.err",
        {"requests": "6 skipped: ext/kr.png, ext/psf.png, ext/requests-logo-compressed.png, ext/requests-logo.ai, ext/requests-logo.png, docs/_static/requests-sidebar.png. ext/requests-logo.svg IS in the output.",
         "express": "0 skipped.",
         "react": "47 skipped; yarn.lock is in the output.",
         "Pillow": "1094 skipped, including Tests/images/hopper.ppm (P6 rawbits pixmap).",
         "rollup": "5 skipped; package-lock.json is in the output."}[r])
    add("files-to-prompt", r, 6, "No static-vs-actual-read statement found in the README (grep: 0 hits) or in --help.", None, "readme", fp_cmd, None, f"{READMES['files-to-prompt']} (accessed {README_ACCESSED})", "README line 8: 'Concatenate a directory full of files into a single prompt for use with LLMs'.")
    add("files-to-prompt", r, 7, "Respects .gitignore by default (--ignore-gitignore turns it off); --ignore <fnmatch pattern>; hidden files and folders excluded by default (--include-hidden). .aiignore: 0 mentions in the README (grep).", None, "cli_help", "venvs/files-to-prompt/bin/files-to-prompt --help", "help_files-to-prompt", f"{O}/help_files-to-prompt.out; {READMES['files-to-prompt']} lines 38-59 (accessed {README_ACCESSED})", "")
    add("files-to-prompt", r, 8, "stdout by default; -o <file>; --cxml (XML-ish), --markdown (fenced code blocks). MCP: 0 mentions in the README (grep).", None, "readme", fp_cmd, "f2p_default_" + r, f"{O}/help_files-to-prompt.out", "Paths are printed as given on the command line (absolute here).")

    # ---------------- llm-context@0.7.3 (scratch copy)
    lc = rd(f"{O}/lc_context_{r}.out")
    full = num(r"\*\*(\d+)\*\* file\(s\) included in full", lc)
    excl = num(r"\*\*(\d+)\*\* listed but not included", lc)
    lc_cmd = f"(cd {W}/lc/{r} && lc-init && lc-context -r lc/prm-developer)   # scratch copy of repos/{r}"
    add("llm-context", r, 1, f"lc-init {timings['lc_init_' + r]['elapsed_s'] if 'lc_init_' + r in timings else 1} s + lc-context {timings[LC_LABEL[r]]['elapsed_s']} s on a scratch copy; pip install llm-context==0.7.3 into a fresh venv took {timings['install_pip_llm-context']['elapsed_s']} s", "seconds (date +%s, 1 s resolution)", "measured", lc_cmd, LC_LABEL[r],
        f"{O}/lc_init_{r}.out; {O}/lc_context_{r}.out; {B}/logs/timings.tsv",
        "Not run on the pinned clone: the README's documented flow is `lc-init` in the project root, which 'creates .llm-context/, installs the skill into .claude/skills/'. Without -r, lc-context copies to the clipboard, so -r (stdout) was used. Rule `lc/prm-developer` is the shipped default prompt rule; the bare name `prm-developer` fails ('Rule file not found'). No interactive prompt observed. Network: nothing observed at run time; no interception.")
    add("llm-context", r, 2, {"files_in_full": full, "listed_but_not_included": excl, "stdout_bytes_measured": os.path.getsize(f"{O}/lc_context_{r}.out")},
        {"files_in_full": "files (self-reported, pack header)", "listed_but_not_included": "files (self-reported, pack header)", "stdout_bytes_measured": "bytes of stdout (stat, not self-reported)"},
        "tool_output", lc_cmd, LC_LABEL[r], f"{O}/lc_context_{r}.out",
        f"The scratch copy also contains the files lc-init added (.llm-context/, .claude/). Source clone: {tracked} tracked files. No token count is printed in the pack header.")
    add("llm-context", r, 3, f"Per-file listing with marks: ✓ = full content, ✗ = excluded (README line 89: 'a filtered file listing marking what is and isn't included'). {excl} files marked ✗ on this repo.", None, "tool_output", lc_cmd, LC_LABEL[r], f"{O}/lc_context_{r}.out",
        "The pack header says: 'This is a partial view ... The listing below is itself filtered - by the repository's .gitignore files and by this rule's own overview ignores - so files may exist in the project that do not appear.'")
    add("llm-context", r, 4, "No single-path command found. README line 41-44 documents a rule-level preview: `lc-preview -r tmp-prm-auth` 'reports the exact file lists, the size'. NOT RUN this session.", None, "readme", lc_cmd, None, f"{READMES['llm-context']} lines 41-44 (accessed {README_ACCESSED})", "The pack itself marks every listed file ✓ or ✗.")
    add("llm-context", r, 5, "Lock files: marked ✗ where present. Binary: see note. Generated output: NOT_MEASURED.", None, "tool_output", lc_cmd, LC_LABEL[r], f"{O}/lc_context_{r}.out",
        {"requests": "ext/requests-logo.ai (2,189,478 B) is marked ✓ 'included in full', while the whole pack on stdout is 706,710 bytes, i.e. smaller than that file.",
         "express": "No binary or lock file in this repo.",
         "react": "yarn.lock marked ✗.",
         "Pillow": f"{full} files marked in full; the source clone tracks {tracked} files. Which files were left out was not analysed.",
         "rollup": "package-lock.json marked ✗."}[r])
    add("llm-context", r, 6, "No static-vs-actual-read statement in those words in the README (grep: 0 hits). The pack header does separate what is in the context from what is not: 'Anything marked O, E, or ✗ - or not listed at all - is not in this context.'", None, "tool_output", lc_cmd, LC_LABEL[r], f"{O}/lc_context_{r}.out", "")
    add("llm-context", r, 7, "Listing 'filtered by your .gitignore files and by the rule' (README line 91); rules are YAML frontmatter under .llm-context/rules. .aiignore: 0 mentions in the README (grep).", None, "readme", lc_cmd, LC_LABEL[r], f"{READMES['llm-context']} lines 71-91 (accessed {README_ACCESSED})", "lc-init writes .llm-context/ and .claude/skills/ into the project root (observed on the scratch copy).")
    add("llm-context", r, 8, "Clipboard by default without -r (README line 52); -r <rule> writes to stdout; -f writes to a file; MCP: `lc-mcp` (README lines 54-67; binaries lc-context, lc-mcp, lc-preview, lc-missing, lc-changed, lc-outlines, lc-select).", None, "readme", lc_cmd, LC_LABEL[r], f"{O}/help_lc-context.out; {READMES['llm-context']} lines 47-67 (accessed {README_ACCESSED})", "")

# The published data should not carry the path of the machine it ran on: render run paths relative to $OGP_BASE.
for _row in rows:
    for _field in ("command", "evidence"):
        if isinstance(_row[_field], str):
            _row[_field] = _row[_field].replace(B + "/", "$OGP_BASE/")
rows.sort(key=lambda x: (REPOS.index(x["repo"]), list(TOOLS).index(x["tool"]), x["dimension"]))
doc = {
    "task": "ORCA-ACD-ALTERNATIVES-COMPARISON-R105-Z",
    "generated_at": subprocess.run(["date", "+%Y-%m-%dT%H:%M:%S%z"], capture_output=True, text=True).stdout.strip(),
    "build_mode": os.environ.get("OGP_BUILD_MODE", "original-session"),
    "original_session_window": {"start": "2026-12-26T20:09:02+0800", "collection_stopped": "2026-12-26T20:23:26+0800"},
    "note_on_rebuild": "In a rebuild, every number under `value` is re-read from this run's raw files. The `note` strings are literal observations written during the original 2026-12-26 session (registry-fetch counts, tiktoken cache file, path-level observations) and are NOT re-derived; re-check them against this run's out/ and logs/.",
    "environment": {"os": "darwin 27.3.0 arm64", "node": "v24.15.0", "npm": "11.12.1", "python": "3.13.7", "git": "2.54.0 (Apple Git-157)", "npm_registry": "https://registry.npmjs.org/"},
    "pre_registered_criteria": {
        "P1": "Every number comes from a command run this session, with command, name@version and repo SHA recorded.",
        "P2": "Every description of another tool comes from its own README (URL + access date) or from this session's real output.",
        "P3": "No cross-unit comparison; no savings claims; no claim about what any agent actually reads. acd's 'What reaches the model' is a static-scan estimate.",
        "P4": "Report wherever an alternative already gives equal or better information.",
        "P5": "Publishable draft: plain developer English, describe before measuring, no ranking.",
    },
    "repos": {r: {"url": REPO_INFO[r][0], "sha": REPO_INFO[r][1], "short_sha": REPO_INFO[r][1][:7], "clone_started": REPO_INFO[r][2], "clone_finished": REPO_INFO[r][3],
                  "tracked_files": S[r]["tracked"], "git_status_after_all_runs": "clean (0 lines)"} for r in REPOS},
    "tools": TOOLS,
    "excluded_candidates": EXCLUDED_CANDIDATES,
    "hint_corrections": HINT_CORRECTIONS,
    "readme_accessed": README_ACCESSED,
    "dimension_names": DIMS,
    "source_legend": {"tool_output": "printed by the tool this session", "measured": "date/stat/wc/git this session", "readme": "the tool's own README", "cli_help": "the tool's --help this session"},
    "row_count": len(rows),
    "rows": rows,
}
tmp, dst = sys.argv[1] + ".tmp", sys.argv[1]
json.dump(doc, open(tmp, "w"), indent=1, ensure_ascii=False)
os.replace(tmp, dst)
print(f"wrote {dst}: {len(rows)} rows")
__OGP_EOF__
chmod +x "$OGP_BASE/scripts/build_rows.py"

# ---- 1. clone the five repos at the pinned SHAs (data only) ----------------------------------------------
: > "$OGP_BASE/logs/clone.log"
for r in $REPOS; do
  dest="$OGP_BASE/repos/$r"; want="$(sha_of "$r")"; t0=$(date '+%Y-%m-%dT%H:%M:%S%z')
  if [ ! -d "$dest/.git" ]; then
    git init -q "$dest"; git -C "$dest" remote add origin "$(url_of "$r")"
    git -C "$dest" -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=60 fetch -q --depth 1 origin "$want" >> "$OGP_BASE/logs/clone.log" 2>&1
    git -C "$dest" checkout -q --detach FETCH_HEAD >> "$OGP_BASE/logs/clone.log" 2>&1
  fi
  got=$(git -C "$dest" rev-parse HEAD 2>/dev/null)
  echo "$r start=$t0 end=$(date '+%Y-%m-%dT%H:%M:%S%z') sha=$got match=$([ "$got" = "$want" ] && echo yes || echo NO)" >> "$OGP_BASE/logs/clone.log"
  [ "$got" = "$want" ] || echo "WARNING: $r is at $got, expected $want" >&2
done

# ---- 2. install (cold caches, in parallel; each timed) ----------------------------------------------------
( npm_config_cache="$OGP_BASE/npm-cache/acd"     "$RT" "install_npx_cold_$ACP" 300 "$OGP_BASE/wd" -- npx -y "$ACP" --version ) &
( npm_config_cache="$OGP_BASE/npm-cache/repomix" "$RT" "install_npx_cold_$RMP" 300 "$OGP_BASE/wd" -- npx -y "$RMP" --version ) &
pyinst() { n="$1"; spec="$2"; python3 -m venv "$OGP_BASE/venvs/$n" >> "$OGP_BASE/logs/venv_$n.log" 2>&1
           "$RT" "install_pip_$n" 300 "$OGP_BASE/wd" -- "$OGP_BASE/venvs/$n/bin/python" -m pip install "$spec"; }
(pyinst gitingest "$GI") & (pyinst files-to-prompt "$FP") & (pyinst llm-context "$LC") &
wait
V="$OGP_BASE/venvs"

# ---- 3. help / version -------------------------------------------------------------------------------------
npm_config_cache="$OGP_BASE/npm-cache/acd"     "$RT" help_ai-context-doctor 60 "$OGP_BASE/wd" -- npx -y "$ACP" --help
npm_config_cache="$OGP_BASE/npm-cache/acd"     "$RT" "version_warm_$ACP" 120 "$OGP_BASE/wd" -- npx -y "$ACP" --version
npm_config_cache="$OGP_BASE/npm-cache/repomix" "$RT" "version_warm_$RMP" 120 "$OGP_BASE/wd" -- npx -y "$RMP" --version
npm_config_cache="$OGP_BASE/npm-cache/repomix" "$RT" help_repomix 60 "$OGP_BASE/wd" -- npx -y "$RMP" --help
"$RT" version_warm_gitingest@0.3.1 60 "$OGP_BASE/wd" -- "$V/gitingest/bin/gitingest" --version     # exits 2: --version is not supported
"$RT" help_gitingest 60 "$OGP_BASE/wd" -- "$V/gitingest/bin/gitingest" --help
"$RT" version_warm_files-to-prompt@0.6 60 "$OGP_BASE/wd" -- "$V/files-to-prompt/bin/files-to-prompt" --version
"$RT" help_files-to-prompt 60 "$OGP_BASE/wd" -- "$V/files-to-prompt/bin/files-to-prompt" --help
"$RT" version_warm_llm-context@0.7.3 60 "$OGP_BASE/wd" -- "$V/llm-context/bin/lc-version"
"$RT" help_lc-context 60 "$OGP_BASE/wd" -- "$V/llm-context/bin/lc-context" --help

# ---- 4. default-setting runs, one repo at a time -----------------------------------------------------------
for r in $REPOS; do
  repo="$OGP_BASE/repos/$r"; mkdir -p "$OGP_BASE/wd/repomix/$r" "$OGP_BASE/wd/gitingest/$r" "$OGP_BASE/wd/acd" "$OGP_BASE/wd/f2p"
  git -C "$repo" status --porcelain > "$OGP_BASE/out/gitstatus_before_$r.txt"
  npm_config_cache="$OGP_BASE/npm-cache/acd"     "$RT" "acd_default_$r"     180 "$OGP_BASE/wd/acd"        -- npx -y "$ACP" "$repo"
  npm_config_cache="$OGP_BASE/npm-cache/acd"     "$RT" "acd_json_$r"        180 "$OGP_BASE/wd/acd"        -- npx -y "$ACP" "$repo" --json
  npm_config_cache="$OGP_BASE/npm-cache/repomix" "$RT" "repomix_default_$r" 180 "$OGP_BASE/wd/repomix/$r" -- npx -y "$RMP" "$repo"
  "$RT" "gitingest_default_$r" 180 "$OGP_BASE/wd/gitingest/$r" -- "$V/gitingest/bin/gitingest" "$repo"
  "$RT" "f2p_default_$r"       180 "$OGP_BASE/wd/f2p"             -- "$V/files-to-prompt/bin/files-to-prompt" "$repo"
  git -C "$repo" status --porcelain > "$OGP_BASE/out/gitstatus_after_$r.txt"
  echo "== $r done $(date '+%H:%M:%S') sha=$(git -C "$repo" rev-parse HEAD)" >> "$OGP_BASE/logs/measure.progress"
done

# ---- 5. acd --explain: 3 representative paths per repo -----------------------------------------------------
A() { npm_config_cache="$OGP_BASE/npm-cache/acd" "$RT" "acd_explain_$1_$2" 60 "$OGP_BASE/wd/acd" -- npx -y "$ACP" "$OGP_BASE/repos/$1" --explain "$3"; }
A requests exclude ext/requests-logo.ai;  A requests keep src/requests/api.py;  A requests between ext/requests-logo.svg
A express  exclude .npmrc;                A express  keep lib/application.js;   A express  between History.md
A react    exclude yarn.lock;             A react    keep packages/react/index.js
A react    between "compiler/apps/playground/__tests__/e2e/__snapshots__/page.spec.ts/01-user-output.txt"
A Pillow   exclude Tests/images/hopper.jpg; A Pillow keep src/PIL/Image.py;    A Pillow  between Tests/images/hopper.ppm
A rollup   exclude package-lock.json;     A rollup   keep src/Bundle.ts;       A rollup   between "test/cli/samples/dash-after-boolean-flag/-"

# ---- 6. llm-context on scratch copies (-r = stdout; without it lc-context copies to the clipboard) ---------
lcrun() { # repo timing-label outfile timeout cmd...  (the timing label and the output file name differ on purpose: build_rows.py reads out/lc_context_<repo>.out)
  r="$1"; label="$2"; of="$3"; to="$4"; shift 4
  t0=$(date '+%Y-%m-%dT%H:%M:%S%z'); e0=$(date +%s)
  ( cd "$OGP_BASE/wd/lc/$r" && /usr/bin/timeout -k 5 "$to" "$@" </dev/null ) > "$OGP_BASE/out/$of.out" 2> "$OGP_BASE/out/$of.err"; rc=$?
  e1=$(date +%s)
  printf '%s\t%s\t%s\t%s\t%s\t%s\t(cd %s && %s)\n' "$label" "$t0" "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$((e1-e0))" "$rc" "$to" "$OGP_BASE/wd/lc/$r" "$*" >> "$OGP_BASE/logs/timings.tsv"
}
for r in $REPOS; do
  mkdir -p "$OGP_BASE/wd/lc"; rm -rf "$OGP_BASE/wd/lc/$r"; cp -R "$OGP_BASE/repos/$r" "$OGP_BASE/wd/lc/$r"
  lcrun "$r" "lc_init_$r" "lc_init_$r" 60 "$V/llm-context/bin/lc-init"
  lcrun "$r" "lc_context_${r}_rule_lc_prm-developer" "lc_context_$r" 120 "$V/llm-context/bin/lc-context" -r lc/prm-developer
done


# ---- 7. extract + build rows.json --------------------------------------------------------------------------
python3 -I "$OGP_BASE/scripts/extract.py" > "$OGP_BASE/out/extract_summary.json"; rc1=$?
if [ "$rc1" -eq 0 ]; then mkdir -p "$(dirname "$OUT_JSON")"; python3 -I "$OGP_BASE/scripts/build_rows.py" "$OUT_JSON"; rc2=$?; else rc2=skip; fi
dirty=0; for r in $REPOS; do n=$(wc -l < "$OGP_BASE/out/gitstatus_after_$r.txt" 2>/dev/null | tr -d ' '); [ "$n" = "0" ] || { echo "WARNING: $r has $n uncommitted change(s) after the runs" >&2; dirty=1; }; done
if [ "$rc1" -ne 0 ] || [ "$rc2" -ne 0 ]; then echo "REPRO: FAILED (extract rc=$rc1, build rc=$rc2); raw outputs are under $OGP_BASE/out and $OGP_BASE/logs"; exit 1; fi
[ "$dirty" -eq 0 ] || echo "REPRO: rows written to $OUT_JSON, but a repo was modified (see warnings above)   end=$(date '+%Y-%m-%dT%H:%M:%S%z')"
echo "REPRO: OK rows=$("$(command -v python3)" -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["row_count"])' "$OUT_JSON") file=$OUT_JSON end=$(date '+%Y-%m-%dT%H:%M:%S%z')"
