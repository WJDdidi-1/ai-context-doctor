# Public repository study: ai-context-doctor 0.8.0

> Sections 1–9 describe 0.8.0. The eight defects of section 7 were fixed in 0.9.0 and the same 40 repositories were re-run (section 10), then once more with the published 0.9.1 (section 11) and again with the published 0.9.2 (section 12).

Date: 2026-12-21. Package: `ai-context-doctor@0.8.0` from the npm registry (the published package, not a checkout). Machine: macOS (darwin 27.2.0, arm64), Node v24.15.0, npm 11.12.1, local disk.

Every score and every byte or noise percentage below is a **static-scan estimate** produced by the tool from file names and sizes; run times, scan counts and clone sizes are observed values. Nothing here measures what an agent actually reads, and nothing here is a token saving. The repositories are named only so the rows can be reproduced; a low score means "large, with some big files", not "bad repository".

## Summary

- 40 well-known public repositories, shallow-cloned at the tips listed below. 80 scans (text and `--json`): 0 crashes, 0 non-zero exits, 0 truncated reports.
- Wall clock per run, `npx` start-up included: 0.78 s to 4.25 s, median 0.945 s (the slowest has 115,965 files).
- `AI Context Health`: 36 to 88, median 58.5. `What reaches the model`: 50 to 88, median 60.
- Over all 40 repositories, 58.0 % of the points lost came from `context volume` and 24.3 % from `file sprawl`; 7.9 % came from `context noise`. 31 of 40 lose the full 25 (volume); 21 of 40 lose both the full 25 and the full 15 (file sprawl).
- `Context noise estimate` (share of scanned bytes in `build`/`dist`/`coverage`/`.next`/`.turbo` directories, npm-style lockfiles, `*.log`, and files over 1 MB): 0 % to 49 %, median 5.5 %.
- At the default strength 3 with no `.aiignore`, the tool holds back 0.0 % to 49.2 % of scanned bytes per repository (15.8 % of all scanned bytes).
- It suggests `.aiignore` lines for 25 of 40 repositories. In 0 of 40 would those lines move `What reaches the model` at the default strength, and the text output says so.
- `--write` on five repositories: at the default strength the score did not move on any of the five (0 points); at strength `Off`, where `.aiignore` is the only filter, it moved by +4, +1, +2, 0 and 0.
- 9 friction points and 8 mis-categorisations or misleading outputs are listed below. None is a crash.

## 1. Question

What does the published CLI print on real, well-known repositories, how long does it take, what does its own `--write` change, and where is the output wrong or hard to understand on a first run?

## 2. Method and exact commands

Sample: 40 repositories I picked by hand across TypeScript/JavaScript, Python, Go, Rust, Java and C, including mono-repos and small libraries. It is a convenience sample, not a random one.

```bash
# one clone per repository, 8 at a time, 120 s timeout each (none timed out), all on 2026-12-21 11:39 CST
git clone --depth 1 --single-branch https://github.com/<owner>/<name>.git /tmp/ogp-r83/acdstudy/repos/<name>
git -C /tmp/ogp-r83/acdstudy/repos/<name> rev-parse HEAD
du -sk /tmp/ogp-r83/acdstudy/repos/<name>

# every scan ran from /tmp/ogp-r83/acdstudy/run, never from inside a clone; the clone is an argument
cd /tmp/ogp-r83/acdstudy/run
/usr/bin/time -p npx --yes ai-context-doctor@0.8.0 /tmp/ogp-r83/acdstudy/repos/<name>            # text mode, timed
npx --yes ai-context-doctor@0.8.0 /tmp/ogp-r83/acdstudy/repos/<name> --json > <name>.json      # JSON mode

# primary language, as GitHub reports it
gh api repos/<owner>/<name> --jq '.language'
```

Column meanings in the table: *Clone on disk* is `du -sk` of the clone including `.git/`, which the tool skips. *Scanned* is `scannedBytes` from the JSON. *Health* is `healthScore`. *Reaches the model* is `effectiveScore` at the default strength 3 with no `.aiignore` in the repository. *Noise est.* is `noisePercent`. *Held back* is `blockedBytes / scannedBytes`. *Wall* is the `real` time of the text-mode run.

Six clones came out larger than the ~250 MB guideline I was given (kubernetes 413 MB, microsoft/TypeScript 481 MB, microsoft/vscode 530 MB, pytorch 378 MB, vercel/next.js 334 MB, webpack 613 MB on disk). I kept them because they are the large repositories the tool is meant for; excluding them gives Health 36–88 (median 59.0) and Reaches the model 50–88 (median 61.0), so the picture does not change.

