#!/usr/bin/env node
// Packs each skill in skills/ as its own zip, the shape claude.ai's
// Customize > Skills upload expects: one folder named after the skill at the
// top of the archive, with SKILL.md and its references inside
// (chapter-writing.zip holds chapter-writing/SKILL.md, not SKILL.md). It also
// writes all-skills.zip, every skill folder side by side, for agents that
// read a skills folder (unzip it into ~/.claude/skills/ or .agents/skills/).
// The publish workflow attaches them all to the GitHub release.
//
// A skill on its own loses links into other skill folders, such as
// ../story-maintenance/references/conventions.md and the bundled CLI at
// ../story-maintenance/scripts/story.js. Every skill already says what to do
// when those are missing (its conventions summary, and the manual checks), so
// the zips keep each folder exactly as it is in the repository rather than
// copying shared files in at paths the skills never name.
//
// The archives are deterministic: files are in sorted path order, every
// entry carries the zip writer's fixed 1980-01-01 timestamp, and dotfiles
// are left out, so the same skills give byte-identical zips.
//
// Usage:
//   node scripts/build-skill-zips.js [--out <dir>]
//
// Zips land in dist/skills/ unless --out says otherwise.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFile } from "../src/files.js";
import { isMain } from "./is-main.js";
import { parseFrontmatter } from "../src/frontmatter.js";
import { deflateRaw } from "../src/deflate.js";
import { writeZip } from "../src/packaging.js";
import { repoRoot } from "./bun-pin.js";

export const ALL_SKILLS_ZIP = "all-skills.zip";

// The Agent Skills specification's limits, which claude.ai's upload enforces.
export const MAX_NAME_LENGTH = 64;
export const MAX_DESCRIPTION_LENGTH = 1024;
// claude.ai's documented limit for a skill upload (all files, uncompressed).
export const MAX_SKILL_BYTES = 30 * 1024 * 1024;

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Every skill folder under skillsDir, sorted.
export function skillNames(skillsDir) {
  return fs.readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort(byName);
}

// The files in one folder as zip entry paths ("a/b.md"), sorted, without
// dotfiles. Symlinks are refused: a zip entry cannot say where one points.
export function listFiles(dir, prefix = "") {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name))) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      throw new Error(`${relative} is a symlink; skill zips hold real files only`);
    }
    if (entry.isDirectory()) {
      files.push(...listFiles(path.join(dir, entry.name), relative));
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
  return files;
}

