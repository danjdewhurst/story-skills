import { afterAll, expect, spyOn } from "bun:test";
import { Buffer } from "node:buffer";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { runCli } from "../src/cli.js";
import { TEMPORARY_FILE_PATTERN } from "../src/files.js";
import { createStoryProject } from "../src/story.js";

const tempDirs = [];

// The system's own flush, which test/setup.js replaces for the whole run.
export const realFsync = globalThis[Symbol.for("story-skills.realFsync")] ??= fs.fsyncSync;

// Whether chmod cannot take access away: root reads and writes anything,
// and Windows has no POSIX modes (chmod only sets a file's read-only flag,
// and is ignored on folders). Tests that make a file or folder unreadable or
// unwritable skip when it is true.
export const CHMOD_IGNORED = process.getuid?.() === 0 || process.platform === "win32";

// Whether a read-only file can still be written. Root writes one anyway, but
// Windows enforces the read-only flag, so a test of a read-only file runs there.
export const READONLY_IGNORED = process.getuid?.() === 0;

// The longest a linear-time check lets its largest run take, in milliseconds.
// The ratio does the checking; this backstop only stops a run that never ends,
// so it leaves room for a loaded CI runner.
const HANG_LIMIT_MS = 20000;

// Whether this run repeats, on another system, checks that the Linux CI job
// already makes and that no system can change: how work grows with input
// size, and the random cases of a property test. macOS and Windows runners
// skip those, and a developer's own machine never does.
export const REPEATS_LINUX_CI = Boolean(process.env.CI) && process.platform !== "linux";

// Whether a `node` command is on PATH. Tests that run the Node build look it
// up there, because process.execPath is Bun under `bun test`. Tests that need
// it skip when it is false.
export const NODE_ON_PATH = spawnSync("node", ["--version"]).status === 0;

// Whether an `unzip` command is on PATH. Tests that read archives with it skip
// when it is false.
export const UNZIP_ON_PATH = spawnSync("unzip", ["-v"]).status === 0;

// Whether this user can make a symlink to a file and to a folder. Windows
// needs developer mode or administrator rights to make one. Tests that make
// symlinks skip when it is false.
export const SYMLINKS_SUPPORTED = (() => {
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "story-skills-links-"));
    fs.mkdirSync(path.join(dir, "target"));
    fs.symlinkSync(path.join(dir, "target"), path.join(dir, "folder"), "dir");
    fs.symlinkSync(path.join(dir, "target", "file.md"), path.join(dir, "file.md"));
    return true;
  } catch {
    return false;
  } finally {
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
})();

// The script of the sleeper otherLivePid starts. It checks that
// the process whose pid is its first argument, the one that started it, is
// still there, and exits once it is gone: bun test runs no exit handlers,
// so nothing else ends it when the run ends. EPERM means a process has the
// pid but this user may not signal it, as in src/lock.js. It exits after 30
// minutes whatever happens, in case another process takes the pid.
export const SLEEPER_SCRIPT = `const parent = Number(process.argv[1]);
let ready = process.argv[2];
setTimeout(() => process.exit(), 30 * 60 * 1000);
setInterval(() => {
  try {
    process.kill(parent, 0);
  } catch (error) {
    if (error.code !== "EPERM") {
      process.exit();
    }
  }
  if (ready) {
    require("node:fs").writeFileSync(ready, "", { flag: "wx" });
    ready = null;
  }
}, 100);`;

// The pid of a live process other than this one, standing in for another
// story command that holds a project lock. It is a child that sleeps until
// the test run ends (the runner's parent is no use: in a container where
// bun is pid 1 it has pid 0), started on first use.
let sleeper = null;
export function otherLivePid(ready = "") {
  if (sleeper === null) {
    sleeper = spawn(process.execPath, ["-e", SLEEPER_SCRIPT, String(process.pid), ready], { stdio: "ignore" });
    sleeper.unref();
    process.on("exit", () => sleeper.kill());
  }
  return sleeper.pid;
}