GitHub reports `microsoft/TypeScript` as Go; the table shows what the API returns.

## 3. Per-repository results

| # | Repository | Language | Tip | Clone on disk | Files | Scanned | Health | Reaches the model | Noise est. | Held back | Wall |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `BurntSushi/ripgrep` | Rust | 3e85c6c | 5 MB | 230 | 3.2 MB | 77 | 77 | 0% | 0.0% | 0.79s |
| 2 | `angular/angular` | TypeScript | 8fcdd69 | 207 MB | 11,796 | 117.2 MB | 45 | 54 | 26% | 26.3% | 2.04s |
| 3 | `apache/kafka` | Java | 253f8eb | 124 MB | 7,734 | 87.5 MB | 59 | 59 | 2% | 2.3% | 1.07s |
| 4 | `axios/axios` | JavaScript | ff6f628 | 8 MB | 538 | 4.9 MB | 64 | 66 | 12% | 12.2% | 0.81s |
| 5 | `babel/babel` | TypeScript | 3b0ad9e | 180 MB | 30,752 | 56.7 MB | 47 | 60 | 43% | 42.9% | 1.55s |
| 6 | `chalk/chalk` | JavaScript | 96a79b9 | 1 MB | 29 | 0.4 MB | 66 | 66 | 0% | 0.0% | 0.78s |
| 7 | `clap-rs/clap` | Rust | 275db34 | 6 MB | 633 | 3.4 MB | 74 | 74 | 0% | 0.0% | 0.85s |
| 8 | `date-fns/date-fns` | TypeScript | a9739fb | 19 MB | 2,070 | 10.8 MB | 64 | 65 | 4% | 4.3% | 0.90s |
| 9 | `django/django` | Python | 75c3564 | 74 MB | 7,037 | 43.2 MB | 59 | 59 | 0% | 0.0% | 1.09s |
| 10 | `encode/httpx` | Python | e347fb5 | 7 MB | 125 | 3.2 MB | 63 | 63 | 0% | 0.0% | 0.85s |
| 11 | `eslint/eslint` | JavaScript | 91a2dff | 37 MB | 2,319 | 23.0 MB | 58 | 59 | 5% | 4.8% | 0.96s |
| 12 | `expressjs/express` | JavaScript | 43fca52 | 2 MB | 216 | 0.7 MB | 88 | 88 | 0% | 0.0% | 0.88s |
| 13 | `facebook/react` | JavaScript | b8346a2 | 73 MB | 7,353 | 39.2 MB | 53 | 59 | 21% | 20.9% | 1.18s |
| 14 | `fastapi/fastapi` | Python | 48f3584 | 59 MB | 3,304 | 34.3 MB | 53 | 54 | 3% | 3.4% | 0.97s |
| 15 | `gin-gonic/gin` | Go | fb80bbd | 2 MB | 130 | 0.9 MB | 88 | 88 | 0% | 0.0% | 0.85s |
| 16 | `git/git` | C | be38539 | 77 MB | 4,877 | 49.5 MB | 59 | 60 | 2% | 2.2% | 0.85s |
| 17 | `golang/go` | Go | 0066243 | 241 MB | 15,718 | 134.7 MB | 54 | 59 | 22% | 22.1% | 1.63s |
| 18 | `google/guava` | Java | a167bc9 | 46 MB | 3,279 | 34.8 MB | 56 | 60 | 15% | 15.3% | 0.94s |
| 19 | `hashicorp/terraform` | Go | ff79b3b | 51 MB | 5,677 | 25.9 MB | 59 | 59 | 1% | 1.1% | 1.04s |
| 20 | `jestjs/jest` | TypeScript | a47fa64 | 71 MB | 3,538 | 35.3 MB | 37 | 50 | 47% | 46.9% | 0.95s |
| 21 | `kubernetes/kubernetes` | Go | 5a0d3e2 | 413 MB | 26,643 | 225.3 MB | 56 | 60 | 13% | 13.1% | 2.52s |
| 22 | `lodash/lodash` | JavaScript | 2b5e6f7 | 6 MB | 72 | 2.8 MB | 61 | 69 | 34% | 34.3% | 0.81s |
| 23 | `microsoft/TypeScript` | Go | fa38120 | 481 MB | 70,146 | 222.1 MB | 56 | 60 | 16% | 15.6% | 2.65s |
| 24 | `microsoft/vscode` | TypeScript | 7c72ad7 | 530 MB | 21,740 | 366.1 MB | 52 | 59 | 20% | 20.2% | 1.58s |
| 25 | `numpy/numpy` | Python | 7361c45 | 54 MB | 2,344 | 37.8 MB | 61 | 62 | 6% | 5.9% | 0.89s |
| 26 | `pallets/flask` | Python | 49943b5 | 3 MB | 236 | 1.7 MB | 77 | 77 | 0% | 0.0% | 0.81s |
| 27 | `pandas-dev/pandas` | Python | 4df45fc | 82 MB | 2,702 | 60.2 MB | 55 | 60 | 18% | 17.6% | 0.89s |
| 28 | `postgres/postgres` | C | c5ea793 | 196 MB | 7,777 | 141.6 MB | 57 | 60 | 10% | 10.2% | 1.14s |
| 29 | `psf/requests` | Python | 76dfda3 | 9 MB | 128 | 4.2 MB | 36 | 63 | 49% | 49.2% | 0.86s |
| 30 | `python/cpython` | Python | 88ba522 | 173 MB | 5,661 | 123.5 MB | 57 | 59 | 10% | 9.6% | 1.01s |
| 31 | `pytorch/pytorch` | Python | 3c506be | 378 MB | 22,203 | 248.7 MB | 54 | 59 | 16% | 16.2% | 1.38s |
| 32 | `redis/redis` | C | 41eb2cb | 35 MB | 1,963 | 24.3 MB | 66 | 66 | 0% | 0.1% | 0.93s |
| 33 | `scikit-learn/scikit-learn` | Python | 3426b1c | 36 MB | 1,809 | 23.9 MB | 64 | 64 | 0% | 0.0% | 0.89s |
| 34 | `serde-rs/serde` | Rust | 0233d41 | 3 MB | 347 | 1.3 MB | 85 | 85 | 0% | 0.0% | 0.80s |
| 35 | `spring-projects/spring-boot` | Java | 3b8ef95 | 78 MB | 12,010 | 34.3 MB | 58 | 60 | 4% | 4.3% | 1.89s |
| 36 | `tokio-rs/tokio` | Rust | 5fb19a8 | 11 MB | 900 | 6.4 MB | 72 | 72 | 0% | 0.0% | 0.87s |
| 37 | `vercel/next.js` | JavaScript | dd45957 | 334 MB | 36,323 | 158.3 MB | 50 | 57 | 24% | 24.0% | 2.37s |
| 38 | `vitejs/vite` | TypeScript | 4fb505c | 41 MB | 3,040 | 17.6 MB | 43 | 50 | 28% | 27.9% | 0.93s |
| 39 | `vuejs/core` | TypeScript | f6d7e14 | 10 MB | 705 | 6.6 MB | 71 | 71 | 3% | 2.9% | 1.20s |
| 40 | `webpack/webpack` | JavaScript | 749a5fd | 613 MB | 115,965 | 147.8 MB | 56 | 59 | 12% | 12.5% | 4.25s |

