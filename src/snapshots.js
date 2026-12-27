import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { MAX_READ_BYTES, assertSafeProjectDirectory, assertWriteAllowed, contentHash, currentText, decodeUtf8, fileIdentity, forgetChanges, lstatIfExists, projectPath, readFileBytes, readTextFile, recordReplacement, removeDirectory, removeFile, syncFolder, writeFile } from "./files.js";
import { kebabCase } from "./markdown.js";
import { formatNumber } from "./compare.js";
import { shellWord } from "./report.js";
import { plural } from "./plural.js";
import { EXIT_CODES, exitCodeFor, refusedError, usageError } from "./exit-codes.js";
import { outputText, warn } from "./findings.js";
import { reindexProject } from "./mutate.js";
import { MAX_SCAN_DEPTH, MAX_SCAN_FILES, PROJECT_DIRECTORIES, assertProjectParses, fileErrorFinding, markdownFiles, relativePathError, requireStoryFile, scanProject } from "./scan.js";

// Named snapshots: `story snapshot <name>` copies the project's markdown to
// .snapshots/<name>/, so a writer without git can keep a draft and compare
// with it later (`story compare --snapshot <name>`). Every scan skips
// dot-folders, so a snapshot is never read as part of the project.
export const SNAPSHOTS_DIR = ".snapshots";
export const SNAPSHOT_MANIFEST = "snapshot.json";

// The ordinary text limit covers the metadata. Allow every scanned path
// too, with up to 255 characters per component, six bytes per JSON escape,
// a slash per component and 80 bytes for the SHA-256 and JSON punctuation.
const MAX_INVENTORY_BYTES = MAX_SCAN_FILES * ((MAX_SCAN_DEPTH + 1) * (255 * 6 + 1) + 80);
export const MAX_MANIFEST_BYTES = MAX_READ_BYTES + MAX_INVENTORY_BYTES;

function readManifest(file) {
  return decodeUtf8(readFileBytes(file, MAX_MANIFEST_BYTES), file);
}

// Written into .snapshots/ when a snapshot makes the folder: a snapshot
// copies every markdown file, including ones the project's .gitignore keeps
// out of git, so the copies stay out too unless the writer deletes it.
export const SNAPSHOTS_GITIGNORE = ".gitignore";
const SNAPSHOTS_GITIGNORE_TEXT = "# Snapshots copy every markdown file, including ones git ignores, so git\n# ignores them. Delete this file to commit your snapshots.\n*\n";

const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// The folder name for a snapshot: `id` when given, else the kebab-case form
// of the name ("Before the line edit" is before-the-line-edit). A name with
// a letter no folder name can spell (Chinese, Arabic, Hebrew, and the other
// scripts kebabCase drops) needs `id`, so "初稿 v2" and "改稿 v2" never
// share the folder v2.
export function snapshotId(name, id) {
  const text = String(name ?? "").trim();
  if (text === "") {
    throw usageError("story snapshot needs a name, such as story snapshot \"before line edit\"");
  }
  if (id !== undefined) {
    const explicit = String(id).trim();
    if (!KEBAB_ID.test(explicit)) {
      throw usageError(`Snapshot --id must be kebab-case, such as first-draft: got ${explicit}`);
    }
    return explicit;
  }
  const unspelled = [...text].filter((character) => /[\p{L}\p{N}]/u.test(character) && character !== "\u02bc" && kebabCase(character) === "");
  const derived = kebabCase(text);
  if (unspelled.length > 0 || derived === "") {
    const reason = unspelled.length > 0 ? `has letters a folder name cannot spell (${unspelled.slice(0, 3).join("")})` : "has no letters or digits to name its folder";
    throw usageError(`Snapshot name ${text} ${reason}: add --id <kebab-id>, such as --id first-draft`);
  }
  return derived;
}

// <prefix><n> for a snapshot a command takes to keep the project as it was
// (before-restore-<id>-<n>, before-import-<n>): one more than the highest n
// a snapshot with that prefix has, so each run keeps its own and later ones
// number higher. A number of more than 15 digits, too long to add one to
// exactly, counts for nothing, and a name already taken is passed over.
// Only a real .snapshots/ folder is read; a symlink or a file there is
// refused when the snapshot is written.
export function nextSnapshotId(root, prefix) {
  const folder = path.join(path.resolve(root), SNAPSHOTS_DIR);
  const taken = new Set(lstatIfExists(folder)?.isDirectory() ? fs.readdirSync(folder) : []);
  let next = 1;
  for (const name of taken) {
    const rest = name.startsWith(prefix) ? name.slice(prefix.length) : "";
    if (/^[1-9]\d{0,14}$/.test(rest)) {
      next = Math.max(next, Number(rest) + 1);
    }
  }
  while (taken.has(`${prefix}${next}`)) {
    next += 1;
  }
  return `${prefix}${next}`;
}

