import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { projectError, usageError } from "./exit-codes.js";

// Reading an earlier version of a project from git. Only plumbing commands
// run, nothing is fetched, and nothing is written to the repository or its
// working tree.

// A project folder may hold repository files that another person wrote, so
// git must not treat the folder as a bare repository, fetch a missing object
// from a remote that repository config names (which can start a program), or
// run a hook or file monitor. GIT_ALLOW_PROTOCOL names no real transport, so
// no fetch can start on any git version, whatever protocol.<name>.allow the
// repository config sets; GIT_NO_LAZY_FETCH (git 2.45 and later) also stops
// the attempt. Only plumbing commands read the files, so no textconv or diff
// driver from repository config runs.
const GIT_SAFE_ARGS = ["-c", "safe.bareRepository=explicit", "-c", "protocol.allow=never", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];

// The environment git runs in for `folder`. A hook sets GIT_DIR to the
// repository it runs for, and with it git would take the folder for the top
// of the working tree, so it is left out where git finds that repository
// itself. A repository the user names on purpose, in GIT_DIR alone or with
// GIT_WORK_TREE, is kept. Git reads a relative one from the folder it runs
// in, so both are made absolute.
function gitEnvironment(folder) {
  const safe = { ...process.env, GIT_ALLOW_PROTOCOL: "none", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE"]) {
    if (safe[name]) {
      safe[name] = path.resolve(safe[name]);
    }
  }
  const { GIT_DIR, GIT_PREFIX, ...found } = safe;
  if (GIT_DIR === undefined || safe.GIT_WORK_TREE !== undefined) {
    return safe;
  }
  try {
    const directory = execFileSync("git", [...GIT_SAFE_ARGS, "-C", folder, "rev-parse", "--absolute-git-dir"], { encoding: "utf8", env: found, stdio: ["ignore", "pipe", "ignore"] }).replace(/\r?\n$/, "");
    return fs.realpathSync(directory) === fs.realpathSync(GIT_DIR) ? found : safe;
  } catch {
    return safe;
  }
}