## 4. Aggregates

| Measure (40 repositories) | Min | Median | Max | Mean |
| --- | --- | --- | --- | --- |
| `AI Context Health` (`healthScore`) | 36 | 58.5 | 88 | 60.2 |
| `What reaches the model` (`effectiveScore`, strength 3, no `.aiignore`) | 50 | 60 | 88 | 63.8 |
| `Context noise estimate` (`noisePercent`, share of scanned bytes) | 0 % | 5.5 % | 49 % | 11.7 % |
| Held back at strength 3 (`blockedBytes / scannedBytes`) | 0.0 % | 5.3 % | 49.2 % | 11.7 % |
| Wall clock of the text run (s) | 0.78 | 0.945 | 4.25 | 1.24 |

Status line: 24 repositories print `Too much noise for an AI coding agent`, 13 print `Some context noise found`, 3 print `Looks clean for an AI coding agent`.

Where the health points go, summed over the 40 repositories (1,591.3 points lost in total): `context volume` 922.5 (58.0 %), `file sprawl` 387.4 (24.3 %), `context noise` 125.7 (7.9 %), `binary payloads` 97.8 (6.1 %), `one file dominating` 57.9 (3.6 %). The volume loss is full for anything over 4 MB and the sprawl loss is full from 3,000 files (`lib/score.js` in 0.8.0), so a real-world repository tops out at about 60 before any noise is counted.

What the default strength held back, by category (files / bytes over all 40 repositories): `build` 1,576 / 25.6 MB, `large` (over 1 MiB) 152 / 375.8 MB, `lockfile` 157 / 22.8 MB, `log` 114 / 0.29 MB. All 1,999 were held back by the strength; none by a rule, because none of the repositories has an `.aiignore`.