// A case-insensitive disk can find draft under a renamed folder Draft.
// Replacing its contents would leave a manifest with the wrong folder ID.
export function assertSnapshotSpelling(target) {
  const id = path.basename(target);
  if (!fs.readdirSync(path.dirname(target)).includes(id)) {
    throw refusedError(`Cannot replace snapshot ${id}: its folder has a different spelling. Choose another name`);
  }
}

// Saves every markdown file a scan reads (the files `markdownFiles` walks:
// not dist/, node_modules/, dot-folders, or nested projects) to
// .snapshots/<id>/ under the same paths, with a snapshot.json manifest. An
// existing snapshot is refused unless `force`, which replaces it whole.
export function snapshotProject(root, options = {}) {
  const id = snapshotId(options.name, options.id);
  const project = scanProject(root);
  // A chapter that fails to parse would be missing from the word count, and
  // from a later comparison. The safety copy a restore takes first keeps
  // the project in whatever state it is: its counts leave out a file that
  // does not parse, but every markdown file is copied.
  if (!options.unparsed) {
    assertProjectParses(project, "take a snapshot", undefined, { includeFile: true });
  }
  const projectRoot = project.root;
  // A .snapshots that is a symlink or a file is refused, as --list and
  // --restore refuse it, before anything is looked up through it: Windows
  // finds no file under a file where other systems fail the lookup.
  const folder = path.join(projectRoot, SNAPSHOTS_DIR);
  const madeFolder = lstatIfExists(folder) === null;
  if (!madeFolder) {
    assertSafeProjectDirectory(folder, projectRoot);
  }
  const target = path.join(folder, id);
  const existing = lstatIfExists(target);
  if (existing && !options.force) {
    throw refusedError(`Snapshot ${id} already exists in ${SNAPSHOTS_DIR}/${id}: choose another name, or add --force to replace it`);
  }
  assertWriteAllowed(target);
  if (existing) {
    assertSnapshotSpelling(target);
    return replaceSnapshot(project, target, id, options);
  }
  try {
    if (madeFolder) {
      writeFile(path.join(folder, SNAPSHOTS_GITIGNORE), SNAPSHOTS_GITIGNORE_TEXT, { root: projectRoot });
    }
    const manifest = writeSnapshot(project, target, id, options);
    return { ...manifest, dir: `${SNAPSHOTS_DIR}/${id}`, replaced: false, warnings: [] };
  } catch (error) {
    fs.rmSync(target, { recursive: true, force: true });
    // A .snapshots/ folder this snapshot made goes too, unless something
    // else is in it now.
    if (madeFolder) {
      fs.rmSync(path.join(folder, SNAPSHOTS_GITIGNORE), { force: true });
      try {
        fs.rmdirSync(folder);
      } catch {
        // Not empty, or already gone.
      }
    }
    // What was put back is as it was before, so the failure reports none of it.
    forgetChanges(madeFolder ? folder : target);
    throw error;
  }
}

// Directory rename cannot replace a nonempty directory portably. Build
// the entire copy first, then keep the original until publication succeeds.
function replaceSnapshot(project, target, id, options) {
  const folder = path.dirname(target);
  const previous = snapshotFiles(target, project.root);
  const work = fs.mkdtempSync(path.join(folder, `.${id}.story-`));
  const staged = path.join(work, "new");
  const backup = path.join(work, "old");
  const warnings = [];
  let publishError;
  try {
    const manifest = writeSnapshot(project, staged, id, options);
    assertSafeProjectDirectory(target, project.root);
    assertSafeProjectDirectory(work, project.root);
    assertSafeProjectDirectory(staged, project.root);
    // Restore child permissions before restricting their parents.
    for (const directory of [...previous.directories].reverse()) {
      const copy = path.join(staged, path.relative(target, directory));
      try {
        if (!lstatIfExists(copy)?.isDirectory()) continue;
      } catch (error) {
        // A former parent folder can now be a Markdown file.
        if (error.code === "ENOTDIR") continue;
        throw error;
      }
      fs.chmodSync(copy, fs.statSync(directory).mode & 0o777);
    }
    fs.renameSync(target, backup);
    try {
      fs.renameSync(staged, target);
    } catch (error) {
      publishError = error;
      fs.renameSync(backup, target);
      publishError = undefined;
      throw error;
    }
    syncFolder(folder);
    recordReplacement(staged, target, previous);
    return { ...manifest, dir: `${SNAPSHOTS_DIR}/${id}`, replaced: true, warnings };
  } catch (error) {
    forgetChanges(staged);
    if (publishError) {
      throw refusedError(`Cannot publish snapshot ${id} (${publishError.message}). Cannot put snapshot ${id} back (${error.message}). Move ${projectPath(project.root, backup)} back to ${SNAPSHOTS_DIR}/${id} when the destination is free`);
    }
    throw error;
  } finally {
    if (!publishError) {
      try {
        fs.rmSync(work, { recursive: true, force: true });
      } catch {
        warnings.push(snapshotLeftover(work, id, false));
      }
    }
  }
}

