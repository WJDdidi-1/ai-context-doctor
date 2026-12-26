# How it compares with other tools

There are two kinds of tools here, and they answer different questions.

**Packers** turn a repository into one blob that you paste or pipe to a model: repomix, gitingest, files-to-prompt, llm-context. Their job is getting code in.

**AI Context Doctor** doesn't pack anything. It scans a repository and tells you which files to keep away from the agent and why: what it holds back by default, what you should look at before sharing, and which rule would hold back the rest.

If you want a pack, use a packer. This page is about the question that comes up before you pack, or before you hand an agent the repo as is: what's in there that it doesn't need?

## What I ran

One machine (macOS, arm64), one default run per tool per repo, default settings, no config files, nothing written into the repos. The repos were shallow clones at fixed commits: `psf/requests` 76dfda3, `expressjs/express` 43fca52, `facebook/react` 599f5cd, `python-pillow/Pillow` bdb90fd, `rollup/rollup` ac5581e.

Tools: `repomix@1.19.0`, `gitingest==0.3.1`, `files-to-prompt==0.6`, `llm-context==0.7.3`, `ai-context-doctor@0.10.1`. llm-context needs `lc-init` in the project first (it writes `.llm-context/` and `.claude/skills/` there), so I ran it on a scratch copy of each repo with its shipped `lc/prm-developer` rule.

## What the default run hands over

These are each tool's own numbers, in its own units. They cover different file sets, so read down a column, not across a row.

| Repo | repomix 1.19.0 | gitingest 0.3.1 | files-to-prompt 0.6 | llm-context 0.7.3 | AI Context Doctor 0.10.1 |
|---|---|---|---|---|---|
| requests | 115 files, 686,201 tokens, 1,368,433 chars | 122 files, 170.8k tokens | no size reported | 128 files in full, 37 not included | 128 scanned, 1 held back, 2,262,054 bytes let through |
| express | 216 files, 197,190 tokens, 743,170 chars | 215 files, 198.5k tokens | no size reported | 219 in full, 31 not included | 216 scanned, 0 held back, 726,782 bytes let through |
| react | 7,250 files, 7,859,755 tokens, 32,499,067 chars | 7,137 files, 7.9M tokens | no size reported | 7,066 in full, 196 not included | 7,353 scanned, 50 held back, 32,545,986 bytes let through |
| Pillow | 704 files, 2,175,278 tokens, 6,727,003 chars | 1,270 files, 2.6M tokens | no size reported | 723 in full, 36 not included | 1,822 scanned, 10 held back, 43,907,009 bytes let through |
| rollup | 15,329 files, 3,757,136 tokens, 15,635,808 chars | 10,000 files (its cap), 2.2M tokens | no size reported | 15,240 in full, 70 not included | 15,340 scanned, 4 held back, 9,729,129 bytes let through |

On the token columns: repomix and gitingest both count with tiktoken's `o200k_base` (repomix's README gives it as the default encoding, gitingest's installed source calls it). AI Context Doctor doesn't tokenize. Where it prints `~165320–231877 tokens`, that's a range from a fixed bytes-per-token ratio (3.08 to 4.32 bytes per token, measured on its own repo), which is why it's a range and not a number.

## What each tool tells you about what it left out

**repomix** names every file its Security Check dropped, with an issue count. On requests that was two test files and one docs page (`tests/test_requests.py`, `tests/test_utils.py`, `docs/user/advanced.rst`), so read that list before you trust the pack. On Pillow it reports 123 files detected as binary by content inspection, and leaves them out.

**gitingest** prints file and token totals and no list of what it dropped. Binary content shows up as `[Binary file]`. On rollup it stopped at its 10,000-file cap: the summary says "Files analyzed: 10000" against 15,382 tracked files, and the only signal is a warning on stderr.

**files-to-prompt** prints one warning per file it couldn't decode (`Skipping file … due to UnicodeDecodeError`, 1,094 of them on Pillow). It includes lock files like any other text.

**llm-context** marks every listed file ✓ (full content) or ✗ (not included), and the header says plainly that the listing itself is filtered. On react, `yarn.lock` is ✗.

**AI Context Doctor** gives every held-back file a category and the rule that holds it. The text report shows the first few and points to `--json` for the rest, and `--explain` answers for a single path:

```
$ npx -y ai-context-doctor@0.10.1 /path/to/react --explain yarn.lock
Verdict: blocked
Rule: strength 3 (Balanced) skips lockfiles
Category: lockfile
Size: 697.4 KB (~165320–231877 tokens)
Why: lockfile
Score impact: allowing it would cost 2 points (94/100 -> 92/100).
```

(header lines cut). None of the other four had a per-path query in their `--help` or README.

## Where the packers already do the job

- **Lock files.** All of them except files-to-prompt keep lock files out of the default output. You don't need a scanner for that.
- **Binary files.** repomix drops them by content and tells you how many; files-to-prompt skips them, loudly; gitingest replaces them with a placeholder. At its default strength (3, Balanced), AI Context Doctor holds back any file over 1 MB, binary or not — a documented size cutoff, not a binary detector. On Pillow it let 43,907,009 bytes through in total (22,836,913 bytes counted as binary by extension), and `--explain Tests/images/hopper.jpg` (6.26 KB) says "not blocked". Its answer is a suggested `.aiignore` rule (`*.tif`, `*.ttf`, `*.png`), which only does something for an agent that reads `.aiignore`.
- **Per-file status.** llm-context's ✓/✗ listing tells you, file by file, what made it into the context. AI Context Doctor's default report only lists what it holds back.
- **Secrets in file contents.** repomix runs a content check (Secretlint) and drops matches. AI Context Doctor lists files that look like environments or keys under "Review before sharing" and describes its own results as "heuristic, not a precise token or security analysis".

## Where it's different

- It doesn't follow `.gitignore`, on purpose. An agent that ignores git still reads `dist/`. The packers all respect `.gitignore` by default, but they also drop files git tracks (binaries, hidden files, default ignore patterns, or rule-based ignores), so none of their counts is the number of files git tracks.
- It writes nothing and has no cap. rollup has 15,382 tracked files; it scanned 15,340 of them in about a second.
- It reads `.aiignore`, its own file. None of the four packers' READMEs mention `.aiignore`.

## What this page doesn't claim

"What reaches the model" is a static-scan estimate built from file names, sizes and git metadata. It is not a measurement of what an agent reads, and there's no token-saving number here.

Each number is from one run, with whole-second timings from `date`. Token figures cover different file sets, and AI Context Doctor's range is a byte-based estimate rather than a tokenizer count; repomix and gitingest both use tiktoken's `o200k_base`. They aren't comparable between tools.

Not measured: whether any of the packers recognises generated output (none of the five repos has a committed `dist/` or `build/` directory at the top level), `lc-preview`, and any non-default option.

To rerun all of it:

```
bash docs/research/data/2026-12-26-alternatives-comparison/reproduce.sh
```
