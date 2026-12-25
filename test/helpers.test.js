import { describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { compiledStory, canUseSharedMemory, startTimer, SLEEPER_SCRIPT, git, gitEnv, makeTempDir, processRunning, reusableFixture, expectComparableTime, expectLinearGrowth, expectLinearGrowthFresh, expectLinearTime, REPEATS_LINUX_CI } from "./helpers.js";

const repoRoot = path.resolve(import.meta.dir, "..");

// Sets process.env keys while fn runs, then puts back what was there.
function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

// Every call that can start a process, from its name to its closing
// parenthesis: the child_process functions, Bun.spawn, and run() wrappers.
const PROCESS_CALL = /(?:\bBun\.)?\b(?:spawnSync|spawn|execFileSync|execFile|execSync|exec|run)\(/g;
// A call whose first argument, or the first item of an argument list, is git.
const GIT_FIRST = /^[\w.]+\(\s*\[?\s*(["'`])git(?:\1|\s)/;

function closingQuote(text, start) {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
    } else if (text[index] === text[start]) {
      return index;
    }
  }
  return text.length;
}

function gitCalls(text) {
  const calls = [];
  for (const match of text.matchAll(PROCESS_CALL)) {
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < text.length; end += 1) {
      if (`"'\``.includes(text[end])) {
        end = closingQuote(text, end);
      } else if (text[end] === "(") {
        depth += 1;
      } else if (text[end] === ")" && --depth === 0) {
        break;
      }
    }
    const call = text.slice(match.index, end + 1);
    if (GIT_FIRST.test(call)) {
      calls.push(call);
    }
  }
  return calls;
}

describe("git for tests (#561)", () => {
  test("git reads none of the developer's git config, ignores, attributes, or GIT_* variables", () => {
    // Where git would find them: ~/.gitconfig and ~/.config/git/.
    const home = makeTempDir("home-");
    const hooks = path.join(home, "hooks");
    const failing = path.join(hooks, "pre-commit");
    fs.mkdirSync(hooks);
    fs.writeFileSync(failing, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const slashes = (file) => file.split(path.sep).join("/");
    const config = `[user]\n\tname = Developer\n[init]\n\tdefaultBranch = trunk\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${slashes(failing)}\n[core]\n\thooksPath = ${slashes(hooks)}\n`;
    const xdg = path.join(home, ".config");
    fs.mkdirSync(path.join(xdg, "git"), { recursive: true });
    fs.writeFileSync(path.join(home, ".gitconfig"), config);
    fs.writeFileSync(path.join(xdg, "git", "config"), config);
    fs.writeFileSync(path.join(xdg, "git", "ignore"), "*.sh\n");
    fs.writeFileSync(path.join(xdg, "git", "attributes"), "* -diff\n");

    const repo = makeTempDir("repo-");
    withEnv({ HOME: home, XDG_CONFIG_HOME: xdg, GIT_DIR: path.join(home, "elsewhere.git") }, () => {
      git(repo, "init", "-q");
      fs.writeFileSync(path.join(repo, "notes.sh"), "echo hi\n");
      git(repo, "add", "-A");
      // The developer's config is real: git that reads it runs the hook.
      expect(() => execFileSync("git", ["commit", "-qm", "one"], { cwd: repo, stdio: "pipe", env: gitEnv({ GIT_CONFIG_GLOBAL: undefined }) })).toThrow();
      git(repo, "commit", "-qm", "one");
      expect(git(repo, "log", "-1", "--format=%an <%ae> %G?")).toBe("Test <test@example.com> N\n");
      expect(git(repo, "symbolic-ref", "--short", "HEAD")).toBe("main\n");
      expect(git(repo, "ls-files")).toBe("notes.sh\n");
      expect(git(repo, "check-attr", "diff", "--", "notes.sh")).toBe("notes.sh: diff: unspecified\n");
    });
    expect(fs.existsSync(path.join(home, "elsewhere.git"))).toBe(false);
  });

  test("the preload drops GIT_* variables, so the git src/ runs finds the test's repository", () => {
    // As when bun test runs from a git hook in a linked worktree.
    const elsewhere = makeTempDir("elsewhere-");
    const result = spawnSync(process.execPath, ["test", "--timeout", "60000", "./test/compare.test.js", "-t", "a project at the top of its repository is compared"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, GIT_DIR: path.join(elsewhere, ".git"), GIT_WORK_TREE: elsewhere }
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain(" 1 pass");
  });

  test("the scan finds git calls in every form, across lines", () => {
    const sample = [
      'Bun.spawn(["git", "status"], {',
      "  env: gitEnv(),",
      "});",
      "execSync(`git log ${ref(1)}`);",
      "deps.run('git', [\"fetch\"]);",
      'spawnSync(process.execPath, ["git"]);',
      'execFileSync("gitk");'
    ].join("\n");
    expect(gitCalls(sample)).toEqual(['Bun.spawn(["git", "status"], {\n  env: gitEnv(),\n})', "execSync(`git log ${ref(1)}`)", "run('git', [\"fetch\"])"]);
  });

  test("every git a test starts gets gitEnv", () => {
    // This file is left out: its samples above are strings, not calls.
    const files = fs.readdirSync(import.meta.dir).filter((name) => name.endsWith(".js") && name !== path.basename(import.meta.path));
    const found = [];
    for (const name of files) {
      for (const call of gitCalls(fs.readFileSync(path.join(import.meta.dir, name), "utf8"))) {
        found.push(name);
        expect(call, name).toContain("gitEnv(");
      }
    }
    // Calls known to start git, so a scan that matches nothing fails.
    expect(found).toEqual(expect.arrayContaining(["helpers.js", "issue-worktree.test.js"]));
  });
});

describe("otherLivePid", () => {
  // Whether `pid` is still the sleeper, which only /proc can tell; elsewhere
  // a pid is never taken for it, so another process that has the pid now is
  // never ended.
  function isSleeper(pid) {
    try {
      return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(SLEEPER_SCRIPT);
    } catch {
      return false;
    }
  }

  test("its sleeper runs while the process that started it does, and exits once it is gone, though no exit handler runs", () => {
    const out = path.join(makeTempDir(), "sleeper.json");
    const parent = spawnSync(process.execPath, [path.join(import.meta.dir, "fixtures", "sleeper-parent.js"), out], { encoding: "utf8" });
    expect(fs.existsSync(out), parent.stderr).toBe(true);
    const { pid, running } = JSON.parse(fs.readFileSync(out, "utf8"));
    let gone = !running;
    try {
      expect(running).toBe(true);
      // processRunning counts a zombie as gone, as the orphaned sleeper
      // stays where bun test is pid 1 and reaps nothing.
      for (let tries = 0; tries < 100 && !gone; tries += 1) {
        Bun.sleepSync(100);
        gone = !processRunning(pid);
      }
      expect(gone).toBe(true);
    } finally {
      if (!gone && isSleeper(pid)) {
        process.kill(pid);
      }
    }
  });
});

describe("reusable fixtures", () => {
  let builds = 0;
  const fixture = reusableFixture("story-template-", (dir) => {
    fs.writeFileSync(path.join(dir, "example"), "original");
    return ++builds;
  });

  test("each copy can change without affecting the next one", () => {
    const first = fixture();
    fs.writeFileSync(path.join(first.copy, "example"), "edited");
    const second = fixture();
    expect(first.copy).not.toBe(second.copy);
    expect(fs.readFileSync(path.join(second.copy, "example"), "utf8")).toBe("original");
    expect(second.value).toBe(1);
    expect(builds).toBe(1);
  });
});

// The rest of a macOS or Windows CI run leaves growth to the Linux job.
test.skipIf(REPEATS_LINUX_CI)("growth compares work but the absolute limit still checks elapsed time", () => {
  const measure = (size) => ({ work: size, wall: size * 100 });
  expect(() => expectLinearGrowthFresh(() => 1, 100)).toThrow("startTimer");
  expect(() => expectLinearGrowthFresh((size) => ({ work: size, wall: size ** 2 }), 100)).toThrow();
  expectLinearGrowthFresh(measure, 100, { limit: 11000 });
  expect(() => expectLinearGrowthFresh(measure, 100, { limit: 9000 })).toThrow();
  expect(() => expectLinearGrowthFresh((size) => ({ work: size ** 2, wall: size ** 2 }), 100)).toThrow();
});

test.skipIf(REPEATS_LINUX_CI)("growth pairs each elapsed time with its own control", () => {
  const calls = [];
  expectLinearGrowthFresh((size) => {
    calls.push(size);
    // The settling round and the first full round have an unusually fast control.
    const wall = calls.length <= 6 && size === 25 ? 1 : size * 10;
    return { work: size, wall };
  }, 100, { limit: 2000 });
  expect(calls).toEqual([100, 25, 0, ...Array.from({ length: 3 }, () => [0, 25, 100]).flat()]);
});

test.skipIf(REPEATS_LINUX_CI)("two control samples settle growth well inside the bounds, and no more", () => {
  const calls = [];
  expectLinearGrowthFresh((size) => {
    calls.push(size);
    return { work: size, wall: size };
  }, 1000);
  expect(calls).toEqual([1000, 250, 0, 250, 0]);
});

test.skipIf(REPEATS_LINUX_CI)("a stall in one control sample does not hide quadratic growth", () => {
  for (const slow of [0, 25]) {
    let stalled = false;
    expect(() => expectLinearGrowthFresh((size) => {
      const time = size === slow && !stalled ? 9_990 : size ** 2;
      stalled ||= size === slow;
      return { work: time, wall: time };
    }, 100), `size ${slow}`).toThrow();
  }
});

test("growth returns what the largest run gave", () => {
  expect(expectLinearGrowth((n) => n, (n) => n, 100)).toBe(100);
  // Slow enough to need the smaller runs too.
  expect(expectLinearGrowth((n) => { Bun.sleepSync(20 + n / 2); return n; }, (n) => n, 100)).toBe(100);
});

test.skipIf(REPEATS_LINUX_CI)("the timing checks still fail quadratic work", () => {
  // Spends CPU time that grows with the square of the length.
  const quadratic = (text) => {
    const elapsed = startTimer();
    while (elapsed().work < 100 * (text.length / 16000) ** 2);
  };
  expect(() => expectLinearTime(quadratic, (n) => "a".repeat(n), { length: 16000 })).toThrow();
  expect(() => expectComparableTime((text) => text.startsWith("a") && quadratic(text), "a".repeat(16000), "b".repeat(16000))).toThrow();
});

test("the temp probe respects the environment, capacity and executable mounts", () => {
  const root = makeTempDir();
  const options = {
    root, platform: "linux", env: {},
    stat: () => ({ bavail: 512, bsize: 1024 ** 2 }),
    spawn: (script) => ({ status: fs.existsSync(script) ? 0 : 1 })
  };
  expect(canUseSharedMemory(options)).toBe(true);
  for (const key of ["TMPDIR", "TMP", "TEMP"]) {
    expect(canUseSharedMemory({ ...options, env: { [key]: root } })).toBe(false);
  }
  expect(canUseSharedMemory({ ...options, platform: "darwin" })).toBe(false);
  expect(canUseSharedMemory({ ...options, stat: () => ({ bavail: 1, bsize: 1024 }) })).toBe(false);
  expect(canUseSharedMemory({ ...options, spawn: () => ({ status: null }) })).toBe(false);
  expect(canUseSharedMemory({ ...options, root: path.join(root, "absent") })).toBe(false);
  expect(fs.readdirSync(root)).toEqual([]);
});

test("the timer keeps time blocked on a wait in the elapsed sample", () => {
  const stop = startTimer();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  const { wall, work } = stop();
  expect(wall).toBeGreaterThan(40);
  expect(work).toBeGreaterThanOrEqual(0);
  if (process.platform === "win32") {
    expect(work).toBe(wall);
  } else {
    expect(work).toBeLessThan(wall - 25);
  }
});

describe("fixture setup failures", () => {
  let attempts = 0;
  let failed;
  const build = reusableFixture("story-retry-", (dir) => {
    if (++attempts === 1) {
      failed = dir;
      throw new Error("failed setup");
    }
    return attempts;
  });
  test("a failed build leaves no template and the next call retries", () => {
    expect(build).toThrow("failed setup");
    expect(fs.existsSync(failed)).toBe(false);
    expect(build().value).toBe(2);
  });
});

describe("compiled CLI setup", () => {
  const directories = [];
  const executable = compiledStory((command, args) => {
    const dir = args.at(-1);
    directories.push(dir);
    fs.writeFileSync(path.join(dir, "story.js"), "test");
    if (directories.length === 1) throw new Error("incomplete build");
  });
  test("removes a partial build and caches only a successful retry", () => {
    expect(executable).toThrow("incomplete build");
    expect(fs.existsSync(directories[0])).toBe(false);
    const entry = executable();
    expect(fs.existsSync(entry)).toBe(true);
    expect(executable()).toBe(entry);
    expect(directories).toHaveLength(2);
  });
});