Reasons in the per-repository "Top context waste" lists (5 entries at most each): `large file` 76, `lockfile` 17, `generated build output` 9, `local log file` 6.

## 5. Before and after an `.aiignore`

The `.aiignore` files were **written by the tool itself** (`npx --yes ai-context-doctor@0.8.0 <clone> --write`), not by hand. Each clone had no `.aiignore` before. Measured twice: at the default strength 3, and at strength `Off`, which I set by writing `.aiignore.policy.json` with `{"level": 1, "key": "off"}` into the clone, because at `Off` the `.aiignore` rules are the only filter. The clone was restored afterwards.

"Score" is `What reaches the model` (`effectiveScore`); "KB let through" is `allowedBytes`. Both are static-scan estimates.

| Repository | Rules `--write` added | Score, default strength: before → after | KB let through, default: before → after | Score, strength `Off`: before → after | KB let through, `Off`: before → after |
| --- | --- | --- | --- | --- | --- |
| `facebook/react` | 3 (`yarn.lock`, `.env*`, `package-lock.json`) | 59 → 59 | 31,783 → 31,783 | 53 → 57 | 40,172 → 33,619 |
| `vercel/next.js` | 11 (`dist/`, `pnpm-lock.yaml`, `build/`, `.env*`, keys, …) | 57 → 57 | 123,122 → 123,090 | 50 → 51 | 162,082 → 152,526 |
| `spring-projects/spring-boot` | 59 lines (`build/`, `package-lock.json`, test keys) | 60 → 60 | 33,625 → 33,444 | 58 → 60 | 35,142 → 33,444 |
| `golang/go` | 37 lines (`go.env`, `coverage/`, `dist/`, `build/`, `*.log`, test certs, `secret.go`) | 59 → 59 | 107,485 → 107,457 | 54 → 54 | 137,894 → 137,210 |
| `psf/requests` | 5 (`ca-private.key`, `server.key`, `server.pem`, `client.key`, `client.pem`) | 63 → 63 | 2,209 → 2,194 | 36 → 36 | 4,347 → 4,332 |

`AI Context Health` did not change in any run (53, 50, 58, 54 and 36 before and after), which is by design: it describes the folder, not the rules.

Reading: at the default strength the strength already holds those files back, so the written rules add nothing to the score and only 0 to 181 KB to the held-back bytes. At `Off` the same rules hold back 15 KB to 9,556 KB per repository and move the score by at most 4 points. The file the tool writes for `golang/go` and `spring-projects/spring-boot` also hides hand-written source (see defect 3), which the header "Review before committing" is the only warning about.

## 6. First-run experience

- Cold npm cache (a new empty cache directory passed with `npm_config_cache`): `npx --yes ai-context-doctor@0.8.0 --version` took 2.87 s (`real`, `/usr/bin/time -p`; 11:40:07 → 11:40:10). The cache held 336 KB afterwards.
- Warm: the same command took 0.86 s, 0.85 s and 0.83 s. I cannot say whether the default npm cache already held the package before my first run, because other agents use this machine.
- No errors, no prompts, nothing to log into. On a directory that is not a git repository it runs normally (`Repo: nongit`, `Scanned: 4 files, 2.00 MB`).
- On an empty directory it exits 0 with `Scanned: 0 files, 0 B`, `AI Context Health: 100/100`, `Status: Looks clean for an AI coding agent`.

Friction points, in the order I hit them:

1. The output says `strength 3 (Balanced)`, but `--help` never mentions a strength and there is no flag: `--strength 1` prints `Unknown option: --strength` and exits 1. I had to read `lib/policy.js` to learn that the strength lives in `.aiignore.policy.json`; the README mentions that file far below the first screen.
2. `--help` prints the usage as `node bin/ai-context-doctor.js`, not as the `npx ai-context-doctor` that was just typed.
3. The health score mostly measures size. 21 of 40 repositories lose 40 points to volume and file sprawl, no rule can change that, and the text output does not say so.
4. The status wording contradicts the line under it: `Status: Too much noise for an AI coding agent` above `0% likely noise` and `No obvious context waste found` (defect 1).
5. `Suggested .aiignore` reads like a call to action although in 0 of 40 runs it would move the score at the default strength. The warning sentence is there, but the `Next step:` line is the same whether or not there is anything to do.
6. `Review before sharing` and `Suggested .aiignore` are not capped in text mode: the kubernetes run prints 481 lines (363 review items, 73 suggested lines); spring-boot prints 291; cpython 110.
7. An empty directory is reported as `Looks clean for an AI coding agent` rather than as having nothing to scan.
8. The CLI does not block anything itself; the `What reaches the model` number describes what a companion guard applying the same rules would let through. I only understood that from the FAQ near the end of the README.
9. `--explain` prints a token range for binary files too: for a 2 MiB zero-filled file it printed `~485452–680894 tokens`. The bytes-per-token range was measured on source text (`docs/research/token-estimation.md`).

