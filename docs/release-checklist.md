# Release Checklist

Releases are published by GitHub Actions through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).
There is no token in a secret and no 2FA prompt: GitHub mints a short-lived OIDC token for the
run, npm verifies it came from this repository's `release.yml`, and the tarball is signed with a
provenance attestation.

**So a release is a tag push.** Nothing is published from a laptop.

## Cutting a release

1. Bump the version on `main` and open a PR. Get CI green and merge.

   ```bash
   npm version patch --no-git-tag-version   # or minor / major
   ```

   Keep `[skip ci]` out of every commit message in that PR. The squash commit carries all of them in its body, and GitHub cancels the release run when that string appears anywhere in the tagged commit's message. 0.10.2 had to be moved to a second merge for this reason.

2. Tag the merge commit — the version in `package.json` and the tag must agree, or the release
   workflow stops before publishing. Use a lightweight tag: an annotated one carries the tagger's
   email address, and GitHub can refuse the push when that address is set to private.

   Before pushing the tag, run `npm run preflight -- --tag v<version>` from the commit you are about to tag. It checks the version files and changelog heading, the HEAD commit message for GitHub skip instructions, and the install/test order in both release workflows (`--range origin/main..HEAD` checks every commit in the release PR instead of only HEAD).

   ```bash
   git tag v0.1.1
   git push origin v0.1.1
   ```

3. Watch the run: `gh run watch`. It checks the tag against `package.json`, installs the packed
   tarball the way a user would, publishes, and creates the GitHub release.

4. Verify the result the same way a stranger would. Give npm a fresh cache for the install: the
   default one can still hold the previous metadata for a few minutes and quietly give you the
   old version.

   ```bash
   npm view ai-context-doctor version
   npm_config_cache="$(mktemp -d)" npx -y ai-context-doctor@latest --version
   ```

   After npm and GitHub show the release, run `npm run preflight:post`. It checks the npm time and latest versions, the `market/index.json` entries, the plugins' GitHub Releases, and `server.json` against npm latest, and reminds you to run the Publish to MCP Registry workflow.

## After the run

These follow-ups live outside the release workflow. Three of them have been missed: a plugin
release that never reached the index, a release that got no GitHub Release, and two
`bag-gap-doctor` versions that were published without a git tag. They are written down here.

- **Add the version to `market/index.json`**, in its own PR: one entry at the front of the
  package's `versions`, with the publish time from `npm view <package> time --json` (seconds,
  UTC) and `engines.dsh` from the published `package.json`. The index lists three plugins:
  `dsh-aiignore` from this repository, and `dsh-plugin-toolkit` and `dsh-plugin-example`, which
  are released from their own repositories and need the same follow-up here.
  `node scripts/check-market-index.mjs` validates the file; CI runs it too.
- **If the release should also be what the MCP Registry installs**, set both `version` fields in
  `server.json` to the released version and run the **Publish to MCP Registry** workflow by hand
  (`workflow_dispatch`). The Registry entry does not move on its own.
- **Create the GitHub Release for `dsh-plugin-toolkit` and `dsh-plugin-example` by hand.** Their
  `publish.yml` only publishes to npm; unlike `release-plugin.yml` here, it creates no GitHub
  Release. Take the notes from that repository's `CHANGELOG.md` entry for the version: copy the
  `## <version>` section into a file and point `--notes-file` at it. The tag names differ:
  `dsh-plugin-toolkit` releases from `plugin-v<version>`, `dsh-plugin-example` from `v<version>`.

  ```bash
  gh release create plugin-v<version> -R WJDdidi-1/dsh-plugin-toolkit --title <version> --notes-file <file> --verify-tag --latest
  gh release create v<version> -R WJDdidi-1/dsh-plugin-example --title <version> --notes-file <file> --verify-tag --latest
  ```

  For 0.24.0 that was `plugin-v0.24.0` with the title `0.24.0`. It went out without a Release on
  2026-12-25 and got it on 2026-12-27.
- **`bag-gap-doctor` is published by hand** (`Publish to PyPI`, run from `main`). Tag the commit
  you published from with a lightweight `v<version>` tag: nothing does that for you, and the PyPI
  page does not say which commit a version was built from. 0.3.0 and 0.3.1 were tagged after the
  fact on 2026-12-27.

