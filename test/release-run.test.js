import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { git as gitIn, makeTempDir, reusableFixture } from "./helpers.js";
import { MISSING_BUN_MESSAGE } from "../scripts/bun-missing.js";
import { PREFLIGHT, USAGE, parseReleaseArgs, releaseDeps, runRelease } from "../scripts/release.js";

// These tests drive scripts/release.js end to end with every external command
// stubbed. Nothing here starts gh, npm, or bun, and git runs only against a
// throwaway clone and a bare origin in a temp folder, so a test can never tag,
// push, or publish anything real.

const FALLBACK = "skills/story-maintenance/scripts/story.js";

// A throwaway release root with every file the release rewrites.
function releaseFixture({ unreleased = "- Added a thing.\n" } = {}, dir = makeTempDir("story-release-run-")) {
  const write = (relativePath, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(dir, relativePath), text, "utf8");
  };
  for (const relativePath of ["package.json", ".codex-plugin/plugin.json", ".claude-plugin/plugin.json"]) {
    write(relativePath, '{\n  "name": "story-skills",\n  "version": "0.5.0"\n}\n');
  }
  write("src/version.js", 'export const VERSION = "0.5.0";\n');
  for (const name of ["story-checks.yml", "draft-next-chapter.yml", "review-copy.yml"]) {
    write(`templates/github/${name}`, 'env:\n  STORY_VERSION: "0.5.0"\n');
  }
  write("templates/gitlab/.gitlab-ci.yml", 'variables:\n  STORY_VERSION: "0.5.0"\n');
  write("docs/install.md", "npm install -g story-skills@0.5.0\n");
  write(FALLBACK, 'const VERSION = "0.5.0";\n');
  write(
    "CHANGELOG.md",
    `# Changelog\n\n## [Unreleased]\n\n### Added\n\n${unreleased}\n## [0.5.0] - 2026-01-01\n\n- Earlier.\n\n` +
      "[Unreleased]: https://github.com/danjdewhurst/story-skills/compare/v0.5.0...HEAD\n"
  );
  return dir;
}

function commandError(stderr, extra = {}) {
  return Object.assign(new Error(`Command failed\n${stderr}`), { stderr, ...extra });
}

const throws = (error) => () => {
  throw error;
};

const BRANCH = "release/v0.5.1";
const REF = `refs/heads/${BRANCH}`;
const PUSH_TARGETS = `git ls-remote origin ${REF} ${REF}/HEAD`;
const MERGED = `gh pr list --state merged --base main --head ${BRANCH} --json mergeCommit,isCrossRepository,commits`;
const merged = (oid) => JSON.stringify([{ mergeCommit: { oid }, isCrossRepository: false, commits: [{}] }]);
const ci = (sha) => `gh run list --workflow ci.yml --branch main --event push --commit ${sha} --json headSha,status,conclusion`;
const GH_RELEASE = "gh release create v0.5.1 --title v0.5.1 --generate-notes --verify-tag";

// Replies keyed by the command and its arguments joined by spaces; a function
// reply may throw. Given `git`, unscripted git commands run through it for
// real; anything else unscripted fails the test. The stubbed git starts at
// abc123 and moves to rel456 once the release commits.
function stubRun(overrides = {}, git = null) {
  const calls = [];
  let committed = false;
  let switched = false;
  const stubGit = {
    "git rev-parse --abbrev-ref HEAD": "main\n",
    "git symbolic-ref -q HEAD": () => switched ? REF : "refs/heads/main",
    "git status --porcelain": "",
    "git fetch origin main --no-tags": "",
    "git rev-parse HEAD": () => (committed ? "rel456\n" : "abc123\n"),
    "git rev-parse origin/main": "abc123\n",
    "git show abc123:package.json": '{"version":"0.5.0"}',
    [PUSH_TARGETS]: "",
    [`git ls-remote origin ${REF}`]: () => committed ? `rel456\t${REF}` : "",
    "git ls-remote origin refs/heads/release/v0.6.0": "",
    "git ls-remote origin refs/heads/main": "abc123\trefs/heads/main\n",
    "git ls-remote origin refs/tags/v0.5.1": "",
    "git ls-remote origin refs/tags/v0.6.0": ""
  };
  const replies = {
    ...(git ? {} : stubGit),
    "git remote get-url --all origin": "git@github.com:danjdewhurst/story-skills.git",
    "git remote get-url --push --all origin": "https://github.com/danjdewhurst/story-skills",
    "git ls-remote origin refs/tags/v0.5.0": "abc123\trefs/tags/v0.5.0",
    "gh auth status": "",
    "gh release view v0.5.0": "published",
    [MERGED]: "[]",
    [MERGED.replace(BRANCH, "release/v0.6.0")]: "[]",
    "gh release view v0.5.1": throws(commandError("release not found")),
    "npm view story-skills@0.5.1 version": throws(commandError("npm error code E404")),
    "gh release view v0.6.0": throws(commandError("release not found")),
    "npm view story-skills@0.6.0 version": throws(commandError("npm error code E404")),
    ...overrides
  };
  const run = (command, args, options = {}) => {
    if (command === "gh" && args[0] !== "auth") {
      expect(args.slice(-2)).toEqual(["--repo", "github.com/danjdewhurst/story-skills"]);
      args = args.slice(0, -2);
    }
    const key = [command, ...args].join(" ");
    if (!git && key.startsWith("git switch -c ")) switched = true;
    if (!git && key.startsWith("git commit ")) committed = true;
    calls.push({ key, inherit: Boolean(options.inherit) });
    if (key in replies) {
      const reply = replies[key];
      return typeof reply === "function" ? reply() : reply;
    }
    if (command === "bun" && args[0] === "run") return "";
    if (git && command === "git") return git(...args);
    if (key.startsWith("gh pr create ")) return "PR URL";
    if (key.startsWith("git branch --list ") || key.startsWith("git switch ")) return "";
    if (key.startsWith("git tag --list ")) return "";
    if (/^git (add|commit|push|update-ref|checkout) /.test(key)) return "";
    if (key.startsWith("gh release create ")) return "https://github.com/danjdewhurst/story-skills/releases/tag/v0.5.1\n";
    throw new Error(`unexpected command in test: ${key}`);
  };
  return { run, calls, keys: () => calls.map((call) => call.key) };
}