Behaviours that worked as documented: `--dry-run` on its own exits 1 with `--dry-run only applies to --write. Pass both, or drop --dry-run.`; `--explain nope.js` exits 2 with a message naming the scanned directory; a file passed as the target exits 1 with `is not a readable directory`.

## 7. Defects and misleading output (fixed in 0.9.0, see section 10)

No crash in 80 scans. These are wrong or misleading outputs on real repositories:

1. **Status says "noise" when the points went to size.** `npx --yes ai-context-doctor@0.8.0 /tmp/ogp-r83/acdstudy/repos/django` prints `AI Context Health: 59/100`, `Status: Too much noise for an AI coding agent`, `Context noise estimate:` / `0% likely noise`, `Top context waste:` / `No obvious context waste found.` Its losses are volume 25, sprawl 15, binary 0.6. The same status is printed for apache/kafka (2 % noise) and hashicorp/terraform (1 %).
2. **Any directory named `build`, `dist` or `coverage` at any depth counts as generated output and is held back, even when it is hand-written source.** golang/go: 136 held-back paths including `src/cmd/dist/build.go` and `src/cmd/compile/internal/coverage/cover.go` (`build · category rule at strength 3 (Balanced)`). spring-projects/spring-boot: 374 files, 245 of them under `buildSrc/src/` (Gradle convention-plugin sources such as `buildSrc/src/main/java/org/springframework/boot/build/AntoraConventions.java`). microsoft/vscode: 631 files, 598 of them under `build/` (`gulpfile.cli.ts`, `filters.ts`, …). date-fns: `pkgs/core/scripts/build/`. microsoft/TypeScript: `tsc/internal/execute/build`.
3. **The suggested `.aiignore` persists defect 2.** After `--write` on golang/go the file contains `coverage/`, `dist/`, `build/`, and `--explain src/cmd/dist/build.go` then prints `Verdict: blocked`, `Rule: .aiignore rule "dist/"`, `Why: generated build output`. On spring-projects/spring-boot the written file starts with `build/`, and `--explain buildSrc/src/main/java/org/springframework/boot/build/AntoraConventions.java` prints `Verdict: blocked`, `Rule: .aiignore rule "build/"`, `Why: generated build output`.
4. **Name-based suggestions include source files.** python/cpython: `secrets.py` is `Lib/secrets.py` (1,984 bytes, a standard-library module) and `secrets.rst` is `Doc/library/secrets.rst`. hashicorp/terraform: `credentials.go` is `internal/command/cliconfig/credentials.go`. microsoft/vscode: `secrets.ts` is `src/vs/platform/secrets/common/secrets.ts`.
5. **Only npm-style lockfiles are recognised.** `Cargo.lock` (BurntSushi/ripgrep 13,808 B; clap-rs/clap 108,901 B) and `go.sum` (gin-gonic/gin 7,878 B; hashicorp/terraform 94,519 B) are not flagged; ripgrep and clap report `0% likely noise`; ripgrep prints `No suggestions yet.`
6. **The `deploy` substring marks documentation as scripts.** pallets/flask lists 12 files such as `docs/deploying/gunicorn.rst deployment script` and `docs/tutorial/deploy.rst deployment script`; django lists `docs/howto/deployment/asgi/index.txt deployment script`.
7. **Template rule mislabels.** golang/go prints `src/Make.dist            environment template (usually safe to share)`.
8. **"Large file" is the most common waste reason, and large is not the same as useless.** Held back at the default strength: microsoft/TypeScript `tsc/internal/bundled/libs/lib.dom.d.ts` (2.29 MB as the tool prints it), webpack `lib/javascript/syntax-printer.js` (2.92 MB), pytorch `third_party/perfetto/sdk/perfetto.h` (8.03 MB). A generated file such as kubernetes `pkg/generated/openapi/zz_generated.openapi.go` is reported as `large file`, not as generated.

## 8. Limitations

