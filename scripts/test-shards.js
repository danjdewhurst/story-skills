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

// The mean time of the files the tables below leave out.
export const DEFAULT_WEIGHT_SECONDS = 0.6;

// Seconds of test time per file in CI run 51710006427, for files of 1.5
// seconds or more. Each is the larger of the macOS arm64 and Linux coverage
// times, since macOS skips checks that Linux repeats. The Intel runner takes
// twice as long, so its times are halved. Coverage uses the same order.
// Update weights when a shard repeatedly finishes later than the others.
export const FILE_WEIGHT_SECONDS = {
  "doc-samples.test.js": 6.1,
  "split-merge.test.js": 5,
  "check-since.test.js": 4.9,
  "apply.test.js": 4.2,
  "undo.test.js": 4,
  "issue-worktree.test.js": 3.6,
  "dry-run.test.js": 3.4,
  "impact.test.js": 3.2,
  "lsp.test.js": 3.1,
  "rename-remove.test.js": 2.7,
  "snapshot.test.js": 2.7,
  "exit-codes.test.js": 2.4,
  "release-run.test.js": 2.3,
  "import.test.js": 2.2,
  "draft-workflow.test.js": 2.1,
  "workflow-pins.test.js": 2.1,
  "binaries.test.js": 2,
  "notes.test.js": 2,
  "prose-baseline.test.js": 2,
  "eval-runners.test.js": 1.9,
  "gitlab-template.test.js": 1.9,
  "helpers.test.js": 1.9,
  "matter.test.js": 1.9,
  "schema.test.js": 1.9,
  "story.test.js": 1.9,
  "cli.test.js": 1.8,
  "validate-schema-property.test.js": 1.8,
  "zip-writer.test.js": 1.8,
  "dry-run-outputs.test.js": 1.7,
  "init-add-safety.test.js": 1.7,
  "prose.test.js": 1.7,
  "docx-import.test.js": 1.5
};

// The same from the Windows shards of that run. Windows skips most doc samples
// and spends more time on processes and file operations.
export const WINDOWS_FILE_WEIGHT_SECONDS = {
  "split-merge.test.js": 8.4,
  "release-run.test.js": 7.1,
  "check-since.test.js": 6.4,
  "undo.test.js": 5.4,
  "snapshot.test.js": 5.2,
  "zip-writer.test.js": 4.2,
  "impact.test.js": 4.1,
  "story.test.js": 3.6,
  "dry-run.test.js": 3.5,
  "exit-codes.test.js": 3.1,
  "rename-remove.test.js": 3.1,
  "paragraph-breaks.test.js": 3,
  "prose.test.js": 3,
  "eval-runners.test.js": 2.9,
  "validate-schema-property.test.js": 2.8,
  "cli.test.js": 2.7,
  "import.test.js": 2.7,
  "lsp.test.js": 2.6,
  "helpers.test.js": 2.4,
  "notes.test.js": 2.3,
  "lock.test.js": 2.1,
  "matter.test.js": 2,
  "chronology.test.js": 1.9,
  "files.test.js": 1.9,
  "validate.test.js": 1.9,
  "compare.test.js": 1.8,
  "dry-run-outputs.test.js": 1.8,
  "progress.test.js": 1.8,
  "geography.test.js": 1.7,
  "transliterate.test.js": 1.7,
  "apply.test.js": 1.6,
  "init-add-safety.test.js": 1.6,
  "skill-conventions.test.js": 1.6,
  "submissions.test.js": 1.6,
  "workflow-pins.test.js": 1.6,
  "codex-build.test.js": 1.5,
  "prose-baseline.test.js": 1.5,
  "similarity.test.js": 1.5,
  "test-shards.test.js": 1.5,
  "verse.test.js": 1.5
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