// Whether `pid` is a running process. Where /proc lists processes (Linux),
// a zombie, a process that has exited but that its parent has not reaped,
// does not count, though process.kill(pid, 0) still finds it.
const PROC = fs.existsSync("/proc/self/stat");
export function processRunning(pid) {
  if (PROC) {
    let stat;
    try {
      stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    } catch {
      return false;
    }
    // The state follows the command name, which is in parentheses.
    const state = stat.slice(stat.lastIndexOf(")") + 2)[0];
    return state !== "Z" && state !== "X";
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

// Runs `save` once, when a story command opens the temporary file it
// writes `target` through: after the command has read the project, just
// before it replaces the target. A test saves a file there as an editor
// would while the command runs. Call mockRestore() on the returned spy.
export function whileWriting(target, save) {
  const open = fs.openSync;
  let pending = true;
  return spyOn(fs, "openSync").mockImplementation((file, ...rest) => {
    if (pending && typeof file === "string" && path.dirname(file) === path.dirname(target)
      && TEMPORARY_FILE_PATTERN.exec(path.basename(file))?.[1] === path.basename(target)) {
      pending = false;
      save();
    }
    return open(file, ...rest);
  });
}

// Keep real writes, fsyncs and renames, but avoid a disk flush for every
// fixture change. Respect explicit temp settings and small or noexec mounts:
// several tests run scripts from their scratch directories.
export function canUseSharedMemory({
  env = process.env, platform = process.platform, root = "/dev/shm",
  stat = fs.statfsSync, spawn = spawnSync
} = {}) {
  if (platform !== "linux" || env.TMPDIR || env.TMP || env.TEMP) {
    return false;
  }
  let dir;
  try {
    const { bavail, bsize } = stat(root);
    if (bavail * bsize < 512 * 1024 * 1024) {
      return false;
    }
    dir = fs.mkdtempSync(path.join(root, "story-probe-"));
    const script = path.join(dir, "probe");
    fs.writeFileSync(script, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    return spawn(script).status === 0;
  } catch {
    return false;
  } finally {
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

// Removes every temp dir made so far. test/setup.js runs it after each test,
// so repeated runs do not fill the disk.
export function removeTempDirs() {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function makeTempDir(prefix = "story-skills-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

// Declare at file scope. Build a fixture synchronously on first use, then
// copy it for each caller. Only the template outlives an individual test.
export function reusableFixture(prefix, build) {
  let template;
  let value;
  afterAll(() => {
    if (template) {
      fs.rmSync(template, { recursive: true, force: true });
    }
  });
  return () => {
    if (!template) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
      try {
        value = build(dir);
        template = dir;
      } catch (error) {
        fs.rmSync(dir, { recursive: true, force: true });
        throw error;
      }
    }
    const copy = makeTempDir(prefix);
    fs.cpSync(template, copy, { recursive: true, verbatimSymlinks: true });
    return { copy, value };
  };
}

// Call once at file scope. Replays need real child processes but can
// share bytecode for this checkout. Each file owns its temporary build.
export function compiledStory(run = execFileSync) {
  let dir;
  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });
  return () => {
    if (!dir) {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), "story-replay-"));
      try {
        run(process.execPath, ["build", "./bin/story.js", "--target=bun", "--bytecode", "--outdir", temp], {
          cwd: path.resolve(import.meta.dir, ".."), stdio: ["ignore", "ignore", "pipe"]
        });
        dir = temp;
      } catch (error) {
        fs.rmSync(temp, { recursive: true, force: true });
        throw error;
      }
    }
    return path.join(dir, "story.js");
  };
}

// Windows' node and npm, for driving the default runners of
// scripts/check-package.js and scripts/release.js the way they run there:
// `host` names a node.exe that is this runtime under that name, and an
// npm-cli.js that records its arguments (read them with `calls()`) and
// prints `output`.
export function fakeWindowsNpm(output = "") {
  const dir = makeTempDir("story-fake-npm-");
  const node = path.join(dir, "node.exe");
  try {
    fs.symlinkSync(process.execPath, node);
  } catch {
    fs.copyFileSync(process.execPath, node); // Windows makes symlinks only with extra privileges.
  }
  const cli = path.join(dir, "npm-cli.js");
  const log = path.join(dir, "calls.jsonl");
  fs.writeFileSync(
    cli,
    `require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");\nprocess.stdout.write(${JSON.stringify(output)});\n`
  );
  return {
    host: { platform: "win32", execPath: node, env: { npm_execpath: cli } },
    node,
    cli,
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [])
  };
}