### 0.11.0 order: `ai-context-doctor-mcp`

The core package 0.11.0 goes first, then the new MCP package, then the Registry entry:

1. Check the core is on npm: `npm view ai-context-doctor version` must be `0.11.0` or newer.
2. The first publish is manual and belongs to the owner (npm can only configure trusted publishing
   on a package that already exists). Split it into two explicit parts:

   **Engineering side** builds the tarball from the merged commit: `cd mcp && npm ci && npm test && npm pack`,
   checks the pack manifest, installs the tarball into an empty directory with a fresh npm cache,
   and runs an official MCP SDK client roundtrip against it. Record the tarball filename, size and
   SHA-256 in the handoff.

   **Owner side** verifies that SHA-256, runs `npm publish /absolute/path/to/<tarball>` with the
   owner's npm login (2FA may apply), confirms `npm view ai-context-doctor-mcp version` is `0.11.0`,
   and then configures the trusted publisher on the npm package settings page in step 3.
3. In the npm package settings for `ai-context-doctor-mcp`, add the trusted publisher: GitHub
   organization/user `WJDdidi-1`, repository `ai-context-doctor`, workflow filename
   `release-mcp.yml`.
4. For every later version: run `npm run preflight -- --tag mcp-v<version>`, push the lightweight
   tag `mcp-v<version>`, wait for `release-mcp.yml`, then run `npm run preflight:post`.
5. After the new package is live, trigger the **Publish to MCP Registry** workflow
   (`.github/workflows/publish-mcp.yml`) by hand to update the Registry entry; the entry does not
   move on its own.

## Plugin release: `dsh-aiignore` in `plugin/`

The same shape, with the plugin's own version, tag prefix and workflow.

1. Bump `version` in `plugin/package.json` and bring `plugin/package-lock.json` in step
   (`npm install --package-lock-only` inside `plugin/` — `npm ci` refuses a pair that disagrees).
   Open a PR, get CI green, merge.
2. Before pushing, run `npm run preflight -- --tag plugin-v<version>`. Then push a lightweight tag
   `plugin-v<version>` on the merge commit. `release-plugin.yml` checks it against `plugin/package.json`.
3. Before publishing, the workflow runs the plugin's suite three times: against the lowest core
   version that the declared range allows, against the newest one inside the range (both fetched
   from the registry), and against this commit's packed core. An install gets the first two, so a
   range that no longer matches the code fails there instead of in a user's profile.
4. In an empty directory (the install writes or edits `package.json` and the lockfile there),
   verify with a fresh cache, then read which core came along:

   ```bash
   npm view dsh-aiignore version
   npm_config_cache="$(mktemp -d)" npm install dsh-aiignore@latest
   node -p "require('./node_modules/dsh-aiignore/package.json').dependencies['ai-context-doctor']"
   node -p "require('./node_modules/ai-context-doctor/package.json').version"
   ```

   `npm run preflight:post` also checks the plugin's npm version and its market index and GitHub Release entries.

## One-time setup (already done for this package)

- On npmjs.com → package → **Settings** → **Trusted Publisher** → GitHub Actions, with:
  - Organization or user: `WJDdidi-1`
  - Repository: `ai-context-doctor`
  - Workflow filename: `release.yml`
  - Environment: *(empty)*

  Equivalent from the CLI, authenticated as a maintainer:

  ```bash
  npm trust github ai-context-doctor --file release.yml --repo WJDdidi-1/ai-context-doctor -y
  ```

- `npm trust list ai-context-doctor` prints the configured relationships.
- The workflow needs `id-token: write`; it deliberately does **not** read `NODE_AUTH_TOKEN`.

## Before publishing anything

1. Confirm the working tree is clean — CI publishes what is committed, never what is on disk.
2. `npm run smoke` and `npm run pack:check` (both run in CI too).
3. Confirm `files` still lists every directory the CLI `require`s. `bin/ai-context-doctor.js`
   already depends on `../lib/rules.js`, so `lib/` must stay in `files`.

## If a release goes wrong

- The version number is spent once published. Fix forward with the next patch version; do not
  force-push a tag that has already produced a publish.
- `npm unpublish` is deliberately hard for anyone holding a bypass-2FA token, and it is not part
  of this workflow. Prefer `npm deprecate` to warn users off a bad version.