function snapshotLeftover(work, id, legacy) {
  const dir = `${SNAPSHOTS_DIR}/${path.basename(work)}`;
  if (!legacy && !fs.existsSync(path.join(work, "old"))) {
    return warn("interrupted-write", `Snapshot replacement left ${dir}. After the command stops, check ${SNAPSHOTS_DIR}/${id} before removing this work folder.`, dir);
  }
  const old = legacy ? dir : `${dir}/old`;
  return warn("interrupted-write", `Snapshot replacement left ${dir}. After the command stops, verify ${old} before using it. It may be incomplete. Keep any current copy safe and recover only a verified copy to ${SNAPSHOTS_DIR}/${id}.`, dir);
}

function readSnapshotText(root, file) {
  try {
    return readTextFile(file);
  } catch (error) {
    const failure = relativePathError(error, file, root);
    const finding = fileErrorFinding(projectPath(root, file), failure);
    failure.message = finding.message;
    failure.diagnosticFile = finding.file;
    throw failure;
  }
}

// Each copy keeps its source's permissions, with read and write for its
// owner, so a file only its owner may read stays that way. The counts leave
// out a file that does not parse (one a safety snapshot keeps); `unparsed`
// says how many there are.
function writeSnapshot(project, target, id, options) {
  const projectRoot = project.root;
  const files = markdownFiles(projectRoot);
  const manifestPath = path.join(target, SNAPSHOT_MANIFEST);
  const sha256 = Object.create(null);
  for (const file of files) {
    const copy = path.join(target, path.relative(projectRoot, file));
    const text = readSnapshotText(projectRoot, file);
    writeFile(copy, text, { root: projectRoot, mode: (fs.statSync(file).mode & 0o777) | 0o600 });
    sha256[projectPath(projectRoot, file)] = contentHash(text);
  }
  const unparsed = new Set((project.fileErrors ?? []).map((error) => String(error.file).replace(/\\/g, "/")).filter((file) => Object.hasOwn(sha256, file))).size;
  const characters = project.unit?.name === "characters";
  const manifest = {
    name: String(options.name).trim(),
    id,
    created: (options.now ?? new Date()).toISOString(),
    chapters: project.chapters.length,
    words: project.chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0),
    ...(characters ? { characters: project.chapters.reduce((sum, chapter) => sum + chapter.count, 0) } : {}),
    files: files.length,
    ...(unparsed > 0 ? { unparsed } : {})
  };
  // Keep private paths out of the command result. A backup must fit the
  // same limit at creation as it will at lookup and restore.
  const contents = `${JSON.stringify({ ...manifest, version: 2, sha256 }, null, 2)}\n`;
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_READ_BYTES || Buffer.byteLength(contents) > MAX_MANIFEST_BYTES) {
    throw refusedError(`Cannot save snapshot ${id}: snapshot.json exceeds the size limit for metadata or file hashes`);
  }
  writeFile(manifestPath, contents, { root: projectRoot, mode: 0o600 });
  return manifest;
}

// The files under an existing snapshot folder, which must be a real folder
// inside the project.
function snapshotFiles(directory, root) {
  assertSafeProjectDirectory(path.dirname(directory), root);
  assertSafeProjectDirectory(directory, root);
  const files = [];
  const directories = new Set();
  const walk = (folder) => {
    directories.add(folder);
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(directory);
  return { files, directories };
}

// The project's snapshots, oldest first, each as its manifest says. A
// folder without a readable manifest is still listed, by its folder name.
export function listSnapshots(root, { withHash = false } = {}) {
  const projectRoot = path.resolve(root);
  requireStoryFile(projectRoot);
  const folder = path.join(projectRoot, SNAPSHOTS_DIR);
  const warnings = [];
  if (lstatIfExists(folder) === null) {
    return { ok: true, errors: [], warnings, snapshots: [] };
  }
  assertSafeProjectDirectory(folder, projectRoot);
  const entries = fs.readdirSync(folder, { withFileTypes: true });
  for (const entry of entries) {
    const match = /^\.([a-z0-9-]+)\.story-(?:[a-zA-Z0-9_-]{6}|(\d+\.backup))$/.exec(entry.name);
    if (entry.isDirectory() && match) warnings.push(snapshotLeftover(path.join(folder, entry.name), match[1], !!match[2]));
  }
  const snapshots = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => {
      const blank = { name: entry.name, id: entry.name, created: null, chapters: null, words: null };
      try {
        const text = readManifest(path.join(folder, entry.name, SNAPSHOT_MANIFEST));
        const manifest = JSON.parse(text);
        return {
          ...blank,
          ...(withHash ? { manifestHash: contentHash(text) } : {}),
          ...(typeof manifest.name === "string" && manifest.name.trim() ? { name: manifest.name } : {}),
          ...(typeof manifest.created === "string" ? { created: manifest.created } : {}),
          ...(Number.isInteger(manifest.chapters) ? { chapters: manifest.chapters } : {}),
          ...(Number.isInteger(manifest.words) ? { words: manifest.words } : {}),
          ...(Number.isInteger(manifest.characters) ? { characters: manifest.characters } : {}),
          ...(Number.isInteger(manifest.unparsed) ? { unparsed: manifest.unparsed } : {})
        };
      } catch {
        return blank;
      }
    })
    .sort(bySnapshotAge);
  return { ok: true, errors: [], warnings, snapshots };
}