export function memoryIo(cwd) {
  const out = [];
  const err = [];
  return {
    cwd,
    // What story lsp reads from; nothing is ever written to it.
    stdin: new PassThrough(),
    stdout: {
      write(value) {
        out.push(String(value));
      }
    },
    stderr: {
      write(value) {
        err.push(String(value));
      }
    },
    output() {
      return out.join("");
    },
    error() {
      return err.join("");
    }
  };
}

// Runs a story command in this process from `cwd` and returns its exit code
// and output. `stdin`, when given, stands in for text piped to
// `story <command> -`.
export function invoke(cwd, argv, stdin) {
  const io = memoryIo(cwd);
  if (stdin !== undefined) {
    io.readStdin = () => Buffer.from(stdin);
  }
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// Makes an empty story project in a temp dir of its own and returns its root.
export function sweepProject(title = "Sweep") {
  const cwd = makeTempDir();
  return createStoryProject({ cwd, title }).root;
}

// A chapter or scene number as file names write it: 1 is "01".
export function pad(number) {
  return String(number).padStart(2, "0");
}

// Adds a paragraph to the end of a project file.
export function appendProse(root, file, prose) {
  fs.appendFileSync(path.join(root, file), `\n${prose}\n`);
}

let emptyFile;

// An empty file for git to read as its global config, excludes, and
// attributes. It sits in a temp dir, so it is made again once removeTempDirs
// has deleted it.
function emptyGitFile() {
  if (emptyFile === undefined || !fs.existsSync(emptyFile)) {
    emptyFile = path.join(makeTempDir("story-skills-git-"), "empty");
    fs.writeFileSync(emptyFile, "");
  }
  return emptyFile;
}

// An environment for git that reads nothing from the developer's machine
// (#561). GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM drop the global and system
// config, so commit signing, hooks, or a pinentry prompt set there cannot fail
// or stall a test, and core.excludesFile and core.attributesFile replace
// ~/.config/git/ignore and attributes, which git reads even then. No GIT_*
// variable, such as GIT_DIR from a hook, gets through. The settings go in
// GIT_CONFIG_COUNT variables, so they also reach the git that a script or the
// CLI runs. An override set to undefined leaves that variable out.
export function gitEnv(overrides = {}, empty = emptyGitFile()) {
  const settings = [
    ["user.name", "Test"],
    ["user.email", "test@example.com"],
    ["init.defaultBranch", "main"],
    ["commit.gpgsign", "false"],
    ["tag.gpgsign", "false"],
    ["core.excludesFile", empty],
    ["core.attributesFile", empty]
  ];
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  settings.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return { ...env, GIT_CONFIG_COUNT: String(settings.length), GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: "1", ...overrides };
}

// Runs git in cwd with gitEnv() and returns its stdout.
export function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: gitEnv() });
}

export function writeMarkdown(filePath, frontmatter, body = "") {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `---\n${frontmatter.trim()}\n---\n${body}`, "utf8");
}

const ZIP_END_SIGNATURE = Buffer.from([0x50, 0x4b, 0x05, 0x06]);

