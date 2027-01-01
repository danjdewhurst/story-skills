# Agent Instructions

Applies throughout `story-skills`. Edit this file, preserve the `CLAUDE.md` symlink. Also preserve `plugins/story-skills` → repository root (Codex marketplace needs a child directory).

## Git Workspace Hygiene For Automated Agents

Automated runs share one project checkout. These rules do not apply to humans in their own clones.

1. **Never edit tracked files or change HEAD in the shared checkout.** Allow only read-only Git queries, `fetch`, `remote` and `worktree add|remove|list|prune` there. No checkout, switch, reset, stash, merge, rebase, commit, clean, apply or pull. Other tasks can lose work.
2. **Use a separate worktree and unique branch per task** (`<type>/<task-number>-<slug>`). Edit, commit and push only there. If none was provisioned, read `scripts/issue-worktree.sh` and run from the shared checkout:

   ```bash
   WT=$(scripts/issue-worktree.sh . FOR-123 docs/123-short-slug)
   cd "$WT"
   ```

   Arguments are `<repo-dir> <issue-key> [branch] [base-ref]`. Use `.` for this repo. Default branch is lowercase `work/<issue-key>`. Reuse identical arguments on resume. Never steal or reset another task's branch. Coordinate on mismatches, including during rebases.

   From `PAPERCLIP_WORKSPACE_CWD` (shared checkout), the script takes the prefix before the last case-insensitive `projects` component. It creates `<prefix>/workspaces/<agent-id>/worktrees/<repo>-<issue-key>`. Without that component set `ISSUE_WORKTREE_ROOT` outside the checkout for `$ISSUE_WORKTREE_ROOT/<agent-id>/<repo>-<issue-key>`. Each suffix component must be one folder name. Nested worktrees are forbidden, even through symlinks or `..`.
3. **After push and completion or handoff**, remove your script-created worktree. Never force-remove another task's worktree. Use `--force` only to deliberately discard your own uncommitted edits.

   ```bash
   git -C "$PAPERCLIP_WORKSPACE_CWD" worktree remove "$WT"
   git -C "$PAPERCLIP_WORKSPACE_CWD" worktree prune
   ```

If you edited the shared checkout, stop. Never commit or stash there. Reapply edits in your worktree and report the mistake on the task.

## Project Overview

Skills guide fiction workflows. The deterministic `story` CLI maintains Markdown projects with YAML frontmatter. See [docs](docs/README.md), [development](docs/development.md) and [contributor guide](CONTRIBUTING.md).

- `skills/<name>/SKILL.md` and `references/` ship to users. `bin/story.js` runs `src/`. `skills/story-maintenance/scripts/story.js` is the bundled Node fallback.
- `schemas/story.schema.json` defines v2 frontmatter. Update schema, realistic examples and tests together for format changes. Regenerate date/language patterns with `bun run build:schema-patterns` when validation changes.
- `scripts/` holds checks and releases. `templates/github/` and `templates/gitlab/` ship workflows. Mirror Dependabot action SHA changes in matching GitHub templates in the same PR.
- `site/` builds `docs/` with VitePress for GitHub Pages (`cd site && npm ci && npm run dev`). Regenerate README demo via `vhs assets/demo.tape`.

## Implementation Rules

Keep runtime dependency-free, Node 18 compatible and ESM. Prefer `node:` imports and synchronous filesystem APIs consistent with existing code. Define command names, usage, summaries, `project` (`"positional"` for `[path]`) and `options` in `src/help.js`. Spread those entries into commands in `src/commands.js`. Register flags in `src/options.js`. Help, parsing and dispatch follow automatically. Add focused Bun tests for behavior changes. After CLI changes run `bun run build:fallback`.

## No MCP Server

Never add or suggest an MCP server or reopen [#259](https://github.com/danjdewhurst/story-skills/issues/259). Extend CLI commands or versioned `--json` fields. A server duplicates tests, docs, lock, undo and dry-run safeguards and complicates dependencies and copied installs. Agents use a shell or the bundled CLI with code execution. Tell a maintainer if writers need checks where neither works.

## Skill Authoring

Match YAML `name` to folder and include `description`. State inputs, edits, approval points and checks. Link task-specific guides in `references/`. Keep Markdown first. Never add project-local content generators or build scripts. Use kebab-case ids and required reciprocal links.

After entity additions, removals, renames or revisions instruct agents to run, in order:

```shell
story reindex .
story wordcount . --write
story check .
```

`check` covers validation, links and continuity and fails only on errors. Don't list those separately. Put task checks afterward. `test/maintenance-order.test.js` covers fenced and inline runs in skills, docs, root guides, evals and templates.

## Development Commands

Use exact `packageManager` Bun from `package.json` (currently `1.4.2`). Fallback checks compare bytes and reject other versions. See [setup](docs/development.md#setting-up). Run `bun install` and `bun run story -- --help` when setting up.

While editing, run focused tests with `bun test --timeout 60000 ./test/<name>.test.js`. For CLI help start with `test/cli-reference.test.js`. For skills start with `test/skill-conventions.test.js` and `test/maintenance-order.test.js`.

Before finishing code or skill work run `bun run verify`. It checks the Bun pin and runs the CI test job after setup. Coverage includes the whole suite, so skip a separate `bun run test`. Confirm help matches skills and registries, backlinks and counts stay deterministic.

CI runs `check:metadata`, `check:evals`, `check:links`, `eval:selftest`, `test:coverage` (suite and `check:fallback`), `test:examples` and fallback help under Node. Separate jobs run the validate-schema property test for seeds 1 to 5 and the apply property test for seeds 1 to 5.

CI also checks examples, CLIs and packed installs on Node 18/20/22/24, tests macOS and Windows in four shards each, runs pinned EPUBCheck and renders print contents with WeasyPrint and `pdftotext` (`print-render`). Without `EPUBCHECK_JAR`, `INKLECATE` or both print tools respective tests skip.

## Git And Commits

Use focused Conventional Commits. Rebase onto `main`. Force-push only with `--force-with-lease` after rebasing. Exclude dependencies, coverage, editor/OS files and generated example builds unless explicitly requested.

For every user-visible, format or CLI change add a `CHANGELOG.md` entry under `## [Unreleased]`. Lead with one user-facing sentence ≤200 characters excluding link targets. Indent details. An empty section blocks release.

## Release Metadata

Never bump versions manually. Keep marketplaces unversioned. `bun run release <patch|minor|major|X.Y.Z>` updates package, Codex and Claude plugin manifests, `src/version.js`, template pins and documentation examples via `scripts/doc-versions.js`. It rebuilds fallback, runs local preflight (excludes platform/Node matrices and binaries), commits `chore: release X.Y.Z`, pushes only `release/vX.Y.Z` and opens a PR to main. `--dry-run` leaves tracked files and refs unchanged.

Keep one release commit. Rebase and merge after required checks. From updated main, `bun run release --finish X.Y.Z` verifies merged SHA, version transition and main CI, pushes only the annotated tag and creates the GitHub release. Only admins can tag `v*`. Publish verifies commit, version and main CI before trusted npm publication. No npm login needed.

## Cursor Cloud specific instructions

Install missing pinned Bun via `curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.2"`. Symlink `~/.bun/bin/bun` to `/usr/local/bin/bun` for login shells. Node 18+ is preinstalled. Keep commit signing enabled. Tests isolate Git config.