// Oldest first by the manifest's ISO time, a snapshot with none last, then
// by id, compared by code unit so the order is the same in every locale.
function bySnapshotAge(a, b) {
  const order = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
  if ((a.created === null) !== (b.created === null)) {
    return a.created === null ? 1 : -1;
  }
  return order(a.created ?? "", b.created ?? "") || order(a.id, b.id);
}

// The folder of an existing snapshot, for compare --snapshot: `value` is
// its name as given when it was taken, its id, or a name with that id.
export function existingSnapshot(root, value, { withHash = false } = {}) {
  const projectRoot = path.resolve(root);
  const text = String(value).trim();
  const { snapshots, warnings } = listSnapshots(projectRoot, { withHash });
  let derived = null;
  try {
    derived = snapshotId(text);
  } catch {
    // A name only an exact match finds.
  }
  let found = snapshots.find((snapshot) => snapshot.id === text);
  if (!found) {
    // Between the two renames an exact id can temporarily disappear.
    // Never substitute another snapshot whose display name matches it.
    const live = new Set(snapshots.map((snapshot) => snapshot.id));
    for (const warning of warnings) {
      const id = path.basename(warning.file).split(".")[1];
      if (live.has(id)) continue;
      if (id === text || id === derived) throw refusedError(warning.message);
      // A custom id need not resemble its display name. If the old
      // manifest is unreadable, only an exact live id is unambiguous.
      const work = path.join(projectRoot, warning.file);
      const backup = work.endsWith(".backup") ? work : path.join(work, "old");
      try {
        assertSafeProjectDirectory(work, projectRoot);
        if (!lstatIfExists(backup)) continue;
        assertSafeProjectDirectory(backup, projectRoot);
        const { name } = JSON.parse(readManifest(path.join(backup, SNAPSHOT_MANIFEST)));
        if (typeof name === "string" && name.trim() && name !== text) continue;
      } catch {
        // Use the recovery instructions from the listing.
      }
      throw refusedError(warning.message);
    }
    const named = snapshots.filter((snapshot) => snapshot.name === text);
    if (named.length > 1) {
      throw usageError(`Several snapshots are named ${text}: choose an id from ${named.map((snapshot) => snapshot.id).join(", ")}`);
    }
    found = named[0] ?? snapshots.find((snapshot) => snapshot.id === derived);
  }
  if (found === undefined) {
    const list = snapshots.length === 0 ? "this project has none yet (story snapshot <name> takes one)" : `story snapshot --list shows them: ${snapshots.map((snapshot) => snapshot.id).join(", ")}`;
    throw usageError(`No snapshot named ${text}: ${list}`);
  }
  const directory = path.join(projectRoot, SNAPSHOTS_DIR, found.id);
  assertSafeProjectDirectory(directory, projectRoot);
  return { directory, id: found.id, manifestHash: found.manifestHash };
}

