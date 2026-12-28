# Changelog

Notable changes to `ai-context-doctor`. Versions follow [SemVer](https://semver.org/).

## 0.11.0

- **Breaking: the `mcp` subcommand moved to the separate `ai-context-doctor-mcp` package.** The core package no longer ships the official MCP SDK or starts the server itself. Use `npx -y ai-context-doctor-mcp [directory]` once that package is published, or the 0.10.x fallback `npx -y ai-context-doctor@0.10.2 mcp [directory]` while the new package is not on npm yet; `npx -y ai-context-doctor mcp` now prints a migration notice and exits non-zero instead of starting a server. The core package is back to zero runtime dependencies (`@modelcontextprotocol/sdk` is a devDependency for the tests only), and the new package's first publish is still pending.
- **Binary files are a category from strength 4 on.** `Strong` (4) and `Strict`
  (5) now list `binary` next to build output, lockfiles and logs, so an image,
  archive or font is held back whatever its size. In `blockedDetails` such a
  file has `category: "binary"` and `levelReason: "category"`; one over the
  size limit is still held back for its size first (`levelReason: "size"`).
  A binary file is not noise: its bytes are weighed by the binary term only,
  `classifyPath` returns no noise for it, and no `.aiignore` rule is suggested
  for a binary file the strength already holds back. The read guard of the
  Harness plugin refuses them the same way. A binary file whose name also
  carries the review hint (`.env.png`) is binary there too, in the report and
  in `--explain`. Strength 3 is unchanged and still holds binary files back by
  size alone.

## 0.10.2

Three diagnostic outputs said more than the numbers behind them. No score,
weight or threshold changes, and `--json` is the same document as in 0.10.1
except for the `status` sentence, which is the first item below.

- **The `Status:` line for binary files now describes the repository, not the model.** A report could say `Binary files dominate what reaches the model` and, a few lines below, list those same files under `Blocked from the model`. The term is the share of the repository's own bytes that sit in binary files, counted whether a rule or the strength holds the file back or not, so the line now says `Binary files are a large share of the repository's bytes, held back or not`, or `a small share` below half the ceiling. The same sentence is the `status` field of `--json` and of `scan_repository`.
- **`--explain` prints the bytes next to the score.** Allowing a blocked file can leave "What reaches the model" on the same number while the bytes that reach the model grow by the file's size, and until 0.10.1 that read as `would not change what reaches the model`. Every `Score impact` block for a blocked file or a binary file now has a second line, here on the demo repository: `Bytes reaching the model: 343,036 -> 379,072 if allowed (+36,036, this file).`
- **The token range on the `Size:` line has thousands separators and names its basis**: `Size: 35.2 KB (~8,342–11,700 tokens, estimated from the bytes at 3.08–4.32 bytes per token)`. The range was always the byte count divided by that measured range (`docs/research/token-estimation.md`), never a count; the README's "does not count tokens" bullet says so too now.
- **Both MCP tools carry `annotations.readOnlyHint: true`**, so a client can see that they write nothing without parsing the description. `idempotentHint` and `openWorldHint` are left unset.
- The `--explain` samples in the README and in `examples/README.md` are the CLI's real output again. The README had stayed on `cost 4 points (78/100 -> 74/100)` where the demo repository prints `18 points (100/100 -> 82/100)`, and `examples/README.md` on `21 points (100/100 -> 79/100)` where its example prints `60 points (100/100 -> 40/100)`.

## 0.10.1

A crash fix. No score, weight or threshold changes, and nothing new in the
report.

- **A scan no longer stops on a file name that has no letters.** A stem made
  only of `-`, `_` or `.` left the deployment-script check with no words to
  look at, and it read the first one anyway: the CLI exited with
  `TypeError: Cannot read properties of undefined (reading 'startsWith')`, and
  `scan_repository` over MCP returned an internal error instead of a report.
  rollup/rollup is enough to hit it: its CLI test samples include files called
  `-` and `-.js`. Such a name is now simply not a deployment script. Found by running
  the README's MCP configuration against real repositories through the MCP
  Inspector CLI.

## 0.10.0

- **MCP server.** `ai-context-doctor mcp [directory]` (or `--root <directory>`) starts a read-only stdio server with two tools, `scan_repository` and `explain_path`, on top of the same library as the CLI. It writes nothing, makes no network requests and refuses paths outside the directory it was started on. Every scan result says the score is a static estimate, not a measurement of what an agent read.
- The package gains its first runtime dependency, the official `@modelcontextprotocol/sdk`, which only `ai-context-doctor mcp` loads. `package.json` also carries an `mcpName` (`io.github.WJDdidi-1/ai-context-doctor`), the marker the MCP Registry checks; no entry has been submitted to the Registry yet.
- The tarball ships one more file, `lib/mcp.js`: 17 files.

## 0.9.3

One blind spot in the report, left open on purpose when the first-run friction
was fixed in 0.9.1. No score formula, weight or threshold changes: on the 40
public repositories every health and "what reaches the model" score is the one
0.9.2 gives.

- **Large `.svg` and `.eps` files are reported, and still not scored.** An
  SVG or EPS is text, so it is neither a binary payload (bytes an LLM cannot
  read as text) nor context noise, and until 0.9.2 the report said nothing
  about a 900 KB one-line export while `--explain` called it an ordinary
  source file. When at least one over 64 KB reaches the model at this
  strength, the report has one line, here as fastapi/fastapi prints it:

  ``Text-format image payloads over 64 KB: 16 files (4.13 MB) · not scored · the full list is `textImagePayloads.list` in the --json output.``

  `--explain` calls the file a text-format image payload, says it is not
  scored, and names the strength from which the size limit holds it back;
  `--json --explain` adds `kind: "text-image"` and a `textImage` object. The
  decision is by name and size only; the file is not opened.
- **Not changed.** These files are in no term: AI Context Health, what
  reaches the model, the noise estimate and the status line are as before,
  and `--write` suggests no rule for them. Counting them as binary would hit
  every front-end repository full of hand-written icons, and counting them as
  noise would be a new weight with nothing measured behind it. Up to 64 KB a
  file is still an ordinary file. One the strength or a rule already holds
  back is not listed a second time, and an export under `generated/` is
  generated output as before.
- **Why 64 KB, strictly over.** It is the size limit of the strictest
  strength, so a file over it is held back from strength 5 on. In the 40
  repositories 1,193 of the 1,317 tracked SVG files are under 16 KB, and
  that is where the icon sets are (the largest of eslint's 56 is 14.2 KB, of
  django's 36 is 8.6 KB); 50 are over 64 KB, in 12 repositories, and hold
  70 % of the SVG bytes. The line shows in those 12: 49 files, 10.9 MB. The
  50th is over 1 MB and already held back. 22 of the 49 are exports in the
  flat form, one line or with an embedded raster; the other 27 are diagrams,
  two SVG fonts and illustrations of 70 KB to 590 KB.
- **Known limits.** The noise estimate still counts these bytes as useful
  source, since they are not noise. A diagram written by hand is listed like
  an export, by its size alone. `.svgz` is not in the list of binary
  extensions either (`gz` is, `svgz` is not), so it is still an ordinary file
  that costs nothing; adding it there would move the binary term. At
  strength `Off` an over-limit file under `generated/` or a noise directory
  (`dist/logo.svg` that git reports as ignored) does reach the model and is
  counted in the line, but `--explain` still calls it generated output or
  noise first, without the text-format image wording. The Harness plugin's
  panel does not show the line yet.

## 0.9.2

One defect in `--write`, recorded in section 11 of the public-repository
study when it was rerun with 0.9.1. No score formula, weight or threshold
changes.

- **`--write` no longer holds back hand-written source for a generated file.**
  The suggested rule for a file under `generated/` or `__generated__/` was its
  bare name (`doc.go`, `page.tsx`, `__init__.py`, `README.md`). A bare name is
  an ignore pattern that matches at any depth, so once written it held back
  every file of that name: the study recorded 1,037 `doc.go` in
  kubernetes/kubernetes, 4,022 `page.tsx` in vercel/next.js and 498
  `__init__.py` in pytorch/pytorch that the scan itself lets through. The
  plain scan was never affected, only what `--write` put into `.aiignore`. The
  report now suggests one rule per generated directory, with its path
  (`pkg/generated/`, `/generated/` at the root of the scanned directory,
  `src/__generated__/`). In the fixtures this was checked on, that rule holds
  back the generated files and nothing else, where the bare name also reached
  the hand-written files of that name. A caller of `classifyPath` gets the
  anchored path of the one file (`/pkg/generated/doc.go`), which is also what
  the plugin's file tree offers for a file; for the directory itself the tree
  offers the same rule as the report (until now a bare `generated/` for one at
  the root). A generated directory is still taken as a whole: a file written
  by hand and put there is held back with the rest, as the scan always has.
  Lockfiles, `.env*`, `*.log` and the binary rules are suggested as before.
- **Not changed, and worth knowing: the ignore matcher does not escape a
  rule.** For a directory whose name starts with `!` (`!neg/generated/`) the
  written line is read as a negation, and for a path segment with `?` in it
  (`q?/generated/`) the rule does not match its own file. In both cases the
  generated file is still held back, by the strength rather than by the rule.
  The rules that name single binary files by path have had the same limit.
  This release neither widens nor fixes it; `test/write-generated-rule-scope.test.js`
  pins the current behaviour.

## 0.9.1

First-run friction found on 2026-12-21 (the study of four public
repositories), and the plugin's dependency range. No score formula, weight or
threshold changes.

- **Binary payloads that reach the model get a suggested rule.** A repository
  of images lost the full 20 points for the binary term and was told
  `No suggestions yet.` The scan now suggests one rule per extension for the
  binary files that reach the model today (`*.png`), at most three, largest
  first: an extension whose rule alone takes the binary share of what reaches
  the model down to the term's floor (1 %), or, when none does that alone,
  the extensions together when together they are over the floor. The
  wildcard is suggested only when every scanned path it matches is a binary
  file: next to a directory such as `source.png/`, which `*.png` also
  matches, the binary files are named by path instead. The rule keeps those
  bytes from the model and raises "What reaches the model"; AI Context
  Health does not move, because it describes the repository's own files. When no rule is suggested, the screen says which reason applies:
  every binary file is already held back, the ones still reaching the model
  are under the floor, or the rule for them is already in `.aiignore`.
- **`--explain` no longer calls a binary file an ordinary source file.** It
  says the file is counted in the binary payloads term, and for one that
  reaches the model what holding it back with a rule would change. For a file
  the strength already holds back it offers no rule. `--json --explain` adds
  `kind: "binary"`, `binary` and `scoreImpact.effectiveScoreIfHeldBack` /
  `heldBackPoints`.
- **"Where the points go" prints one minus sign per lost number.** A dash was
  printed as the column separator in front of the negative number
  (`context noise  - -3.9 / 60`, `--21.7 / 60` on the demo repository); a
  term with nothing lost read `- 0 / 20`. It is now `-3.9 / 60` and `0 / 20`.
  The JSON `lost` values do not change.
- **"... and N more" counts the files and names the field.** The line under
  the five blocked files said `... and 5 more (see --json).` without saying
  where in the JSON. It now reads `... and 1 more blocked file: the full
  list is `blockedDetails` in the --json output.` (plural from two on).
- **`--write` no longer appends a suggestion the folder already covers.**
  With `*.key` in `.aiignore` it appended `server.key` and `client.key`.
  A suggestion is left out when every file it matches is held back by a rule
  already in the file, decided per file with the ignore matcher (last match
  wins, `!`, `/` anchor, trailing `/`, `*` and `**`, case-sensitive), and
  when a `!` line lets one of them through on purpose. The other lines are
  added as before and each left-out suggestion is named with its reason
  (five per reason in the text, any more counted; `--json --write` lists
  them all as `write.withheld`).
- **The Harness plugin depends on `ai-context-doctor` `^0.9.0`** (was
  `^0.7.2`), so an install gets the core 0.9 Windows path handling. The
  plugin's own version is unchanged here.

## 0.9.0

- **The health score is driven by noise and actionable problems, no longer by
  size.** `healthScore` = 100 − noise term (0 below 1 % of the bytes, up to 60
  at 30 %) − binary term (0 below 1 %, up to 20 at 10 %) − actionable term (5
  per suggested rule that removes noise the default strength does not already
  block, up to 15). It describes the repository's own content; `effectiveScore`
  ("What reaches the model") keeps its meaning. Volume, file count and "one
  file dominating" cost nothing and are printed as an unscored `Size` line.
  On the 40 public repositories of the 2026-12-21 study the score moved from
  36 / 58.5 / 88 (min / median / max) to 50 / 90.5 / 100; 10 of 40 now score 100.
  A static-scan estimate, not what an agent actually reads.
- **The status line names the largest non-zero term** and never says "noise"
  when the noise term is 0. The wording is strong only when that term has lost
  at least half of its ceiling (noise 30 of 60, binary 10 of 20, actionable
  7.5 of 15); below it the same term is named plainly — `A little fixable
  noise found`, `A few binary files reach the model`, `A suggested rule would
  remove a few avoidable files` — so a repository that lost 0.7 of 20 points
  no longer reads `Binary files dominate what reaches the model`. Under 64 KB
  or 5 files it says `Too little to judge`. An empty directory says `Nothing
  to scan` and has no score.
- **A `build/`, `dist/` or `coverage/` directory is no longer generated output
  by its name.** A file there is output only with evidence: an emitted file
  name, or git reporting it as ignored. Hand-written source there is never
  held back (`src/cmd/dist/build.go`, `internal/coverage/cover.go`, the Java
  package `org/springframework/boot/build/`). Everything else there is
  "unsure", listed and not scored. Git is asked once per scan with
  `git ls-files` and `git check-ignore`; nothing is written and no file
  contents are read.
- **Suggested `.aiignore` lines never cover a file the scan lets through.**
  The bare `dist/` is only suggested when every directory of that name is pure
  output; otherwise the exact path is. A leading `/` now anchors a pattern to
  the scanned root.
- **Source and documentation files are never "environment-like"**
  (`Lib/secrets.py`, `credentials.go`). `Make.dist` is not an environment
  template.
- **A "deployment script" is named by its own file name, not by `deploy`
  somewhere in the path** (0.8.0 labelled `docs/deploying/gunicorn.rst`). The
  name starts with a word `deploy*` or `deployment*` or has a word that ends
  with `deploy`, compared case-insensitively (`-`, `_` and `.` separate
  words; a `deployment` that is not the first word, as in a Kubernetes
  `typha-deployment.yaml` manifest, is not one), with a script extension
  (`sh`, `bash`, `zsh`, `ksh`, `csh`, `tcsh`, `fish`, `ps1`, `bat`, `cmd`, `py`,
  `rb`, `pl`, `raku`, `p6`, `pl6`, `lua`, `tcl`, `awk`), a configuration
  extension (`deploy.json`, `deployment.yaml`) or none (`bin/deploy`):
  `deploy.sh`, `scripts/deploy.py` and `deployment.py` keep the review hint.
  Code that is not a script (`src/deployment.go`, `lib/deployer.ts`,
  `deploy.js`) is never one, whatever it is called, and neither is anything
  under a documentation directory or with a documentation extension. Known:
  a workflow or manifest file whose name starts with deploy
  (`.github/workflows/deploy.yml`, `deploy.json`) gets the same hint, because
  no file is read to tell a manifest from a configuration file.
- **The Harness plugin classifies with the scan's evidence.** `dsh-aiignore`
  called the classifier with a bare path, so after the change above an ignored
  `dist/app.js` was no longer stopped by the guard, and the plugin's own test
  suite was not run. It now passes the same evidence the scan collects (new
  export `evidenceForPath`), and `npm test` runs the plugin suite as well. In
  the file tree a folder row is noise only when every file below it is output;
  a folder that holds an unsure or hand-written file is a plain folder. The
  plugin reads the same git facts as the CLI (`git ls-files`,
  `git check-ignore`; nothing is written, no file contents are read). This
  change is in this repository's `plugin/` sources: the published
  `dsh-aiignore` 0.38.2 depends on `ai-context-doctor` `^0.7.2` and is not
  affected by this release. The plugin behaviour described here ships with
  the next plugin release, which raises that range.
- **15 more lockfile names** (`Cargo.lock`, `go.sum`, `Gemfile.lock`,
  `Pipfile.lock`, `poetry.lock`, `uv.lock`, `composer.lock`, `mix.lock`,
  `Package.resolved`, `Podfile.lock`, `pubspec.lock`, `packages.lock.json`,
  `npm-shrinkwrap.json`, `bun.lock`, `flake.lock`), kept in one list.
- **A large file is not noise.** Files over 1 MB are listed as held back by
  the strength's size limit and cost no points. Files under a `generated/` or
  `__generated__/` directory are reported as generated source.
- **The `.aiignore` line says what the rules change in what reaches the model
  at the current strength**, and says so when the answer is nothing.
- **JSON `schemaVersion` 2**: `healthScore` is redefined and is `null` for an
  empty directory; `scoreBreakdown[].id` is `noise`, `binary` or `actionable`.
  New fields: `size`, `largeFiles`, `unknownOutput`, `gitMetadata`,
  `actionableRules`, `suggestedRulesPoints`.

## 0.8.0

- **Node 18 and Node 20 are no longer supported**: `engines.node` is now
  `>=22`. Both lines have reached end of life (18 on 2025-04-30, 20 on
  2026-04-30) and are dropped from the CI matrix. Node 20 may still work, but
  it is no longer tested or supported.
- **CI now also runs the smoke tests on Node 26**, which entered LTS on
  2026-10-28. The smoke matrix is Node 22, 24 and 26.
- **The macOS smoke job runs on `macos-15-intel`** instead of `macos-latest`
  (Apple Silicon), whose runners were repeatedly cancelled for capacity.
  Apple Silicon is no longer covered by CI.

## 0.7.13

- **The report no longer suggests `.aiignore` rules the folder already has.**
  A first run on a folder whose `.aiignore` already said `dist/` printed
  `Suggested .aiignore: dist/`, while `--write` on the same tree had nothing to
  add for `dist/`. The report now drops a suggestion when an identical line is
  already in the file, which is the comparison `--write` makes, so the two
  answers agree. The match is exact: `dist` and `dist/` are different rules, and
  a `!` line does not count as the rule it cancels. `--write` now says
  `.aiignore already covers every suggestion.` whenever the file exists with
  rules and nothing needs adding, instead of `Nothing to suggest for this
  directory.`

## 0.7.12

- **`--explain` names the `!` rule that kept a path.** With `.aiignore` set to
  `*.md` followed by `!README.md`, the README is correctly allowed but
  `--explain README.md` used to say `Rule: none — no .aiignore rule or strength
  cutoff matches this path`. The negation did match and did decide the verdict.
  `evaluateAiignore` now reports whether a `!` line actually released an
  earlier block, and the explanation prints
  `Rule: .aiignore rule "!README.md" (re-included)` while still reporting
  `Verdict: not blocked`. A path blocked by `*.md` keeps naming `*.md`; a `!`
  line that matches a path nothing blocked says no rule decided it. In `--json`
  the explanation names the same `!` line while keeping `blocked: false`,
  because the path still reaches the model.

## 0.7.11

- **`!` negation in `.aiignore` now works, and the last matching rule decides.**
  Previously a `!` line was treated as a pattern that matched nothing, so
  `*.md` followed by `!README.md` still blocked the README and reported `*.md`
  as the deciding rule. `decideAiignore` now applies the rules in order and lets
  the last match win: a positive line blocks, a `!` line releases, and a broad
  rule placed below a negation blocks again. `scanRepository` and `--explain`
  use that decision, so the report no longer names a rule for a path a later
  line kept. `matchesAiignore` keeps its string/undefined API for existing
  callers and now goes through the same ordered decision. The README documents
  the ordering and the fact that `!` cancels a rule, not the chosen strength.
- **The negation is verified from the packed tarball.** `npm test` now packs the
  package, installs it into an empty directory, and runs the installed CLI on a
  fixture whose `.aiignore` is the README's `*.md` / `!README.md` example:
  `README.md` is allowed while `NOTES.md` is still blocked by `*.md`, and
  `--explain` agrees for both. The test reads the example out of the README, so
  the documented code block and the fixture cannot drift apart.

## 0.7.10

- **Plugin market index refreshed.** `market/index.json` now advertises
  `dsh-aiignore` 0.37.1 and `dsh-plugin-toolkit` 0.20.46 through 0.20.49, and
  corrects the publication timestamps for several `dsh-aiignore` releases. The
  CLI and library are unchanged from 0.7.9; the market index is served from the
  repository rather than from the npm tarball.
- **Docs: the licence note names the release that changed it.** The README said
  the MIT-to-Apache-2.0 switch applied from 0.22.0, a version this package never
  shipped; the change landed in 0.6.1. The note now points at that release.

## 0.7.9

- **`--json` now carries a versioned contract: `schemaVersion: 1`.** Every
  payload — the scan report, `--json --explain`, and each error object
  (`not-a-readable-directory`, `unknown-path`, and write failures) — starts with
  `schemaVersion: 1`. No existing field was renamed or removed. A CI script can
  assert the version before reading fields, so a future breaking change fails
  loudly instead of being parsed as today's shape. Additive fields keep version
  1; renaming, removing, retyping, or redefining a field bumps it. The README's
  JSON output section documents the rule, and `test/json-contract.test.mjs`
  asserts the version plus every documented top-level field.
- **The contract is verified from the published tarball.** `npm test` now runs
  `npm pack`, installs the tarball into an empty temporary directory, and
  asserts that both the report and the unreadable-directory error start with
  `schemaVersion: 1` (`test/packed-contract.test.js`). The README's JSON output
  section has a JSON contract subsection with the upgrade rule — the number
  moves only for a breaking shape change — and a test parses the documented
  number so it cannot drift from the one the CLI emits.

## 0.7.8

- **TypeScript declarations now match the public API.** `lib/index.d.ts` covers
  every export from `lib/index.js`, including `buildReport` and `explainPath`,
  with the synchronous signatures the implementation actually has. `package.json`
  advertises it through both the top-level `types` field and a `"types"`
  condition in `exports["."]`, so `node16`, `nodenext` and `bundler` resolution
  find it without relying on a sibling `.d.ts` guess. `npm test` compiles a
  fixture that imports every runtime export and fails if a declaration is
  missing. Thanks to @psfazila02-hub for the initial declarations in #185.
- **Fix: `npm ci` works again and production installs no longer fail the type
  test.** `typescript` was added as a devDependency without updating the
  lockfile, so a clean clone failed with `EUSAGE`. The lockfile now carries it.
  `test/types.test.js` skips the `tsc --noEmit` checks with an explicit reason
  when TypeScript is absent (a packed-tarball or `--omit=dev` install) and still
  runs them when it is present; CI installs devDependencies so the declarations
  stay checked on every supported platform.

## 0.7.7

- **Ask why one file is blocked: `--explain <path>`.** A report said which files
  were kept from the model but not what stopped a particular one.
  `ai-context-doctor --explain src/index.js` prints the verdict, the exact rule
  that decided it (an `.aiignore` line, or the strength's category or size
  cutoff), the category, the size and token estimate, and what allowing the file
  would cost. The counterfactual is computed by re-running the same report with
  that path forced through, so it cannot drift from the score the scan prints.
- `--json --explain` returns the same explanation as one object. A path the scan
  never saw is an error with exit code 2 (`error: "unknown-path"` in JSON), not a
  silent "not blocked".
- Export `explainPath(root, relativePath, { rules, level })`, the decision behind
  the flag, for callers that want the verdict without the printing.
- **Docs: the README shows the new flag and a real run.** It adds a
  "Why is this file blocked?" example with the exact text output, and the sample
  report is regenerated from a clean checkout instead of being hand-maintained.

## 0.7.6

- **Every blocked read now says why it was blocked.** The report counted
  `blockedFiles` but could not answer "which rule stopped this one, and what
  category is it?" `blockedDetails` (also exposed as `blockedReasons`) lists
  each blocked path with its `rule`, `category`, `level`, `levelLabel`,
  `blockedBy` and, for a size limit, `levelReason`/`limitBytes`. `blocked`
  keeps the path-labelled view and now carries the same explanations plus the
  individual `files`, so a directory rule no longer hides which file matched.
  The CLI prints up to five blocked files and points at `--json` for the rest.
- **Fix: explanations now match rules written with `/` on Windows.** Walked
  paths were compared in the host's separator form, so `dist/` never matched
  `dist\bundle.js`; paths are normalised to the portable form before matching
  and reporting.
- **Fix: large `--json` reports are no longer truncated.** With a rule and
  category per blocked file the document can exceed one pipe buffer, and
  `process.exit` used to cut it in half on Node 18/20. It is now written
  synchronously to file descriptor 1 before exiting.
- **Docs: the README says when the tool writes.** It now states that a plain
  scan changes nothing and that `--write` is what appends rules to
  `.aiignore`, matching the code.

## 0.7.5

- **The suggested rules now say whether they would do anything.** At the
  default strength the rules a scan suggests are already enforced by the
  strength, so writing `.aiignore` changes no number — the output listed them
  anyway, which reads as "do this and things get better". The report now also
  scores the folder as if those rules existed (`suggestedRulesChangeTheScore`),
  and the CLI says so in one line when the score would not move. Measured: a
  folder with a 100 KB log scores 76 at strength 1 and the `*.log` rule moves
  it; at strength 3 the same folder already scores 100 with no rules at all.

## 0.7.4

- **`--json` now reports the strength it scored at.** The output carried the
  score but not the policy behind it, so two runs could differ because the code
  changed or because the strength did, with nothing in the file to tell them
  apart. It now includes `strength` and `strengthLabel`, and documents
  `blockedFiles` / `blockedBytes`, which were emitted but unlisted.

## 0.7.3

- **Fix: `--write` wrote through a dangling `.aiignore` symlink.** The guard
  checked `fs.existsSync` before `lstat`, and `existsSync` follows the link — so
  for a symlink whose target did not exist it returned `false`, the guard was
  skipped, and `writeFileSync` created the link's target. It now `lstat`s in a
  try/catch, which is the question the guard was asking all along, and refuses
  with exit 1. The README promised this; the code did not.

## 0.7.2

- **Fix: `.aiignore` rules never changed a score.** `parseRules` returns a
  `Set`, and the scanner only accepted an `Array` — so every rule the panel
  wrote was dropped before scoring, and `effectiveScore` moved only with the
  strength. This is why Optimize could report "4 rules added" and leave the
  number where it was.
- **Fix: with an array of rules, every file was blocked.** `matchesAiignore`
  returns the matched rule's text (or `undefined`), and the caller compared it
  to `null`, which is always true. One rule meant the whole folder counted as
  handled.
- `blockedBytes` now means what `blockedFiles` means: every byte the policy
  keeps out, not only the noise entries. A 300 KB file refused for its size was
  counted as blocked but reported as zero bytes.

## 0.7.1

- Add `scanLevels(root, { levels })`: the same reports for several strengths
  from **one** directory walk. The panel shows all five strengths at once and
  used to read the whole tree once per strength — 44 ms became 9 ms on a
  1,500-file folder. Each preview is byte-for-byte what `scanRepository` returns
  for that strength, which the tests assert level by level.

## 0.7.0

- Score a repository on five dimensions instead of one, because "no noise" was
  standing in for "nothing wrong". `noise` (30) is the part rules can move;
  `volume` (25), `concentration` (20), `sprawl` (15) and `binary` (10) describe
  the folder itself and no `.aiignore` rule can change them. A folder that is
  clean but 400 MB of source now scores honestly instead of 100.
- Every dimension is capped at its weight and reported in `scoreBreakdown` as
  `{ id, label, hint, weight, lost, points, bytes, detail }`. Concentration and
  binaries only count once a folder passes 256 KB, so a three-file fixture is
  not punished for being small.
- `effectiveScore` now runs the same model over the subset that rules and
  strength let through, so it can no longer be 100 for every strength level.
  Reports add `allowedFiles`, `allowedBytes`, `blockedFiles`, `largestBytes`
  and `binaryBytes`.
- `scanRepository` reads `.aiignore` and `.aiignore.policy.json` when it is
  given a `rules`/`level`, so the number in the CLI is the number the guard
  will enforce.
- The CLI prints `What reaches the model`, the strength line and a per-dimension
  breakdown under `Where the points go`.
- `readPolicy`, `writePolicy`, `POLICY_FILE`, `contextScore`, `DIMENSIONS` and
  `isBinaryPath` are exported.

## 0.6.1

- Licence from MIT to Apache-2.0, with a `NOTICE` file. The patent grant and
  the trademark clause are worth more to the people depending on this than the
  brevity of MIT is. Releases up to 0.6.0 keep their MIT terms.
- No functional change: `scanRepository`, the CLI output and the JSON contract
  are byte-for-byte what 0.6.0 shipped.

## 0.6.0

- Score the repository as four independent losses instead of one byte ratio:
  build output (weight 40), large files (25), lockfiles (20), logs (15). A
  category costs `weight × its share of bytes`, capped at its weight, so a
  single 40 MB `dist/` now costs 40 points rather than ~98. `healthScore` can
  therefore be higher than before for the same repository — this is a
  deliberate change, and `scoreBreakdown` shows the arithmetic.
- Add `scoreNoise()`, `noiseCategory()` and `CATEGORY_WEIGHTS` for callers that
  want to explain a score instead of only printing it.
- Add `lib/levels.js`: five filtering levels (`off`, `light`, `balanced`,
  `strong`, `strict`) as data, with `DEFAULT_LEVEL = 3` and a consequence
  sentence per level. The Harness plugin drives its slider from this.

## 0.5.0

- Export `matchesAiignore()` and `parseRules()`: the guard in the Harness plugin
  now refuses the paths a workspace's own `.aiignore` lists, including files the
  size heuristic considers clean. A hand-written rule beats the heuristic.
- The matcher implements a small gitignore subset — comments, trailing `/` for
  directories, `*` within a segment, `**` across segments — and never throws on
  a rule it does not understand.

## 0.4.0

- Add `tokenEstimate` to the report: a min/max token range derived from the
  measured 3.08–4.32 bytes-per-token ratio, never a single invented number.
- Export `classifyPath()` and `estimateTokens()` so the Harness plugin blocks
  exactly the files the report flags instead of keeping a second rule list.

## 0.3.0 — 2026-10-28

### Added

- `--write` turns the report's suggestions into `.aiignore`. It only appends:
  existing comments and rules are preserved byte for byte, and a second run
  adds nothing.
- `--write --dry-run` prints what would be added without touching the file.
- `writeAiignore()` is exported from the package for the same behaviour in code.

### Fixed

- An unknown option such as `--writ` was treated as a directory name and failed
  with "not a readable directory". It now fails with the option name and a
  pointer to `--help`.

## 0.2.2 — 2026-10-27

No runtime changes. This release exists so the npm page renders the English
README.

### Fixed

- The npm page showed the Chinese README. npm picks the readme with the glob
  `{README,README.*}` and takes the first `*.md` it sees — the filesystem order,
  not alphabetical, so `README.zh-CN.md` won. The Chinese README now lives at
  `docs/README.zh-CN.md` and is no longer shipped in the package; the English
  README is the one npm renders.

## 0.2.1 — 2026-10-27

No runtime changes. This release exists so the npm page shows the new README.

### Changed

- Both READMEs were rewritten to explain the tool in plain language: what the
  report means, line by line, and the five things a user can do with it.
  Stale facts are gone (the `0.1.x` preview label, a roadmap item asking for
  tests that already exist, an example `.aiignore` listing `*.lock` instead of
  `package-lock.json`).
- The README screenshot is removed, along with the unused image in `assets/`.

## 0.2.0 — 2026-10-27

The scanner is now a library, and the CLI is a thin printer on top of it.

### Added

- `require('ai-context-doctor')` exposes `scanRepository(root, options)` plus the
  helpers the report is built from. Callers can cap a scan with `maxFiles` /
  `maxBytes`; a capped report carries `truncated: true`.
- `npm test` runs a real unit suite (`node --test`) covering the heuristics, the
  scan totals, the truncation cap, and the CLI's text/JSON/error contracts.
- The CI `packaged` job now also imports the installed package and asserts the
  library API works from the tarball.

### Changed

- The scan moved from `bin/ai-context-doctor.js` into `lib/scan.js`; `lib/` is
  published, so the package no longer ships a CLI that requires a missing file.
- Text and JSON output are byte-for-byte identical to 0.1.1 — this release adds
  an API, it does not change the report.

## 0.1.1 — 2026-10-27

No runtime changes. This release exists so the npm page matches the repository.

### Changed

- README badges (npm version, CI, license) in both languages.
- `CHANGELOG.md` is now part of the published package.

### Infrastructure

- Releases are published by GitHub Actions through npm trusted publishing: pushing a `v*` tag runs `release.yml`, which checks the tag against `package.json`, installs the packed tarball the way a user would, publishes with a provenance attestation, and creates the GitHub release. No long-lived npm token lives in a GitHub secret.

## 0.1.0 — 2026-10-27

First public release on npm: <https://www.npmjs.com/package/ai-context-doctor>

### Fixed

- **`--json` error output is now parseable.** Error paths used to print the human banner to stdout before exiting, so `ai-context-doctor --json ./missing | jq` failed with `parse error: Invalid numeric literal at line 1, column 3`. They now emit `{"error": ..., "message": ..., "target": ...}` on stdout and exit 1, as `--json` always implied.
- **The published package would have had no executable.** npm 11 silently strips a `bin` target that starts with `./`, and it does so only on the publish path — `npm pack` and local installs stayed green, so the package would have shipped uninstallable. `bin` values no longer carry the `./` prefix, and a smoke assertion now fails the build if one reappears.

### Changed

- Install instructions lead with `npx ai-context-doctor` and `npm install -g`; the clone-and-run workflow is scoped to the bundled demo, which is not part of the published tarball.
- README images and maintainer links use absolute URLs so they resolve on the npm page.
- `--json` is documented in both READMEs, including the error contract.
- `prepublishOnly` runs the smoke suite.

### Added

- Smoke coverage for the JSON error contract, secret-name heuristics, and `bin` target validity.

## Earlier

`v0.1.0 – first usable local CLI prototype` (April 2026) was a pre-release of a local-only prototype, never published to npm. Its tag now points at the 0.1.0 release commit.