async function releaseWith(argv, { root = releaseFixture(), replies, git, deps = {} } = {}) {
  const stub = stubRun(replies, git);
  const logs = [];
  const errors = [];
  const sleeps = [];
  const status = await runRelease(argv, {
    root,
    run: stub.run,
    log: (line) => logs.push(line),
    error: (line) => errors.push(line),
    today: () => "2026-10-06",
    sleep: (ms) => sleeps.push(ms),
    ...deps
  });
  return { status, root, stub, sleeps, out: logs.join("\n"), err: errors.join("\n") };
}

const failedBuild = () => Object.assign(new Error("Command failed: bun run build:fallback"), { status: 1, stderr: null });
// Every file the fixture's release writes, in the order it writes them.
const WRITTEN = [
  "CHANGELOG.md",
  "package.json",
  ".codex-plugin/plugin.json",
  ".claude-plugin/plugin.json",
  "src/version.js",
  "templates/github/story-checks.yml",
  "templates/github/draft-next-chapter.yml",
  "templates/github/review-copy.yml",
  "templates/gitlab/.gitlab-ci.yml",
  "docs/install.md",
  FALLBACK
].join(" ");

const PUBLISHING = /^(git (add|commit|tag -a|push)|gh release create)/;
const read = (root, relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

describe("release arguments", () => {
  test("parses exactly one bump plus an optional --dry-run", async () => {
    expect(parseReleaseArgs(["patch"])).toEqual({ bump: "patch", dryRun: false });
    expect(parseReleaseArgs(["--dry-run", "1.2.3"])).toEqual({ bump: "1.2.3", dryRun: true });
    expect(() => parseReleaseArgs([])).toThrow(`Missing version bump. ${USAGE}`);
    expect(() => parseReleaseArgs(["patch", "minor"])).toThrow("Expected one version bump, got patch minor.");
    expect(() => parseReleaseArgs(["patch", "--dryrun"])).toThrow("Unknown option --dryrun.");
  });

  test("bad arguments print the usage and run nothing", async () => {
    for (const argv of [[], ["patch", "--dryrun"], ["patch", "minor"], ["--finish", "patch"], ["--finish", "0.5.1", "--finish"]]) {
      const result = await releaseWith(argv);
      expect(result.status).toBe(1);
      expect(result.err).toContain(USAGE);
      expect(result.err).not.toContain("Release aborted");
      expect(result.stub.calls).toEqual([]);
    }
  });

  test("a bump that does not move forward aborts before any command runs", async () => {
    const result = await releaseWith(["0.5.0"]);
    expect(result.status).toBe(1);
    expect(result.err).toBe("Release aborted: Version 0.5.0 is not greater than the current version 0.5.0.");
    expect(result.stub.calls).toEqual([]);
  });
});

describe("release run with stubbed commands", () => {
  test("--dry-run runs every preflight check and changes nothing", async () => {
    const root = releaseFixture();
    const before = read(root, "package.json");
    const changelog = read(root, "CHANGELOG.md");
    const result = await releaseWith(["minor", "--dry-run"], { root });
    expect(result.err).toBe("");
    expect(result.status).toBe(0);
    expect(result.out).toContain("Releasing 0.5.0 -> 0.6.0 (v0.6.0)");
    expect(result.out).toContain("Preflight passed for 0.6.0.");
    expect(result.out).toContain("Dry run: would bump package.json");
    const bunRuns = result.stub.calls.filter((call) => call.key.startsWith("bun run "));
    expect(bunRuns.map((call) => call.key.slice("bun run ".length))).toEqual(PREFLIGHT);
    expect(bunRuns.every((call) => call.inherit)).toBe(true);
    expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
    expect(read(root, "package.json")).toBe(before);
    expect(read(root, "CHANGELOG.md")).toBe(changelog);
  });

  test("a dry run fetches nothing and reads origin with ls-remote (#683)", async () => {
    const result = await releaseWith(["patch", "--dry-run"]);
    expect(result.status).toBe(0);
    expect(result.stub.keys().filter((key) => key.startsWith("git fetch"))).toEqual([]);
    expect(result.stub.keys()).toContain("git ls-remote origin refs/heads/main");
  });

  test("a SIGTERM during the local phase rolls the release back before it commits (#684)", async () => {
    const listeners = process.listenerCount("SIGTERM");
    const result = await releaseWith(["patch"], {
      replies: {
        "bun run build:fallback": () => {
          // The signal arrives while the build runs, as a kill would deliver it.
          process.emit("SIGTERM");
          return "";
        }
      }
    });
    expect(result.status).toBe(1);
    expect(result.err).toContain("the release failed before anything was pushed: interrupted by SIGTERM");
    expect(result.err).toContain("Rolled back:");
    expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
    expect(process.listenerCount("SIGTERM")).toBe(listeners);
  });

  test("a SIGTERM during the commit rolls back before the branch push (#684)", async () => {
    const result = await releaseWith(["patch"], {
      replies: {
        "git commit -m chore: release 0.5.1": () => {
          process.emit("SIGTERM");
          return "";
        }
      }
    });
    expect(result.status).toBe(1);
    expect(result.err).toContain("interrupted by SIGTERM");
    expect(result.err).toContain("Rolled back");
    expect(result.stub.keys().filter((key) => /^(git tag -a|git push|gh release create)/.test(key))).toEqual([]);
  });

  test("a SIGTERM during the origin check rolls back before anything is pushed (#684)", async () => {
    const result = await releaseWith(["patch"], {
      replies: {
        [PUSH_TARGETS]: () => {
          process.emit("SIGTERM");
          return "";
        }
      }
    });
    expect(result.status).toBe(1);
    expect(result.err).toContain("interrupted by SIGTERM");
    expect(result.stub.keys()).toContain(`git update-ref -d ${REF} rel456`);
    expect(result.stub.keys().filter((key) => /^(git push|gh release create)/.test(key))).toEqual([]);
  });

  test("a dry run refuses a tag that only origin has (#683)", async () => {
    const result = await releaseWith(["patch", "--dry-run"], {
      replies: { "git ls-remote origin refs/tags/v0.5.1": "tag789\trefs/tags/v0.5.1\n" }
    });
    expect(result.status).toBe(1);
    expect(result.err).toBe("Release aborted: tag v0.5.1 already exists.");
    expect(result.stub.keys().some((key) => key.startsWith("bun run"))).toBe(false);
  });

  test("preparation bumps every file and opens a PR without tagging", async () => {
    const result = await releaseWith(["patch"]);
    expect(result.err).toBe("");
    expect(result.status).toBe(0);
    for (const relativePath of ["package.json", ".codex-plugin/plugin.json", ".claude-plugin/plugin.json"]) {
      expect(JSON.parse(read(result.root, relativePath)).version).toBe("0.5.1");
    }
    expect(read(result.root, "src/version.js")).toBe('export const VERSION = "0.5.1";\n');
    for (const name of ["story-checks.yml", "draft-next-chapter.yml", "review-copy.yml"]) {
      expect(read(result.root, `templates/github/${name}`)).toContain('STORY_VERSION: "0.5.1"');
    }
    expect(read(result.root, "templates/gitlab/.gitlab-ci.yml")).toContain('STORY_VERSION: "0.5.1"');
    expect(read(result.root, "docs/install.md")).toBe("npm install -g story-skills@0.5.1\n");
    const changelog = read(result.root, "CHANGELOG.md");
    expect(changelog).toContain("## [Unreleased]\n\n## [0.5.1] - 2026-10-06\n\n### Added\n\n- Added a thing.");
    expect(changelog).toContain("[0.5.1]: https://github.com/danjdewhurst/story-skills/compare/v0.5.0...v0.5.1");

    const keys = result.stub.keys();
    expect(keys).toContain(`git add ${WRITTEN}`);
    expect(keys).toContain("git commit -m chore: release 0.5.1");
    expect(keys.at(-1)).toStartWith(`gh pr create --base main --head ${BRANCH} `);
    expect(result.out).toContain("bun run release --finish 0.5.1");
    expect(keys.filter((key) => /^git push/.test(key))).toEqual([`git push --no-follow-tags --force-with-lease=${REF}: origin rel456:${REF}`]);
    expect(keys.some((key) => /^(git tag -a|gh release create)/.test(key))).toBe(false);
  });

  test("refuses an empty Unreleased section before any slow check", async () => {
    const result = await releaseWith(["patch"], { root: releaseFixture({ unreleased: "" }) });
    expect(result.status).toBe(1);
    expect(result.err).toBe(
      'Release aborted: CHANGELOG.md has no entries under "## [Unreleased]". Add the user-visible changes first.'
    );
    expect(result.stub.keys().some((key) => key.startsWith("bun ") || PUBLISHING.test(key))).toBe(false);
  });

  const refusals = [
    ["a branch other than main", { "git rev-parse --abbrev-ref HEAD": "feature\n" }, "releases are cut from main."],
    ["a dirty working tree", { "git status --porcelain": " M README.md\n" }, "working tree is not clean. Commit or stash your changes first."],
    ["main out of step with origin", { "git rev-parse origin/main": "def456\n" }, "local main does not match origin/main. Update local main first."],
    ["an existing tag", { "git tag --list v0.5.1": "v0.5.1\n" }, "tag v0.5.1 already exists."],
    ["a different push target", { "git remote get-url --push --all origin": "git@github.com:fork/story-skills.git" }, "Use a single HTTPS or SSH origin for github.com/danjdewhurst/story-skills for both fetch and push."],
    ["a missing previous release", { "gh release view v0.5.0": throws(commandError("release not found")) }, "GitHub release v0.5.0 is missing. Finish that release before preparing another."],
    ["a reverted release PR", { [MERGED]: merged("a".repeat(40)) }, "release/v0.5.1 already merged. Choose a fresh higher version, for example bun run release 0.5.2."],
    ["a missing previous tag", { "git ls-remote origin refs/tags/v0.5.0": "" }, "Origin has no v0.5.0 tag. Finish the previous release or revert its unpublished bump before preparing another."],
    ["an existing local branch", { [`git branch --list ${BRANCH}`]: BRANCH }, `${BRANCH} already exists. Inspect that branch and its PR before continuing.`],
    ["an existing branch", { [`git ls-remote origin ${REF}`]: `abc123\t${REF}` }, `${BRANCH} already exists. Inspect that branch and its PR before continuing.`],
    ["gh logged out", { "gh auth status": throws(commandError("not logged in")) }, "gh is not installed or not logged in. Run `gh auth login`."],
    ["an existing GitHub release", { "gh release view v0.5.1": "v0.5.1\n" }, "GitHub release v0.5.1 already exists."],
    [
      "a GitHub release lookup that fails",
      { "gh release view v0.5.1": throws(commandError("HTTP 401: Bad credentials")) },
      "could not check GitHub release v0.5.1: HTTP 401: Bad credentials"
    ],
    ["a version already on npm", { "npm view story-skills@0.5.1 version": "0.5.1\n" }, "story-skills@0.5.1 is already published on npm."],
    [
      "an npm lookup that fails",
      { "npm view story-skills@0.5.1 version": throws(commandError("npm error code E401")) },
      "could not check npm for story-skills@0.5.1: npm error code E401"
    ],
    [
      "a missing bun",
      { "bun run check:metadata": throws(Object.assign(new Error("spawnSync bun ENOENT"), { code: "ENOENT" })) },
      MISSING_BUN_MESSAGE
    ]
  ];

  for (const [name, replies, message] of refusals) {
    test(`refuses ${name} and never publishes`, async () => {
      const root = releaseFixture();
      const before = read(root, "package.json");
      const result = await releaseWith(["patch"], { root, replies });
      expect(result.status).toBe(1);
      expect(result.err).toBe(`Release aborted: ${message}`);
      expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
      expect(read(root, "package.json")).toBe(before);
    });
  }

  test("a failing preflight check propagates instead of releasing", async () => {
    const root = releaseFixture();
    const before = read(root, "package.json");
    await expect(releaseWith(["patch"], { root, replies: { "bun run test:coverage": throws(commandError("1 fail", { status: 1 })) } })).rejects.toThrow("1 fail");
    expect(read(root, "package.json")).toBe(before);
  });

  for (const argv of [["patch"], ["patch", "--dry-run"]]) {
    test(`a changelog that already has the new section stops ${argv.join(" ")} before any slow check`, async () => {
      const root = releaseFixture();
      const changelogPath = path.join(root, "CHANGELOG.md");
      fs.writeFileSync(
        changelogPath,
        fs.readFileSync(changelogPath, "utf8").replace("## [0.5.0]", "## [0.5.1] - 2026-01-02\n\n- Oops.\n\n## [0.5.0]")
      );
      const before = read(root, "package.json");
      const changelog = read(root, "CHANGELOG.md");
      const result = await releaseWith(argv, { root });
      expect(result.status).toBe(1);
      expect(result.err).toBe(
        'Release aborted: CHANGELOG.md already has a section for 0.5.1. Move its entries back under "## [Unreleased]" and remove its heading, or release a later version.'
      );
      expect(result.stub.keys().some((key) => key.startsWith("bun ") || PUBLISHING.test(key))).toBe(false);
      expect(read(root, "package.json")).toBe(before);
      expect(read(root, "CHANGELOG.md")).toBe(changelog);
    });
  }

  test("a missing bun after the bump restores the files the release wrote", async () => {
    const result = await releaseWith(["patch"], {
      replies: { "bun run build:fallback": throws(Object.assign(new Error("spawnSync bun ENOENT"), { code: "ENOENT" })) }
    });
    expect(result.status).toBe(1);
    expect(result.err).toBe(
      `Release aborted: the release failed before anything was pushed: ${MISSING_BUN_MESSAGE}\n` +
        "Rolled back: main is at abc123 again and the files the release wrote are restored. Fix the problem, then run the release again."
    );
    const keys = result.stub.keys();
    expect(keys.slice(keys.indexOf("bun run build:fallback") + 1)).toEqual([
      "git symbolic-ref -q HEAD",
      "git rev-parse HEAD",
      `git checkout abc123 -- ${WRITTEN}`
    ]);
  });

  test("a failure before the release writes anything has nothing to roll back", async () => {
    const result = await releaseWith(["patch"], {
      deps: {
        today: () => {
          throw new Error("no clock");
        }
      }
    });
    expect(result.status).toBe(1);
    expect(result.err).toBe(
      "Release aborted: the release failed before anything was pushed: no clock\nNothing had changed yet. Fix the problem, then run the release again."
    );
    expect(result.stub.keys().filter((key) => /^git (update-ref|checkout|tag -d|symbolic-ref)/.test(key))).toEqual([]);
  });

  test("the default runner executes commands in the release root", async () => {
    const root = makeTempDir("story-release-root-");
    const deps = releaseDeps({ root });
    expect(deps.root).toBe(root);
    expect(deps.run(process.execPath, ["-e", "process.stdout.write(process.cwd())"])).toBe(fs.realpathSync(root));
    expect(deps.today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const started = Date.now();
    deps.sleep(20);
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });
});

// Every git here, the release's own included, runs through the shared
// helper: no global or system config (so no line-ending conversion, and a
// restore is byte for byte) and no inherited GIT_* variable, such as a GIT_DIR
// from a hook that would point it at another repository.
// The release fixture, plus a file the release never writes, committed on
// main in a real repository with a bare origin that already has the commit.
// A relative remote keeps each copy and its bare repository independent.
const copyGitFixture = reusableFixture("story-release-git-", (dir) => {
  const root = releaseFixture({}, path.join(dir, "work"));
  fs.writeFileSync(path.join(root, "docs", "notes.md"), "Notes.\n");
  const origin = path.join(dir, "origin.git");
  gitIn(path.dirname(origin), "init", "-q", "--template=", "--bare", origin);
  gitIn(root, "init", "-q", "--template=");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-q", "-m", "initial");
  gitIn(root, "remote", "add", "origin", "../origin.git");
  gitIn(root, "push", "-q", "origin", "main");
  packFixture(root, origin);
  const head = gitIn(root, "rev-parse", "HEAD").trim();
  const files = Object.fromEntries(gitIn(root, "ls-files").trim().split("\n").map((file) => [file, read(root, file)]));
  return { head, files };
});

// Copy a few pack files instead of a directory and loose object for
// almost every file. Each test still owns both object stores and all refs.
function packFixture(root, origin) {
  for (const dir of [root, origin]) {
    gitIn(dir, "repack", "-adq");
  }
}

function gitFixture() {
  return gitRepo(copyGitFixture());
}

function gitRepo({ copy, value: { head, files } }) {
  const root = path.join(copy, "work");
  const origin = path.join(copy, "origin.git");
  return {
    root,
    origin,
    head,
    git: (...args) => gitIn(root, ...args),
    // What every tracked file held before the release.
    files,
    // Someone else pushes to main while the release runs.
    advanceOrigin() {
      const commit = gitIn(origin, "commit-tree", `${head}^{tree}`, "-p", head, "-m", "concurrent").trim();
      gitIn(origin, "update-ref", "refs/heads/main", commit);
    }
  };
}

// Runs the release in a git fixture. `fail` names git commands (their first
// arguments, such as "commit" or "tag -a") that throw instead of running.
async function gitRelease(repo, { replies, fail = [] } = {}) {
  const git = (...args) => {
    const command = args.join(" ");
    const failing = fail.find((prefix) => command.startsWith(prefix));
    if (failing) {
      throw commandError(`fatal: ${failing} failed in test`);
    }
    return repo.git(...args);
  };
  return releaseWith(["patch"], { root: repo.root, git, replies });
}

function expectUntouched(repo) {
  expect(repo.git("rev-parse", "HEAD").trim()).toBe(repo.head);
  expect(repo.git("symbolic-ref", "HEAD").trim()).toBe("refs/heads/main");
  expect(repo.git("branch", "--list", "release/*")).toBe("");
  expect(repo.git("status", "--porcelain")).toBe("");
  expect(repo.git("tag", "--list")).toBe("");
  for (const [file, text] of Object.entries(repo.files)) {
    expect(read(repo.root, file)).toBe(text);
  }
  expect(gitIn(repo.origin, "for-each-ref", "--format=%(refname)").trim()).toBe("refs/heads/main");
}

const rolledBack = (repo) =>
  `Rolled back: main is at ${repo.head} again and the files the release wrote are restored. Fix the problem, then run the release again.`;

describe("release run against a throwaway git origin", () => {
  test("a dry run leaves origin's refs as they were, even when origin has moved (#683)", async () => {
    const repo = gitFixture();
    repo.advanceOrigin();
    const refs = repo.git("for-each-ref", "--format=%(refname) %(objectname)");
    const result = await releaseWith(["patch", "--dry-run"], { root: repo.root, git: (...args) => repo.git(...args) });
    expect(result.status).toBe(1);
    expect(result.err).toBe("Release aborted: local main does not match origin/main. Update local main first.");
    expect(repo.git("for-each-ref", "--format=%(refname) %(objectname)")).toBe(refs);
    expect(result.stub.keys().some((key) => key.startsWith("bun run"))).toBe(false);
  });

  test("a SIGINT during the build rolls back the files the release wrote (#684)", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, {
      replies: {
        "bun run build:fallback": () => {
          process.emit("SIGINT");
          return "";
        }
      }
    });
    expect(result.status).toBe(1);
    expect(result.err).toBe(`Release aborted: the release failed before anything was pushed: interrupted by SIGINT\n${rolledBack(repo)}`);
    expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
    expectUntouched(repo);
  });

  test("a failed step before the commit restores only the files the release wrote", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, {
      replies: {
        "bun run build:fallback": () => {
          fs.writeFileSync(path.join(repo.root, FALLBACK), "half built\n");
          // The maintainer edits a file the release never writes.
          fs.writeFileSync(path.join(repo.root, "docs", "notes.md"), "Notes, edited during the checks.\n");
          throw failedBuild();
        }
      }
    });
    expect(result.status).toBe(1);
    expect(result.err).toBe(`Release aborted: the release failed before anything was pushed: Command failed: bun run build:fallback\n${rolledBack(repo)}`);
    expect(repo.git("status", "--porcelain")).toBe(" M docs/notes.md\n");
    expect(read(repo.root, "docs/notes.md")).toBe("Notes, edited during the checks.\n");
    fs.writeFileSync(path.join(repo.root, "docs", "notes.md"), repo.files["docs/notes.md"]);
    expectUntouched(repo);
    expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
  });

  test("a failed commit unstages and restores the files the release wrote", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, { fail: ["commit"] });
    expect(result.status).toBe(1);
    expect(result.err).toBe(`Release aborted: the release failed before anything was pushed: fatal: commit failed in test\n${rolledBack(repo)}`);
    expectUntouched(repo);
  });

  test("a rollback changes nothing once something else has moved HEAD", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, {
      replies: {
        "bun run build:fallback": () => {
          repo.git("checkout", "-q", "-b", "other");
          repo.git("commit", "-q", "--allow-empty", "-m", "work on another branch");
          throw failedBuild();
        }
      }
    });
    const other = repo.git("rev-parse", "other").trim();
    expect(result.status).toBe(1);
    expect(result.err).toBe(
      "Release aborted: the release failed before anything was pushed: Command failed: bun run build:fallback\n" +
        `Nothing was rolled back: HEAD is no longer main at ${repo.head}, so something else changed the repository while the release ran. ` +
        `Check \`git status\` and \`git log\`, then, with main checked out, undo the release by hand with \`git checkout ${repo.head} -- ${WRITTEN}\`.`
    );
    expect(repo.git("symbolic-ref", "HEAD").trim()).toBe("refs/heads/other");
    expect(repo.git("rev-parse", "HEAD").trim()).toBe(other);
    expect(repo.git("rev-parse", "main").trim()).toBe(repo.head);
    expect(JSON.parse(read(repo.root, "package.json")).version).toBe("0.5.1");
  });

  test("a rejected branch push preserves the commit for recovery without touching main", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, { fail: ["push"] });
    expect(result.status).toBe(1);
    expect(result.err).toContain("Could not confirm the push");
    expect(repo.git("rev-parse", REF)).toBe(repo.git("rev-parse", "HEAD"));
    expect(result.err).toContain(`Kept ${BRANCH}`);
    expect(result.sleeps).toEqual([5000, 5000]);
    expect(repo.git("rev-parse", "main").trim()).toBe(repo.head);
    expect(gitIn(repo.origin, "for-each-ref", "--format=%(refname)").trim()).toBe("refs/heads/main");
    expect(result.stub.keys().some((key) => key.startsWith("gh pr create"))).toBe(false);
  });

  test("a failed PR request leaves the pushed branch intact and explains recovery", async () => {
    const repo = gitFixture();
    const stub = stubRun({}, repo.git);
    const result = await releaseWith(["patch"], {
      root: repo.root,
      deps: { run: (command, args, options) => {
        if (command === "gh" && args[0] === "pr" && args[1] === "create") throw commandError("HTTP 502");
        return stub.run(command, args, options);
      } }
    });
    expect(result.status).toBe(1);
    expect(repo.git("rev-parse", "main").trim()).toBe(repo.head);
    expect(result.err).toContain(`gh pr create --base main --head ${BRANCH}`);
    expect(gitIn(repo.origin, "rev-parse", REF)).toBe(repo.git("rev-parse", REF));
    expect(gitIn(repo.origin, "tag", "--list")).toBe("");
  });

  for (const change of ["edit", "commit"]) {
    test(`a concurrent ${change} during preflight prevents preparation`, async () => {
      const repo = gitFixture();
      const result = await gitRelease(repo, { replies: { "bun run test:coverage": () => {
        if (change === "edit") fs.appendFileSync(path.join(repo.root, "README.md"), "edit");
        else repo.git("commit", "--allow-empty", "-m", "other");
      } } });
      expect(result.err).toContain("checkout changed during preflight");
      expect(result.stub.keys().some((key) => /^git (switch|push)/.test(key))).toBe(false);
    });
  }

  test("a post-checkout failure restores the original branch and files", async () => {
    const repo = gitFixture();
    const result = await releaseWith(["patch"], { root: repo.root, git: (...args) => {
      const output = repo.git(...args);
      if (args[0] === "switch" && args[1] === "-c") throw commandError("post-checkout failed");
      return output;
    } });
    expect(result.err).toContain("Rolled back");
    expectUntouched(repo);
  });

  test("rollback leaves the release branch alone if another commit moved it", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, { replies: { [PUSH_TARGETS]: () => {
      repo.git("commit", "--allow-empty", "-m", "concurrent edit");
      throw commandError("check failed");
    } } });
    expect(result.err).toContain(`HEAD is no longer ${BRANCH} at`);
    expect(repo.git("log", "-1", "--format=%s", REF).trim()).toBe("concurrent edit");
    expect(repo.git("rev-parse", "main").trim()).toBe(repo.head);
  });

  test("a failed rollback lists only the outstanding branch deletion", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, { fail: ["ls-remote origin " + REF + " ", "update-ref"] });
    expect(result.err).toContain("The rollback failed too");
    expect(result.err).toContain(`Finish it by hand with \`git update-ref -d ${REF} ${repo.git("rev-parse", REF).trim()}\``);
    expect(repo.git("rev-parse", "HEAD").trim()).toBe(repo.head);
  });

  test("a concurrent branch at the parent cannot be fast-forwarded by preparation", async () => {
    const repo = gitFixture();
    const result = await releaseWith(["patch"], { root: repo.root, git: (...args) => {
      if (args[0] === "push") gitIn(repo.origin, "update-ref", REF, repo.head);
      return repo.git(...args);
    } });
    expect(result.err).toContain(`Origin has ${repo.head}`);
    expect(gitIn(repo.origin, "rev-parse", REF).trim()).toBe(repo.head);
    expect(result.stub.keys().some((key) => key.startsWith("gh pr create"))).toBe(false);
  });

  test("a lost branch push reply still opens the PR after confirmation", async () => {
    const repo = gitFixture();
    const result = await releaseWith(["patch"], { root: repo.root, git: (...args) => {
      const output = repo.git(...args);
      if (args[0] === "push") throw commandError("lost reply");
      return output;
    } });
    expect(result.status).toBe(0);
    expect(result.stub.keys().at(-1)).toContain("Rebase and merge");
  });

  test("a shadow ref stops the branch push and rolls back", async () => {
    const repo = gitFixture();
    gitIn(repo.origin, "update-ref", `refs/tags/${REF}`, repo.head);
    const result = await gitRelease(repo);
    expect(result.err).toContain("in the way");
    expect(result.err).toContain("Rolled back");
    expect(repo.git("branch", "--list", BRANCH)).toBe("");
  });
});

