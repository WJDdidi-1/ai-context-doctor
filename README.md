# AI Context Doctor

[![npm](https://img.shields.io/npm/v/ai-context-doctor)](https://www.npmjs.com/package/ai-context-doctor)
[![CI](https://github.com/WJDdidi-1/ai-context-doctor/actions/workflows/ci.yml/badge.svg)](https://github.com/WJDdidi-1/ai-context-doctor/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/ai-context-doctor)](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/LICENSE)
[![downloads](https://img.shields.io/npm/dm/ai-context-doctor)](https://www.npmjs.com/package/ai-context-doctor)

[中文说明](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/README.zh-CN.md)

**AI coding agents read your repository file by file. Some of those files are garbage — build output, logs, lockfiles, a 40 MB data dump. This tool finds them in a few seconds and tells you what to keep away from the agent.**

```bash
npx -y ai-context-doctor
```

No install, no login, no API key, nothing uploaded. It only reads file names, sizes, and your ignore/policy files.

**What this is not.** It does not measure what an agent actually reads, and it does not claim a token saving: every score it prints is an estimate from a static scan of file names, sizes and git metadata, and what an agent really pulls in depends on the agent. Since 0.9.0 size is not scored: on real repositories most lost points used to go to volume and file count, which no rule can change and no agent reads in full. It is not a secret scanner, and the CLI blocks nothing by itself — it reports and suggests, and only `--write` changes a file.

## What it looks like

![Terminal recording: ai-context-doctor 0.11.0 scans a clone of jqlang/jq, then explains the one file it blocks](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/docs/assets/terminal-demo.gif)

A real terminal recording of the published `ai-context-doctor@0.11.0`, run through `npx` on an unmodified clone of [`jqlang/jq`](https://github.com/jqlang/jq) at `9ec6309`: one scan, then `--explain` on the one file it holds back. Nothing in the output was edited, and [`docs/assets/terminal-demo.tape`](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/assets/terminal-demo.tape) reproduces it. The scores are a static-scan estimate, not what an agent actually reads.

Real output of `node bin/ai-context-doctor.js ./demo-ai-context-noise-repo`, run from a clean checkout of this repository:

```text
AI Context Doctor

Repo: demo-ai-context-noise-repo
Scanned: 8 files, 1.50 MB

Size: 1.50 MB in 8 files · not scored: an agent reads a subset.

AI Context Health: 78/100
  Describes the repository's own content, whatever the strength; removing noise files from the repository is what raises it.
Status: A little fixable noise found
Where the points go:
  context noise         -21.7 / 60
  binary payloads           0 / 20
  actionable rules          0 / 15

What reaches the model: 100/100
  the current strength plus .aiignore rules · strength 3 (Balanced) · 335.0 KB of 1.50 MB let through

Blocked from the model:
- coverage/lcov.info           16.7 KB   build · category rule at strength 3 (Balanced)
…
Suggested .aiignore:
*.log
package-lock.json
coverage/
dist/

At strength 3 the strength already blocks these files: writing them changes nothing that reaches the model.

Next step:
Run this before asking your coding agent to inspect a larger repo.
```

**Strength** is how much is held back on its own, whatever your `.aiignore` says. It is 3, `Balanced`, unless the scanned directory has a `.aiignore.policy.json` with another `level`: generated output, lockfiles, logs and files over 1 MB are held back. Through strength 3, binary files are held back by size alone: an image, archive or font that is under the limit, and not covered by one of those categories or a `.aiignore` rule, counts as reaching the model. At strength 4 and 5 (`Strong`, `Strict`), binary files are a category of their own, held back like build output, lockfiles and logs whatever their size. When the binary files that reach the model exceed 1% of the bytes that reach the model, the suggested rules include them, largest extension first and at most three (by path when a `*.ext` wildcard would also cover a non-binary file); `--write` adds them to `.aiignore` only when you ask. `{ "level": 1 }` is `Off`, where only `.aiignore` rules apply. There is no command-line option for it.

## On real repositories

Real output of this version on a shallow clone of [`vuejs/core`](https://github.com/vuejs/core) at `f6d7e14`, recorded 2026-12-23, with the sections in between cut:

```text
AI Context Doctor

Repo: vuejs-core
Scanned: 705 files, 6.58 MB

Size: 6.58 MB in 705 files · not scored: an agent reads a subset.

AI Context Health: 83/100
  Describes the repository's own content, whatever the strength; removing noise files from the repository is what raises it.
Status: Binary files are a large share of the repository's bytes, held back or not
Where the points go:
  context noise          -3.9 / 60
  binary payloads         -13 / 20
  actionable rules          0 / 15

What reaches the model: 87/100
  the current strength plus .aiignore rules · strength 3 (Balanced) · 6.39 MB of 6.58 MB let through

Blocked from the model:
- pnpm-lock.yaml              192.8 KB   lockfile · category rule at strength 3 (Balanced)
…
Suggested .aiignore:
pnpm-lock.yaml
*.png

1 rule above would hold back 2 files that reach the model today and change what reaches the model by +13 points at strength 3.
At strength 3 the strength already blocks the files 1 of the rules above matches: writing it changes nothing that reaches the model.

Next step:
Run this before asking your coding agent to inspect a larger repo.
```

The published 0.9.2 ran on 40 well-known public repositories (TypeScript/JavaScript, Python, Go, Rust, Java, C), the same commits as the 0.8.0, 0.9.0 and 0.9.1 studies. None of the 80 scans failed. A run took 0.77 s to 4.76 s, median 0.92 s, through `npx` with its start-up included, the way the 0.8.0 timings were taken.

| Over 40 public repositories | Min | Median | Max |
| --- | --- | --- | --- |
| `AI Context Health` | 50 | 90.5 | 100 |
| `What reaches the model` (default strength, no `.aiignore`) | 80 | 94.0 | 100 |
| `Context noise estimate` (share of scanned bytes) | 0 % | 0.0 % | 16 % |

The health score is driven by noise and actionable problems, not by size. In 0.8.0, 58.0 % of all lost points on these repositories came from sheer volume and 24.3 % from file count; size now costs nothing and is printed as an unscored `Size` line, because an agent reads a subset of a repository and a big repository is not a bad one. Over the 40 repositories the lost points are now 155.8 for noise and 368.4 for binaries, 0 for actionable rules; 10 repositories score exactly 100.

`--write` adds the suggested rules to `.aiignore`. On five of the repositories, before and after the published 0.9.2 wrote that file (`What reaches the model`; a static-scan estimate, not what an agent actually reads):

| Repository | Default strength: before → after | Strength `Off` (rules only): before → after | KB let through at `Off`: before → after |
| --- | --- | --- | --- |
| `facebook/react` | 94 → 100 | 54 → 88 | 40,172 → 32,700 |
| `vercel/next.js` | 80 → 88 | 78 → 84 | 162,083 → 142,869 |
| `spring-projects/spring-boot` | 99 → 100 | 99 → 100 | 35,142 → 34,439 |
| `golang/go` | 95 → 100 | 96 → 100 | 137,894 → 135,004 |
| `psf/requests` | 80 → 100 | 80 → 80 | 4,347 → 3,635 |

In 0.9.0 the suggestions were all noise rules, and `--write` changed nothing at the default strength on any of the 40 repositories: the strength already holds those files back. Since 0.9.1 it also suggests a rule for the binary files that reach the model, such as `*.png`, and that rule does change it there: with 0.9.2 a dry run of `--write` moves `What reaches the model` on 26 of the 40, by up to 20 points, and the five above all moved. Since 0.9.2 the rule for a generated file is the directory it is in, with its path, not the file's bare name. Checked against `git ls-files`, the rules `--write` would add hold back 2,512 files that the scan lets through, and none of them is hand-written source; the 0.9.1 rules would have held back 8,376 hand-written source files. At strength `Off`, where `.aiignore` is the only filter, the written rules moved the score by up to 34 points. A directory called `build/`, `dist/` or `coverage/` is no longer treated as generated output by its name alone: since 0.9.0 a file there needs evidence, and hand-written source is never held back.

Method, all 40 rows, the friction points and the mis-categorisations found on the way are in [the public repository study](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/research/2026-12-21-public-repo-study.md).

How it compares with repomix, gitingest, files-to-prompt and llm-context on five public repositories is in [the alternatives comparison](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/research/2026-12-26-alternatives-comparison.md).

## How to read it

| Line | What it means |
| --- | --- |
| `Scanned: 8 files, 1.50 MB` | What was actually walked. `.git/` and `node_modules/` are skipped. |
| `AI Context Health: 78/100` | The repository's own content, whatever the strength: 100 minus a noise term (up to 60), a binary term (up to 20) and an actionable term (up to 15). Size is not part of it. Removing noise files from the repository is what raises it. |
| `Size: … not scored` | Bytes and file counts, for information only. |
| `What reaches the model` | The same arithmetic after `.aiignore` rules and the chosen strength are applied, plus how many bytes they let through. |
| `Blocked from the model` | Up to five blocked files, each with its category and the rule or strength cutoff that decided it. More than five are counted on the next line; the full list is `blockedDetails` in the `--json` output. |
| `Text-format image payloads over 64 KB` | Since 0.9.3, and only when there is one: `.svg` and `.eps` files over 64 KB (strictly) that reach the model at this strength. Text, so not binary payloads; images, so not noise either. Reported, never scored, and no rule is suggested for them. The full list is `textImagePayloads.list` in the `--json` output. |
| `Where the points go` | The terms behind the health score, so a low number is explainable instead of mysterious. |
| `Status:` | The largest non-zero term in words. `Fixable noise found` and `Binary files are a large share of the repository's bytes, held back or not` only once that term has lost at least half its ceiling; below it, `A little fixable noise found` or `Binary files are a small share of the repository's bytes, held back or not`. The binary sentence describes the repository's own bytes, counted whether a rule or the strength holds the file back or not; what actually reaches the model is the `What reaches the model` score. It never says noise when the noise term is 0, and under 64 KB or 5 files it says `Too little to judge`. |
| `Top context waste` | The five biggest offenders with the reason each was flagged. |
| `Review before sharing` | Files that look like credentials or deploy scripts. **The tool does not claim they are secret** — it says look before you paste the repo into a chat. |
| `Suggested .aiignore` | Lines you can paste into an ignore file. Nothing is written for you. |

## How it decides

![How a repository and a conversation are scored](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/docs/assets/architecture.svg)

Two paths read the same decision function, which is why the number on the panel and the files the agent was actually kept from cannot disagree: the scan turns a folder into files, bytes and noise and scores it, and every read the agent makes is checked against the same `.aiignore` rules at the chosen strength. Optimize writes those rules, and the next scan and the next read both pick them up.

## What you can do with it

- **Before you hand a repo to an agent** — run it, then `--write` the suggested lines into `.aiignore` instead of copying them by hand.
- **On a repo you just cloned** — see how much of it is generated output before the agent drowns in it.
- **In CI** — `--json` gives a versioned object (`schemaVersion: 2`), so you can pin the shape and fail a build when context health drops.
- **In your own tool** — `require('ai-context-doctor')` exposes the same scan as a function.
- **Inside DeepSeek Harness** — install [`dsh-aiignore`](https://www.npmjs.com/package/dsh-aiignore) and the agent is told automatically when a session opens a noisy workspace, so you do not have to remember to run anything.

## Install

Run it without installing anything:

```bash
npx -y ai-context-doctor
```

Or install it once:

```bash
npm install -g ai-context-doctor
```

Requires Node.js 22 or newer.

## Usage

```bash
ai-context-doctor              # scan the current directory
ai-context-doctor ../some-repo # scan another repository
ai-context-doctor --json       # machine-readable output
ai-context-doctor --explain src/index.js   # explain one file's verdict
ai-context-doctor --write      # add the suggested rules to .aiignore
ai-context-doctor --write --dry-run   # show what --write would add
ai-context-doctor --help
ai-context-doctor --version
```

### Why is this file blocked?

From the shipped demo repository:

```bash
node bin/ai-context-doctor.js ./demo-ai-context-noise-repo --explain package-lock.json
```

Prints the verdict for one path, the rule that decided it, the category it
belongs to, and what letting it through would cost:

```text
AI Context Doctor — explain

Path: package-lock.json
Verdict: blocked
Rule: strength 3 (Balanced) skips lockfiles
Category: lockfile
Size: 35.2 KB (~8,342–11,700 tokens, estimated from the bytes at 3.08–4.32 bytes per token)
Why: lockfile
Score impact: allowing it would cost 18 points (100/100 -> 82/100).
Bytes reaching the model: 343,036 -> 379,072 if allowed (+36,036, this file).
```

The token range on the `Size:` line is an estimate, not a count: the file's
byte count divided by 3.08–4.32 bytes per token, the range measured in
`docs/research/token-estimation.md`. Since 0.10.2 `--explain` also prints the
byte side of the decision on its own line. The score can stay where it is
while the bytes that reach the model grow by the whole file, and the line says
so when that happens (`The score does not move; the bytes do.`).

If a line in `.aiignore` decided it, the `Rule:` line prints that exact line
instead of a strength. When a `!` line is what kept the path — for example
`*.md` followed by `!README.md` — the line is named too, with
`(re-included)` after it, so the explanation does not claim that no rule
matched. An unblocked path says `Verdict: not blocked`. An unknown path is an
error with exit code 2, not a silent "not blocked". Add `--json` to get the same
explanation as an object; a released path keeps `blocked: false` because it
still reaches the model, while `rule` names the `!` line that kept it.

A `.svg` or `.eps` over 64 KB is neither an ordinary source file nor a binary
payload: it is text, so the model reads it as text, and a large export is a
large read. Since 0.9.3 `--explain` calls it a text-format image payload, says
it is not scored, and names the strength from which the size limit holds it
back (`Held back from strength 4 (Strong) on, for its size (over 256.0 KB).`).
It suggests no rule for it, because the same two extensions hold every
hand-written icon; a line in `.aiignore` is yours to write, and it would move
no score. `--json --explain` has `kind: "text-image"` and a `textImage` object
for it.

### Run the example

[`examples/`](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/examples/README.md)
has a self-contained walkthrough of `--explain`. It builds a throwaway
repository, runs the real CLI twice — once with no `.aiignore`, then once after
adding a rule — prints both verdicts, and deletes the fixture:

```bash
node examples/explain-blocked-path.js
# or
npm run example
```

No install or network access; it uses Node.js built-ins and the code in this
checkout. The first verdict is a lockfile blocked by strength 3, the second
names the exact `.aiignore` line.

### Writing `.aiignore`

```bash
npx -y ai-context-doctor --write
```

`--write` appends the rules the report suggests to `.aiignore` in the scanned
directory. It only appends: comments and rules you already have stay exactly as
they are, and running it twice adds nothing the second time. If the file does
not exist it is created with a two-line header. Since 0.9.1 a suggestion is
also left out when the rules already in the file hold back every file it
matches (`*.key` for `server.key`, `tests/certs/` for `client.pem`) or when a
`!` line lets one of them through on purpose; the output names each one it
left out and why (five per reason; any more are counted, and the full list is
in `write.withheld` with `--json`).

`--write --dry-run` prints what would be added and writes nothing.

It will not follow a symbolic link, and it refuses to replace a directory that
happens to be called `.aiignore`.

#### Order and `!`

Rules are applied in file order and the **last matching line decides**, the same
way gitignore works. A leading `!` is an exception: it releases a path that an
earlier line would have blocked.

```text
*.md
!README.md
```

`README.md` reaches the model; every other Markdown file is still blocked by
`*.md`. Order matters: put the negation after the broad rule. If the lines are
reversed, `*.md` matches last and the README is blocked again. A `!` line that
matches nothing changes nothing, and a broad rule below a negation re-blocks
whatever that negation had kept. `--explain README.md` names the deciding line,
printing `Rule: .aiignore rule "!README.md" (re-included)` for this example.

An exception only cancels a matching `.aiignore` rule. It does not override the
chosen strength: at the default strength 3, a file that is a lockfile, a log or
over 1 MiB is still left out even if a `!` line matches it. Use strength 1
(`Off`) when a negation should be the only thing standing between the agent and
the rest of the folder.

`npm test` checks the example above on the packed artifact, not just in this
checkout: it packs the tarball, installs it into an empty directory, and runs the
installed CLI on a fixture whose `.aiignore` is exactly those two lines. The
installed CLI allows `README.md` and still reports `NOTES.md` blocked by `*.md`;
the test reads the example from this section, so the code block and the fixture
cannot drift apart.

The raw health score is a heuristic over file names and sizes and does not change
when you write rules. The `What reaches the model` score applies the `.aiignore`
rules in the scanned directory and the chosen strength, so writing rules can
move what the agent actually sees. The file is also for your agent, your editor,
and your teammates.

### JSON output

```bash
npx -y ai-context-doctor ./some-repo --json
```

#### JSON contract

Every `--json` payload — the report, `--explain`, and errors — starts with `"schemaVersion": 2`. That number versions the shape of this output, not the package version.

`schemaVersion` increments only when the shape changes in a breaking way: a field is renamed, removed, retyped, or redefined. Adding a field keeps the same number. A break ships the new number here, in the [`CHANGELOG`](CHANGELOG.md) migration note, and in the payload together.

A CI script should pin the version before it reads anything else, so a future break fails loudly instead of being parsed as today's shape:

```js
const report = JSON.parse(stdout);
if (report.schemaVersion !== 2) {
  throw new Error(`ai-context-doctor JSON schema ${report.schemaVersion} is not supported`);
}
```

`npm test` verifies the contract from the published artifact, not just this checkout: it runs `npm pack`, installs the tarball into an empty directory, and asserts both the report and its error payload start with `schemaVersion: 2`. Another test reads this section, so the documented number cannot drift from the number the CLI emits.

Returns `schemaVersion`, `repo`, `scannedFiles`, `scannedBytes`, `healthScore`, `status`, `noisePercent`, `usefulPercent`, `topNoise`, `scoreBreakdown` (the terms behind the health score: `noise`, `binary`, `actionable`), `scoreLost`, `effectiveScore`, `effectiveScoreWithoutRules`, `rulesChangeTheScore`, `suggestedRulesChangeTheScore`, `suggestedRulesPoints`, `actionableRules`, `effectiveBreakdown`, `effectiveLost`, `blockedBytes`, `blockedFiles`, `allowedBytes`, `allowedFiles`, `largestBytes`, `binaryBytes`, `size`, `largeFiles`, `unknownOutput`, `textImagePayloads`, `gitMetadata`, `blocked`, `blockedDetails` (alias `blockedReasons`: one entry per blocked path with its `rule`, `matchedRule`, `category`, `level`, `levelLabel`, `blockedBy`, `source`, and `levelReason` / `limitBytes` when the strength did it), `review`, `suggestedAiignore`, `suggestionEffects` (one entry per `suggestedAiignore` rule: how many files it matches, how many of those are blocked today, how many the strength alone blocks, and how many writing it would hold back), `tokenEstimate`, and `strength` / `strengthLabel` — the strength the scores were computed at, so two runs stay comparable. `size`, `largeFiles`, `unknownOutput` and `textImagePayloads` are reported, never scored: `unknownOutput` counts the files under a build directory that have no evidence either way, and `textImagePayloads` holds the `.svg` / `.eps` files strictly over `overBytes` that reach the model (`files` and `bytes` in total, `list` largest first). The text output lists up to five blocked files and points at `--json` for the rest. `suggestedRulesChangeTheScore` answers the question the suggestion list raises: would writing these rules move the number at this strength? At the default strength 3 noise rules usually do not — the strength already blocks those categories — while a rule for binary files that reach the model does, and the text output says which is the case instead of implying the file will help. `truncated: true` appears when a scan cap was hit.

With `--write` it also carries a `write` object: `path`, `created`, `added`, `written`, `dryRun`; since 0.9.1 also `withheld`, the suggestions that were not appended and why (`covered` by a rule already in the file, `released` by a `!` line).

On a small repository with no git metadata — six source files, a `package-lock.json`, a `dist/` holding an emitted `app.min.js` next to a plain `app.js`, a `deploy.sh` and a 2 KB logo — `npx -y ai-context-doctor ./some-repo --json` prints:

```json
{
  "schemaVersion": 2,
  "repo": "some-repo",
  "scannedFiles": 12,
  "scannedBytes": 175438,
  "healthScore": 96,
  "status": "A little fixable noise found",
  "noisePercent": 3,
  "usefulPercent": 97,
  "topNoise": [{"path": "package-lock.json", "bytes": 2840, "reason": "lockfile"}, {"path": "dist/", "bytes": 2048, "reason": "generated build output"}],
  "scoreBreakdown": [{"id": "noise", "label": "context noise", "hint": "likely-unneeded text in the repository: generated output, lockfiles, logs, generated source", "weight": 60, "lost": 3.7, "points": 6.2, "share": 2.8, "bytes": 4888, "detail": [{"id": "large", "label": "large", "bytes": 2048, "share": 1.2}, {"id": "lockfile", "label": "lockfile", "bytes": 2840, "share": 1.6}]}, {"id": "binary", "label": "binary payloads", "hint": "bytes an LLM cannot read as text", "weight": 20, "lost": 0.4, "points": 1.9, "share": 1.2, "bytes": 2048, "detail": null}, {"id": "actionable", "label": "actionable rules", "hint": "noise a suggested rule would remove and the default strength does not already block", "weight": 15, "lost": 0, "points": 0, "share": 0, "bytes": 0, "detail": []}],
  "scoreLost": 4.1,
  "effectiveScore": 100,
  "effectiveScoreWithoutRules": 100,
  "rulesChangeTheScore": false,
  "suggestedRulesChangeTheScore": false,
  "suggestedRulesPoints": 0,
  "actionableRules": [],
  "effectiveBreakdown": [{"id": "noise", "label": "context noise", "hint": "likely-unneeded text in the repository: generated output, lockfiles, logs, generated source", "weight": 60, "lost": 0, "points": 0, "share": 0, "bytes": 0, "detail": []}, {"id": "binary", "label": "binary payloads", "hint": "bytes an LLM cannot read as text", "weight": 20, "lost": 0.4, "points": 2.2, "share": 1.2, "bytes": 2048, "detail": null}, {"id": "actionable", "label": "actionable rules", "hint": "noise a suggested rule would remove and the default strength does not already block", "weight": 15, "lost": 0, "points": 0, "share": 0, "bytes": 0, "detail": []}],
  "effectiveLost": 0.4,
  "blockedBytes": 4888,
  "blockedFiles": 2,
  "allowedBytes": 170550,
  "allowedFiles": 10,
  "largestBytes": 29700,
  "binaryBytes": 2048,
  "size": {"files": 12, "bytes": 175438, "largestBytes": 29700, "largestPercent": 16.9},
  "largeFiles": {"files": 0, "bytes": 0},
  "unknownOutput": {"files": 1, "bytes": 1024},
  "textImagePayloads": {"overBytes": 65536, "files": 0, "bytes": 0, "list": []},
  "gitMetadata": false,
  "blocked": [{"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "rule": null, "rules": [], "category": "lockfile", "categories": ["lockfile"], "level": 3, "levelLabel": "Balanced", "blockedBy": "level", "source": "level", "files": [{"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "category": "lockfile", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}]}, {"path": "dist/", "bytes": 2048, "reason": "generated build output", "rule": null, "rules": [], "category": "build", "categories": ["build"], "level": 3, "levelLabel": "Balanced", "blockedBy": "level", "source": "level", "files": [{"path": "dist/app.min.js", "bytes": 2048, "reason": "generated build output", "category": "build", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}]}],
  "blockedDetails": [{"path": "dist/app.min.js", "bytes": 2048, "reason": "generated build output", "category": "build", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}, {"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "category": "lockfile", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}],
  "blockedReasons": [{"path": "dist/app.min.js", "bytes": 2048, "reason": "generated build output", "category": "build", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}, {"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "category": "lockfile", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}],
  "review": [{"path": "deploy.sh", "reason": "deployment script"}],
  "suggestedAiignore": ["package-lock.json", "dist/app.min.js", "*.png"],
  "suggestionEffects": {"rules": [{"rule": "package-lock.json", "matchedFiles": 1, "blockedFiles": 1, "blockedByStrength": 1, "newlyBlockedFiles": 0, "newlyBlockedBytes": 0}, {"rule": "dist/app.min.js", "matchedFiles": 1, "blockedFiles": 1, "blockedByStrength": 1, "newlyBlockedFiles": 0, "newlyBlockedBytes": 0}, {"rule": "*.png", "matchedFiles": 1, "blockedFiles": 0, "blockedByStrength": 0, "newlyBlockedFiles": 1, "newlyBlockedBytes": 2048}], "newlyBlockedFiles": 1},
  "tokenEstimate": {"noise": {"min": 1131, "max": 1587}, "useful": {"min": 39479, "max": 55373}},
  "strength": 3,
  "strengthLabel": "Balanced"
}
```

`healthScore` is 100 minus the terms in `scoreBreakdown`; `effectiveScore` is the same arithmetic after the strength and `.aiignore` were applied. `dist/app.js` is the one file under `unknownOutput`: it sits in a build directory and nothing says whether it is output, so it is listed and not scored. `textImagePayloads` is empty here: the logo is a PNG, which is a binary payload, and the repository has no `.svg` or `.eps` over 64 KB.

If the path is not a readable directory, `--json` still prints a single JSON object — never a banner — and exits with code 1, so a CI step can parse the failure:

```json
{
  "schemaVersion": 2,
  "error": "not-a-readable-directory",
  "message": "/path/you/passed is not a readable directory.",
  "target": "/path/you/passed"
}
```

## Use it from code

```js
const { scanRepository } = require('ai-context-doctor');

const report = scanRepository(process.cwd());
console.log(report.healthScore, report.topNoise);
```

The package ships TypeScript declarations for every export, so the same import type-checks under `node16`, `nodenext` and `bundler` resolution.

`writeAiignore(aiignorePath, suggested, { dryRun })` is the writer behind `--write`, if you want the same behaviour from code.

`explainPath(root, relativePath, { rules, level })` is the decision behind `--explain`; it returns the verdict, the deciding rule, the category and the score impact without printing anything.

`scanRepository(root, { maxFiles, maxBytes })` is synchronous and has no dependencies. Pass a cap for huge trees; the report then carries `truncated: true`.

## Use it from an MCP client

The same scan is also an MCP server, so an agent can ask for the report itself instead of you pasting terminal output into the chat. `ai-context-doctor-mcp` starts it over stdio with two read-only tools, both advertised as such with `annotations.readOnlyHint: true`:

- `scan_repository` returns the health score, what each scoring term lost, the files held back (counted by category, the first 20 listed) and the suggested `.aiignore` rules. An optional `strength` of 1 to 5 picks the same strengths the CLI reads from `.aiignore.policy.json`; left out, the policy file decides.
- `explain_path` answers for one file, the same as `--explain`: why it is or is not held back.

It writes nothing (there is no `--write`), makes no network requests, and refuses any path outside the directory it was started on. Every scan result also says what the score is: a static estimate from file names, sizes and git metadata, not a measurement of what your agent actually read.

Any client that starts a server from a `command` and `args` can run it. Claude Desktop, in `claude_desktop_config.json` (Cursor's `mcp.json` uses the same `mcpServers` shape):

```json
{
  "mcpServers": {
    "ai-context-doctor": {
      "command": "npx",
      "args": ["-y", "ai-context-doctor-mcp", "--root", "/path/to/your/repo"]
    }
  }
}
```

VS Code, in `mcp.json`, lists each server under `servers`:

```json
{
  "servers": {
    "ai-context-doctor": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "ai-context-doctor-mcp", "--root", "/path/to/your/repo"]
    }
  }
}
```

The directory you pass is the root: `path` arguments resolve against it, and anything outside is refused. Either form takes it, on the command line too: `npx -y ai-context-doctor-mcp [directory]`, or `--root <directory>` as in the configs above. Without a directory the root is the working directory the client happens to start the server in, which is not always the repository you meant. On 0.10.x the same server is `npx -y ai-context-doctor mcp [directory]`; 0.11.0 moved the subcommand to the new package, and the old form now only prints a migration notice.

The server and the CLI share one library, so the numbers agree; the server's tests compare the two on the demo repository. The server itself is exercised over stdio with the official SDK client. The three app configs above follow each app's documented format and have not been run inside those apps.

The core package has no runtime dependencies; the separate `ai-context-doctor-mcp` package carries the official `@modelcontextprotocol/sdk`.

## DeepSeek Harness plugin

[![checked with dsh-plugin-toolkit](https://raw.githubusercontent.com/WJDdidi-1/dsh-plugin-toolkit/main/docs/badge.svg)](https://github.com/WJDdidi-1/dsh-plugin-toolkit)

[`dsh-aiignore`](https://www.npmjs.com/package/dsh-aiignore) packages the same scan as a Host plugin. When a session opens a workspace, the agent gets one short note naming the files that would waste its context — and nothing at all when the workspace is clean.

```bash
dsh plugin --profile web add dsh-aiignore
```

The plugin also adds an **AIignore** tab to the right sidebar, opened from a
folder button in the composer. It opens on **Protection**: how many reads in
*this conversation* are junk and that your rules now hold back, and roughly how
many tokens never reached the model. Before you optimize it says the honest
version — "2 reads are junk and still reach the model" — so the button has
something to be measured against. One primary button, *Optimize now*, rescans,
writes what is missing, re-reads the conversation and reports the score before
and after; when nothing is missing it says so. A second line offers **one notch stricter** with
the number attached, so "raise the strength" is a decision instead of advice.
Directly under the counters is the **strength ladder**: five notches, each
labelled with the score this folder would have at that notch, so the trade is
visible before you take it — and picking one applies it and rescores the page.
**Files** browses the workspace a directory at a time and spells out what its
three verdicts mean — `noise` is regenerated by a build, a lockfile or a log,
`review` is worth a look first, `ignored` already has a rule — then offers the
rules the scanner would still add, one click each; **Settings** holds the
`.aiignore` lines with an × each, the note for the agent, and the
score arithmetic (noise, binaries, suggested rules). It follows the Harness light and dark themes.

![The AIignore tab in the right sidebar](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/docs/assets/panel-protection-light.png)

It classifies with the same evidence as the CLI: inside a git repository a plain script under `dist/` is stopped when git reports it ignored, and without git metadata it is left alone and listed as unsure. Its test suite runs with `npm test`.

It declares `engines.dsh: ">=0.2.3-alpha.1"` — the first pre-release of a Harness whose web server admits a route only for a live session; the Harness checks that range before installing, and refuses the plugin rather than half-loading it — and needs Node.js 22 or newer, the same as the CLI. In the [plugin market index](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/market/index.json) it is filed under **Context quality** with three labels: *No network calls*, *Works with no setup*, *Lives in the sidebar*. Without a sidebar service the same button opens the panel as a floating card. The source, its configuration and its limits are in [`plugin/README.md`](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/plugin/README.md).

## Building your own plugin?

The checks that decide whether a Harness plugin installs — the host range, the
root export the loader mounts, `dsh.client` agreeing with `exports["./client"]`,
and whether `npm pack` actually ships the panel — are the ones
[`dsh-plugin-toolkit`](https://github.com/WJDdidi-1/dsh-plugin-toolkit) runs
before you publish:

```bash
npx dsh-plugin-toolkit@latest verify .
```

It also has a panel of the same checks inside the Harness, and it is what this
repository's own plugin is released with.

## What counts as noise

- **Generated output:** files in a directory called `dist/`, `build/`, `coverage/`, `.next/`, `.turbo/` — but only with evidence. An emitted file name (`.min.js`, `.d.ts`, `.map`, `.class`, `.pyc`, `lcov.info`, …) or git reporting the file as ignored makes it output. Hand-written source there is never noise; anything else there is listed as unsure and not scored.
- **Generated source:** anything under a directory called `generated/` or `__generated__/`. No file contents are read to decide this.
- **Lockfiles:** 23 names in one list, among them `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `go.sum`, `Gemfile.lock`, `poetry.lock`, `uv.lock`, `composer.lock`, `Package.resolved`, `pubspec.lock` and `flake.lock`.
- **Logs:** `*.log`
- **Not noise:** a single file over 1 MB. It is listed as held back by the strength's size limit and costs no points.
- **Not noise either:** a large `.svg` or `.eps`. Over 64 KB (strictly) and reaching the model, it is listed as a text-format image payload (`Text-format image payloads over 64 KB`), never scored and never given a rule, because the same extensions hold every hand-written icon. A file the strength or a rule already holds back is not listed again, and an export under `generated/` is generated output like any other file there.
- **Review hints:** credential-shaped names that are not source or documentation (`.env*`, `secrets.env`, `credentials.json`, `*.pem`, `*.key`) and deployment scripts: a name whose first word is `deploy*`/`deployment*` or that has a word ending in `deploy` (`prod-deploy.sh`; a Kubernetes `typha-deployment.yaml` manifest is not one), with a script extension (`deploy.sh`, `deploy.py`), a configuration extension (`deploy.json`) or none (`bin/deploy`). Code that is not a script (`src/deployment.go`, `lib/deployer.ts`) and anything under a documentation directory never are. `.env.example` is recognised as a template and marked usually safe.
- **Never walked:** `.git/`, `node_modules/`, `.venv/`, `venv/`, `__pycache__/`, `vendor/`

Found a repo noise pattern AI Context Doctor should understand? Open a [context noise example issue](https://github.com/WJDdidi-1/ai-context-doctor/issues/new?template=context-noise-example.md).

## What it does not do

- It does not call an AI service, need an API key, or upload anything.
- It changes your repository only when you run `--write`, which appends the suggested rules to `.aiignore`; a plain scan writes nothing.
- It is not a `gitignore` linter: it looks at what an agent *would read*, not what git tracks, so ignored files still show up. Since 0.9.0 git's answer is one piece of evidence for `build/`, `dist/` and `coverage/` members.
- It is not a secret scanner. The review list is a name heuristic; an `id_rsa` without an extension and a key pasted into `config.js` both slip through.
- It does not count tokens or parse code. `--explain` prints a token range, but that range is estimated from the file's byte size, not counted. The score is a heuristic over names, sizes and git metadata — useful as a signal, not as a measurement.
- It does not have a general config file. The chosen strength lives in `.aiignore.policy.json` in the scanned directory; scan caps are available through the API and the Harness plugin only.

## FAQ

**Is anything uploaded, and do I need an API key?**
No account and no API key. A scan reads directory entries, file sizes, and `.aiignore` / `.aiignore.policy.json`; it does not read other file contents, open a network connection, or store anything.

```bash
npx -y ai-context-doctor .
```

**Why is this one file blocked — or not?**
`--explain` prints the verdict, the rule that decided it, the category, the size, and what letting it through would cost:

```bash
npx -y ai-context-doctor --explain package-lock.json
```

An unknown path is an error with exit code 2, not a silent "not blocked". More in [Why is this file blocked?](#why-is-this-file-blocked).

**Will it change my repository?**
Only when you pass `--write`. A plain scan writes nothing. To see the lines first:

```bash
npx -y ai-context-doctor --write --dry-run
```

`--dry-run` only applies to `--write`, and it is rejected on its own.

**Can a bad score fail my CI build?**
Not by itself. A completed scan exits 0 even at 43/100; exit code 1 means the CLI could not run the scan (bad option or unreadable directory), and 2 means the path passed to `--explain` is not in the scanned directory. Use `--json` and fail on the fields you care about:

```bash
npx -y ai-context-doctor --json > context-report.json
```

Then check `schemaVersion`, `healthScore`, `status`, or `blockedBytes` in your own CI step.

**I wrote the suggested rules and the score did not move. Is that a bug?**
No. `healthScore` describes the repository's own content — a heuristic over file names, sizes and git metadata — so writing `.aiignore` rules does not change it. They change what reaches the model (`effectiveScore`). At the default strength 3 the strength already blocks the noise categories, so for noise rules `suggestedRulesChangeTheScore` is `false`; a rule for binary files that reach the model makes it `true`. `--json` answers whether writing the suggestions would move the effective score at the current strength:

```bash
npx -y ai-context-doctor --json
```

**Does the CLI stop my agent from reading these files?**
No. The CLI reports and suggests, and `--write` edits `.aiignore`; it does not intercept reads. Inside DeepSeek Harness, [`dsh-aiignore`](https://www.npmjs.com/package/dsh-aiignore) is what applies the rules to reads — see [DeepSeek Harness plugin](#deepseek-harness-plugin).

## Why `.aiignore` and not `.gitignore`

Because the two questions are different. `dist/` is gitignored in most projects and still gets read by an agent that ignores git. The tool reports on bytes the agent would ingest, whatever git thinks of them.

## Privacy

Everything runs locally. The tool reads directory entries, file sizes, the rule/policy files (`.aiignore`, `.aiignore.policy.json`) and, when the folder is inside a git repository, git's own list of tracked and ignored files (`git ls-files` and `git check-ignore` read `.git/` and write nothing). It does not read any other file contents, does not open a network connection, and stores nothing. The only thing it sends anywhere is what `npm` sends when you install it.

## Development

```bash
git clone https://github.com/WJDdidi-1/ai-context-doctor.git
cd ai-context-doctor
npm test                       # unit and CLI tests
node bin/ai-context-doctor.js ./demo-ai-context-noise-repo
```

The `demo-ai-context-noise-repo/` directory is a deliberately messy repository, shipped with the source (not with the npm package) to make the output easy to try.

Maintainers: see the [release checklist](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/release-checklist.md). Publishing happens in CI on a `v*` tag via npm trusted publishing, and `prepublishOnly` runs the tests first, so a broken package cannot go out.

## Roadmap

- Clear errors for unknown flags instead of treating them as directory names.
- Better noise rules based on real reports from users.
- Optional `--fix` that writes the suggested ignore entries, with a diff you approve first.

## Changelog

See [CHANGELOG.md](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/CHANGELOG.md)
for what changed in each release.

## License

Apache-2.0 — see [LICENSE](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/LICENSE)
and [NOTICE](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/NOTICE).
The package was MIT through 0.6.0; Apache-2.0 applies from 0.6.1 on.