- The tool produces a static-scan estimate from file names and sizes. It does not measure what an agent reads, and no agent was run for this study.
- What an agent reads depends on the agent: some read `package-lock.json` on purpose, some never open a 3 MB header.
- The sample is 40 repositories I chose because they are well known. It is not random and says nothing about smaller or private repositories.
- Clones are shallow, at the tips in the table; byte counts change with every commit.
- Timings are from one machine on a local disk with warm file caches, in sequence, `npx` start-up included.
- The study ran the published 0.8.0. Later versions may print different numbers.
- The before/after `.aiignore` files are what `--write` produced on the first run; nobody edited them, and `golang/go` and `spring-projects/spring-boot` would need a human to remove the `build`-style lines.

## 9. Data

Per-repository `--json` output, `aggregate.csv`, `repos.txt` (owner/name, tip SHA, size, language), `times.tsv` and `summary.json` are kept with the study record outside this repository. The table in section 3 of this document carries the numbers that matter.

## 10. Rerun with 0.9.0 (2026-12-21)

The same 40 repositories at the same commits (39 tips unchanged; `postgres/postgres` had moved on its branch and was scanned at the recorded `c5ea793`), with the 0.9.0 build run by `node` from a neutral directory. 80 scans, 0 non-zero exits.

| Over 40 public repositories | 0.8.0 | 0.9.0 |
| --- | --- | --- |
| `AI Context Health` (min / median / max) | 36 / 58.5 / 88 | 50 / 90.5 / 100 |
| `What reaches the model` (min / median / max) | 50 / 60 / 88 | 80 / 94.0 / 100 |
| Repositories at exactly 100 (`healthScore`) | 0 | 10 |
| Lost points, volume + file count + one file dominating | 1,368.3 | 0 |
| Lost points, noise / binaries / actionable rules | 125.7 / 97.8 / — | 155.8 / 368.4 / 0 |
| Repositories where `--write` changes `What reaches the model` at the default strength | 0 of 40 | 0 of 40 |

Spearman rank correlation of the 0.8.0 and 0.9.0 `healthScore` over the 40 repositories: 0.39 (average ranks for ties). 14 repositories score exactly 100 for `What reaches the model`.

| Repository | Rules written | Default: before → after | `Off`: before → after | KB at `Off`: before → after |
| --- | --- | --- | --- | --- |
| `facebook/react` | 4 | 94 → 94 | 54 → 83 | 40,172 → 33,606 |
| `vercel/next.js` | 25 | 80 → 80 | 78 → 80 | 162,083 → 156,393 |
| `spring-projects/spring-boot` | 58 | 99 → 99 | 99 → 99 | 35,142 → 34,836 |
| `golang/go` | 34 | 95 → 95 | 96 → 96 | 137,894 → 137,857 |
| `psf/requests` | 5 | 80 → 80 | 80 → 80 | 4,347 → 4,333 |

What changed from 0.8.0 to 0.9.0 on these repositories, per defect of section 7:

1. The status line names the largest non-zero term. Over the 40 repositories: 2 × `Fixable noise found`, 6 × `A little fixable noise found`, 16 × `Binary files dominate what reaches the model`, 6 × `A few binary files reach the model`, 10 × `Looks clean for an AI coding agent`; no status says "noise" where the noise term is 0. (Re-measured on the release candidate, data set `2026-12-21-acd-noise-score-r2`: same scores, the wording of 12 repositories is now plain because their largest term lost less than half its ceiling.)
2. No git-tracked, hand-written source file is held back as generated output in any of the 40 repositories (golang/go 0, spring-boot 0, microsoft/vscode 0). Tracked generated output is still held back when it has evidence: kubernetes 84, microsoft/vscode 31, next.js 20. Files in such a directory with no evidence either way are listed as unsure and not scored: 434 files, 7.7 MB over 12 repositories.
3. `--write` only writes rules that cover files the scan itself holds back (golang/go `/dist/`, spring-boot none for `build/`).
4. No source or documentation file is under "Review before sharing" in any of the 40 repositories.
5. `Cargo.lock` (ripgrep, clap) and `go.sum` (gin, terraform) are lockfiles.
6. Nothing under a `docs/` path is a deployment script; `src/Make.dist` is not reviewed.
7. See 6.
8. A file over 1 MB is listed as held back by the size limit and is not noise (153 such files over the 40 repositories); generated source is reported as generated (129 files, all under `generated/` directories — no file contents are read).

These are static-scan estimates, not what an agent actually reads.

## 11. Rerun with the published 0.9.1 (2026-12-25)