// Minimal reader for the epub and docx archives story build writes: walks the
// central directory and inflates every entry, so tests can assert on decoded
// content instead of raw archive bytes. Entries are stamped with a fixed date
// and carry no extra fields or comments, so no zip64 handling is needed.
export function readArchiveEntries(file) {
  const buffer = fs.readFileSync(file);
  const end = buffer.lastIndexOf(ZIP_END_SIGNATURE);
  if (end === -1) {
    throw new Error(`Not a zip archive: ${file}`);
  }
  const count = buffer.readUInt16LE(end + 10);
  const entries = [];
  let cursor = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const stored = buffer.subarray(dataStart, dataStart + compressedSize);
    const content = method === 0 ? Buffer.from(stored) : inflateRawSync(stored);
    if (content.length !== size) {
      throw new Error(`Size mismatch for ${name} in ${file}`);
    }
    entries.push({ name, flags, method, size, compressedSize, content });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// The entry names and decoded text of every entry, for build assertions that
// only need a fragment to appear somewhere in the package.
export function readArchiveText(file) {
  return readArchiveEntries(file)
    .map((entry) => `${entry.name}\n${entry.content.toString("utf8")}\n`)
    .join("");
}

// The text of each finding in a result's errors or warnings.
export function messages(findings) {
  return findings.map((finding) => finding.message);
}

// Every file's bytes and every folder, keyed by path relative to root.
export function treeSnapshot(root) {
  const entries = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const key = path.relative(root, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        entries[`${key}/`] = "dir";
        walk(full);
      } else if (entry.isSymbolicLink()) {
        entries[key] = `link ${fs.readlinkSync(full)}`;
      } else {
        try {
          entries[key] = fs.readFileSync(full).toString("base64");
        } catch {
          // The bytes cannot be read, so the stats stand in for them. An atomic
          // write changes the inode, and a rewrite that keeps the size changes
          // the modification and change times once the clock has moved on.
          const stats = fs.statSync(full);
          entries[key] = `unreadable ${stats.mode} ${stats.size} ${stats.ino} ${stats.mtimeMs} ${stats.ctimeMs}`;
        }
      }
    }
  };
  walk(root);
  return entries;
}

// The changes between two snapshots, as recordChanges reports them.
export function treeDiff(before, after) {
  const changes = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const isDir = key.endsWith("/");
    const file = isDir ? key.slice(0, -1) : key;
    if (!(key in before)) {
      changes.push({ action: isDir ? "mkdir" : "create", path: file });
    } else if (!(key in after)) {
      changes.push({ action: "delete", path: file });
    } else if (before[key] !== after[key]) {
      changes.push({ action: "update", path: file });
    }
  }
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// Compare synchronous work on the test thread, excluding time another
// worker gets the CPU. Keep elapsed time for every absolute limit. Windows
// CPU accounting is too coarse for these short samples.
export function startTimer() {
  const cpu = process.platform === "win32" ? null : process.threadCpuUsage();
  const start = performance.now();
  return () => {
    const wall = performance.now() - start;
    if (!cpu || wall < 1) {
      return { wall, work: wall };
    }
    const { user, system } = process.threadCpuUsage(cpu);
    return { wall, work: (user + system) / 1000 };
  };
}

function sampleTime(task) {
  const elapsed = startTimer();
  task();
  return elapsed();
}

// One run on the larger input, for a system where REPEATS_LINUX_CI leaves the
// growth to Linux: it still checks that the run ends.
function runOnce(task, limit) {
  expect(sampleTime(task).wall).toBeLessThan(limit);
}

function fastestTime(task, wallLimit = Infinity) {
  let work = Infinity;
  let wall = Infinity;
  // Confirm a slow elapsed-time ratio with one more batch. The control
  // always uses three samples and the same limits apply to both batches.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (attempt === 3 && wall < wallLimit) {
      break;
    }
    const elapsed = startTimer();
    task();
    const sample = elapsed();
    work = Math.min(work, sample.work);
    wall = Math.min(wall, sample.wall);
  }
  return { work, wall };
}

// Whether one sample settles a comparison: half the time the full checks
// allow, so a run anywhere near a bound gets every sample. A run quicker than
// the slack alone needs no control.
function clearlyWithin(sample, runControl, factor) {
  if (sample.work < 12 && sample.wall < 50) {
    return true;
  }
  // A second control sample, so one stall cannot raise the bound.
  const within = () => {
    const control = sampleTime(runControl);
    return sample.work < factor * control.work + 12 && sample.wall < factor * control.wall + 50;
  };
  return sample.wall < HANG_LIMIT_MS && within() && within();
}