// Simulate GitHub rebasing the PR, then accepting unrelated work on main.
async function prepareMerge() {
  const repo = gitFixture();
  const prepared = await gitRelease(repo);
  expect(prepared.err).toBe("");
  expect(gitIn(repo.origin, "rev-parse", "main").trim()).toBe(repo.head);
  expect(gitIn(repo.origin, "tag", "--list")).toBe("");
  const candidate = repo.git("rev-parse", BRANCH).trim();
  repo.git("switch", "main");
  repo.git("commit", "--allow-empty", "-m", "concurrent");
  repo.git("cherry-pick", candidate);
  const sha = repo.git("rev-parse", "HEAD").trim();
  repo.git("commit", "--allow-empty", "-m", "later");
  repo.git("push", "origin", "main");
  const head = repo.git("rev-parse", "HEAD").trim();
  packFixture(repo.root, repo.origin);
  return { repo, sha, candidate, head };
}

// Keep the local repository and its relative bare remote together. Each
// finish test changes refs only in its own copy of the merged state.
let merge;
const copyMerge = reusableFixture("story-release-merged-", (dir) => {
  const { repo, sha, candidate, head } = merge;
  fs.cpSync(path.dirname(repo.root), dir, { recursive: true });
  return { head: repo.head, files: repo.files, sha, candidate, mergedHead: head };
});

