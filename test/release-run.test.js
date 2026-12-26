import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { git as gitIn, gitEnv, makeTempDir, reusableFixture, treeSnapshot } from "./helpers.js";
import { MISSING_BUN_MESSAGE } from "../scripts/bun-missing.js";
import { PREFLIGHT } from "../scripts/verify.js";
import { USAGE, parseReleaseArgs, releaseDeps, runRelease } from "../scripts/release.js";

// These tests drive scripts/release.js end to end with every external command
// stubbed. Nothing here starts gh, npm, or bun, and git runs only against a
// throwaway clone and a bare origin in a temp folder, so a test can never tag,
// push, or publish anything real.

const FALLBACK = "skills/story-maintenance/scripts/story.js";

// Folders that outlive one test. Each user of one makes it new before use.
const kept = [];
function keptDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  kept.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of kept) fs.rmSync(dir, { recursive: true, force: true });
});

// A throwaway release root with every file the release rewrites. The release
// writes nothing else, so writing them all again makes the default root new.
let stubbedRoot;
function releaseFixture({ unreleased = "- Added a thing.\n" } = {}, dir = (stubbedRoot ??= keptDir("story-release-run-"))) {
  const write = (relativePath, text) => {
    const folder = path.dirname(path.join(dir, relativePath));
    if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });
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

// One root for tests of a release that writes nothing.
let shared;
const copyReadOnly = reusableFixture("story-release-root-", (dir) => releaseFixture({}, dir));
const readOnlyRoot = () => (shared ??= copyReadOnly().value);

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

const TAG = "refs/tags/v0.5.1";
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
      const result = await releaseWith(argv, { root: readOnlyRoot() });
      expect(result.status).toBe(1);
      expect(result.err).toContain(USAGE);
      expect(result.err).not.toContain("Release aborted");
      expect(result.stub.calls).toEqual([]);
    }
  });

  test("a bump that does not move forward aborts before any command runs", async () => {
    const result = await releaseWith(["0.5.0"], { root: readOnlyRoot() });
    expect(result.status).toBe(1);
    expect(result.err).toBe("Release aborted: Version 0.5.0 is not greater than the current version 0.5.0.");
    expect(result.stub.calls).toEqual([]);
  });
});