The same 40 repositories at the same commits as sections 3 and 10, fetched by full commit id this time because the tips have moved on. The package was `ai-context-doctor@0.9.1` from the npm registry, run through `npx` the way the 0.8.0 study did (the 0.9.0 rerun started `node` directly). 80 scans (text and `--json`), 0 non-zero exits, then a `--json --write --dry-run` on every clone and the five `--write` runs of section 5, on copies of the clones. Machine: macOS (darwin 27.3.0, arm64), Node v24.15.0, npm 11.12.1, local disk.

| Over 40 public repositories | 0.9.0 | 0.9.1 (published) |
| --- | --- | --- |
| `AI Context Health` (min / median / max) | 50 / 90.5 / 100 | 50 / 90.5 / 100 |
| `What reaches the model` (min / median / max) | 80 / 94.0 / 100 | 80 / 94.0 / 100 |
| Repositories at exactly 100 (`healthScore`) | 10 | 10 |
| Lost points, noise / binaries / actionable rules | 155.8 / 368.4 / 0 | 155.8 / 368.4 / 0 |
| Repositories where `--write` changes `What reaches the model` at the default strength | 0 of 40 | 26 of 40 |
| Wall clock of a text run | 0.05 s to 4.02 s, median 0.165 s (`node`) | 0.85 s to 5.65 s, median 1.09 s (`npx`) |

No score moved: 0.9.1 changed no weight or threshold, and its one addition to the suggestions, a rule for binary files, is not part of the health score. The status line is the same as in section 10: 2 × `Fixable noise found`, 6 × `A little fixable noise found`, 16 × `Binary files dominate what reaches the model`, 6 × `A few binary files reach the model`, 10 × `Looks clean for an AI coding agent`. Still 434 files, 7.7 MB over 12 repositories listed as unsure and not scored. The timings are longer only because they go through `npx`; they are the same kind of measurement as the 0.8.0 ones (0.78 s to 4.25 s, median 0.945 s).

What moved is what `--write` does. A dry run of `--write` changes `What reaches the model` at the default strength on 26 of the 40 repositories, by up to 20 points; in 0.9.0 it was 0 of 40. The rules that newly hold back files are of three kinds: an extension wildcard for binary files, new in 0.9.1 (`*.png` in 23 repositories, `*.jpg` in 8, `*.gif` and `*.ico` in 3 each); the names of keys, certificates and `.env*` files from the review list; and the bare name of a generated file.

The third kind is worth a look. The suggestion for `pkg/generated/doc.go` in kubernetes/kubernetes is `doc.go`, and as an ignore pattern that also matches every other `doc.go` in the repository: `suggestionEffects` reports 1,050 matched, 13 blocked today, 1,037 newly held back if the rule is written. The same happens for `OWNERS` there (581), `page.tsx` in vercel/next.js (4,022), `__init__.py` in pytorch/pytorch (498) and `README.md` in microsoft/vscode (77). The scan itself holds none of these back, so the score of a plain scan is not affected; a `--write` would be. Recorded here as a finding, not fixed in this rerun. Fixed in 0.9.2: the rule is now the generated directory with its path (`pkg/generated/`), and the figures above describe 0.9.1.

| Repository | Rules written | Default: before → after | `Off`: before → after | KB at `Off`: before → after |
| --- | --- | --- | --- | --- |
| `facebook/react` | 5 | 94 → 100 | 54 → 88 | 40,172 → 32,700 |
| `vercel/next.js` | 28 | 80 → 88 | 78 → 84 | 162,083 → 140,371 |
| `spring-projects/spring-boot` | 60 | 99 → 100 | 99 → 100 | 35,142 → 34,439 |
| `golang/go` | 37 | 95 → 100 | 96 → 100 | 137,894 → 135,004 |
| `psf/requests` | 6 | 80 → 100 | 80 → 80 | 4,347 → 3,635 |

`AI Context Health` did not change in any run (54, 78, 99, 96 and 80 before and after), by design. This time the default strength moved on all five, which it never did in 0.9.0: the binary rules hold back files the strength lets through. At `Off` the largest gain is 34 points (`facebook/react`, 54 → 88). Part of the drop in bytes let through by vercel/next.js is not noise: its written file also contains `page.tsx` and `layout.tsx`, suggested for generated files, which hold back every file of that name.

These are static-scan estimates, not what an agent actually reads.

## 12. Rerun with the published 0.9.2 (2026-12-26)