// story snapshot --restore <name>: puts the project's markdown back as the
// snapshot holds it. Every markdown file in the snapshot is written back
// (one that is already the same is left alone), and every markdown file a
// scan reads that the snapshot lacks is deleted, with each folder that
// leaves empty. Those are the files a snapshot copies, so dist/,
// .snapshots/ and other dot-folders, nested projects, and files that are
// not markdown are never touched. Before any change the project as it is is
// saved as snapshot before-restore-<id>-<n>, so the restore can itself be
// undone, and a restore that fails part way names it. The registries are
// rebuilt afterwards when every restored file parses. What changes is
// planRestore's plan: `plan` passes one already read (a --dry-run reads it
// from the project and runs it on its copy), and `identity` stands in for
// fileIdentity in tests.
export function restoreSnapshot(root, options = {}) {
  const projectRoot = path.resolve(root);
  requireStoryFile(projectRoot);
  const plan = options.plan ?? planRestore(projectRoot, options.name, options);
  const { id, name, verified } = plan;
  const directory = path.join(projectRoot, SNAPSHOTS_DIR, id);
  const restored = { name, id, verified };
  if (options.only !== undefined) restored.only = options.only;
  let parses = true;
  if (plan.writes.length === 0 && plan.deletes.length === 0) {
    return { restored, safety: null, created: [], updated: [], deleted: [], removedFolders: [], reindexed: false, warnings: [] };
  }

  const safetyId = nextSafetyId(projectRoot, id);
  const safety = snapshotProject(projectRoot, { name: safetyId, id: safetyId, now: options.now, unparsed: true });
  const at = (relative) => path.join(projectRoot, ...relative.split("/"));
  const done = { created: [], updated: [], deleted: [], removedFolders: [] };
  const warnings = [];
  try {
    for (const write of plan.writes) {
      writeFile(at(write.path), write.text, { root: projectRoot, unchangedFrom: write.original, mode: write.mode });
      done[write.created ? "created" : "updated"].push(write.path);
    }
    for (const file of plan.deletes) {
      removeFile(at(file.path), { root: projectRoot, unchangedFrom: file.original });
      done.deleted.push(file.path);
    }
    done.removedFolders = removeEmptiedFolders(projectRoot, plan.folders, warnings);
    // A safety snapshot may contain an unparseable chapter. For a
    // partial restore check the combined project, not the saved book.
    try {
      assertProjectParses(scanProject(restored.only ? projectRoot : directory), "rebuild the registries");
    } catch (error) {
      parses = false;
      if (restored.only) restored.reindexError = error.message;
    }
    if (parses) {
      reindexProject(projectRoot);
    }
  } catch (error) {
    const changed = done.created.length + done.updated.length + done.deleted.length;
    const state = changed === 0 ? "no file was restored" : `the project is part restored (${changed} of ${plan.writes.length + plan.deletes.length} files changed)`;
    const code = exitCodeFor(error);
    const undo = changed === 0 ? "" : `: ${restoreUndo(safetyId, restored, done.created.length, options.pathFlag)} puts it back`;
    throw Object.assign(new Error(`Restoring snapshot ${id} stopped: ${error.message}\n${state[0].toUpperCase()}${state.slice(1)}. Snapshot ${safetyId} holds the project as it was before${undo}`), {
      exitCode: code === EXIT_CODES.findings ? EXIT_CODES.refused : code
    });
  }
  return { restored, safety: { id: safety.id, dir: safety.dir }, ...done, reindexed: parses, warnings };
}

// What restoring snapshot `name` changes, read from the project without
// changing anything: { id, name, writes: [{ path, text, created, original, mode }],
// deletes: [{ path, original }], folders, verified }, every path relative to the
// project and spelled as the project spells it, and `original` the text
// the change replaces (null for none), so one saved meanwhile is refused.
// Each snapshot file goes to the project file its path reaches, which a
// folder that ignores letter case (macOS and Windows by default, a
// casefold folder on Linux) finds under another spelling: the snapshot's
// Notes.md is then the project's notes.md, and its chapters/ the project's
// Chapters/. That file is written under the project's spelling and never
// deleted as one the snapshot lacks (#581). A refusal comes before
// anything changes.
export function planRestore(root, name, { identity = fileIdentity, only } = {}) {
  const projectRoot = path.resolve(root);
  const sources = restoreSources(projectRoot, name, only);
  const { id, saved } = sources;
  const { name: savedName, hashes } = restoreInventory(sources, only);
  const spell = projectSpelling(projectRoot, identity, id);
  const writes = [];
  const reached = new Map();
  for (const [relative, source] of saved) {
    const spelled = spell(relative);
    if (reached.has(spelled)) {
      throw restoreRefusal(id, `its ${reached.get(spelled)} and ${relative} are one file in this project (${spelled}), whose folder does not tell the two spellings apart`);
    }
    reached.set(spelled, relative);
    const target = path.join(projectRoot, ...spelled.split("/"));
    const text = readSnapshotText(projectRoot, source);
    // Verify the very text the plan will write, even on a no-op restore.
    if (hashes && hashes.get(relative) !== contentHash(text)) {
      throw restoreRefusal(id, `${relative} differs from its saved SHA-256 hash`);
    }
    const existing = lstatIfExists(target);
    // A file that cannot be read as text (swapped for a symlink or a FIFO
    // since the check, say) is written rather than followed or read whole.
    const current = existing?.isFile() ? currentText(target) : null;
    if (current === text) {
      continue;
    }
    // The text read here is the one replaced, so an edit saved meanwhile
    // stops the restore rather than being lost.
    const mode = existing === null ? fs.statSync(source).mode & 0o777 : undefined;
    writes.push({ path: spelled, text, created: existing === null, original: current, mode });
  }
  const deletes = only !== undefined ? [] : markdownFiles(projectRoot)
    .map((file) => projectPath(projectRoot, file))
    .filter((file) => !reached.has(file))
    .map((file) => ({ path: file, original: readSnapshotText(projectRoot, path.join(projectRoot, ...file.split("/"))) }));
  const folders = emptiedFolders(projectRoot, deletes.map((file) => file.path), writes, identity);
  return { id, name: savedName, verified: hashes !== null, writes, deletes, folders };
}