// Asserts that `run` takes about linear time in the length of its input,
// with no wall-clock limit: one input of `length` characters is timed
// against `pieces` inputs of length / pieces characters each, the same
// total. A linear scan takes about as long either way; a quadratic one
// takes `pieces` times as long on the long input, and one that grows as
// n^1.5 the square root of `pieces` times as long, so it needs 256 pieces.
// The long run may take up to eight times the pieces: a loaded runner
// slows one of the two more than the other, and the bound still fails
// a quadratic run. The long run must also take less than HANG_LIMIT_MS, a
// backstop for a run that never ends. `make(n)` builds an input of about n
// characters. The slack covers timer noise when both are quick. One sample of
// each settles a run well inside the bounds. The long input goes first, so
// it, not the control, pays for a cold start.
export function expectLinearTime(run, make, { length = 32000, pieces = 16 } = {}) {
  const short = make(length / pieces);
  const long = make(length);
  const runLong = () => run(long);
  if (REPEATS_LINUX_CI) {
    runOnce(runLong, HANG_LIMIT_MS);
    return;
  }
  const runShort = () => {
    for (let piece = 0; piece < pieces; piece += 1) {
      run(short);
    }
  };
  if (clearlyWithin(sampleTime(runLong), runShort, 4)) {
    return;
  }
  const shortTime = fastestTime(runShort);
  const wallLimit = 12 * shortTime.wall + 100;
  const longTime = fastestTime(runLong, wallLimit);
  expect(longTime.work).toBeLessThan(8 * shortTime.work + 25);
  expect(longTime.wall).toBeLessThan(wallLimit);
  expect(longTime.wall).toBeLessThan(HANG_LIMIT_MS);
}

// Asserts that `run` takes about linear time in the size of its input when
// each run also has a fixed cost, such as making a project, which
// expectLinearTime would pay once for each of its short inputs. The runs on
// make(size) and make(size / 4) are timed less the run on make(0), the fixed
// cost, each the fastest of a few runs taken in turn, so a busy spell slows
// all three. A linear scan then takes at most four times as long on the
// larger input, and a quadratic one sixteen times. The larger run must also
// take less than `limit` milliseconds in all, far above its usual time:
// JavaScriptCore gives up on a regex that backtracks too much after a fixed
// amount of work, whatever the length, so such a regex takes as long on
// both inputs and only a limit shows it. Returns what `run` gave on the
// larger input.
export function expectLinearGrowth(run, make, size, { limit = 2000 } = {}) {
  const inputs = new Map([0, size / 4, size].map((count) => [count, make(count)]));
  let result;
  expectLinearGrowthFresh((count) => {
    const input = inputs.get(count);
    const elapsed = startTimer();
    const output = run(input);
    const sample = elapsed();
    if (count === size) {
      result = output;
    }
    return sample;
  }, size, { limit });
  return result;
}