The same 40 repositories at the same commits as sections 3, 10 and 11, with `ai-context-doctor@0.9.2` from the npm registry through `npx`. 80 scans (text and `--json`), 0 non-zero exits, then a `--json --write --dry-run` on every clone and the five `--write` runs of section 5, on copies of the clones. Machine: macOS (darwin 27.3.1, arm64), Node v24.15.0, npm 11.12.1, local disk. 0.9.2 changed no weight or threshold; its one change is what `--write` suggests for a generated file, the finding at the end of section 11.

| Over 40 public repositories | 0.9.1 (published) | 0.9.2 (published) |
| --- | --- | --- |
| `AI Context Health` (min / median / max) | 50 / 90.5 / 100 | 50 / 90.5 / 100 |
| `What reaches the model` (min / median / max) | 80 / 94.0 / 100 | 80 / 94.0 / 100 |
| Repositories at exactly 100 (`healthScore`) | 10 | 10 |
| Lost points, noise / binaries / actionable rules | 155.8 / 368.4 / 0 | 155.8 / 368.4 / 0 |
| Repositories where `--write` changes `What reaches the model` at the default strength | 26 of 40 | 26 of 40 |
| Wall clock of a text run | 0.85 s to 5.65 s, median 1.09 s (`npx`) | 0.77 s to 4.76 s, median 0.92 s (`npx`) |

The plain scan did not move. `healthScore`, `effectiveScore`, the status line and `noisePercent` are the same as with 0.9.1 in 40 of the 40 repositories, and so are the scanned bytes, the blocked files, the review list and the files listed as unsure (434 files, 7.7 MB over 12 repositories are still listed as unsure and not scored). The runs came out a little faster than in section 11 (mean 1.4 s against 1.5 s). 0.9.2 changed nothing in the scan, so read that as run-to-run variation, not as a speed-up.

What changed is the third kind of rule in section 11. The 67 bare names that stood for a generated file are gone, in 5 repositories (babel/babel, kubernetes/kubernetes, microsoft/vscode, pytorch/pytorch, vercel/next.js), and 28 rules that name the generated directory with its path took their place (`pkg/generated/`, `test/e2e/relay-graphql-swc-single-project/queries/__generated__/`). Over the 40 repositories `--write` would add 397 rules instead of 436. Every other kind is as it was: 37 lockfiles, 53 extension wildcards, 5 `.env*`, 5 `*.log`, 29 single files by path, and 238 bare names that are not for a generated file (keys, certificates and other names from the review list).

So the finding of section 11 is gone. `suggestionEffects` lists 295 rules with `newlyBlockedFiles` above 0, in 29 repositories. Written, they would hold back 2,512 files that the scan lets through today, 126.1 MB; with 0.9.1 it was 321 rules in 30 repositories and 12,006 files, 136.5 MB. Checked against `git ls-files` of each clone, none of the 2,512 is hand-written source: 1,975 are binary files (1,527 of them `*.png`) and 537 are keys (209 `.key`), certificates (145 `.pem`), `.env*` files, archives and such. The same check on the 0.9.1 rules finds 8,376 hand-written source files, 5,872 `.tsx`, 1,796 `.go`, 498 `.py` and 210 `.ts`; 4,022 `page.tsx` in vercel/next.js and 1,037 `doc.go` in kubernetes/kubernetes were the largest. The 28 directory rules hold back nothing new: the files in them are held back by the scan already.

| Repository | Rules written | Default: before → after | `Off`: before → after | KB at `Off`: before → after |
| --- | --- | --- | --- | --- |
| `facebook/react` | 5 | 94 → 100 | 54 → 88 | 40,172 → 32,700 |
| `vercel/next.js` | 23 | 80 → 88 | 78 → 84 | 162,083 → 142,869 |
| `spring-projects/spring-boot` | 60 | 99 → 100 | 99 → 100 | 35,142 → 34,439 |
| `golang/go` | 37 | 95 → 100 | 96 → 100 | 137,894 → 135,004 |
| `psf/requests` | 6 | 80 → 100 | 80 → 80 | 4,347 → 3,635 |

`AI Context Health` did not change in any run (54, 78, 99, 96 and 80 before and after), as in sections 5, 10 and 11. Four of the five are the same as in section 11. vercel/next.js writes 23 rules instead of 28: 13 bare names (`page.tsx`, `layout.tsx`, `.gitignore` among them) are replaced by 8 generated directories, so at `Off` it lets through 142,869 KB instead of 140,371 and the 4,022 `page.tsx` files stay in. Its score is the same as in section 11, 84 at `Off` and 88 at the default strength. The largest gain at `Off` is still 34 points (`facebook/react`, 54 → 88).

These are static-scan estimates, not what an agent actually reads.