// Both filenames and manifest keys can contain line breaks. Keep every
// refusal on one line even when the outer CLI message permits several.
function restoreRefusal(id, reason) {
  return refusedError(outputText(`Cannot restore snapshot ${id}: ${reason}. Nothing was changed`));
}

// A missing copy must not become an instruction to delete the live file.
// Manifest keys are for comparison only. Only the scan supplies paths to open.
function restoreInventory({ directory, id, saved, manifestHash }, only) {
  const invalid = () => restoreRefusal(id, `snapshot.json is missing, unreadable or invalid`);
  let manifest, text;
  try {
    text = readManifest(path.join(directory, SNAPSHOT_MANIFEST));
    manifest = JSON.parse(text);
  } catch {
    throw invalid();
  }
  // The lookup chose this folder by its display name or ID. A sync tool
  // may have replaced it under that same ID during the scan.
  if (contentHash(text) !== manifestHash) {
    throw restoreRefusal(id, `snapshot.json changed during lookup`);
  }
  if (!Number.isInteger(manifest?.files) || manifest.files < 1 || typeof manifest.name !== "string" ||
      manifest.id !== id || typeof manifest.created !== "string" ||
      !Number.isInteger(manifest.chapters) || !Number.isInteger(manifest.words)) {
    throw invalid();
  }
  const { name, version, sha256, files } = manifest;
  if (version === undefined && sha256 === undefined) {
    // Older manifests recorded a count but no paths or hashes.
    if (only === undefined && files !== saved.size) {
      throw restoreRefusal(id, `snapshot.json lists ${files} files but the snapshot holds ${saved.size}`);
    }
    // Legacy --id allowed a blank display name. Use its folder ID.
    return { name: name.trim() || id, hashes: null };
  }
  if (version !== 2 || !name.trim() || !sha256 || typeof sha256 !== "object" || Array.isArray(sha256)) throw invalid();
  const hashes = new Map(Object.entries(sha256));
  if (hashes.size !== files) throw invalid();
  if (only === undefined) {
    for (const file of hashes.keys()) {
      if (!saved.has(file)) {
        throw restoreRefusal(id, `the snapshot lacks ${file} listed in snapshot.json`);
      }
    }
  }
  for (const file of saved.keys()) {
    if (!hashes.has(file)) {
      throw restoreRefusal(id, `snapshot.json does not list ${file}`);
    }
  }
  return { name, hashes };
}

// Spells a snapshot path as the project does. A part its folder lists as
// written is kept; otherwise, when a lookup of it finds something there,
// it becomes the listed name that is the same file. No rule for folding
// letters is assumed (Unicode case, normalization, a case-sensitive folder
// inside a case-insensitive volume): each folder answers for itself. A
// part with nothing there yet, and every part after it, is kept as written.
function projectSpelling(projectRoot, identity, id) {
  const listings = new Map();
  const identities = new Map();
  const listing = (folder) => {
    if (!listings.has(folder)) {
      listings.set(folder, lstatIfExists(folder)?.isDirectory() ? fs.readdirSync(folder).sort() : null);
    }
    return listings.get(folder);
  };
  const identityOf = (file) => {
    if (!identities.has(file)) {
      identities.set(file, identity(file));
    }
    return identities.get(file);
  };
  return (relative) => {
    const parts = relative.split("/");
    let folder = projectRoot;
    for (let index = 0; index < parts.length; index += 1) {
      const names = listing(folder);
      if (names === null) {
        break;
      }
      if (!names.includes(parts[index])) {
        const found = identityOf(path.join(folder, parts[index]));
        if (found === null) {
          break;
        }
        const same = names.filter((name) => identityOf(path.join(folder, name)) === found);
        if (same.length !== 1) {
          throw restoreRefusal(id, `the project finds ${relative} under another spelling, but cannot tell which of its files that is${same.length > 1 ? ` (${same.join(", ")})` : ""}`);
        }
        parts[index] = same[0];
      }
      folder = path.join(folder, parts[index]);
    }
    return parts.join("/");
  };
}

