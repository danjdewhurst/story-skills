import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { makeTempDir, SYMLINKS_SUPPORTED } from "./helpers.js";
import {
  DEFAULT_WEIGHT_SECONDS,
  FILE_WEIGHT_SECONDS,
  WINDOWS_FILE_WEIGHT_SECONDS,
  auditAssignment,
  main,
  parseShardArgs,
  testFiles,
  timingsDocument
} from "../scripts/test-shards.js";

const repoRoot = path.resolve(import.meta.dir, "..");
const testDir = path.join(repoRoot, "test");

function capture(argv) {
  const logs = [];
  const errors = [];
  const code = main(argv, {
    log: (line) => logs.push(line),
    error: (line) => errors.push(line)
  });
  return { code, logs, errors };
}

// `--update-timings` rewrites the timings file with only the files this
// shard ran. That is a list bun writes on purpose, so it does not change
// with the reporter or the platform the way console output does. A key may
// use either slash; a file outside test/ keeps its path, so the audit
// reports it.
function shardFilesFromTimings(document, root = repoRoot) {
  return Object.keys(document.files).map((key) => {
    const relative = path.relative(root, path.resolve(root, key.replaceAll("\\", "/"))).split(path.sep).join("/");
    return relative.startsWith("test/") && !relative.slice("test/".length).includes("/") ? relative.slice("test/".length) : relative;
  });
}

// What decides the split in this repository: the package script, bunfig.toml
// (its preload is empty here), the link from plugins/ back to the root, and
// every test file by name. The files are empty, since bun assigns a file to a
// shard by its name and weight, and loading the real ones for each shard costs
// far more than the split does.
function shardRepo(files) {
  const root = fs.realpathSync(makeTempDir("shards-repo-"));
  fs.copyFileSync(path.join(repoRoot, "package.json"), path.join(root, "package.json"));
  fs.copyFileSync(path.join(repoRoot, "bunfig.toml"), path.join(root, "bunfig.toml"));
  fs.mkdirSync(path.join(root, "test"));
  fs.writeFileSync(path.join(root, "test", "setup.js"), "");
  for (const file of files) {
    fs.writeFileSync(path.join(root, "test", file), "");
  }
  if (SYMLINKS_SUPPORTED) {
    fs.mkdirSync(path.join(root, "plugins"));
    fs.symlinkSync("..", path.join(root, "plugins", "story-skills"), "dir");
  }
  return root;
}

// The timings bun writes for one shard. Each shard gets its own copy of the
// timings, since bun rewrites the file it reads.
function bunShardTimings(root, shard, shards, timingsPath) {
  const shardTimings = path.join(path.dirname(timingsPath), `shard-${shard}.json`);
  fs.copyFileSync(timingsPath, shardTimings);
  const result = spawnSync(
    process.execPath,
    ["run", "test", "--", `--shard=${shard}/${shards}`, `--timings=${shardTimings}`, "--update-timings", "--pass-with-no-tests"],
    { encoding: "utf8", cwd: root }
  );
  expect(result.status, result.error?.message ?? result.stderr).toBe(0);
  return JSON.parse(fs.readFileSync(shardTimings, "utf8"));
}