// Refuses a skill claude.ai would reject on upload.
export function checkSkill(name, skillDir, files) {
  if (!files.includes("SKILL.md")) {
    throw new Error(`skills/${name} has no SKILL.md`);
  }
  const { data } = parseFrontmatter(fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8"), `skills/${name}/SKILL.md`);
  if (data.name !== name) {
    throw new Error(`skills/${name}/SKILL.md name is ${JSON.stringify(data.name)}; it must match the folder name`);
  }
  if (name.length > MAX_NAME_LENGTH || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error(`skill name ${name} must be lowercase letters, numbers, and hyphens, at most ${MAX_NAME_LENGTH} characters`);
  }
  if (typeof data.description !== "string" || data.description.trim() === "") {
    throw new Error(`skills/${name}/SKILL.md has no description`);
  }
  if (data.description.length > MAX_DESCRIPTION_LENGTH) {
    throw new Error(`skills/${name}/SKILL.md description is ${data.description.length} characters; the limit is ${MAX_DESCRIPTION_LENGTH}`);
  }
}

// The zip entries for one skill: a directory entry for each folder, then its
// files, all under "<name>/".
export function skillEntries(name, skillDir) {
  const files = listFiles(skillDir);
  checkSkill(name, skillDir, files);
  const entries = [];
  const folders = new Set([""]);
  let bytes = 0;
  for (const file of files) {
    const parts = file.split("/");
    for (let depth = 1; depth < parts.length; depth += 1) {
      const folder = parts.slice(0, depth).join("/");
      if (!folders.has(folder)) {
        folders.add(folder);
        entries.push({ name: `${name}/${folder}/`, content: Buffer.alloc(0), stored: true });
      }
    }
    const content = fs.readFileSync(path.join(skillDir, ...parts));
    bytes += content.length;
    entries.push({ name: `${name}/${file}`, content });
  }
  if (bytes > MAX_SKILL_BYTES) {
    throw new Error(`skills/${name} is ${bytes} bytes; claude.ai accepts at most ${MAX_SKILL_BYTES}`);
  }
  return [{ name: `${name}/`, content: Buffer.alloc(0), stored: true }, ...entries];
}

// A file name an earlier build could have written: a kebab-case skill name
// and .zip. Release archives (story-skills_<version>_<os>_<arch>.zip) never
// match, so the binaries the workflow packs beside the zips are left alone.
const SKILL_ZIP_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.zip$/;

const MANIFEST = ".story-skill-zips.json";

// A name or even a matching SKILL.md inside the zip cannot tell us who
// wrote it. Only remove unchanged files recorded by the previous build.
function fingerprint(file) {
  const hash = createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(65536);
    let count;
    while ((count = fs.readSync(fd, buffer)) > 0) {
      hash.update(buffer.subarray(0, count));
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

// Writes <name>.zip for every skill and all-skills.zip, removes the zip of
// any skill that no longer exists, and returns the file names written.
export function buildSkillZips(skillsDir, out) {
  const names = skillNames(skillsDir);
  if (names.length === 0) {
    throw new Error(`no skills found in ${skillsDir}`);
  }
  // Check every skill before writing any zip.
  const skills = names.map((name) => ({ name, entries: skillEntries(name, path.join(skillsDir, name)) }));
  fs.mkdirSync(out, { recursive: true });
  const written = [...names.map((name) => `${name}.zip`), ALL_SKILLS_ZIP];
  const manifest = path.join(out, MANIFEST);
  const previous = fs.lstatSync(manifest, { throwIfNoEntry: false });
  if (previous && !previous.isFile()) {
    throw new Error(`expected a regular file at ${manifest}`);
  }
  const hashes = previous ? JSON.parse(fs.readFileSync(manifest, "utf8")) : {};
  // Both archives use the same buffers. Compress each file only once.
  const compressed = new WeakMap();
  const compress = (content) => {
    if (!compressed.has(content)) compressed.set(content, deflateRaw(content));
    return compressed.get(content);
  };
  const write = (name, entries) => writeZip(path.join(out, name), entries, {}, undefined, compress);
  try {
    for (const { name, entries } of skills) {
      const file = `${name}.zip`;
      write(file, entries);
      try {
        hashes[file] = fingerprint(path.join(out, file));
      } catch (error) {
        // Replacing a write-only archive preserves its mode.
        if (error.code !== "EACCES" && error.code !== "EPERM") throw error;
        delete hashes[file];
      }
    }
    write(ALL_SKILLS_ZIP, skills.flatMap((skill) => skill.entries));
    for (const [file, hash] of Object.entries(hashes)) {
      if (!SKILL_ZIP_PATTERN.test(file) || written.includes(file)) continue;
      const target = path.join(out, file);
      try {
        if (fs.lstatSync(target, { throwIfNoEntry: false })?.isFile() && fingerprint(target) === hash) {
          fs.rmSync(target);
        }
      } catch (error) {
        // Keep the record so a later build can retry after permissions change.
        if (error.code === "EACCES" || error.code === "EPERM" || error.code === "EBUSY") continue;
        throw error;
      }
      delete hashes[file];
    }
  } finally {
    // An earlier archive can succeed even when a later one fails.
    writeFile(manifest, JSON.stringify(hashes) + "\n");
  }
  return written;
}

export function parseArgs(argv) {
  const options = { out: path.join(repoRoot, "dist", "skills") };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      if (argv[index + 1] === undefined) {
        throw new Error("--out needs a folder");
      }
      options.out = path.resolve(argv[++index]);
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  return options;
}

if (isMain(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    for (const file of buildSkillZips(path.join(repoRoot, "skills"), options.out)) {
      console.log(`Built ${path.join(options.out, file)}`);
    }
  } catch (error) {
    console.error(`build-skill-zips: ${error.message}`);
    process.exit(1);
  }
}