// The folders init makes, and the folders above them: a restore that
// empties one keeps it, as a new project has it.
const PROJECT_FOLDERS = [...new Set(PROJECT_DIRECTORIES.flatMap(foldersOf).concat(PROJECT_DIRECTORIES))];

// The folders above a project path: a/b/c.md is in a and a/b.
function foldersOf(relative) {
  const parts = relative.split("/").slice(0, -1);
  return parts.map((_, depth) => parts.slice(0, depth + 1).join("/"));
}

// The folders a restore's deletes leave empty, deepest first: each folder
// above a deleted file whose every entry is a deleted file or a folder
// emptied too, and that no write puts a file in. The listing is the
// project's own, so a hidden folder or a nested project, which a --dry-run
// copy leaves out, keeps its folder in the preview too. A folder init makes
// stays, under any spelling that reaches it.
function emptiedFolders(projectRoot, deletes, writes, identity) {
  const at = (relative) => path.join(projectRoot, ...relative.split("/"));
  const deleted = new Set(deletes);
  const receiving = new Set(writes.flatMap((write) => foldersOf(write.path)));
  const kept = new Set(PROJECT_FOLDERS.map((folder) => identity(at(folder))).filter((found) => found !== null));
  const emptied = new Set();
  const depth = (folder) => folder.split("/").length;
  const candidates = [...new Set(deletes.flatMap(foldersOf))].sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const folder of candidates) {
    if (receiving.has(folder) || kept.has(identity(at(folder)))) {
      continue;
    }
    if (fs.readdirSync(at(folder)).every((name) => deleted.has(`${folder}/${name}`) || emptied.has(`${folder}/${name}`))) {
      emptied.add(folder);
    }
  }
  return [...emptied];
}

// Removes the folders the plan found the deletes would empty, deepest first,
// and returns those it removed. Each is checked again first, as a write
// checks its folder, so one swapped for a symlink stays, as does one
// something was saved into meanwhile. One that cannot be removed (no
// permission, or in use on Windows) is a warning, not a failure: every
// file is already restored.
function removeEmptiedFolders(projectRoot, folders, warnings) {
  const removed = [];
  for (const folder of folders) {
    const full = path.join(projectRoot, ...folder.split("/"));
    try {
      assertSafeProjectDirectory(full, projectRoot);
      if (fs.readdirSync(full).length === 0) {
        removeDirectory(full, { action: "rmdir" });
        removed.push(folder);
      }
    } catch (error) {
      warnings.push(warn("folder-not-removed", `Could not remove ${folder}/, which the restore left empty (${error.code ?? error.message}): delete it yourself if you do not need it`, folder));
    }
  }
  return removed;
}

// The snapshot's id and the markdown files a restore writes back, by their
// path in the snapshot, after checking the project can take each one: the
// snapshot must hold story.md, and no folder on the way to a file may be a
// symlink or a project of its own now. planRestore runs it on the real
// project, so a --dry-run refuses these too, though its copy leaves nested
// projects out.
function restoreSources(projectRoot, name, only) {
  const { directory, id, manifestHash } = existingSnapshot(projectRoot, name, { withHash: true });
  if (lstatIfExists(path.join(directory, "story.md"))?.isFile() !== true) {
    throw restoreRefusal(id, `${SNAPSHOTS_DIR}/${id} has no story.md, so it is not a whole project`);
  }
  const files = markdownFiles(directory, { only: only?.split("/") });
  const saved = new Map(files.map((file) => [projectPath(directory, file), file]));
  if (only !== undefined && !saved.has(only)) {
    throw usageError(`Snapshot ${id} has no file ${only}: give its exact project-relative path`, "only");
  }
  const checked = new Set();
  for (const relative of saved.keys()) {
    for (const folder of foldersOf(relative)) {
      if (checked.has(folder)) {
        continue;
      }
      checked.add(folder);
      const full = path.join(projectRoot, ...folder.split("/"));
      const stats = lstatIfExists(full);
      if (stats?.isSymbolicLink()) {
        throw restoreRefusal(id, `${folder}/ is a symlink, and ${relative} would be written through it`);
      }
      if (stats !== null && fs.existsSync(path.join(full, "story.md"))) {
        throw restoreRefusal(id, `${relative} would be written into ${folder}/, which is now a story project of its own`);
      }
    }
  }
  return { id, saved, directory, manifestHash };
}

// before-restore-<id>-<n>: one more than the highest n a safety snapshot of
// this id has, so each restore keeps its own and later ones number higher.
function nextSafetyId(projectRoot, id) {
  return nextSnapshotId(projectRoot, `before-restore-${id}-`);
}

// Keep follow-up commands in the same project, including in previews.
export function snapshotPathFlag(cwd, root) {
  const where = path.relative(cwd, root).split(path.sep).join("/");
  return where === "" ? "" : ` --path ${shellWord(/^[-~]/.test(where) ? "./" + where : where)}`;
}