describe("test shards", () => {
  test("timings name every test file, and a new file is included", () => {
    const files = testFiles(testDir);
    expect(files.length).toBeGreaterThan(100);
    const document = timingsDocument(files);
    expect(document.version).toBe(1);
    for (const file of files) {
      expect(document.files[`test/${file}`], file).toBeNumber();
      expect(document.files[`test\\${file}`], file).toBe(document.files[`test/${file}`]);
    }
    const [weighted, seconds] = Object.entries(FILE_WEIGHT_SECONDS)[0];
    expect(document.files[`test/${weighted}`]).toBe(Math.round(seconds * 1000));
    expect(document.files[`test\\${weighted}`]).toBe(Math.round(seconds * 1000));
    const unlisted = files.find((file) => !Object.hasOwn(FILE_WEIGHT_SECONDS, file));
    expect(document.files[`test/${unlisted}`]).toBe(DEFAULT_WEIGHT_SECONDS * 1000);

    const dir = makeTempDir("shards-");
    fs.writeFileSync(path.join(dir, "brand-new.test.js"), "");
    fs.writeFileSync(path.join(dir, "notes.txt"), "");
    fs.mkdirSync(path.join(dir, "nested.test.js"));
    expect(testFiles(dir)).toEqual(["brand-new.test.js"]);
    const fresh = timingsDocument(testFiles(dir), { "gone.test.js": 100 });
    expect(fresh.files["test/brand-new.test.js"]).toBe(DEFAULT_WEIGHT_SECONDS * 1000);
    expect(fresh.files["test/gone.test.js"]).toBeUndefined();
  });

  test("a bad weight is refused", () => {
    expect(() => timingsDocument(["a.test.js"], { "a.test.js": -1 })).toThrow(/Weight for a\.test\.js/);
    expect(() => timingsDocument(["a.test.js"], {}, Number.NaN)).toThrow(/default weight/);
  });

  test("auditAssignment reports overlap, a missing file, and an extra file", () => {
    expect(auditAssignment(["a.test.js"], [["a.test.js"], ["a.test.js"]])).toEqual([
      "a.test.js is assigned to shard 1 and shard 2"
    ]);
    expect(auditAssignment(["a.test.js", "b.test.js"], [["a.test.js"]])).toEqual([
      "b.test.js is not assigned to a shard"
    ]);
    expect(auditAssignment(["a.test.js"], [["a.test.js", "c.test.js"]])).toEqual([
      "c.test.js is assigned but is not a test file"
    ]);
  });

  test("reads shard files from either slash, and keeps a path outside test/", () => {
    const document = {
      version: 1,
      files: {
        "test/a.test.js": 1,
        "test\\b.test.js": 1,
        "./test/c.test.js": 1,
        [path.join(repoRoot, "test", "d.test.js")]: 1,
        "plugins/story-skills/test/e.test.js": 1
      }
    };
    expect(shardFilesFromTimings(document)).toEqual([
      "a.test.js",
      "b.test.js",
      "c.test.js",
      "d.test.js",
      "plugins/story-skills/test/e.test.js"
    ]);
  });

  test.each([["macOS", 3, 0.4], ["Windows", 4, 0.3]])("bun --shard across the %s jobs runs every test file exactly once", (system, count, cap) => {
    const timingsPath = path.join(makeTempDir("shards-timings-"), "timings.json");
    const written = capture(["--write-timings", timingsPath, ...(system === "Windows" ? ["--windows"] : [])]);
    expect(written.code).toBe(0);
    const weights = JSON.parse(fs.readFileSync(timingsPath, "utf8")).files;
    const keys = Object.keys(weights);
    const table = system === "Windows" ? WINDOWS_FILE_WEIGHT_SECONDS : FILE_WEIGHT_SECONDS;
    expect(weights["test/check-since.test.js"]).toBe(Math.round(table["check-since.test.js"] * 1000));
    const files = testFiles(testDir);
    const root = shardRepo(files);
    const runs = Array.from({ length: count }, (_, i) => bunShardTimings(root, i + 1, count, timingsPath));
    // Bun names each file the way the timings file does, so it finds the
    // weights. With no weights, it would split the files evenly by count.
    for (const run of runs) {
      expect(Object.keys(run.files).filter((key) => !keys.includes(key))).toEqual([]);
    }
    const shards = runs.map((run) => shardFilesFromTimings(run, root));
    for (const shard of shards) {
      expect(shard.length).toBeGreaterThan(0);
      expect(new Set(shard).size).toBe(shard.length);
    }
    expect(auditAssignment(files, shards)).toEqual([]);
    const loads = shards.map((shard) => shard.reduce((sum, file) => sum + weights[`test/${file}`], 0));
    const total = loads.reduce((sum, load) => sum + load, 0);
    expect(Math.max(...loads)).toBeLessThan(total * cap);
  });

  test("the CLI writes timings for every test file", () => {
    const timingsPath = path.join(makeTempDir("shards-cli-"), "nested", "timings.json");
    const written = capture(["--write-timings", timingsPath]);
    expect(written.code).toBe(0);
    expect(written.logs).toEqual([`Wrote timings for ${testFiles(testDir).length} test files to ${timingsPath}`]);
    expect(JSON.parse(fs.readFileSync(timingsPath, "utf8"))).toEqual(timingsDocument(testFiles(testDir)));
  });

  test("arguments are refused when a value is missing", () => {
    expect(parseShardArgs(["--dir", "test", "--write-timings", "out.json"])).toEqual({
      writeTimings: "out.json",
      dir: "test",
      windows: false
    });
    const refusals = [
      [["--write-timings"], "--write-timings needs a value"],
      [["--dir"], "--dir needs a value"],
      [["--nope"], "Unknown argument --nope"],
      [["--audit"], "Unknown argument --audit"],
      [[], "Pass --write-timings <file>"],
      [["--dir", "missing-dir", "--write-timings", "out.json"], "ENOENT: no such file or directory, scandir 'missing-dir'"]
    ];
    for (const [argv, message] of refusals) {
      const result = capture(argv);
      expect(result.code, argv.join(" ")).toBe(1);
      expect(result.errors, argv.join(" ")).toEqual([message]);
    }
  });
});