describe("release run with stubbed commands", () => {
  test("--dry-run runs every preflight check and changes nothing", async () => {
    const root = readOnlyRoot();
    const before = read(root, "package.json");
    const changelog = read(root, "CHANGELOG.md");
    const result = await releaseWith(["minor", "--dry-run"], { root });
    expect(result.err).toBe("");
    expect(result.status).toBe(0);
    expect(result.out).toContain("Releasing 0.5.0 -> 0.6.0 (v0.6.0)");
    expect(result.out).toContain("Preflight passed for 0.6.0.");
    expect(result.out).toContain("Dry run: would bump package.json");
    // It fetches nothing and reads origin with ls-remote (#683).
    expect(result.stub.keys().filter((key) => key.startsWith("git fetch"))).toEqual([]);
    expect(result.stub.keys()).toContain("git ls-remote origin refs/heads/main");
    const bunRuns = result.stub.calls.filter((call) => call.key.startsWith("bun run "));
    expect(bunRuns.map((call) => call.key.slice("bun run ".length))).toEqual(PREFLIGHT);
    expect(bunRuns.every((call) => call.inherit)).toBe(true);
    expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
    expect(read(root, "package.json")).toBe(before);
    expect(read(root, "CHANGELOG.md")).toBe(changelog);
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    test(`a ${signal} during the local phase rolls the release back before it commits (#684)`, async () => {
      const listeners = process.listenerCount(signal);
      const result = await releaseWith(["patch"], {
        replies: {
          "bun run build:fallback": () => {
            // The signal arrives while the build runs, as a kill would deliver it.
            process.emit(signal);
            return "";
          }
        }
      });
      expect(result.status).toBe(1);
      expect(result.err).toContain(`the release failed before anything was pushed: interrupted by ${signal}`);
      expect(result.err).toContain("Rolled back:");
      expect(result.stub.keys()).toContain(`git checkout abc123 -- ${WRITTEN}`);
      expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
      expect(process.listenerCount(signal)).toBe(listeners);
    });
  }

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
      root: readOnlyRoot(),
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
      const root = readOnlyRoot();
      const before = read(root, "package.json");
      const result = await releaseWith(["patch"], { root, replies });
      expect(result.status).toBe(1);
      expect(result.err).toBe(`Release aborted: ${message}`);
      expect(result.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([]);
      expect(read(root, "package.json")).toBe(before);
    });
  }

  test("a failing preflight check propagates instead of releasing", async () => {
    const root = readOnlyRoot();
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
      root: readOnlyRoot(),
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

  // What the release did after a command, for tests of its recovery.
  const after = (result, key) => result.stub.keys().slice(result.stub.keys().indexOf(key) + 1);
  const PUSH = `git push --no-follow-tags --force-with-lease=${REF}: origin rel456:${REF}`;

  test("a rollback changes nothing once something else has moved HEAD", async () => {
    const result = await releaseWith(["patch"], {
      replies: { "bun run build:fallback": throws(failedBuild()), "git symbolic-ref -q HEAD": "refs/heads/other\n" }
    });
    expect(result.status).toBe(1);
    expect(result.err).toBe(
      "Release aborted: the release failed before anything was pushed: Command failed: bun run build:fallback\n" +
        "Nothing was rolled back: HEAD is no longer main at abc123, so something else changed the repository while the release ran. " +
        `Check \`git status\` and \`git log\`, then, with main checked out, undo the release by hand with \`git checkout abc123 -- ${WRITTEN}\`.`
    );
    expect(after(result, "bun run build:fallback")).toEqual(["git symbolic-ref -q HEAD", "git rev-parse HEAD"]);
    expect(JSON.parse(read(result.root, "package.json")).version).toBe("0.5.1");
  });

  test("rollback leaves the release branch alone if another commit moved it", async () => {
    let head = "abc123";
    const result = await releaseWith(["patch"], {
      replies: {
        "git commit -m chore: release 0.5.1": () => { head = "rel456"; return ""; },
        "git rev-parse HEAD": () => head,
        [PUSH_TARGETS]: () => { head = "other789"; throw commandError("check failed"); }
      }
    });
    expect(result.err).toContain(`HEAD is no longer ${BRANCH} at rel456`);
    expect(after(result, PUSH_TARGETS)).toEqual(["git symbolic-ref -q HEAD", "git rev-parse HEAD"]);
  });

  test("a failed rollback lists only the outstanding branch deletion", async () => {
    const result = await releaseWith(["patch"], {
      replies: { [PUSH_TARGETS]: throws(commandError("check failed")), [`git update-ref -d ${REF} rel456`]: throws(commandError("ref locked")) }
    });
    expect(result.err).toContain("The rollback failed too");
    expect(result.err).toContain(`Finish it by hand with \`git update-ref -d ${REF} rel456\`,`);
    expect(after(result, PUSH_TARGETS).slice(-2)).toEqual(["git switch main", `git update-ref -d ${REF} rel456`]);
  });

  test("a post-checkout failure restores the original branch and files", async () => {
    let branch = "main";
    const switched = `git switch -c ${BRANCH} abc123`;
    const result = await releaseWith(["patch"], {
      replies: {
        [switched]: () => { branch = BRANCH; throw commandError("post-checkout failed"); },
        "git rev-parse --abbrev-ref HEAD": () => branch
      }
    });
    expect(result.err).toContain("Rolled back");
    expect(after(result, switched).slice(-3)).toEqual([`git checkout abc123 -- ${WRITTEN}`, "git switch main", `git update-ref -d ${REF} abc123`]);
  });

  for (const [change, before, now] of [["edit", { "git status --porcelain": "" }, " M README.md"], ["commit", { "git rev-parse HEAD": "abc123" }, "other789"]]) {
    test(`a concurrent ${change} during preflight prevents preparation`, async () => {
      const [[key, reply]] = Object.entries(before);
      let changed = false;
      const result = await releaseWith(["patch"], {
        root: readOnlyRoot(),
        replies: { "bun run test:coverage": () => { changed = true; return ""; }, [key]: () => (changed ? now : reply) }
      });
      expect(result.err).toContain("checkout changed during preflight");
      expect(result.stub.keys().some((command) => /^git (switch|push)/.test(command))).toBe(false);
      expect(JSON.parse(read(result.root, "package.json")).version).toBe("0.5.0");
    });
  }

  test("a rejected branch push preserves the commit for recovery without touching main", async () => {
    const result = await releaseWith(["patch"], { replies: { [PUSH]: throws(commandError("rejected")), [`git ls-remote origin ${REF}`]: "" } });
    expect(result.status).toBe(1);
    expect(result.err).toContain("Could not confirm the push");
    expect(result.err).toContain(`Kept ${BRANCH} at rel456`);
    expect(result.sleeps).toEqual([5000, 5000]);
    // It only looks at origin again: no rollback, no second push, no PR.
    expect(after(result, PUSH)).toEqual(Array(3).fill(`git ls-remote origin ${REF}`));
  });

  test("a lost branch push reply still opens the PR after confirmation", async () => {
    const result = await releaseWith(["patch"], { replies: { [PUSH]: throws(commandError("lost reply")) } });
    expect(result.status).toBe(0);
    expect(result.stub.keys().at(-1)).toContain("Rebase and merge");
  });

  test("a failed PR request leaves the pushed branch intact and explains recovery", async () => {
    const stub = stubRun();
    const result = await releaseWith(["patch"], {
      deps: { run: (command, args, options) => {
        const output = stub.run(command, args, options);
        if (command === "gh" && args[0] === "pr" && args[1] === "create") throw commandError("HTTP 502");
        return output;
      } }
    });
    expect(result.status).toBe(1);
    expect(result.err).toContain(`gh pr create --base main --head ${BRANCH}`);
    expect(after({ stub }, PUSH)).toEqual([`git ls-remote origin ${REF}`, expect.stringMatching(/^gh pr create /)]);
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

// Refs are files in these repositories, so tests write and read one without a
// process. The release itself always goes through git.
const refFile = (gitDir, ref) => path.join(gitDir, ...ref.split("/"));
const readRef = (gitDir, ref) => fs.readFileSync(refFile(gitDir, ref), "utf8").trim();
function setRef(gitDir, ref, oid) {
  fs.mkdirSync(path.dirname(refFile(gitDir, ref)), { recursive: true });
  fs.writeFileSync(refFile(gitDir, ref), `${oid}\n`);
}
// The names below refs/, such as heads/main.
const refNames = (gitDir) => Object.keys(treeSnapshot(path.join(gitDir, "refs"))).filter((name) => !name.endsWith("/")).sort();

// The release fixture, plus a file the release never writes, committed on
// main in a real repository with a bare origin that already has the commit.
// A relative remote keeps each copy and its bare repository independent.
const copyGitFixture = reusableFixture("story-release-git-", (dir) => {
  const root = releaseFixture({}, path.join(dir, "work"));
  fs.writeFileSync(path.join(root, "docs", "notes.md"), "Notes.\n");
  const files = Object.fromEntries(fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .map((file) => [file, read(root, file)]));
  gitIn(root, "init", "-q", "--template=");
  const gitDir = path.join(root, ".git");
  const config = `${read(gitDir, "config")}[maintenance]\n\tauto = false\n[receive]\n\tautogc = false\n`;
  fs.writeFileSync(path.join(gitDir, "config"), `${config}[remote "origin"]\n\turl = ../origin.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-q", "-m", "initial");
  // One pack to copy instead of a loose object for every file.
  gitIn(root, "repack", "-adq");
  const origin = path.join(dir, "origin.git");
  fs.cpSync(gitDir, origin, { recursive: true });
  fs.rmSync(path.join(origin, "index"));
  fs.writeFileSync(path.join(origin, "config"), config.replace("bare = false", "bare = true"));
  const head = readRef(gitDir, "refs/heads/main");
  setRef(gitDir, "refs/remotes/origin/main", head);
  return { head, files };
});

function gitFixture() {
  const { copy, value } = copyGitFixture();
  return gitRepo(copy, value);
}

function gitRepo(dir, { head, files }) {
  const root = path.join(dir, "work");
  return {
    root,
    gitDir: path.join(root, ".git"),
    origin: path.join(dir, "origin.git"),
    head,
    git: (...args) => gitIn(root, ...args),
    // What every tracked file held before the release.
    files
  };
}

// What the preflight's git commands print in an untouched fixture. The tests
// above refuse each wrong answer, and prepareMerge() gets every answer from git.
const preflightGit = (head) => [
  ["rev-parse --abbrev-ref HEAD", "main"],
  ["status --porcelain", ""],
  ["fetch origin main --no-tags", ""],
  ["rev-parse origin/main", head],
  ["rev-parse HEAD", head],
  [`show ${head}:package.json`, '{ "version": "0.5.0" }'],
  ["tag --list v0.5.1", ""],
  ["ls-remote origin refs/tags/v0.5.1", ""],
  [`ls-remote origin ${REF}`, ""],
  [`branch --list ${BRANCH}`, ""]
];

// Runs the release in a git fixture. The preflight's commands take their
// answers from preflightGit(), once each, to save the processes. Every
// later command runs git.
async function gitRelease(repo, { replies, git = repo.git } = {}) {
  const answers = new Map(preflightGit(repo.head));
  const once = (...args) => {
    const command = args.join(" ");
    const answer = answers.get(command);
    answers.delete(command);
    return answer ?? git(...args);
  };
  return releaseWith(["patch"], { root: repo.root, git: once, replies });
}

// `edited` holds the text of any file somebody else changed meanwhile.
function expectUntouched(repo, edited = {}) {
  // Main is checked out. No release branch, and no tag.
  expect(repo.git("for-each-ref", "--format=%(HEAD)%(refname) %(objectname)")).toBe(`*refs/heads/main ${repo.head}\n refs/remotes/origin/main ${repo.head}\n`);
  expect(repo.git("status", "--porcelain")).toBe(Object.keys(edited).map((file) => ` M ${file}\n`).join(""));
  for (const [file, text] of Object.entries({ ...repo.files, ...edited })) {
    expect(read(repo.root, file)).toBe(text);
  }
  expect(refNames(repo.origin)).toEqual(["heads/main"]);
}

const rolledBack = (repo) =>
  `Rolled back: main is at ${repo.head} again and the files the release wrote are restored. Fix the problem, then run the release again.`;

describe("release run against a throwaway git origin", () => {
  test("a dry run leaves origin's refs as they were, even when origin has moved (#683)", async () => {
    const repo = gitFixture();
    // Someone else pushed to main.
    setRef(repo.origin, "refs/heads/main", gitIn(repo.origin, "commit-tree", `${repo.head}^{tree}`, "-p", repo.head, "-m", "concurrent").trim());
    const refs = treeSnapshot(path.join(repo.gitDir, "refs"));
    const result = await releaseWith(["patch", "--dry-run"], { root: repo.root, git: repo.git });
    expect(result.status).toBe(1);
    expect(result.err).toBe("Release aborted: local main does not match origin/main. Update local main first.");
    expect(treeSnapshot(path.join(repo.gitDir, "refs"))).toEqual(refs);
    expect(fs.existsSync(path.join(repo.gitDir, "FETCH_HEAD"))).toBe(false);
    expect(result.stub.keys().some((key) => key.startsWith("bun run"))).toBe(false);
  });

  test("a failed commit unstages and restores only the files the release wrote", async () => {
    const repo = gitFixture();
    const result = await gitRelease(repo, {
      replies: {
        "bun run build:fallback": () => {
          fs.writeFileSync(path.join(repo.root, FALLBACK), "half built\n");
          // The maintainer edits a file the release never writes.
          fs.writeFileSync(path.join(repo.root, "docs", "notes.md"), "Notes, edited during the checks.\n");
          return "";
        }
      },
      git: (...args) => {
        if (args[0] === "commit") throw commandError("fatal: commit failed in test");
        return repo.git(...args);
      }
    });
    expect(result.status).toBe(1);
    expect(result.err).toBe(`Release aborted: the release failed before anything was pushed: fatal: commit failed in test\n${rolledBack(repo)}`);
    expectUntouched(repo, { "docs/notes.md": "Notes, edited during the checks.\n" });
  });

  // The next two need git only for origin's answers, so the rest is stubbed.
  test("a concurrent branch at the parent cannot be fast-forwarded by preparation", async () => {
    const { repo, candidate } = await mergedFixture();
    let committed = false;
    let pushed = false;
    const stub = stubRun({
      "git commit -m chore: release 0.5.1": () => { committed = true; return ""; },
      "git rev-parse HEAD": () => (committed ? candidate : "abc123"),
      [`git ls-remote origin ${REF}`]: () => (pushed ? repo.git("ls-remote", "origin", REF) : "")
    });
    const result = await releaseWith(["patch"], { deps: { run: (command, args, options) => {
      if (command !== "git" || args[0] !== "push") return stub.run(command, args, options);
      pushed = true;
      setRef(repo.origin, REF, repo.head);
      return repo.git(...args);
    } } });
    expect(result.err).toContain(`Origin has ${repo.head}`);
    expect(pushed).toBe(true);
    expect(readRef(repo.origin, REF)).toBe(repo.head);
    expect(stub.keys().some((key) => key.startsWith("gh pr create"))).toBe(false);
  });

  test("a shadow ref stops the branch push and rolls back", async () => {
    const { repo } = await mergedFixture();
    setRef(repo.origin, `refs/tags/${REF}`, repo.head);
    // Real git lists the shadow ref in preflight too, which must not take it
    // for the release branch.
    const result = await releaseWith(["patch"], {
      replies: {
        [`git ls-remote origin ${REF}`]: () => repo.git("ls-remote", "origin", REF),
        [PUSH_TARGETS]: () => repo.git("ls-remote", "origin", REF, `${REF}/HEAD`)
      }
    });
    expect(result.err).toContain("in the way");
    expect(result.err).toContain("Rolled back");
    expect(result.stub.keys().slice(-2)).toEqual(["git switch main", `git update-ref -d ${REF} rel456`]);
  });
});

// Simulate GitHub rebasing the PR, then accepting other work on main. That
// work also merges the release branch itself, so the branch's commit is
// reachable from main but outside its first-parent line.
async function prepareMerge() {
  const repo = gitFixture();
  const prepared = await releaseWith(["patch"], { root: repo.root, git: repo.git });
  expect(prepared.err).toBe("");
  expect(refNames(repo.origin)).toEqual(["heads/main", `heads/${BRANCH}`]);
  expect(readRef(repo.origin, "refs/heads/main")).toBe(repo.head);
  const candidate = readRef(repo.origin, REF);
  const commit = (message, tree, ...parents) =>
    repo.git("commit-tree", `${tree}^{tree}`, "-m", message, ...parents.flatMap((parent) => ["-p", parent])).trim();
  const concurrent = commit("concurrent", repo.head, repo.head);
  const sha = commit("chore: release 0.5.1", candidate, concurrent);
  const head = commit("later", candidate, sha, candidate);
  // The release branch's files are main's files now, so main needs no checkout.
  fs.writeFileSync(path.join(repo.gitDir, "HEAD"), "ref: refs/heads/main\n");
  // Object files are read-only, so replace the folder and not the files.
  fs.rmSync(path.join(repo.origin, "objects"), { recursive: true });
  fs.cpSync(path.join(repo.gitDir, "objects"), path.join(repo.origin, "objects"), { recursive: true });
  for (const [gitDir, ref] of [[repo.gitDir, "refs/heads/main"], [repo.gitDir, "refs/remotes/origin/main"], [repo.origin, "refs/heads/main"]]) {
    setRef(gitDir, ref, head);
  }
  const dir = keptDir("story-release-merged-");
  fs.cpSync(path.dirname(repo.root), dir, { recursive: true });
  return { repo: gitRepo(dir, repo), sha, candidate, head };
}

// Main never moves in the merged state, so git makes each read of it once. A
// command that names the tag always runs.
const MERGED_READS = new Set(["cat-file", "diff", "ls-remote", "rev-list", "rev-parse", "show", "status"]);
const mergedReads = new Map();
function readOnce(git) {
  return (...args) => {
    const key = args.join(" ");
    if (!MERGED_READS.has(args[0]) || key.includes("v0.5.1")) return git(...args);
    if (!mergedReads.has(key)) mergedReads.set(key, git(...args));
    return mergedReads.get(key);
  };
}

// Origin's answers about the tag while it has none.
const TAG_FREE = { [`git ls-remote origin ${TAG} ${TAG}/HEAD`]: "" };
const NO_ORIGIN_TAG = { ...TAG_FREE, [`git ls-remote origin ${TAG} ${TAG}^{}`]: "" };
const hasTag = (gitDir) => fs.existsSync(refFile(gitDir, TAG));

// The merged state, for one test at a time. A test changes only the tag, or
// adds a release branch on origin, so clearing those makes it new again.
let merge;
async function mergedFixture() {
  merge ??= await prepareMerge();
  const { repo, sha, candidate, head } = merge;
  for (const dir of [refFile(repo.gitDir, "refs/tags"), refFile(repo.origin, "refs/tags"), refFile(repo.origin, "refs/heads/release")]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const finish = (overrides = {}, dry = false, git = readOnce(repo.git)) =>
    releaseWith(["--finish", "0.5.1", ...(dry ? ["--dry-run"] : [])], {
      root: repo.root, git,
      replies: {
        // The release in prepareMerge() ran this same fetch for real.
        "git fetch origin main --no-tags": "",
        [MERGED]: merged(sha),
        [ci(sha)]: JSON.stringify([{ headSha: sha, status: "completed", conclusion: "success" }]),
        ...overrides
      }
    });
  return { repo, sha, candidate, head, finish };
}

describe("finish a checked release", () => {
  test("a dry run changes no refs and a real finish tags only the rebased commit, even if the local tag changes after the check", async () => {
    const { repo, sha, head, finish } = await mergedFixture();
    const preview = await finish(NO_ORIGIN_TAG, true);
    expect(preview.err).toBe("");
    expect(preview.out).toContain(sha);
    expect(preview.stub.keys().some((key) => PUBLISHING.test(key) || key.startsWith("git fetch"))).toBe(false);
    expect(hasTag(repo.gitDir)).toBe(false);
    const git = readOnce(repo.git);
    const result = await finish({}, false, (...args) => {
      const output = git(...args);
      if (args[0] === "cat-file") setRef(repo.gitDir, TAG, head);
      return output;
    });
    expect(result.err).toBe("");
    expect(result.status).toBe(0);
    expect(readRef(repo.gitDir, TAG)).toBe(head);
    expect(result.stub.keys().at(-1)).toBe(GH_RELEASE);
    // The commit a tag points at follows its own type.
    expect(gitIn(repo.origin, "for-each-ref", "--format=%(refname) %(objecttype) %(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)").trim().split("\n"))
      .toEqual([`refs/heads/main commit ${head}`, `${TAG} tag ${sha}`]);
  });

  test("refuses an unmerged PR, wrong commit, missing CI, a reverted main and conflicting tags", async () => {
    const { repo, sha, candidate, head, finish } = await mergedFixture();
    const pr = JSON.parse(merged(sha))[0];
    const fork = { ...pr, isCrossRepository: true };
    expect((await finish({ ...NO_ORIGIN_TAG, [MERGED]: JSON.stringify([fork, pr]) }, true)).status).toBe(0);
    for (const [replies, message] of [
      ...[[], [fork], [pr, pr], [{ ...pr, isCrossRepository: undefined }]].map((prs) =>
        [{ [MERGED]: JSON.stringify(prs) }, "Expected one merged"]),
      [{ [MERGED]: "invalid" }, "Invalid JSON response from gh pr list"],
      [{ [ci(sha)]: "{}" }, "Invalid JSON response from gh run list"],
      [{ [MERGED]: merged("abc") }, "Expected one merged"],
      [{ [MERGED]: JSON.stringify([{ ...pr, commits: [{}, {}] }]) }, "single release commit"],
      // Reachable from main, but through the merged branch only.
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
    // Main reverts on origin after the fetch, so the new tag stays local.
    const reverted = await finish({ ...NO_ORIGIN_TAG, "git ls-remote origin refs/heads/main": `${"c".repeat(40)}\trefs/heads/main` });
    expect(reverted.status).toBe(1);
    expect(reverted.err).toContain("Origin main changed during finish");
    expect(reverted.stub.keys().some((key) => /^(git push|gh release create)/.test(key))).toBe(false);
    repo.git("tag", "-f", "-a", "v0.5.1", "-m", "wrong", head);
    expect((await finish(NO_ORIGIN_TAG)).err).toContain("not an annotated tag for");
    expect(refNames(repo.origin)).toEqual(["heads/main"]);
  });

  test("a dry run inspects remote tags without fetching or overwriting them", async () => {
    const { repo, sha, head, finish } = await mergedFixture();
    const tag = "v0.5.1";
    setRef(repo.origin, TAG, sha);
    expect((await finish(TAG_FREE, true)).err).toContain("no matching annotated");
    gitIn(repo.origin, "tag", "-f", "-a", tag, "-m", "wrong", head);
    expect((await finish(TAG_FREE, true)).err).toContain("no matching annotated");
    gitIn(repo.origin, "tag", "-f", "-a", tag, "-m", "correct", sha);
    expect((await finish(TAG_FREE, true)).out).toContain("would reuse");
    expect(hasTag(repo.gitDir)).toBe(false);
    repo.git("tag", "-a", tag, "-m", "different", sha);
    expect((await finish(TAG_FREE)).err).toContain("Origin has a different");
  });

  test("retries a rejected push, detects a lost reply and resumes after GitHub release failure", async () => {
    const { repo, finish } = await mergedFixture();
    const git = readOnce(repo.git);
    const rejected = await finish({ ...NO_ORIGIN_TAG, [`git ls-remote origin ${TAG}`]: "" }, false, (...args) => {
      if (args[0] === "push") throw commandError("rejected");
      return git(...args);
    });
    expect(rejected.status).toBe(1);
    expect(rejected.sleeps).toEqual([5000, 5000]);
    expect(hasTag(repo.gitDir)).toBe(true);
    expect(rejected.err).toContain("retry bun run release --finish 0.5.1");
    const interrupted = await finish({ ...NO_ORIGIN_TAG, [GH_RELEASE]: throws(commandError("HTTP 502")) }, false, (...args) => {
      const output = git(...args);
      if (args[0] === "push") throw commandError("lost reply");
      return output;
    });
    expect(interrupted.err).toContain("gh release create v0.5.1");
    const resumed = await finish();
    expect(resumed.err).toBe("");
    expect(resumed.stub.keys().filter((key) => PUBLISHING.test(key))).toEqual([GH_RELEASE]);
  });
});

// Two releases in one child process, so real signals reach them. The first
// stops in the build and the second in the origin check, each until the parent
// answers. It reports READY first. Only the child gets the signal, as a kill
// would.
const RELEASE_CHILD = `import { execFileSync } from "node:child_process";
import { runRelease } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dir, "..", "scripts", "release.js")).href)};

const [root, preflight] = process.argv.slice(2);
const pause = () => {
  // Keep the release blocked in a synchronous command until the parent
  // delivers the signal and sends a line.
  execFileSync("sh", ["-c", "echo READY; read -r line"], {
    stdio: ["inherit", "inherit", "inherit"], timeout: 15000
  });
};
const refused = (stderr) => Object.assign(new Error(\`Command failed\\n\${stderr}\`), { stderr });

for (const pausedAt of ["build", "origin"]) {
  const answers = new Map(JSON.parse(preflight));
  const status = await runRelease(["patch"], {
    root,
    log: () => {},
    today: () => "2026-10-06",
    run: (command, args) => {
      if (command === "git") {
        if (args[0] === "remote") return "https://github.com/danjdewhurst/story-skills";
        if (args[2] === "refs/tags/v0.5.0") return "abc123\\trefs/tags/v0.5.0";
        if (pausedAt === "origin" && args[0] === "ls-remote" && args.includes("refs/heads/release/v0.5.1/HEAD")) pause();
        const command = args.join(" ");
        const answer = answers.get(command);
        answers.delete(command);
        return answer ?? execFileSync("git", args, { cwd: root, encoding: "utf8", env: process.env /* gitEnv() from releaseSignalled */ });
      }
      if (command === "bun" && pausedAt === "build" && args.join(" ") === "run build:fallback") pause();
      if (command === "gh" && args[0] === "pr") return "[]";
      if (command === "gh" && args[0] === "release" && args[2] !== "v0.5.0") throw refused("release not found");
      if (command === "npm") throw refused("npm error code E404");
      return "";
    }
  });
  console.error(\`STATUS \${status}\`);
}
`;

// Sends the child one signal at each pause, and returns what each of its
// releases wrote to stderr.
async function releaseSignalled(repo, signals) {
  const script = path.join(makeTempDir("story-release-child-"), "release-child.mjs");
  fs.writeFileSync(script, RELEASE_CHILD);
  const child = spawn(process.execPath, [script, repo.root, JSON.stringify(preflightGit(repo.head))], { stdio: ["pipe", "pipe", "pipe"], env: gitEnv() });
  let stdout = "";
  let stderr = "";
  let sent = 0;
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    if (sent < stdout.split("READY").length - 1) {
      child.kill(signals[sent]);
      child.stdin.write("\n");
      sent += 1;
    }
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (exitCode, exitSignal) => resolve(exitCode ?? exitSignal));
  });
  return { code, sent, releases: stderr.split(/(?<=STATUS \d+\n)/) };
}

describe("release run killed by a real signal", () => {
  // Windows has no signals to deliver. Each rollback leaves the repository
  // clean enough for the next release, which checks its status.
  test.skipIf(process.platform === "win32")("a SIGINT during the build, then a SIGTERM during the origin check, rolls back and pushes nothing (#684)", async () => {
    const repo = gitFixture();
    const signals = ["SIGINT", "SIGTERM"];
    const result = await releaseSignalled(repo, signals);
    expect(result.sent).toBe(2);
    expect(result.code).toBe(0);
    expect(result.releases).toHaveLength(2);
    for (const [index, stderr] of result.releases.entries()) {
      expect(stderr).toContain(`interrupted by ${signals[index]}`);
      expect(stderr).toContain("Rolled back:");
      expect(stderr).toEndWith("STATUS 1\n");
    }
    expectUntouched(repo);
  }, 30000);
});