async function mergedFixture() {
  merge ??= await prepareMerge();
  const fixture = copyMerge();
  const repo = gitRepo(fixture);
  const { sha, candidate, mergedHead: head } = fixture.value;
  const finish = (overrides = {}, dry = false, git = repo.git) =>
    releaseWith(["--finish", "0.5.1", ...(dry ? ["--dry-run"] : [])], {
      root: repo.root, git,
      replies: {
        [MERGED]: merged(sha),
        [ci(sha)]: JSON.stringify([{ headSha: sha, status: "completed", conclusion: "success" }]),
        ...overrides
      }
    });
  return { repo, sha, candidate, head, finish };
}

describe("finish a checked release", () => {
  test("a dry run changes no refs and a real finish tags only the rebased commit", async () => {
    const { repo, sha, head, finish } = await mergedFixture();
    const preview = await finish({}, true);
    expect(preview.err).toBe("");
    expect(preview.out).toContain(sha);
    expect(preview.stub.keys().some((key) => PUBLISHING.test(key) || key.startsWith("git fetch"))).toBe(false);
    expect(repo.git("tag", "--list")).toBe("");
    const result = await finish();
    expect(result.err).toBe("");
    expect(result.stub.keys().at(-1)).toBe(GH_RELEASE);
    expect(gitIn(repo.origin, "rev-parse", "main", "v0.5.1^{commit}").trim().split("\n")).toEqual([head, sha]);
    expect(gitIn(repo.origin, "cat-file", "-t", "v0.5.1").trim()).toBe("tag");
  });

  test("refuses an unmerged PR, wrong commit, missing CI and conflicting tags", async () => {
    const { repo, sha, candidate, head, finish } = await mergedFixture();
    const pr = JSON.parse(merged(sha))[0];
    const fork = { ...pr, isCrossRepository: true };
    expect((await finish({ [MERGED]: JSON.stringify([fork, pr]) }, true)).status).toBe(0);
    for (const [replies, message] of [
      ...[[], [fork], [pr, pr], [{ ...pr, isCrossRepository: undefined }]].map((prs) =>
        [{ [MERGED]: JSON.stringify(prs) }, "Expected one merged"]),
      [{ [MERGED]: "invalid" }, "Invalid JSON response from gh pr list"],
      [{ [ci(sha)]: "{}" }, "Invalid JSON response from gh run list"],
      [{ [MERGED]: merged("abc") }, "Expected one merged"],
      [{ [MERGED]: JSON.stringify([{ ...pr, commits: [{}, {}] }]) }, "single release commit"],
      [{ [MERGED]: merged(candidate) }, "not on the first-parent history"],
      [{ [MERGED]: merged(head) }, "did not introduce"],
      [{ [`git show ${sha}^1:package.json`]: '{"version":"0.6.0"}' }, "did not introduce"],
      [{ [`git show ${head}:package.json`]: '{"version":"0.6.0"}' }, "main is not at version"],
      [{ [`git diff --no-renames --name-only -z ${sha}^1 ${sha}`]: "src/cli.js\0" }, "unexpected files"],
      [{ "git status --porcelain": " M README.md" }, "not clean"],
      [{ "git rev-parse --abbrev-ref HEAD": BRANCH }, "cut from main"],
      [{ [ci(sha)]: "[]" }, "CI has not passed"],
      [{ [ci(sha)]: JSON.stringify([{ headSha: head, status: "completed", conclusion: "success" }]) }, "CI has not passed"],
      [{ [ci(sha)]: JSON.stringify([{ headSha: sha, status: "completed", conclusion: "failure" }]) }, "CI has not passed"],
      [{ "gh release view v0.5.1": "exists" }, "GitHub release v0.5.1 already exists"],
      [{ "npm view story-skills@0.5.1 version": "0.5.1" }, "already published on npm"]
    ]) {
      const result = await finish(replies);
      expect(result.status).toBe(1);
      expect(result.err).toContain(message);
      expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
    }
    repo.git("tag", "-a", "v0.5.1", "-m", "wrong", head);
    expect((await finish()).err).toContain("not an annotated tag for");
    expect(gitIn(repo.origin, "tag", "--list")).toBe("");
  });

  test("a reachable release branch outside the first-parent line cannot supply the tag", async () => {
    const { repo, candidate, finish } = await mergedFixture();
    repo.git("merge", "--no-ff", "-m", "merge side branch", BRANCH);
    repo.git("push", "origin", "main");
    const result = await finish({ [MERGED]: merged(candidate) });
    expect(result.err).toContain("not on the first-parent history");
    expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
  });

  test("a dry run inspects remote tags without fetching or overwriting them", async () => {
    const { repo, sha, head, finish } = await mergedFixture();
    const tag = "v0.5.1";
    const remote = (...args) => gitIn(repo.origin, ...args);
    remote("tag", tag, sha);
    expect((await finish({}, true)).err).toContain("no matching annotated");
    remote("tag", "-f", "-a", tag, "-m", "wrong", head);
    expect((await finish({}, true)).err).toContain("no matching annotated");
    remote("tag", "-f", "-a", tag, "-m", "correct", sha);
    expect((await finish({}, true)).out).toContain("would reuse");
    expect(repo.git("tag", "--list")).toBe("");
    repo.git("tag", "-a", tag, "-m", "different", sha);
    expect((await finish()).err).toContain("Origin has a different");
  });

  test("finish refuses to push if main reverts after the initial fetch", async () => {
    const { repo, sha, finish } = await mergedFixture();
    const result = await finish({}, false, (...args) => {
      const output = repo.git(...args);
      if (args[0] === "tag" && args[1] === "-a") {
        repo.git("revert", "--no-edit", sha);
        repo.git("push", "origin", "main");
      }
      return output;
    });
    expect(result.status).toBe(1);
    expect(result.err).toContain("Origin main changed during finish");
    expect(result.stub.keys().some((key) => /^(git push|gh release create)/.test(key))).toBe(false);
    expect(gitIn(repo.origin, "tag", "--list")).toBe("");
  });

  test("a concurrent local tag change cannot replace the validated object", async () => {
    const { repo, sha, head, finish } = await mergedFixture();
    const result = await finish({}, false, (...args) => {
      const output = repo.git(...args);
      if (args[0] === "cat-file") repo.git("tag", "-f", "-a", "v0.5.1", "-m", "changed", head);
      return output;
    });
    expect(result.status).toBe(0);
    expect(gitIn(repo.origin, "rev-parse", "v0.5.1^{commit}").trim()).toBe(sha);
  });

  test("retries a rejected push, detects a lost reply and resumes after GitHub release failure", async () => {
    const { repo, finish } = await mergedFixture();
    const rejected = await finish({}, false, (...args) => {
      if (args[0] === "push") throw commandError("rejected");
      return repo.git(...args);
    });
    expect(rejected.status).toBe(1);
    expect(rejected.sleeps).toEqual([5000, 5000]);
    expect(repo.git("cat-file", "-t", "refs/tags/v0.5.1").trim()).toBe("tag");
    expect(rejected.err).toContain("retry bun run release --finish 0.5.1");
    const interrupted = await finish({ [GH_RELEASE]: throws(commandError("HTTP 502")) }, false, (...args) => {
      const output = repo.git(...args);
      if (args[0] === "push") throw commandError("lost reply");
      return output;
    });
    expect(interrupted.err).toContain("gh release create v0.5.1");
    const resumed = await finish();
    expect(resumed.err).toBe("");
    expect(resumed.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([GH_RELEASE]);
  });
});

// A release run in a child process, so a real signal reaches it. The child
// stops in the build (`build`) or in the origin check (`origin`) for a moment,
// and reports READY first. Only the child gets the signal, as a kill would.
const RELEASE_CHILD = `import { execFileSync } from "node:child_process";
import { git } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dir, "helpers.js")).href)};
import { runRelease } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dir, "..", "scripts", "release.js")).href)};

const [root, pausedAt] = process.argv.slice(2);
const pause = () => {
  // Keep the release blocked in a synchronous command until the parent
  // delivers the signal and closes stdin. Only the release gets the signal.
  execFileSync(process.execPath, ["-e", "process.stdin.resume(); console.log('READY')"], {
    stdio: ["inherit", "inherit", "inherit"], timeout: 15000
  });
};
const refused = (stderr) => Object.assign(new Error(\`Command failed\\n\${stderr}\`), { stderr });

process.exitCode = await runRelease(["patch"], {
  root,
  log: () => {},
  today: () => "2026-10-06",
  run: (command, args) => {
    if (command === "git") {
      if (args[0] === "remote") return "https://github.com/danjdewhurst/story-skills";
      if (args[2] === "refs/tags/v0.5.0") return "abc123\\trefs/tags/v0.5.0";
      if (pausedAt === "origin" && args[0] === "ls-remote" && args.includes("refs/heads/release/v0.5.1/HEAD")) pause();
      return git(root, ...args);
    }
    if (command === "bun" && pausedAt === "build" && args.join(" ") === "run build:fallback") pause();
    if (command === "gh" && args[0] === "pr") return "[]";
    if (command === "gh" && args[0] === "release" && args[2] !== "v0.5.0") throw refused("release not found");
    if (command === "npm") throw refused("npm error code E404");
    return "";
  }
});
`;

async function releaseSignalled(repo, signal, pausedAt) {
  const script = path.join(makeTempDir("story-release-child-"), "release-child.mjs");
  fs.writeFileSync(script, RELEASE_CHILD);
  // The child has no afterEach hook to remove its temporary git config.
  const child = spawn(process.execPath, [script, repo.root, pausedAt], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, TMPDIR: path.dirname(script) }
  });
  let stdout = "";
  let stderr = "";
  let sent = false;
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    if (!sent && stdout.includes("READY")) {
      sent = true;
      child.kill(signal);
      child.stdin.end();
    }
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (exitCode, exitSignal) => resolve(exitCode ?? exitSignal));
  });
  return { code, stderr, sent };
}

describe("release run killed by a real signal", () => {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    test.skipIf(process.platform === "win32")(`a ${signal} during the build rolls back and pushes nothing (#684)`, async () => {
      const repo = gitFixture();
      const result = await releaseSignalled(repo, signal, "build");
      expect(result.sent).toBe(true);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(`interrupted by ${signal}`);
      expect(result.stderr).toContain("Rolled back:");
      expectUntouched(repo);
    }, 30000);
  }

  test.skipIf(process.platform === "win32")("a SIGTERM during the origin check rolls back before the push (#684)", async () => {
    const repo = gitFixture();
    const result = await releaseSignalled(repo, "SIGTERM", "origin");
    expect(result.sent).toBe(true);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("interrupted by SIGTERM");
    expect(result.stderr).toContain("Rolled back:");
    expectUntouched(repo);
  }, 30000);
});