// Blob contents for these hashes, read with one git cat-file process. An
// object this clone does not hold, as in a partial clone, is never fetched,
// so it stops the command.
export function catBlobs(root, hashes, ref, flag) {
  const output = execFileSync("git", [...GIT_SAFE_ARGS, "-C", root, "cat-file", "--batch"], { input: `${hashes.join("\n")}\n`, env: gitEnvironment(root), stdio: ["pipe", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
  const contents = [];
  let cursor = 0;
  for (let index = 0; index < hashes.length; index += 1) {
    const headerEnd = output.indexOf(10, cursor);
    const [, type, size] = output.toString("utf8", cursor, headerEnd).split(" ");
    if (type !== "blob" || !/^\d+$/.test(size ?? "")) {
      throw missingBlob(ref, flag);
    }
    contents.push(output.subarray(headerEnd + 1, headerEnd + 1 + Number(size)));
    cursor = headerEnd + 1 + Number(size) + 1;
  }
  return contents;
}

// The files `git ls-tree` lists with these arguments:
// "<mode> <type> <hash>\t<path>" records, read with -z so names are
// unquoted.
function treeEntries(git, args) {
  return git(["ls-tree", "-r", "-z", ...args])
    .split("\0")
    .filter((record) => record !== "")
    .map((record) => {
      const tab = record.indexOf("\t");
      const [mode, type, hash] = record.slice(0, tab).split(" ");
      return { mode, type, hash, name: record.slice(tab + 1) };
    });
}

const isRegularFile = (entry) => entry.type === "blob" && entry.mode.startsWith("100");

// The regular markdown files under `folder` at `ref`, relative to the
// project folder. Symlinks and
// submodules are left out.
export function markdownAtRef(git, ref, folder) {
  return treeEntries(git, [ref, "--", folder]).filter((entry) => isRegularFile(entry) && entry.name.endsWith(".md"));
}

// Every file of the whole repository at `commit`, which `ref` names, relative
// to its top folder, as { files, symlinks }. Submodules are left out.
export function filesAtRef(git, commit, ref, flag) {
  let entries;
  try {
    entries = treeEntries(git, ["--full-tree", commit]);
  } catch (error) {
    // Too many files to list, or a clone without the folders at the ref.
    throw error.code === "ENOBUFS" ? projectError(`${flag} cannot list this repository: it holds too many files`) : missingBlob(ref, flag);
  }
  return {
    files: entries.filter(isRegularFile),
    symlinks: entries.filter((entry) => entry.type === "blob" && entry.mode === "120000")
  };
}

// The size in bytes of each blob, read without its contents. An object this
// clone does not hold stops the command, as in catBlobs.
export function blobSizes(root, hashes, ref, flag) {
  const output = execFileSync("git", [...GIT_SAFE_ARGS, "-C", root, "cat-file", "--batch-check"], { input: hashes.map((hash) => `${hash}\n`).join(""), encoding: "utf8", env: gitEnvironment(root), stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  return output.split("\n").slice(0, hashes.length).map((line) => {
    const [, type, size] = line.split(" ");
    if (type !== "blob") {
      throw missingBlob(ref, flag);
    }
    return Number(size);
  });
}

function missingBlob(ref, flag) {
  return projectError(`${flag} cannot read the files at git ref ${ref}: this clone does not hold them, and story never fetches. Run git fetch, or clone without --filter, and try again`);
}

function gitFailure(error, flag) {
  if (error && error.code === "ENOENT") {
    return `${flag} needs git, which was not found on PATH`;
  }
  const stderr = String(error?.stderr ?? "").trim();
  if (stderr === "" || /not a git repository/i.test(stderr)) {
    return `${flag} needs the project inside a git repository`;
  }
  return `${flag} could not run git: ${stderr.split(/\r?\n/)[0]}`;
}

// Git decides which ref names are valid (branch names may hold accents, +,
// or #); a ref only must not start with "-", so it cannot be read as an
// option, and must not hold control characters or a colon, which would name
// a path instead.
const UNSAFE_GIT_REF = /^-|[\u0000-\u001f\u007f:]/u;

// Checks that `ref` names a commit holding the project folder, and returns a
// git runner for the project folder, the folder's path in the repository, and
// the commit's hash. Read files by the hash: a branch can move meanwhile.
export function gitAtRef(root, ref, flag = "compare --ref") {
  if (UNSAFE_GIT_REF.test(ref)) {
    throw usageError(`Unsupported git ref: ${ref}`);
  }
  const env = gitEnvironment(root);
  const git = (args) => execFileSync("git", [...GIT_SAFE_ARGS, "-C", root, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  let prefix;
  let bare;
  try {
    prefix = git(["rev-parse", "--show-prefix"]).replace(/\r?\n$/, "");
    bare = git(["rev-parse", "--is-bare-repository"]).trim() === "true";
  } catch (error) {
    throw projectError(gitFailure(error, flag));
  }
  // Git before 2.38 does not know safe.bareRepository, so it would use a
  // project folder laid out as a bare repository, with its config.
  if (bare) {
    throw projectError(`${flag} needs the project inside a git working tree, not a bare repository`);
  }
  let commit = "";
  try {
    commit = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim();
  } catch {
    // Reported below.
  }
  // `^main` leaves commits out rather than naming one, and prints "^<hash>".
  if (!/^[0-9a-f]{40,64}$/.test(commit)) {
    throw usageError(`Unknown git ref: ${ref}`);
  }
  // A project folder that was renamed or did not exist yet has no tree at
  // the ref; comparing against nothing would report every chapter as added.
  if (prefix !== "") {
    let type = "";
    try {
      type = git(["cat-file", "-t", `${commit}:${prefix.replace(/\/$/, "")}`]).trim();
    } catch {
      // Reported below.
    }
    if (type !== "tree") {
      throw projectError(`${prefix} does not exist at git ref ${ref}`);
    }
  }
  return { git, prefix, commit };
}

// The top folder of the repository that holds `folder`, or null when git
// finds none.
export function repositoryOf(folder) {
  try {
    return execFileSync("git", [...GIT_SAFE_ARGS, "-C", folder, "rev-parse", "--show-toplevel"], { encoding: "utf8", env: gitEnvironment(folder), stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return null;
  }
}

// Whether the folder a git runner works in (see gitAtRef) held a story.md
// at `ref`.
export function hasStoryAtRef(git, ref) {
  return git(["ls-tree", "--name-only", ref, "--", "story.md"]).trim() !== "";
}
