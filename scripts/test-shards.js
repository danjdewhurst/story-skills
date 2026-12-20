#!/usr/bin/env node
// Balance the macOS and Windows CI shards. `bun test --shard` assigns every
// test/*.test.js file to one shard when the job starts, so a new test file
// cannot fall out of the run. This script writes the per-file timings bun
// uses to balance those shards.
//
// The workflow runs `bun run test -- --shard=i/n`, which hands bun the
// package script's ./test/*.test.js paths. Bun reads a path without `./`,
// such as test/a.test.js, as a name filter instead: it then scans the whole
// repository, follows plugins/story-skills (a symlink to the repo root), and
// exits ELOOP on Windows.
//
// Coverage uses the macOS hints to start expensive files first. A file
// without a measurement still runs with the default weight.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULT_WEIGHT_SECONDS = 2;

// macOS and coverage retain the larger per-file estimate from the two
// platforms in run 48912070637. That run used serial workers.
// Update weights when a shard repeatedly finishes later than the others.
export const FILE_WEIGHT_SECONDS = {
  "split-merge.test.js": 20.5,
  "apply.test.js": 18.5,
  "release-run.test.js": 16.7,
  "draft-workflow.test.js": 16,
  "prose.test.js": 14.3,
  "apply-property.test.js": 13.2,
  "eval-runners.test.js": 12.1,
  "story.test.js": 12.1,
  "validate-schema-property.test.js": 12.1,
  "impact.test.js": 10.9,
  "doc-samples.test.js": 25,
  "undo.test.js": 9.1,
  "rename-remove.test.js": 8.6,
  "issue-worktree.test.js": 8.1,
  "similarity.test.js": 8,
  "snapshot.test.js": 6.9,
  "paragraph-breaks.test.js": 6.4,
  "continuity.test.js": 6.4,
  "import.test.js": 6.1,
  "skill-conventions.test.js": 5.3,
  "schema.test.js": 5.1
};

// Windows skips most doc samples and spends more time on file operations.
// Average the per-file sums of Bun case times across runs 50556237393,
// 50556593289, 50559838841 and 50614635318. Files below ten seconds
// average about two seconds, so they use the default.
export const WINDOWS_FILE_WEIGHT_SECONDS = {
  "split-merge.test.js": 57.3,
  "release-run.test.js": 56.5,
  "apply.test.js": 49.6,
  "validate-schema-property.test.js": 46.3,
  "draft-workflow.test.js": 38.2,
  "undo.test.js": 26.7,
  "apply-property.test.js": 25.8,
  "story.test.js": 24.4,
  "impact.test.js": 20,
  "continuity.test.js": 17.6,
  "rename-remove.test.js": 17.3,
  "similarity.test.js": 15.3,
  "eval-runners.test.js": 14.4,
  "codex-labels.test.js": 13.5,
  "import.test.js": 13.3,
  "snapshot.test.js": 12.2,
  "paragraph-breaks.test.js": 10.4,
  "exit-codes.test.js": 10.3
};

// The same set `bun test ./test/*.test.js` runs: files in this directory
// whose names end in .test.js, not a nested folder.
export function testFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.js"))
    .map((entry) => entry.name)
    .sort();
}

function weightOf(file, weights, defaultWeight) {
  if (!Object.hasOwn(weights, file)) {
    return defaultWeight;
  }
  const weight = weights[file];
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
    throw new Error(`Weight for ${file} must be a non-negative number, got ${weight}`);
  }
  return weight;
}

// Bun's --timings file. Both slash styles are written so a Windows path and
// a POSIX path find the same weight. An untimed file uses the default.
export function timingsDocument(files, weights = FILE_WEIGHT_SECONDS, defaultWeight = DEFAULT_WEIGHT_SECONDS) {
  if (typeof defaultWeight !== "number" || !Number.isFinite(defaultWeight) || defaultWeight < 0) {
    throw new Error(`default weight must be a non-negative number, got ${defaultWeight}`);
  }
  const entries = {};
  for (const file of files) {
    const milliseconds = Math.round(weightOf(file, weights, defaultWeight) * 1000);
    entries[`test/${file}`] = milliseconds;
    entries[`test\\${file}`] = milliseconds;
  }
  return { version: 1, files: entries };
}

// Problems when `shards` is not a partition of `files`.
export function auditAssignment(files, shards) {
  const problems = [];
  const seen = new Map();
  shards.forEach((shardFiles, index) => {
    for (const file of shardFiles) {
      const shard = index + 1;
      if (seen.has(file)) {
        problems.push(`${file} is assigned to shard ${seen.get(file)} and shard ${shard}`);
      } else {
        seen.set(file, shard);
      }
    }
  });
  for (const file of files) {
    if (!seen.has(file)) {
      problems.push(`${file} is not assigned to a shard`);
    }
  }
  for (const file of seen.keys()) {
    if (!files.includes(file)) {
      problems.push(`${file} is assigned but is not a test file`);
    }
  }
  return problems;
}

export function parseShardArgs(argv) {
  const options = { writeTimings: null, dir: null, windows: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--windows") {
      options.windows = true;
      continue;
    }
    if (arg !== "--write-timings" && arg !== "--dir") {
      throw new Error(`Unknown argument ${arg}`);
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${arg} needs a value`);
    }
    index += 1;
    if (arg === "--dir") {
      options.dir = value;
    } else {
      options.writeTimings = value;
    }
  }
  if (options.writeTimings === null) {
    throw new Error("Pass --write-timings <file>");
  }
  return options;
}

export function main(argv, { log = console.log, error = console.error, testDir = path.join(repoRoot, "test") } = {}) {
  let options;
  let files;
  let document;
  try {
    options = parseShardArgs(argv);
    files = testFiles(options.dir ?? testDir);
    document = timingsDocument(files, options.windows ? WINDOWS_FILE_WEIGHT_SECONDS : FILE_WEIGHT_SECONDS);
  } catch (problem) {
    error(problem.message);
    return 1;
  }
  fs.mkdirSync(path.dirname(path.resolve(options.writeTimings)), { recursive: true });
  fs.writeFileSync(options.writeTimings, `${JSON.stringify(document)}\n`);
  log(`Wrote timings for ${files.length} test files to ${options.writeTimings}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