// A file created by a partial restore did not exist in the safety
// snapshot. A whole-book undo would also revert unrelated later edits.
function restoreUndo(id, restored, created, pathFlag = "") {
  if (restored.only && created) return `remove the recovered file ${restored.only} and run story reindex${pathFlag}`;
  return `story snapshot --restore ${id}${restored.only ? ` --only ${shellWord(restored.only)}` : ""}${pathFlag}`;
}

export function formatRestore(result, pathFlag = "") {
  const note = verificationNote(result.restored);
  if (result.safety === null) {
    return `${note}${result.restored.only ?? "The project"} already matches snapshot ${result.restored.id}: nothing to restore\n`;
  }
  const lines = [
    `Saved the project as it was in snapshot ${result.safety.id} (${result.safety.dir}/)`,
    `Restored ${result.restored.only ? `${result.restored.only} from ` : ""}snapshot ${result.restored.id}: ${result.updated.length} updated, ${result.created.length} created, ${result.deleted.length} deleted (not in the snapshot)${result.removedFolders.length === 0 ? "" : `, ${plural(result.removedFolders.length, "folder")} removed (left empty)`}`,
    ...result.updated.map((file) => `  update  ${file}`),
    ...result.created.map((file) => `  create  ${file}`),
    ...result.deleted.map((file) => `  delete  ${file}`),
    ...result.removedFolders.map((folder) => `  rmdir   ${folder}`),
    ...(result.reindexed ? [] : result.restored.reindexError ? [`Registries not rebuilt: ${result.restored.reindexError}`] : [`Registries not rebuilt: some restored files do not parse. Fix them (story validate${pathFlag} lists them), then run story reindex${pathFlag}`]),
    `Undo it: ${restoreUndo(result.safety.id, result.restored, result.created.length, pathFlag)}`
  ];
  return `${note}${lines.join("\n")}\n`;
}

function verificationNote(restored) {
  return restored.verified ? "" : `Snapshot ${restored.id} is unverified: this older snapshot has no file hashes.\n`;
}

// What a --dry-run restore says above its list of changes.
export function formatRestorePreview(result) {
  if (result.safety === null) {
    return formatRestore(result);
  }
  const deleted = result.deleted.length === 0 ? "" : `; it would delete ${result.deleted.length === 1 ? "1 markdown file" : `${result.deleted.length} markdown files`} the snapshot does not have${result.removedFolders.length === 0 ? "" : `, and ${plural(result.removedFolders.length, "folder")} they leave empty`}`;
  return `${verificationNote(result.restored)}Restoring ${result.restored.only ? `${result.restored.only} from ` : ""}snapshot ${result.restored.id} would first save the project as snapshot ${result.safety.id}${deleted}\n`;
}

export function formatSnapshot(result, pathFlag = "") {
  const counts = [`${result.chapters} ${result.chapters === 1 ? "chapter" : "chapters"}`, `${formatNumber(result.words)} words`];
  if (result.characters !== undefined) {
    counts.push(`${formatNumber(result.characters)} characters`);
  }
  return `${result.replaced ? "Replaced" : "Saved"} snapshot ${result.id} in ${result.dir}/ (${counts.join(", ")}; ${result.files} ${result.files === 1 ? "file" : "files"}${unparsedNote(result)})\nCompare with it later: story compare --snapshot ${result.id}${pathFlag}\n`;
}

export function formatSnapshotList(report) {
  const warnings = report.warnings.map((warning) => `Warning: ${warning.message}\n`).join("");
  if (report.snapshots.length === 0) {
    return warnings + "No snapshots yet: story snapshot <name> takes one\n";
  }
  const lines = report.snapshots.map((snapshot) => {
    const when = snapshot.created === null ? "unknown date" : `${snapshot.created.slice(0, 16).replace("T", " ")} UTC`;
    const words = snapshot.words === null ? "? words" : `${formatNumber(snapshot.words)} words`;
    const chapters = snapshot.chapters === null ? "? chapters" : `${snapshot.chapters} ${snapshot.chapters === 1 ? "chapter" : "chapters"}`;
    const label = snapshot.name === snapshot.id ? snapshot.id : `${snapshot.id} (${snapshot.name})`;
    return `- ${label}: ${when}, ${chapters}, ${words}${unparsedNote(snapshot)}`;
  });
  return warnings + `Snapshots: ${report.snapshots.length}\n\n${lines.join("\n")}\n`;
}

// The files a snapshot holds that did not parse, so its counts leave out.
function unparsedNote(snapshot) {
  const count = snapshot.unparsed ?? 0;
  return count === 0 ? "" : `, ${count === 1 ? "1 file that did not parse, not counted" : `${count} files that did not parse, not counted`}`;
}