// Asserts that an operation takes about linear time in its size, for work
// that changes its input, so each run needs a fresh one. `timeRun(size)`
// builds the input of that size, times one run on it, and returns the sample from
// startTimer(). Build the input before the timer starts. As in
// expectLinearGrowth, `timeRun(0)` gives the fixed cost, such as making a
// project. The fixed cost and the runs on size / 4 and on size are each the
// fastest of three taken in turn, and the fixed cost is taken away from the
// two larger runs. A linear run takes about four times as long on the larger
// input, and a quadratic one sixteen times. The bound is eight times, so a
// loaded runner does not fail a linear run, and a quadratic one still fails.
// The larger run must also take less than `limit` milliseconds, as a backstop
// for a run that never ends. One round settles a run well inside the bounds.
// It takes the largest size first, so that run pays for a cold start.
export function expectLinearGrowthFresh(timeRun, size, { limit = HANG_LIMIT_MS } = {}) {
  const checked = (count) => {
    const sample = timeRun(count);
    if (!Number.isFinite(sample?.work) || !Number.isFinite(sample?.wall)) {
      throw new TypeError("timeRun must return a startTimer() sample with numeric work and wall times");
    }
    return sample;
  };
  const first = checked(size);
  if (REPEATS_LINUX_CI) {
    expect(first.wall).toBeLessThan(limit);
    return;
  }
  if (first.wall < limit) {
    if (first.work < 12 && first.wall < 50) {
      return;
    }
    // Two samples of each control, so one stall cannot raise the bound.
    const within = () => {
      const quarter = checked(size / 4);
      const base = checked(0);
      const work = Math.min(base.work, quarter.work);
      const wall = Math.min(base.wall, quarter.wall);
      return first.work - work < 6 * (quarter.work - work) + 12
        && first.wall - wall < 7 * (quarter.wall - wall) + 50;
    };
    if (within() && within()) {
      return;
    }
  }
  const sizes = [0, size / 4, size];
  const best = sizes.map(() => ({ wall: Infinity, work: Infinity }));
  const [fixed, small, large] = best;
  // Compare elapsed times within each round. A single unusually fast
  // control on a quiet CPU must not set the limit for every busy round.
  // Keep the independent CPU and absolute elapsed-time limits.
  for (let batch = 0; batch < 2; batch += 1) {
    const wallRatios = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const walls = [];
      for (const [index, count] of sizes.entries()) {
        const sample = checked(count);
        best[index].work = Math.min(best[index].work, sample.work);
        best[index].wall = Math.min(best[index].wall, sample.wall);
        walls.push(sample.wall);
      }
      const [base, quarter, full] = walls;
      wallRatios.push((full - base) / (14 * Math.max(quarter - base, 0) + 100));
    }
    const workLimit = 8 * Math.max(small.work - fixed.work, 0) + 25;
    const wallRatio = wallRatios.sort((a, b) => a - b)[1];
    if (batch === 0 && (large.work - fixed.work >= workLimit || wallRatio >= 1)) {
      continue;
    }
    expect(large.wall).toBeLessThan(limit);
    expect(large.work - fixed.work).toBeLessThan(workLimit);
    expect(wallRatio).toBeLessThan(1);
    break;
  }
}

// Asserts that `run` takes about as long on `input` as on `control`, an
// input of the same length that it passes over at once, again with no
// wall-clock limit beyond HANG_LIMIT_MS. A scan that is linear but does up to
// a thousand steps at each character of `input` takes hundreds of times as
// long on it. The bound is 16 times: the control is passed over at once, so a
// linear scan of `input` takes about four times as long, and up to 13 times
// on a loaded Windows runner.
export function expectComparableTime(run, input, control) {
  const runInput = () => run(input);
  if (REPEATS_LINUX_CI) {
    runOnce(runInput, HANG_LIMIT_MS);
    return;
  }
  const runControl = () => run(control);
  if (clearlyWithin(sampleTime(runInput), runControl, 8)) {
    return;
  }
  const controlTime = fastestTime(runControl);
  const wallLimit = 16 * controlTime.wall + 100;
  const inputTime = fastestTime(runInput, wallLimit);
  expect(inputTime.work).toBeLessThan(16 * controlTime.work + 25);
  expect(inputTime.wall).toBeLessThan(wallLimit);
  expect(inputTime.wall).toBeLessThan(HANG_LIMIT_MS);
}

// About n characters of backtick runs of every length from 1 up, each
// followed by a letter, so no run closes another: a scan that reads ahead
// for a closer from each run reads n^1.5 characters in all.
export function backtickRuns(n) {
  let text = "";
  for (let length = 1; text.length < n; length += 1) {
    text += `${"`".repeat(length)}a`;
  }
  return text;
}

// The CRC-32 a zip entry carries, so declaredZip needs no source module.
const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function zipCrc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// A zip of deflated entries, written by hand so an entry can declare a
// size other than its own (`size`), for tests of a reader's size limits.
export function declaredZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = deflateRawSync(entry.content);
    const crc = zipCrc32(entry.content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(entry.content.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.size ?? entry.content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
