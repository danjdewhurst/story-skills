import { describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { MAX_READ_BYTES } from "../src/files.js";
import { LOCK_FILE } from "../src/lock.js";
import { createEntity, createStoryProject } from "../src/story.js";
import { MAX_MANIFEST_BYTES, listSnapshots, nextSnapshotId, planRestore, restoreSnapshot, snapshotId, snapshotProject } from "../src/snapshots.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { CHMOD_IGNORED, git, makeTempDir, memoryIo, reusableFixture, treeSnapshot, whileWriting, writeMarkdown } from "./helpers.js";

const schema = JSON.parse(fs.readFileSync(RESULT_SCHEMA_PATH, "utf8"));

// Whether the temp folder's file system ignores letter case, as macOS and
// Windows do by default: the tests that rename a file only in case run on
// those CI jobs.
const IGNORES_CASE = (() => {
  const dir = makeTempDir();
  fs.writeFileSync(path.join(dir, "probe.md"), "");
  return fs.existsSync(path.join(dir, "PROBE.MD"));
})();

// Renames a file or folder to another letter case through a third name,
// since some file systems that ignore case (vfat on Linux) keep the old
// spelling on a rename straight to the new one.
function renameCase(from, to) {
  fs.renameSync(from, `${to}.renaming`);
  fs.renameSync(`${to}.renaming`, to);
}

// The device and inode a lookup of `file` finds, or null.
function identity(file) {
  const stats = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  return stats === undefined ? null : `${stats.dev}:${stats.ino}`;
}

// A file identity as a folder that ignores letter case gives it, on any file
// system: each part of `file` below `root` is found in its folder in any
// case. Injected into a restore, it stands in for macOS or Windows.
function caseless(root) {
  return (file) => {
    let found = root;
    for (const part of path.relative(root, file).split(path.sep)) {
      const names = fs.lstatSync(found, { throwIfNoEntry: false })?.isDirectory() ? fs.readdirSync(found) : [];
      const name = names.includes(part) ? part : names.find((entry) => entry.toLowerCase() === part.toLowerCase());
      if (name === undefined) {
        return null;
      }
      found = path.join(found, name);
    }
    return identity(found);
  };
}

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function writeChapter(root, number, body) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: Chapter ${number}\nnumber: ${number}\nstatus: draft`, `## Chapter Text\n\n${body}\n`);
}

const snapshotBook = reusableFixture("story-snapshot-", (cwd) => {
  const root = path.join(cwd, "book");
  createStoryProject({ cwd, title: "Snapshot Story", dir: root });
  createEntity(root, { kind: "character", name: "Ada Quill" });
  writeChapter(root, 1, "First paragraph.\n\nSecond paragraph.");
  writeChapter(root, 2, "Cut me later.");
  invoke(cwd, ["reindex", root]);
  invoke(cwd, ["wordcount", root, "--write"]);
});

function project() {
  const cwd = snapshotBook().copy;
  return { cwd, root: path.join(cwd, "book") };
}

// The same characters and chapters with no starter files: a snapshot copies
// a quarter of the files. A restore into it makes the registries, so a test
// of what is left afterwards takes project() instead.
function small() {
  const cwd = makeTempDir();
  const root = path.join(cwd, "book");
  writeMarkdown(path.join(root, "story.md"), "schema-version: 2\ntitle: Snapshot Story");
  writeMarkdown(path.join(root, "characters", "ada-quill.md"), "name: Ada Quill\nrole: supporting\nstatus: alive");
  writeChapter(root, 1, "First paragraph.\n\nSecond paragraph.");
  writeChapter(root, 2, "Cut me later.");
  return { cwd, root };
}

// The --json result, checked against the result schema.
function json(result) {
  const envelope = JSON.parse(result.out);
  expect(validateAgainstSchema(envelope, schema)).toEqual([]);
  return envelope;
}

describe("story snapshot", () => {
  test("duplicate names require an id before restore or compare", () => {
    const { root } = small();
    snapshotProject(root, { name: "Draft", id: "jan" });
    snapshotProject(root, { name: "Draft", id: "feb" });
    writeChapter(root, 1, "March.");
    const before = treeSnapshot(root);
    for (const args of [["snapshot", "--restore"], ["compare", "--snapshot"]]) {
      const result = invoke(root, [...args, "Draft"]);
      expect(result.code).toBe(2);
      expect(result.err).toContain("jan");
      expect(result.err).toContain("feb");
    }
    expect(treeSnapshot(root)).toEqual(before);
  });

  test("an exact snapshot id wins over another snapshot's name", () => {
    const { root } = small();
    snapshotProject(root, { name: "First", id: "one" });
    writeChapter(root, 1, "Second.");
    snapshotProject(root, { name: "one", id: "two" });
    expect(invoke(root, ["compare", "--snapshot", "one"]).out).toContain("Compared with snapshot one");
    expect(invoke(root, ["snapshot", "--restore", "one"]).out).toContain("Restored snapshot one");
  });

  test("snapshot links the first unreadable chapter and lists all failures", () => {
    const { root } = project();
    const files = ["chapters/chapter-01.md", "chapters/chapter-02.md"];
    for (const file of files) fs.writeFileSync(path.join(root, file), Buffer.from([0xe9]));
    const result = invoke(root, ["snapshot", "new", "--json"]);
    expect(result.code).toBe(3);
    const [error] = json(result).diagnostics;
    expect(error.file).toBe(files[0]);
    for (const file of files) expect(error.message).toContain(file);
    expect(result.out).not.toContain(root);
  });

  test("snapshot and restore identify unreadable markdown in JSON", () => {
    const { root } = small();
    snapshotProject(root, { name: "good" });
    fs.mkdirSync(path.join(root, "notes"));
    for (const file of ["notes/old.md", "chapters/chapter-01.md"]) {
      fs.writeFileSync(path.join(root, file), Buffer.from([0xe9]));
      for (const args of [["snapshot", "--restore", "good"], ["snapshot", "new"]]) {
        const result = invoke(root, [...args, "--json"]);
        expect(result.code).toBe(3);
        expect(json(result).diagnostics[0]).toMatchObject({ file, message: expect.stringContaining(`${file}: is not valid UTF-8`) });
        expect(result.out).not.toContain(root);
      }
      fs.rmSync(path.join(root, file));
    }
  });

  test("copies the project's markdown to .snapshots/<id>/ with a manifest", () => {
    const { cwd, root } = project();
    fs.mkdirSync(path.join(root, "dist"));
    fs.writeFileSync(path.join(root, "dist", "book.md"), "built\n");
    const result = invoke(cwd, ["snapshot", "Before Line Edit", "--path", root]);
    expect(result.code).toBe(0);
    expect(result.out).toBe("Saved snapshot before-line-edit in .snapshots/before-line-edit/ (2 chapters, 7 words; 16 files)\nCompare with it later: story compare --snapshot before-line-edit --path book\n");
    const dir = path.join(root, ".snapshots", "before-line-edit");
    expect(fs.readFileSync(path.join(dir, "chapters", "chapter-01.md"), "utf8")).toBe(fs.readFileSync(path.join(root, "chapters", "chapter-01.md"), "utf8"));
    expect(fs.existsSync(path.join(dir, "story.md"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "characters", "ada-quill.md"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "dist"))).toBe(false);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "snapshot.json"), "utf8"));
    expect(manifest).toMatchObject({ name: "Before Line Edit", id: "before-line-edit", chapters: 2, words: 7, files: 16 });
    expect(Number.isNaN(Date.parse(manifest.created))).toBe(false);
    expect(manifest.version).toBe(2);
    expect(Object.keys(manifest.sha256)).toHaveLength(manifest.files);
    for (const [file, hash] of Object.entries(manifest.sha256)) {
      expect(hash).toBe(createHash("sha256").update(fs.readFileSync(path.join(dir, file))).digest("hex"));
    }
    if (!CHMOD_IGNORED) expect(fs.statSync(path.join(dir, "snapshot.json")).mode & 0o777).toBe(0o600);
  });

  test("refuses to overwrite a snapshot without --force, and --force replaces it whole", () => {
    const { cwd, root } = small();
    expect(invoke(cwd, ["snapshot", "draft", "--path", root]).code).toBe(0);
    const refused = invoke(cwd, ["snapshot", "Draft", "--path", root]);
    expect(refused.code).toBe(4);
    expect(refused.err).toContain("Snapshot draft already exists in .snapshots/draft: choose another name, or add --force to replace it");

    fs.rmSync(path.join(root, "chapters", "chapter-02.md"));
    const preview = invoke(cwd, ["snapshot", "draft", "--force", "--dry-run", "--path", root]);
    expect(preview.code).toBe(0);
    expect(preview.out).toContain("delete  .snapshots/draft/chapters/chapter-02.md\n");
    expect(preview.out).toContain("update  .snapshots/draft/chapters/chapter-01.md\n");
    expect(fs.existsSync(path.join(root, ".snapshots", "draft", "chapters", "chapter-02.md"))).toBe(true);

    const replaced = invoke(cwd, ["snapshot", "draft", "--force", "--path", root]);
    expect(replaced.code).toBe(0);
    expect(replaced.out).toStartWith("Replaced snapshot draft");
    expect(fs.existsSync(path.join(root, ".snapshots", "draft", "chapters", "chapter-02.md"))).toBe(false);
  });

  test("--dry-run writes nothing and refuses a taken name as the real run does", () => {
    const { cwd, root } = small();
    const preview = invoke(cwd, ["snapshot", "one", "--dry-run", "--json", "--path", root]);
    expect(preview.code).toBe(0);
    const data = json(preview).data;
    expect(data.dryRun).toBe(true);
    expect(data.changes).toContainEqual({ action: "create", path: ".snapshots/one/snapshot.json" });
    expect(fs.existsSync(path.join(root, ".snapshots"))).toBe(false);

    invoke(cwd, ["snapshot", "one", "--path", root]);
    expect(invoke(cwd, ["snapshot", "one", "--dry-run", "--path", root]).code).toBe(4);
  });

  test("--dry-run refuses a symlinked .snapshots before it copies anything through it", () => {
    const { cwd, root } = small();
    const outside = makeTempDir();
    fs.mkdirSync(path.join(outside, "one"));
    fs.writeFileSync(path.join(outside, "one", "secret.md"), "outside\n");
    const folder = path.join(root, ".snapshots");
    const links = [(target) => fs.symlinkSync(target, folder, "junction")];
    if (process.platform !== "win32") {
      // A relative link that climbs past the project root.
      links.push((target) => fs.symlinkSync(path.relative(root, target), folder));
    }
    for (const link of links) {
      link(outside);
      const tmp = makeTempDir();
      const saved = process.env.TMPDIR;
      process.env.TMPDIR = tmp;
      try {
        const preview = invoke(cwd, ["snapshot", "one", "--force", "--dry-run", "--path", root]);
        expect(preview.code).toBe(3);
        expect(preview.err).toContain("Refusing to use symlinked project directory");
      } finally {
        if (saved === undefined) {
          delete process.env.TMPDIR;
        } else {
          process.env.TMPDIR = saved;
        }
      }
      expect(fs.readdirSync(tmp)).toEqual([]);
      fs.rmSync(folder);
    }
    // A real .snapshots without this snapshot previews a new one.
    invoke(cwd, ["snapshot", "other", "--path", root]);
    expect(invoke(cwd, ["snapshot", "one", "--dry-run", "--path", root]).code).toBe(0);
    expect(fs.readdirSync(folder).sort()).toEqual([".gitignore", "other"]);

    // A snapshot folder that is a symlink is refused too.
    fs.symlinkSync(path.join(outside, "one"), path.join(folder, "one"), "junction");
    const linked = invoke(cwd, ["snapshot", "one", "--force", "--dry-run", "--path", root]);
    expect(linked.code).toBe(3);
    expect(linked.err).toContain("Refusing to use symlinked project directory");
  });

  test("--list shows every snapshot, oldest first, as text and JSON", () => {
    const { cwd, root } = small();
    expect(invoke(cwd, ["snapshot", "--list", "--path", root]).out).toBe("No snapshots yet: story snapshot <name> takes one\n");
    snapshotProject(root, { name: "Second Draft", now: new Date("2026-02-01T09:30:00Z") });
    snapshotProject(root, { name: "first", now: new Date("2026-01-01T08:00:00Z") });
    // Taking a snapshot never copies an earlier snapshot.
    expect(fs.existsSync(path.join(root, ".snapshots", "first", ".snapshots"))).toBe(false);
    const listed = invoke(cwd, ["snapshot", "--list", "--path", root]);
    expect(listed.code).toBe(0);
    expect(listed.out).toBe("Snapshots: 2\n\n- first: 2026-01-01 08:00 UTC, 2 chapters, 7 words\n- second-draft (Second Draft): 2026-02-01 09:30 UTC, 2 chapters, 7 words\n");
    const data = json(invoke(cwd, ["snapshot", "--list", "--json", "--path", root])).data;
    expect(data.snapshots.map((snapshot) => snapshot.id)).toEqual(["first", "second-draft"]);
    // A folder without a manifest is listed by name.
    fs.mkdirSync(path.join(root, ".snapshots", "by-hand"));
    expect(listSnapshots(root).snapshots.at(-1)).toEqual({ name: "by-hand", id: "by-hand", created: null, chapters: null, words: null });
  });

  test("a project counted in characters records its characters too, and --force drops emptied folders", () => {
    const { cwd, root } = small();
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^---\n/, "---\ncount-unit: characters\n"), "utf8");
    writeMarkdown(path.join(root, "notes", "deep", "idea.md"), "title: Idea");
    const taken = json(invoke(cwd, ["snapshot", "chars", "--json", "--path", root])).data;
    expect(taken.characters).toBeGreaterThan(0);
    fs.rmSync(path.join(root, "notes"), { recursive: true });
    const replaced = invoke(cwd, ["snapshot", "chars", "--force", "--path", root]);
    expect(replaced.out).toContain(` characters; `);
    expect(fs.existsSync(path.join(root, ".snapshots", "chars", "notes"))).toBe(false);
    expect(listSnapshots(root).snapshots[0].characters).toBe(taken.characters);
  });

  test.skipIf(process.platform !== "linux")("long paths can take the manifest past the per-file limit", () => {
    const { root } = small();
    // Linux allows long paths and control characters in names. Each control
    // takes six bytes in JSON, so a few hundred real files, as deep as a scan
    // goes, exercise the limit.
    const dir = path.join(root, ...Array(10).fill("\u0001".repeat(255)));
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 320; i++) fs.writeFileSync(path.join(dir, `${"\u0001".repeat(240)}${i}.md`), "Note.");
    snapshotProject(root, { name: "Long paths" });
    const manifest = path.join(root, ".snapshots", "long-paths", "snapshot.json");
    expect(fs.statSync(manifest).size).toBeGreaterThan(MAX_READ_BYTES);
    // A restore of one file still reads the whole manifest twice, to find the
    // snapshot and to check its hashes, but not the copies of the others.
    expect(planRestore(root, "Long paths", { only: "story.md" })).toMatchObject({ name: "Long paths", verified: true, writes: [], deletes: [] });
  });

  test("rolls back a snapshot whose manifest exceeds the read limit in UTF-8 bytes", () => {
    const { root } = small();
    const name = "é".repeat(MAX_READ_BYTES / 2);
    expect(() => snapshotProject(root, { name, id: "large" })).toThrow("snapshot.json exceeds");
    expect(fs.existsSync(path.join(root, ".snapshots"))).toBe(false);
  });

  test.skipIf(process.platform === "win32")("a killed replacement leaves the original restorable and reports staging files (#1093)", () => {
    const { cwd, root } = small();
    snapshotProject(root, { name: "draft" });
    writeChapter(root, 1, "Rewritten.");
    // Stop just after the chapter lands, without depending on copy speed.
    const child = spawnSync(process.execPath, ["-e", `
      const fs = require("node:fs");
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        rename(from, to);
        if (to.endsWith("chapter-01.md")) process.kill(process.pid, "SIGKILL");
      };
      require("./src/snapshots.js").snapshotProject(process.argv[1], { name: "draft", force: true });
    `, root], { timeout: 20000 });
    expect(child.signal).toBe("SIGKILL");
    expect(restoreSnapshot(root, { name: "draft" }).updated).toContain("chapters/chapter-01.md");
    expect(fs.readFileSync(path.join(root, "chapters/chapter-01.md"), "utf8")).toContain("First paragraph.");
    expect(invoke(cwd, ["snapshot", "--list", "--path", root]).out).toContain(".snapshots/.draft.story-");
  });

  test("a failed directory swap restores the original or keeps it for recovery (#1093)", () => {
    const { cwd, root } = small();
    snapshotProject(root, { name: "draft" });
    const folder = path.join(root, ".snapshots");
    const target = path.join(folder, "draft");
    const original = identity(target);
    const rename = fs.renameSync;
    for (const rollbackFails of [false, true]) {
      const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (to === target && path.basename(from) === "new") throw new Error("publish failed");
        if (to === target && rollbackFails) throw new Error("rollback failed");
        return rename(from, to);
      });
      try {
        expect(() => snapshotProject(root, { name: "draft", force: true })).toThrow(rollbackFails ? /publish failed.*Cannot put snapshot draft back.*rollback failed.*\/old/ : "publish failed");
      } finally {
        spy.mockRestore();
      }
      if (!rollbackFails) {
        expect(identity(target)).toBe(original);
        expect(listSnapshots(root).warnings).toEqual([]);
      }
    }
    const report = json(invoke(cwd, ["snapshot", "--list", "--json", "--path", root]));
    expect(report.diagnostics).toEqual([expect.objectContaining({ code: "interrupted-write" })]);
    const backup = path.join(root, report.diagnostics[0].file, "old");
    expect(identity(backup)).toBe(original);
    expect(report.diagnostics[0].message).toContain(report.diagnostics[0].file + "/old");
    fs.renameSync(backup, path.join(folder, ".draft.story-123.backup"));
    expect(invoke(cwd, ["snapshot", "--list", "--path", root]).out).toContain(".snapshots/.draft.story-123.backup");
  });

  test("an interrupted swap cannot redirect a snapshot id to another draft", () => {
    const { cwd, root } = small();
    snapshotProject(root, { name: "draft" });
    snapshotProject(root, { name: "draft", id: "other" });
    const folder = path.join(root, ".snapshots");
    const work = fs.mkdtempSync(path.join(folder, ".draft.story-"));
    fs.renameSync(path.join(folder, "draft"), path.join(work, "old"));
    writeChapter(root, 1, "Keep this.");
    const before = treeSnapshot(root);
    for (const args of [["snapshot", "--restore"], ["compare", "--snapshot"]]) {
      const result = invoke(cwd, [...args, "draft", "--path", root]);
      expect(result.code).toBe(4);
      expect(result.err).toContain("may be incomplete");
      expect(result.err).toContain(path.basename(work));
      expect(treeSnapshot(root)).toEqual(before);
    }
    expect(planRestore(root, "other").writes.length).toBeGreaterThan(0);
  });

  test.each([false, true])("an interrupted swap blocks display-name lookup with a second draft: %j", (duplicate) => {
    const { cwd, root } = small();
    snapshotProject(root, { name: "Draft One" });
    if (duplicate) snapshotProject(root, { name: "Draft One", id: "other" });
    const folder = path.join(root, ".snapshots");
    const work = fs.mkdtempSync(path.join(folder, ".draft-one.story-"));
    writeChapter(root, 1, "Keep this.");
    expect(planRestore(root, "draft-one").writes.length).toBeGreaterThan(0);
    fs.renameSync(path.join(folder, "draft-one"), path.join(work, "old"));
    const before = treeSnapshot(root);
    for (const args of [["snapshot", "--restore"], ["compare", "--snapshot"]]) {
      const result = invoke(cwd, [...args, "Draft One", "--path", root]);
      expect(result.code).toBe(4);
      expect(result.err).toContain(path.basename(work) + "/old");
      expect(treeSnapshot(root)).toEqual(before);
    }
    if (duplicate) expect(planRestore(root, "other").writes.length).toBeGreaterThan(0);
  });

  test("an interrupted custom id cannot redirect a display name to another draft", () => {
    const { cwd, root } = small();
    snapshotProject(root, { name: "Draft One", id: "first" });
    snapshotProject(root, { name: "Draft One", id: "other" });
    snapshotProject(root, { name: "Draft Two" });
    const folder = path.join(root, ".snapshots");
    const work = fs.mkdtempSync(path.join(folder, ".first.story-"));
    writeChapter(root, 1, "Keep this.");
    expect(() => planRestore(root, "Draft One")).toThrow("Several snapshots");
    fs.renameSync(path.join(folder, "first"), path.join(work, "old"));
    const before = treeSnapshot(root);
    for (const args of [["snapshot", "--restore"], ["compare", "--snapshot"]]) {
      const result = invoke(cwd, [...args, "Draft One", "--path", root]);
      expect(result.code).toBe(4);
      expect(result.err).toContain(path.basename(work) + "/old");
      expect(treeSnapshot(root)).toEqual(before);
    }
    expect(planRestore(root, "Draft Two").writes.length).toBeGreaterThan(0);
    fs.writeFileSync(path.join(work, "old", "snapshot.json"), "broken");
    expect(() => planRestore(root, "Draft One")).toThrow("may be incomplete");
    expect(planRestore(root, "other").writes.length).toBeGreaterThan(0);
  });

  test("a failed lookup of a former directory stops publication", () => {
    const { root } = small();
    const notes = path.join(root, "notes");
    fs.mkdirSync(notes);
    fs.writeFileSync(path.join(notes, "page.md"), "First draft.");
    snapshotProject(root, { name: "draft" });
    fs.rmSync(notes, { recursive: true });
    const stat = fs.lstatSync;
    const spy = spyOn(fs, "lstatSync").mockImplementation((file, ...args) => {
      if (String(file).endsWith(path.join("new", "notes"))) throw new Error("lookup failed");
      return stat(file, ...args);
    });
    try {
      expect(() => snapshotProject(root, { name: "draft", force: true })).toThrow("lookup failed");
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(path.join(root, ".snapshots/draft/notes/page.md"), "utf8")).toBe("First draft.");
  });

  test("a snapshot folder with descendants can become a Markdown file", () => {
    const { root } = small();
    const notes = path.join(root, "notes.md");
    fs.mkdirSync(path.join(notes, "archive"), { recursive: true });
    fs.writeFileSync(path.join(notes, "archive/page.md"), "First draft.");
    snapshotProject(root, { name: "draft" });
    fs.rmSync(notes, { recursive: true });
    fs.writeFileSync(notes, "Revised draft.");
    snapshotProject(root, { name: "draft", force: true });
    expect(fs.readFileSync(path.join(root, ".snapshots/draft/notes.md"), "utf8")).toBe("Revised draft.");
  });

  test.skipIf(CHMOD_IGNORED)("replacement preserves restricted snapshot subfolders", () => {
    const { root } = small();
    snapshotProject(root, { name: "draft" });
    const folder = path.join(root, ".snapshots/draft/chapters");
    fs.chmodSync(folder, 0o700);
    fs.chmodSync(path.join(root, "chapters/chapter-01.md"), 0o644);
    snapshotProject(root, { name: "draft", force: true });
    expect(fs.statSync(folder).mode & 0o777).toBe(0o700);
  });

  test("cleanup failure reports the leftover without hiding a successful replacement (#1093)", () => {
    const { cwd, root } = small();
    snapshotProject(root, { name: "draft" });
    writeChapter(root, 1, "Rewritten.");
    const remove = fs.rmSync;
    const spy = spyOn(fs, "rmSync").mockImplementation((file, options) => {
      if (path.basename(file).startsWith(".draft.story-")) throw new Error("busy");
      return remove(file, options);
    });
    try {
      const report = json(invoke(cwd, ["snapshot", "draft", "--force", "--json", "--path", root]));
      expect(report.ok).toBe(true);
      expect(report.diagnostics).toEqual([expect.objectContaining({ code: "interrupted-write" })]);
      expect(report.data.changes).toContainEqual({ action: "update", path: ".snapshots/draft/chapters/chapter-01.md" });
      expect(JSON.stringify(report.writes)).not.toContain(".draft.story-");
      expect(planRestore(root, "draft").writes).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  test.skipIf(CHMOD_IGNORED)("rename, move and restore keep private files private (#1094)", () => {
    const { cwd, root } = project();
    const mode = (file) => fs.statSync(path.join(root, file)).mode & 0o777;
    const character = "characters/ada-quill.md";
    const chapter = "chapters/chapter-01.md";
    for (const file of [character, chapter]) fs.chmodSync(path.join(root, file), 0o600);
    snapshotProject(root, { name: "draft" });
    expect(invoke(cwd, ["rename", "character", "ada-quill", "Ada", "--path", root]).code).toBe(0);
    expect(invoke(cwd, ["move", "chapter", "chapter-01", "--number", "9", "--path", root]).code).toBe(0);
    expect(mode("characters/ada.md")).toBe(0o600);
    expect(mode("chapters/chapter-09.md")).toBe(0o600);
    restoreSnapshot(root, { name: "draft" });
    expect(mode(character)).toBe(0o600);
    expect(mode(chapter)).toBe(0o600);
  });

  test("a failed --force leaves the old snapshot as it was, and a failed first snapshot leaves nothing", () => {
    const { cwd, root } = small();
    expect(invoke(cwd, ["snapshot", "draft", "--path", root]).code).toBe(0);
    const dir = path.join(root, ".snapshots", "draft");
    const manifest = fs.readFileSync(path.join(dir, "snapshot.json"), "utf8");
    fs.rmSync(path.join(root, "chapters", "chapter-02.md"));
    writeChapter(root, 1, "Rewritten.");
    // Sorted after chapters/, so the copy fails part way through.
    fs.mkdirSync(path.join(root, "notes"));
    fs.writeFileSync(path.join(root, "notes", "latin1.md"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    const failed = invoke(cwd, ["snapshot", "draft", "--force", "--path", root]);
    expect(failed.code).toBe(3);
    expect(failed.err).toContain("notes/latin1.md: is not valid UTF-8");
    expect(fs.readFileSync(path.join(dir, "snapshot.json"), "utf8")).toBe(manifest);
    expect(fs.existsSync(path.join(dir, "chapters", "chapter-02.md"))).toBe(true);
    expect(fs.readFileSync(path.join(dir, "chapters", "chapter-01.md"), "utf8")).toContain("First paragraph.");
    expect(fs.readdirSync(path.join(root, ".snapshots")).sort()).toEqual([".gitignore", "draft"]);

    expect(invoke(cwd, ["snapshot", "fresh", "--path", root]).code).toBe(3);
    expect(fs.readdirSync(path.join(root, ".snapshots")).sort()).toEqual([".gitignore", "draft"]);
  });

  test("a snapshot that fails part way lists no file in --json writes, since it puts back what it wrote (#722)", () => {
    const { cwd, root } = small();
    // Sorted after chapters/, so the copy fails after the files before it are written.
    fs.mkdirSync(path.join(root, "notes"));
    fs.writeFileSync(path.join(root, "notes", "latin1.md"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    const failed = invoke(cwd, ["snapshot", "fresh", "--json", "--path", root]);
    expect(failed.code).toBe(3);
    expect(JSON.parse(failed.out).writes).toEqual([]);
    expect(fs.existsSync(path.join(root, ".snapshots"))).toBe(false);
  });

  test.skipIf(CHMOD_IGNORED)("keeps each file's permissions in a snapshot", () => {
    const { cwd, root } = small();
    const notes = path.join(root, "research", "private.md");
    writeMarkdown(notes, "title: Private");
    fs.appendFileSync(path.join(root, ".gitignore"), "research/private.md\n");
    fs.chmodSync(notes, 0o600);
    fs.chmodSync(path.join(root, "chapters", "chapter-01.md"), 0o640);
    fs.chmodSync(path.join(root, "chapters", "chapter-02.md"), 0o444);
    expect(invoke(cwd, ["snapshot", "draft", "--path", root]).code).toBe(0);
    const dir = path.join(root, ".snapshots", "draft");
    expect(fs.statSync(path.join(dir, "research", "private.md")).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, "chapters", "chapter-01.md")).mode & 0o777).toBe(0o640);
    // Read-only for everyone, but its owner can replace it.
    expect(fs.statSync(path.join(dir, "chapters", "chapter-02.md")).mode & 0o777).toBe(0o644);
    fs.chmodSync(notes, 0o640);
    expect(invoke(cwd, ["snapshot", "draft", "--force", "--path", root]).code).toBe(0);
    expect(fs.statSync(path.join(dir, "research", "private.md")).mode & 0o777).toBe(0o640);
  });

  test("keeps .snapshots/ out of git unless its .gitignore is deleted", () => {
    const { cwd, root } = small();
    writeMarkdown(path.join(root, "research", "private.md"), "title: Private");
    fs.appendFileSync(path.join(root, ".gitignore"), "research/private.md\n");
    expect(invoke(cwd, ["snapshot", "draft", "--path", root]).code).toBe(0);
    const ignore = path.join(root, ".snapshots", ".gitignore");
    expect(fs.readFileSync(ignore, "utf8")).toBe("# Snapshots copy every markdown file, including ones git ignores, so git\n# ignores them. Delete this file to commit your snapshots.\n*\n");
    git(root, "init", "-q");
    const tracked = git(root, "add", "--dry-run", "-A", "--", ".");
    expect(tracked).toContain("chapters/chapter-01.md");
    expect(tracked).not.toContain("private.md");
    expect(tracked).not.toContain(".snapshots");
    // A .snapshots/ that is already there is left as the writer keeps it.
    fs.rmSync(ignore);
    expect(invoke(cwd, ["snapshot", "second", "--path", root]).code).toBe(0);
    expect(fs.existsSync(ignore)).toBe(false);
  });

  test("numbers a command's own snapshot past the highest taken, reading only a real .snapshots/", () => {
    const { root } = small();
    const folder = path.join(root, ".snapshots");
    expect(nextSnapshotId(root, "before-import-")).toBe("before-import-1");
    // 15 digits count; a longer number is passed over, but not its name.
    for (const name of ["before-import-2", "before-import-09", "before-import-x", "before-import-999999999999999", "before-import-1000000000000000", "before-import-99999999999999999999999", "before-restore-a-7"]) {
      fs.mkdirSync(path.join(folder, name), { recursive: true });
    }
    expect(nextSnapshotId(root, "before-import-")).toBe("before-import-1000000000000001");
    expect(nextSnapshotId(root, "before-restore-a-")).toBe("before-restore-a-8");
    const outside = makeTempDir();
    fs.mkdirSync(path.join(outside, "before-import-5"));
    fs.rmSync(folder, { recursive: true });
    fs.symlinkSync(outside, folder, "junction");
    expect(nextSnapshotId(root, "before-import-")).toBe("before-import-1");
    fs.rmSync(folder);
    fs.writeFileSync(folder, "");
    expect(nextSnapshotId(root, "before-import-")).toBe("before-import-1");
  });

  test("a name in a script with no folder spelling needs --id, and compare finds it by name or id", () => {
    const { cwd, root } = small();
    const refused = invoke(cwd, ["snapshot", "初稿 v2", "--path", root]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("Snapshot name 初稿 v2 has letters a folder name cannot spell (初稿): add --id <kebab-id>");
    expect(invoke(cwd, ["snapshot", "初稿", "--id", "Bad Id", "--path", root]).err).toContain("Snapshot --id must be kebab-case");
    expect(invoke(cwd, ["snapshot", "初稿 v2", "--id", "first-draft", "--path", root]).code).toBe(0);
    expect(listSnapshots(root).snapshots[0]).toMatchObject({ name: "初稿 v2", id: "first-draft" });
    // Cyrillic is transliterated, and the Ukrainian apostrophe is dropped.
    expect(snapshotId("Мʼята")).toBe("myata");
    expect(invoke(cwd, ["compare", root, "--snapshot", "初稿 v2"]).out).toContain("Compared with snapshot first-draft\n");
    expect(invoke(cwd, ["compare", root, "--snapshot", "first-draft"]).code).toBe(0);
    expect(invoke(cwd, ["compare", root, "--snapshot", "改稿"]).err).toContain("No snapshot named 改稿: story snapshot --list shows them: first-draft");
    expect(invoke(cwd, ["snapshot", "--list", "--id", "x", "--path", root]).err).toContain("--id does not apply to story snapshot --list");
  });

  test("rejects a missing or unusable name and misplaced flags", () => {
    const { cwd, root } = small();
    expect(invoke(cwd, ["snapshot", "--path", root]).code).toBe(2);
    expect(invoke(cwd, ["snapshot", " ", "--path", root]).err).toContain("story snapshot needs a name");
    expect(() => snapshotId(" ", "valid")).toThrow("story snapshot needs a name");
    expect(() => snapshotId("!!!")).toThrow("has no letters or digits");
    expect(invoke(cwd, ["snapshot", "x", "--list", "--path", root]).err).toContain("--list takes no name");
    expect(invoke(cwd, ["snapshot", "--list", "--force", "--path", root]).err).toContain("--force does not apply to story snapshot --list");
  });
});

describe("a project with snapshots", () => {
  test("checks, registries, word counts, and builds ignore .snapshots/", () => {
    const { cwd, root } = project();
    const before = {
      check: invoke(cwd, ["check", root, "--json"]),
      wordcount: json(invoke(cwd, ["wordcount", root, "--json"])).data,
      export: invoke(cwd, ["export", root, "--out", "dist/before.md"])
    };
    expect(json(before.check).ok).toBe(true);
    snapshotProject(root, { name: "draft" });
    // A snapshot of a later draft holds a chapter the project lacks.
    writeChapter(path.join(root, ".snapshots", "draft"), 3, "Only in the snapshot.");

    const check = json(invoke(cwd, ["check", root, "--json"]));
    expect(check.ok).toBe(true);
    expect(check.diagnostics).toEqual(json(before.check).diagnostics);
    expect(json(invoke(cwd, ["wordcount", root, "--json"])).data).toEqual(before.wordcount);
    const reindex = json(invoke(cwd, ["reindex", root, "--json"]));
    expect(reindex.data.changes).toEqual([]);
    invoke(cwd, ["export", root, "--out", "dist/after.md"]);
    expect(fs.readFileSync(path.join(root, "dist", "after.md"), "utf8")).toBe(fs.readFileSync(path.join(root, "dist", "before.md"), "utf8"));
  });
});

describe("story compare --snapshot", () => {
  test("compares with a saved snapshot by name", () => {
    const { cwd, root } = small();
    invoke(cwd, ["snapshot", "Draft One", "--path", root]);
    writeChapter(root, 1, "First paragraph.\n\nSecond paragraph, revised and longer.");
    const result = invoke(cwd, ["compare", root, "--snapshot", "draft one"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("Compared with snapshot draft-one\n");
    expect(result.out).toContain("- chapter-01 Chapter 1: 4 -> 7 words (+3), 50% of paragraphs unchanged");
    const mapped = invoke(cwd, ["compare", root, "--snapshot", "draft-one", "--anchor", "ch01-p1"]);
    expect(mapped.out).toContain("ch01-p1 -> ch01-p1 (text unchanged)");
  });

  test("names the snapshots there are when one is missing, and needs exactly one source", () => {
    const { cwd, root } = small();
    expect(invoke(cwd, ["compare", root, "--snapshot", "nope"]).err).toContain("No snapshot named nope: this project has none yet");
    invoke(cwd, ["snapshot", "kept", "--path", root]);
    const missing = invoke(cwd, ["compare", root, "--snapshot", "nope"]);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain("story snapshot --list shows them: kept");
    expect(invoke(cwd, ["compare", root, "--snapshot", "kept", "--ref", "HEAD"]).err).toContain("exactly one of --ref <git-ref>, --against <project-path>, or --snapshot <name>");
  });

  test("--ref stays a git ref when a snapshot has the same name", () => {
    const { cwd, root } = small();
    git(root, "init", "-q", "-b", "draft");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "one");
    writeChapter(root, 2, "Cut me later, then grow.");
    invoke(cwd, ["snapshot", "draft", "--path", root]);
    writeChapter(root, 2, "Cut me later, then grow again.");
    expect(invoke(cwd, ["compare", root, "--ref", "draft"]).out).toContain("chapter-02 Chapter 2: 3 -> 6 words");
    expect(invoke(cwd, ["compare", root, "--snapshot", "draft"]).out).toContain("chapter-02 Chapter 2: 5 -> 6 words");
  });
});

describe("story snapshot --force", () => {
  test("refuses to replace a folder the disk finds under another spelling", () => {
    const { root, cwd } = small();
    snapshotProject(root, { name: "draft" });
    const folder = path.join(root, ".snapshots");
    const before = treeSnapshot(root);
    const readdir = fs.readdirSync;
    const listing = spyOn(fs, "readdirSync").mockImplementation((dir, ...args) => {
      if (dir === folder && !args.length) return ["Draft"];
      return readdir(dir, ...args);
    });
    try {
      for (const flags of [["--dry-run"], []]) {
        const result = invoke(cwd, ["snapshot", "draft", "--force", "--path", root, ...flags]);
        expect(result.code).toBe(4);
        expect(result.err).toContain("different spelling");
      }
    } finally {
      listing.mockRestore();
    }
    expect(treeSnapshot(root)).toEqual(before);
  });

  test("a replacement preserves new spellings after a case-only rename", () => {
    const { root } = small();
    writeMarkdown(path.join(root, "Notes", "Page.md"), "title: Page");
    writeMarkdown(path.join(root, "Notes", "old.md"), "title: Old");
    snapshotProject(root, { name: "draft" });
    renameCase(path.join(root, "Notes"), path.join(root, "notes"));
    renameCase(path.join(root, "notes", "Page.md"), path.join(root, "notes", "page.md"));
    fs.renameSync(path.join(root, "notes", "old.md"), path.join(root, "notes", "new.md"));
    snapshotProject(root, { name: "draft", force: true });
    const copy = path.join(root, ".snapshots", "draft");
    expect(fs.readdirSync(copy)).toContain("notes");
    expect(fs.readdirSync(path.join(copy, "notes")).sort()).toEqual(["new.md", "page.md"]);
    expect(planRestore(root, "draft")).toMatchObject({ verified: true, writes: [], deletes: [] });
  });

  test("leaves the snapshot it would replace untouched when the project lock cannot be made (#601)", () => {
    const { cwd, root } = small();
    expect(invoke(cwd, ["snapshot", "First", "--path", root]).code).toBe(0);
    const folder = path.join(root, ".snapshots", "first");
    const inode = fs.statSync(folder).ino;
    const lockPath = path.join(root, LOCK_FILE);
    const open = fs.openSync;
    const spy = spyOn(fs, "openSync").mockImplementation((file, flags, ...rest) => {
      if (file === lockPath && flags === "wx") {
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      }
      return open(file, flags, ...rest);
    });
    let result;
    try {
      result = invoke(cwd, ["snapshot", "First", "--force", "--path", root]);
    } finally {
      spy.mockRestore();
    }
    expect(result.code).toBe(4);
    expect(result.err).toContain(`Cannot create the project lock ${LOCK_FILE} (permission denied)`);
    // Not copied aside and put back: the same folder, and no backup left.
    expect(fs.statSync(folder).ino).toBe(inode);
    expect(fs.readdirSync(path.join(root, ".snapshots")).sort()).toEqual([".gitignore", "first"]);
  });
});

describe("story snapshot --restore", () => {
  // Changes a project after a snapshot "Draft One" of it: chapter 1
  // rewritten, chapter 2 deleted, chapter 3 and a note added.
  function revise(root) {
    snapshotProject(root, { name: "Draft One" });
    writeChapter(root, 1, "Rewritten opening.");
    fs.rmSync(path.join(root, "chapters", "chapter-02.md"));
    writeChapter(root, 3, "A new ending.");
    writeMarkdown(path.join(root, "notes", "idea.md"), "title: Idea");
  }

  const revisedBook = reusableFixture("story-snapshot-", (cwd) => {
    fs.cpSync(small().cwd, cwd, { recursive: true });
    revise(path.join(cwd, "book"));
  });

  function revised() {
    const cwd = revisedBook().copy;
    return { cwd, root: path.join(cwd, "book") };
  }

  test("--dry-run lists the changes and writes nothing, and the run saves the project first, writes the snapshot back, and deletes markdown files it lacks", () => {
    const { cwd, root } = project();
    revise(root);
    invoke(cwd, ["reindex", root]);
    fs.mkdirSync(path.join(root, "dist"));
    fs.writeFileSync(path.join(root, "dist", "book.md"), "built\n");
    fs.writeFileSync(path.join(root, "cover.png"), "not markdown\n");
    writeMarkdown(path.join(root, "spinoff", "story.md"), "title: Spinoff");

    const before = treeSnapshot(root);
    const preview = invoke(cwd, ["snapshot", "--restore", "draft-one", "--dry-run", "--json", "--path", root]);
    expect(preview.code).toBe(0);
    const planned = json(preview).data;
    expect(planned.dryRun).toBe(true);
    expect(planned.restored.verified).toBe(true);
    expect(planned.changes).toContainEqual({ action: "delete", path: "chapters/chapter-03.md" });
    expect(planned.changes).toContainEqual({ action: "create", path: ".snapshots/before-restore-draft-one-1/snapshot.json" });
    // A removed folder is listed after the files it held.
    const position = (action, file) => planned.changes.findIndex((change) => change.action === action && change.path === file);
    expect(position("rmdir", "notes")).toBe(position("delete", "notes/idea.md") + 1);
    const text = invoke(cwd, ["snapshot", "--restore", "draft-one", "--dry-run", "--path", root]);
    expect(text.out).toStartWith("Restoring snapshot draft-one would first save the project as snapshot before-restore-draft-one-1; it would delete 2 markdown files the snapshot does not have, and 1 folder they leave empty\n");
    expect(text.out).toContain("delete  notes/idea.md\nrmdir   notes\nDry run: ");
    expect(treeSnapshot(root)).toEqual(before);

    const real = invoke(cwd, ["snapshot", "--restore", "draft-one", "--json", "--path", root]);
    expect(real.code).toBe(0);
    expect(json(real).data.changes).toEqual(planned.changes);
    expect(json(real).data).toMatchObject({ restored: { name: "Draft One", id: "draft-one" }, safety: { id: "before-restore-draft-one-1" }, deleted: ["chapters/chapter-03.md", "notes/idea.md"], removedFolders: ["notes"] });
    const snapshot = path.join(root, ".snapshots", "draft-one");
    for (const file of ["chapters/chapter-01.md", "chapters/chapter-02.md", "chapters/_index.md", "story.md"]) {
      expect(fs.readFileSync(path.join(root, file), "utf8")).toBe(fs.readFileSync(path.join(snapshot, file), "utf8"));
    }
    expect(fs.existsSync(path.join(root, "chapters", "chapter-03.md"))).toBe(false);
    // The folder the restore emptied goes too (#524).
    expect(fs.existsSync(path.join(root, "notes"))).toBe(false);
    // Never touched: builds, assets, nested projects, and the snapshots.
    expect(fs.readFileSync(path.join(root, "dist", "book.md"), "utf8")).toBe("built\n");
    expect(fs.existsSync(path.join(root, "cover.png"))).toBe(true);
    expect(fs.existsSync(path.join(root, "spinoff", "story.md"))).toBe(true);
    expect(fs.existsSync(path.join(snapshot, "chapters", "chapter-03.md"))).toBe(false);
    const safety = path.join(root, ".snapshots", "before-restore-draft-one-1");
    expect(fs.readFileSync(path.join(safety, "chapters", "chapter-03.md"), "utf8")).toContain("A new ending.");
    expect(fs.existsSync(path.join(safety, "spinoff"))).toBe(false);
    expect(json(invoke(cwd, ["check", root, "--json"])).ok).toBe(true);

    // Nothing differs now, so no safety snapshot is taken.
    expect(invoke(cwd, ["snapshot", "--restore", "draft-one", "--path", root]).out).toBe("The project already matches snapshot draft-one: nothing to restore\n");
    expect(json(invoke(cwd, ["snapshot", "--restore", "draft-one", "--json", "--path", root])).data).toMatchObject({ safety: null, changes: [] });
    // The safety snapshot undoes the restore.
    const undo = invoke(cwd, ["snapshot", "--restore", "before-restore-draft-one-1", "--path", root]);
    expect(undo.code).toBe(0);
    expect(fs.readFileSync(path.join(root, "chapters", "chapter-03.md"), "utf8")).toContain("A new ending.");
    expect(fs.existsSync(path.join(root, "chapters", "chapter-02.md"))).toBe(false);
    // A second restore, by the snapshot's name, numbers its safety copy on.
    const again = invoke(cwd, ["snapshot", "--restore", "draft one", "--path", root]);
    expect(again.code).toBe(0);
    expect(again.out).toStartWith("Saved the project as it was in snapshot before-restore-draft-one-2 (.snapshots/before-restore-draft-one-2/)\nRestored snapshot draft-one: 2 updated, 1 created, 2 deleted (not in the snapshot), 1 folder removed (left empty)\n");
    expect(again.out).toContain("  update  chapters/chapter-01.md\n");
    expect(again.out).toContain("  create  chapters/chapter-02.md\n");
    expect(again.out).toContain("  delete  chapters/chapter-03.md\n");
    expect(again.out).toContain("  delete  notes/idea.md\n  rmdir   notes\n");
    expect(again.out).toEndWith("Undo it: story snapshot --restore before-restore-draft-one-2 --path book\n");
  });

  function expectRefusal({ cwd, root }, message, extra = []) {
    const before = treeSnapshot(root);
    for (const flags of [["--dry-run"], []]) {
      const result = invoke(cwd, ["snapshot", "--restore", "draft-one", "--path", root, "--json", ...flags, ...extra]);
      expect(result.code).toBe(4);
      const report = json(result);
      expect(report.writes).toEqual([]);
      expect(report.diagnostics[0].message).toContain(message);
    }
    expect(treeSnapshot(root)).toEqual(before);
  }

  test("a missing path from the manifest cannot start another diagnostic line", () => {
    const { root, cwd } = revised();
    const file = path.join(root, ".snapshots", "draft-one", "snapshot.json");
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    manifest.sha256["missing\nsecond line.md"] = manifest.sha256["chapters/chapter-01.md"];
    delete manifest.sha256["chapters/chapter-01.md"];
    fs.writeFileSync(file, JSON.stringify(manifest));
    for (const flags of [["--dry-run"], []]) {
      const result = invoke(cwd, ["snapshot", "--restore", "draft-one", "--path", root, ...flags]);
      expect(result.code).toBe(4);
      expect(result.err.trim().split("\n")).toHaveLength(1);
      expect(result.err).toContain("missing\\u000asecond line.md");
    }
  });

  test("refuses a missing chapter, even if another file replaces it in the count", () => {
    const book = revised();
    const dir = path.join(book.root, ".snapshots", "draft-one");
    fs.unlinkSync(path.join(dir, "chapters", "chapter-01.md"));
    expectRefusal(book, "lacks chapters/chapter-01.md");
    fs.writeFileSync(path.join(dir, "extra.md"), "Another page");
    expectRefusal(book, "lacks chapters/chapter-01.md");
  });

  test("refuses extra or changed files, even when the saved text now matches the live chapter", () => {
    const book = revised();
    const dir = path.join(book.root, ".snapshots", "draft-one");
    fs.writeFileSync(path.join(dir, "extra.md"), "Another page");
    expectRefusal(book, "does not list extra.md");
    fs.unlinkSync(path.join(dir, "extra.md"));
    const file = "chapters/chapter-01.md";
    fs.copyFileSync(path.join(book.root, file), path.join(dir, file));
    expectRefusal(book, file + " differs");
    expectRefusal(book, file + " differs", ["--only", file]);

    // A sound chapter can still be recovered without the damaged one.
    const other = "chapters/chapter-02.md";
    const args = ["snapshot", "--restore", "draft-one", "--path", book.root, "--only", other, "--json"];
    for (const flags of [["--dry-run"], []]) {
      const restored = json(invoke(book.cwd, [...args, ...flags])).data;
      expect(restored.restored.verified).toBe(true);
      expect(restored.created).toEqual([other]);
    }
    expect(fs.readFileSync(path.join(book.root, other), "utf8")).toContain("Cut me later.");
  });

  test("single-file preview and restore never visit unrelated snapshot subtrees", () => {
    const { cwd, root } = revised();
    const dir = path.join(root, ".snapshots", "draft-one");
    const unrelated = path.join(dir, "characters");
    const readdir = fs.readdirSync;
    const copy = fs.cpSync;
    const listing = spyOn(fs, "readdirSync").mockImplementation((folder, ...args) => {
      if (folder === unrelated) throw new Error("unreadable sibling");
      return readdir(folder, ...args);
    });
    const copying = spyOn(fs, "cpSync").mockImplementation((source, ...args) => {
      if (source === dir) throw new Error("cannot copy unreadable sibling");
      return copy(source, ...args);
    });
    try {
      const args = ["snapshot", "--restore", "draft-one", "--path", root, "--only"];
      for (const flags of [["--dry-run"], []]) {
        expect(invoke(cwd, [...args, "chapters/chapter-02.md", ...flags]).code).toBe(0);
      }
      for (const invalid of ["../story.md", "chapters/../story.md", "chapters", "story.md/extra.md"]) {
        expect(invoke(cwd, [...args, invalid]).code).toBe(2);
      }
    } finally {
      copying.mockRestore();
      listing.mockRestore();
    }
  });

  test("stops when another manifest takes the same ID during lookup", () => {
    const { root } = revised();
    const dir = path.join(root, ".snapshots", "draft-one");
    const file = path.join(dir, "snapshot.json");
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    const readdir = fs.readdirSync;
    const listing = spyOn(fs, "readdirSync").mockImplementation((folder, ...args) => {
      if (folder === dir) fs.writeFileSync(file, JSON.stringify({ ...manifest, name: "Other" }));
      return readdir(folder, ...args);
    });
    try {
      expect(() => restoreSnapshot(root, { name: "Draft One" })).toThrow("snapshot.json changed during lookup");
    } finally {
      listing.mockRestore();
    }
    expect(fs.existsSync(path.join(root, "chapters", "chapter-03.md"))).toBe(true);
    expect(listSnapshots(root).snapshots).toHaveLength(1);
  });

  test("the verified plan keeps its snapshot identity if another draft takes its display name", () => {
    const { root } = revised();
    const plan = planRestore(root, "Draft One");
    snapshotProject(root, { name: "Draft One", id: "other", now: new Date(0) });
    const result = restoreSnapshot(root, { name: "Draft One", plan });
    expect(result.restored).toEqual({ name: "Draft One", id: "draft-one", verified: true });
    expect(result.safety.id).toBe("before-restore-draft-one-1");
  });

  test("a lost or invalid manifest cannot downgrade a restore to an older snapshot", () => {
    const book = revised();
    const file = path.join(book.root, ".snapshots", "draft-one", "snapshot.json");
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    const { sha256, version, ...legacy } = manifest;
    for (const contents of [manifest, legacy]) {
      fs.writeFileSync(file, JSON.stringify({ ...contents, id: "other" }));
      expectRefusal(book, "snapshot.json");
    }
    fs.unlinkSync(file);
    expectRefusal(book, "snapshot.json");
    // The command refuses each of these through the same plan, and exits with
    // the code of its error.
    for (const text of ["{", "null", "{}", JSON.stringify({ ...manifest, name: "" }), JSON.stringify({ ...manifest, sha256: null }),
      JSON.stringify({ ...manifest, version: 3 }), JSON.stringify({ ...manifest, sha256: {} })]) {
      fs.writeFileSync(file, text);
      expect(() => planRestore(book.root, "draft-one"), text.slice(0, 80)).toThrow(expect.objectContaining({ message: expect.stringContaining("snapshot.json"), exitCode: 4 }));
    }
    // --list still accepts an unreadable manifest by folder name (#548).
    fs.writeFileSync(file, JSON.stringify(manifest));
    fs.truncateSync(file, MAX_MANIFEST_BYTES + 1);
    expect(listSnapshots(book.root).snapshots[0]).toMatchObject({ id: "draft-one", created: null });
    expect(() => planRestore(book.root, "draft-one")).toThrow("snapshot.json");
  });

  test("checks older snapshots by count and labels previews, restores and no-ops unverified", () => {
    const book = small();
    snapshotProject(book.root, { name: "Draft One" });
    const dir = path.join(book.root, ".snapshots", "draft-one");
    const file = path.join(dir, "snapshot.json");
    const { version, sha256, ...legacy } = JSON.parse(fs.readFileSync(file, "utf8"));
    const args = ["snapshot", "--restore", "draft-one", "--path", book.root];
    fs.writeFileSync(file, JSON.stringify({ ...legacy, name: "" }));
    expect(json(invoke(book.cwd, [...args, "--json"])).data.restored).toEqual({ name: "draft-one", id: "draft-one", verified: false });
    fs.writeFileSync(file, JSON.stringify(legacy));
    const unchanged = invoke(book.cwd, args);
    expect(unchanged.out).toContain("is unverified");
    expect(unchanged.out).toContain("nothing to restore");

    writeChapter(book.root, 1, "Rewritten opening.");
    expect(invoke(book.cwd, [...args, "--dry-run"]).out).toContain("is unverified");
    expect(json(invoke(book.cwd, [...args, "--dry-run", "--json"])).data.restored.verified).toBe(false);
    const restored = invoke(book.cwd, args);
    expect(restored.out).toContain("is unverified");
    expect(restored.out).toContain("  update  chapters/chapter-01.md\n");
    fs.unlinkSync(path.join(dir, "chapters", "chapter-01.md"));
    expectRefusal(book, "snapshot.json lists");
  });

  test("recovery commands use the original project outside its folder", () => {
    const { cwd, root } = revised();
    const folder = path.join(cwd, "my book");
    fs.renameSync(root, folder);
    const file = "chapters/chapter-01.md";
    const restore = invoke(cwd, ["snapshot", "--restore", "draft-one", "--only", file, "--path", folder]);
    expect(restore.code).toBe(0);
    expect(restore.out).toEndWith(`Undo it: story snapshot --restore before-restore-draft-one-1 --only ${file} --path 'my book'\n`);
    expect(invoke(folder, ["snapshot", "local"]).out).toEndWith("story compare --snapshot local\n");
  });

  test("a restore that fails part way names the safety snapshot", () => {
    const { cwd, root } = revised();
    // A folder where the snapshot has chapter 2, so writing it fails after
    // chapter 1 and its registry are restored.
    fs.mkdirSync(path.join(root, "chapters", "chapter-02.md"));
    const failed = invoke(cwd, ["snapshot", "--restore", "draft-one", "--path", root]);
    expect(failed.code).toBe(4);
    expect(failed.err).toContain("Restoring snapshot draft-one stopped: ");
    expect(failed.err).toContain("The project is part restored (");
    expect(failed.err).toContain("Snapshot before-restore-draft-one-1 holds the project as it was before: story snapshot --restore before-restore-draft-one-1 --path book puts it back");
    expect(fs.readFileSync(path.join(root, ".snapshots", "before-restore-draft-one-1", "chapters", "chapter-01.md"), "utf8")).toContain("Rewritten opening.");
  });

  test("never replaces or deletes a file saved after the restore read it (#547)", () => {
    for (const name of ["chapter-01.md", "chapter-03.md"]) {
      const { cwd, root } = revised();
      // Chapter 1 is written back first; chapter 3 is deleted after it.
      const file = path.join(root, "chapters", name);
      const saved = `${fs.readFileSync(file, "utf8")}\nSaved meanwhile.\n`;
      const spy = whileWriting(path.join(root, "chapters", "chapter-01.md"), () => fs.writeFileSync(file, saved));
      let result;
      try {
        result = invoke(cwd, ["snapshot", "--restore", "draft-one", "--path", root]);
      } finally {
        spy.mockRestore();
      }
      expect(result.code).toBe(4);
      expect(result.err).toContain(`Restoring snapshot draft-one stopped: chapters/${name} changed on disk while story was ${name === "chapter-01.md" ? "updating" : "deleting"} it, so it was left as it is`);
      expect(fs.readFileSync(file, "utf8")).toBe(saved);
    }
  });

  test("refuses a missing or incomplete snapshot, and misplaced flags, before changing anything", () => {
    const { cwd, root } = revised();
    expect(invoke(cwd, ["snapshot", "--restore", "nope", "--path", root]).err).toContain("No snapshot named nope: story snapshot --list shows them: draft-one");
    expect(invoke(cwd, ["snapshot", "x", "--restore", "draft-one", "--path", root]).err).toContain("takes the snapshot's name as its value");
    expect(invoke(cwd, ["snapshot", "--restore", "draft-one", "--force", "--path", root]).err).toContain("--force does not apply to story snapshot --restore");
    fs.mkdirSync(path.join(root, ".snapshots", "by-hand", "chapters"), { recursive: true });
    const incomplete = invoke(cwd, ["snapshot", "--restore", "by-hand", "--path", root]);
    expect(incomplete.code).toBe(4);
    expect(incomplete.err).toContain("Cannot restore snapshot by-hand: .snapshots/by-hand has no story.md");
    expect(fs.readdirSync(path.join(root, ".snapshots")).sort()).toEqual([".gitignore", "by-hand", "draft-one"]);
    expect(fs.existsSync(path.join(root, "chapters", "chapter-03.md"))).toBe(true);

    // A folder the snapshot writes into that is now a project of its own.
    writeMarkdown(path.join(root, "spinoff", "story.md"), "title: Spinoff");
    writeMarkdown(path.join(root, ".snapshots", "draft-one", "spinoff", "notes.md"), "title: Notes");
    const nested = invoke(cwd, ["snapshot", "--restore", "draft-one", "--path", root]);
    expect(nested.code).toBe(4);
    expect(nested.err).toContain("spinoff/notes.md would be written into spinoff/, which is now a story project of its own. Nothing was changed");
    // The preview copy has no nested projects, so it checks the real one.
    expect(invoke(cwd, ["snapshot", "--restore", "draft-one", "--dry-run", "--path", root]).err).toContain("which is now a story project of its own");
    expect(fs.readdirSync(path.join(root, ".snapshots")).sort()).toEqual([".gitignore", "by-hand", "draft-one"]);
  });

  test("refuses to write through a symlinked folder, such as one into another snapshot", () => {
    const { cwd, root } = small();
    invoke(cwd, ["snapshot", "draft", "--path", root]);
    invoke(cwd, ["snapshot", "other", "--path", root]);
    writeMarkdown(path.join(root, ".snapshots", "draft", "notes", "idea.md"), "title: Idea");
    fs.symlinkSync(path.join(root, ".snapshots", "other"), path.join(root, "notes"), "junction");
    const refused = invoke(cwd, ["snapshot", "--restore", "draft", "--path", root]);
    expect(refused.code).toBe(4);
    expect(refused.err).toContain("Cannot restore snapshot draft: notes/ is a symlink, and notes/idea.md would be written through it. Nothing was changed");
    expect(fs.existsSync(path.join(root, ".snapshots", "other", "idea.md"))).toBe(false);
    expect(fs.readdirSync(path.join(root, ".snapshots")).sort()).toEqual([".gitignore", "draft", "other"]);
  });

  test("refuses a .snapshots that is a symlink or a file before changing anything", () => {
    const outside = makeTempDir();
    writeMarkdown(path.join(outside, "draft", "story.md"), "title: Elsewhere");
    for (const [make, message] of [
      [(folder) => fs.symlinkSync(outside, folder, "junction"), "Refusing to use symlinked project directory"],
      [(folder) => fs.writeFileSync(folder, ""), "Project path is not a directory"]
    ]) {
      const { cwd, root } = small();
      make(path.join(root, ".snapshots"));
      const before = treeSnapshot(root);
      for (const argv of [["snapshot", "--restore", "draft", "--dry-run", "--path", root], ["snapshot", "--restore", "draft", "--path", root]]) {
        const refused = invoke(cwd, argv);
        expect(refused.code).toBe(3);
        expect(refused.err).toContain(message);
      }
      expect(treeSnapshot(root)).toEqual(before);
      expect(fs.readdirSync(outside)).toEqual(["draft"]);
    }
  });

  test("--dry-run skips another snapshot's symlinked manifest, as --list does", () => {
    const { cwd, root } = revised();
    fs.mkdirSync(path.join(root, ".snapshots", "odd"));
    fs.symlinkSync(path.join(makeTempDir(), "missing.json"), path.join(root, ".snapshots", "odd", "snapshot.json"));
    const preview = invoke(cwd, ["snapshot", "--restore", "draft-one", "--dry-run", "--path", root]);
    expect(preview.code).toBe(0);
    expect(preview.out).toContain("delete  chapters/chapter-03.md\n");
  });

  test("restoring a broken plot registry defers reindexing (#1091)", () => {
    const cwd = makeTempDir();
    const { root } = createStoryProject({ cwd, title: "Book" });
    expect(invoke(cwd, ["snapshot", "good", "--path", root]).code).toBe(0);
    const plot = path.join(root, "plot", "_index.md");
    const good = fs.readFileSync(plot, "utf8");
    const broken = good.replace(/^structure: .*/m, "$&\nstructure: four-act");
    fs.writeFileSync(plot, broken);
    expect(invoke(cwd, ["snapshot", "--restore", "good", "--path", root]).code).toBe(0);
    expect(fs.readFileSync(plot, "utf8")).toBe(good);
    const undo = invoke(cwd, ["snapshot", "--restore", "before-restore-good-1", "--path", root]);
    expect(undo.code).toBe(0);
    expect(undo.out).toContain("Registries not rebuilt: some restored files do not parse");
    expect(fs.readFileSync(plot, "utf8")).toBe(broken);
  });

  test("restores over a chapter that no longer parses, keeping it in the safety snapshot", () => {
    const { cwd, root } = small();
    invoke(cwd, ["snapshot", "good", "--path", root]);
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.writeFileSync(chapter, "---\ntitle: [broken\n---\n\nText.\n");
    expect(invoke(cwd, ["snapshot", "broken", "--path", root]).code).toBe(3);
    const restored = invoke(cwd, ["snapshot", "--restore", "good", "--path", root]);
    expect(restored.code).toBe(0);
    expect(fs.readFileSync(chapter, "utf8")).toContain("First paragraph.");
    expect(fs.readFileSync(path.join(root, ".snapshots", "before-restore-good-1", "chapters", "chapter-01.md"), "utf8")).toContain("title: [broken");

    // Its undo puts the broken chapter back, and leaves the reindex for later.
    const undo = invoke(cwd, ["snapshot", "--restore", "before-restore-good-1", "--path", root]);
    expect(undo.code).toBe(0);
    expect(undo.out).toContain("Registries not rebuilt: some restored files do not parse. Fix them (story validate --path book lists them), then run story reindex --path book\n");
    expect(fs.readFileSync(chapter, "utf8")).toContain("title: [broken");
    expect(json(invoke(cwd, ["snapshot", "--restore", "good", "--json", "--path", root])).data.reindexed).toBe(true);
  });

  test("--dry-run says when the project already matches", () => {
    const { cwd, root } = small();
    invoke(cwd, ["snapshot", "same", "--path", root]);
    expect(invoke(cwd, ["snapshot", "--restore", "same", "--dry-run", "--path", root]).out).toBe("The project already matches snapshot same: nothing to restore\nDry run: story snapshot would make no changes; nothing was written\n");
  });

  test("removes only the folders it empties, never one already empty, one that holds more, or one init makes (#524)", () => {
    const { cwd, root } = small();
    fs.mkdirSync(path.join(root, "drafts"));
    invoke(cwd, ["snapshot", "base", "--path", root]);
    // Emptied, with the folder that holds it, and a shallower one that sorts
    // later: deepest first.
    writeMarkdown(path.join(root, "scraps", "deep", "ships.md"), "title: Ships");
    writeMarkdown(path.join(root, "zeta", "last.md"), "title: Last");
    // Each of these still holds something the restore never touches: an
    // empty folder, a hidden folder (one level down, too), a nested
    // project, dist/, an image.
    const keepers = {
      notes: ["old"],
      extras: [".obsidian"],
      "lore/deep": [".obsidian"],
      side: ["spin"],
      misc: ["dist"],
      art: []
    };
    for (const [folder, [inside]] of Object.entries(keepers)) {
      writeMarkdown(path.join(root, ...folder.split("/"), "page.md"), "title: Page");
      if (inside !== undefined) {
        fs.mkdirSync(path.join(root, ...folder.split("/"), inside));
      }
    }
    writeMarkdown(path.join(root, "side", "spin", "story.md"), "title: Spin");
    fs.writeFileSync(path.join(root, "misc", "dist", "book.md"), "built\n");
    fs.writeFileSync(path.join(root, "art", "cover.png"), "not markdown\n");
    // A folder init makes stays, though the restore empties it.
    writeMarkdown(path.join(root, "worldbuilding", "locations", "harbour.md"), "name: Harbour\ntype: other");

    const preview = json(invoke(cwd, ["snapshot", "--restore", "base", "--dry-run", "--json", "--path", root])).data;
    expect(preview.removedFolders).toEqual(["scraps/deep", "scraps", "zeta"]);
    expect(preview.changes.filter((change) => change.action === "rmdir").map((change) => change.path)).toEqual(["scraps/deep", "scraps", "zeta"]);
    const real = json(invoke(cwd, ["snapshot", "--restore", "base", "--json", "--path", root])).data;
    expect(real.changes).toEqual(preview.changes);
    expect(real.removedFolders).toEqual(["scraps/deep", "scraps", "zeta"]);
    expect(real.deleted).toContain("worldbuilding/locations/harbour.md");
    expect(real.deleted).toContain("lore/deep/page.md");
    expect(fs.existsSync(path.join(root, "scraps"))).toBe(false);
    for (const folder of ["drafts", "notes/old", "extras/.obsidian", "lore/deep/.obsidian", "side/spin/story.md", "misc/dist/book.md", "art/cover.png", "worldbuilding/locations"]) {
      expect(fs.existsSync(path.join(root, ...folder.split("/")))).toBe(true);
    }
    expect(fs.readdirSync(path.join(root, "worldbuilding", "locations"))).toEqual([]);

    // Undone, the safety snapshot puts the files, and so their folders, back.
    const undo = invoke(cwd, ["snapshot", "--restore", "before-restore-base-1", "--path", root]);
    expect(undo.out).toContain("  create  scraps/deep/ships.md\n");
    expect(undo.out).not.toContain("rmdir");
  });

  test.skipIf(CHMOD_IGNORED)("a folder it cannot remove is a warning, and the restore still finishes (#524)", () => {
    const { cwd, root } = small();
    invoke(cwd, ["snapshot", "base", "--path", root]);
    writeMarkdown(path.join(root, "scraps", "deep", "ships.md"), "title: Ships");
    // scraps/ cannot lose its subfolder, though deep/ can lose its file.
    fs.chmodSync(path.join(root, "scraps"), 0o555);
    try {
      const preview = invoke(cwd, ["snapshot", "--restore", "base", "--dry-run", "--json", "--path", root]);
      const real = invoke(cwd, ["snapshot", "--restore", "base", "--json", "--path", root]);
      expect(real.code).toBe(0);
      const data = json(real).data;
      expect(data).toMatchObject({ deleted: ["scraps/deep/ships.md"], removedFolders: [], reindexed: true });
      expect(data.changes).toEqual(json(preview).data.changes);
      expect(json(real).diagnostics).toEqual([expect.objectContaining({ code: "folder-not-removed", file: "scraps/deep" })]);
      expect(fs.readdirSync(path.join(root, "scraps", "deep"))).toEqual([]);
    } finally {
      fs.chmodSync(path.join(root, "scraps"), 0o755);
    }
    const text = invoke(cwd, ["snapshot", "--restore", "before-restore-base-1", "--path", root]);
    expect(text.code).toBe(0);
  });

  test("checks a folder again before it removes it, and leaves a symlink in its place alone (#524)", () => {
    const { cwd, root } = small();
    invoke(cwd, ["snapshot", "base", "--path", root]);
    writeMarkdown(path.join(root, "notes", "idea.md"), "title: Idea");
    // As if notes/ had been swapped for a link to a folder outside the
    // project after the restore was planned.
    const outside = path.join(makeTempDir(), "elsewhere");
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(root, "linked"), "junction");
    const plan = { ...planRestore(root, "base"), folders: ["linked"] };
    const result = restoreSnapshot(root, { name: "base", plan });
    expect(result.deleted).toEqual(["notes/idea.md"]);
    expect(result.removedFolders).toEqual([]);
    expect(result.warnings.map((warning) => warning.code)).toEqual(["folder-not-removed"]);
    expect(result.warnings[0].message).toStartWith("Could not remove linked/, which the restore left empty (");
    expect(fs.existsSync(outside)).toBe(true);
  });

  test("where a folder ignores case, restores a file the project spells another way, and never deletes it (#581)", () => {
    const { root } = small();
    writeMarkdown(path.join(root, "notes", "Notes.md"), "title: Notes", "As in the snapshot.\n");
    fs.mkdirSync(path.join(root, "worldbuilding", "locations"), { recursive: true });
    snapshotProject(root, { name: "base" });
    // Renamed in case and edited; chapters/ renamed in case, with a chapter
    // to create in it; an init folder renamed in case, with a file to
    // delete. The identity is injected, so this runs on every file system.
    fs.rmSync(path.join(root, "notes", "Notes.md"));
    writeMarkdown(path.join(root, "notes", "notes.md"), "title: Notes", "Edited since.\n");
    renameCase(path.join(root, "chapters"), path.join(root, "Chapters"));
    fs.rmSync(path.join(root, "Chapters", "chapter-02.md"));
    renameCase(path.join(root, "worldbuilding", "locations"), path.join(root, "worldbuilding", "Locations"));
    writeMarkdown(path.join(root, "worldbuilding", "Locations", "harbour.md"), "title: Harbour");

    const options = { name: "base", identity: caseless(root) };
    const plan = planRestore(root, "base", options);
    expect(plan.writes.map((write) => [write.path, write.created])).toEqual([["Chapters/chapter-02.md", true], ["notes/notes.md", false]]);
    expect(plan.deletes.map((file) => file.path)).toEqual(["worldbuilding/Locations/harbour.md"]);
    expect(plan.folders).toEqual([]);
    const result = restoreSnapshot(root, options);
    expect(result).toMatchObject({ updated: ["notes/notes.md"], created: ["Chapters/chapter-02.md"], deleted: ["worldbuilding/Locations/harbour.md"], removedFolders: [] });
    expect(fs.readFileSync(path.join(root, "notes", "notes.md"), "utf8")).toContain("As in the snapshot.");
    expect(fs.readFileSync(path.join(root, "Chapters", "chapter-02.md"), "utf8")).toContain("Cut me later.");
    expect(fs.existsSync(path.join(root, "worldbuilding", "Locations"))).toBe(true);
  });

  test("refuses, before any change, a snapshot file it cannot match to one project file (#581)", () => {
    const { root } = small();
    writeMarkdown(path.join(root, "notes", "Notes.md"), "title: Notes");
    snapshotProject(root, { name: "base" });
    fs.rmSync(path.join(root, "notes", "Notes.md"));
    writeMarkdown(path.join(root, "notes", "a.md"), "title: A");
    writeMarkdown(path.join(root, "notes", "b.md"), "title: B");
    // A file system that gives every note one identity (no inode numbers),
    // and one that finds Notes.md but lists no name that is the same file.
    const blurred = (file) => (path.basename(path.dirname(file)) === "notes" ? "one" : identity(file));
    expect(() => restoreSnapshot(root, { name: "base", identity: blurred })).toThrow("Cannot restore snapshot base: the project finds notes/Notes.md under another spelling, but cannot tell which of its files that is (a.md, b.md). Nothing was changed");
    const ghost = (file) => (path.basename(file) === "Notes.md" ? "ghost" : identity(file));
    expect(() => restoreSnapshot(root, { name: "base", identity: ghost })).toThrow("cannot tell which of its files that is. Nothing was changed");
    expect(fs.readdirSync(path.join(root, ".snapshots")).sort()).toEqual([".gitignore", "base"]);
  });

  test("refuses a snapshot with two files that the project finds as one, on any file system (#581)", () => {
    // Names that no file system folds together, so both can be saved, and a
    // lookup that takes them for one file.
    const { root } = small();
    writeMarkdown(path.join(root, "notes", "one.md"), "title: One");
    writeMarkdown(path.join(root, "notes", "two.md"), "title: Two");
    snapshotProject(root, { name: "base" });
    fs.unlinkSync(path.join(root, "notes", "two.md"));
    const folded = (file) => identity(file.replace("two.md", "one.md"));
    expect(() => planRestore(root, "base", { identity: folded })).toThrow("Cannot restore snapshot base: its notes/one.md and notes/two.md are one file in this project (notes/one.md), whose folder does not tell the two spellings apart. Nothing was changed");
  });

  test.skipIf(IGNORES_CASE)("refuses a snapshot whose two spellings are one file in the project (#581)", () => {
    const { root } = small();
    writeMarkdown(path.join(root, "notes", "notes.md"), "title: Notes");
    writeMarkdown(path.join(root, "notes", "Notes.md"), "title: Other Notes");
    snapshotProject(root, { name: "base" });
    fs.unlinkSync(path.join(root, "notes", "Notes.md"));
    expect(() => restoreSnapshot(root, { name: "base", identity: caseless(root) })).toThrow("Cannot restore snapshot base: its notes/Notes.md and notes/notes.md are one file in this project (notes/notes.md), whose folder does not tell the two spellings apart. Nothing was changed");
    // Where the folder tells them apart, both are restored.
    expect(restoreSnapshot(root, { name: "base" }).created).toEqual(["notes/Notes.md"]);
  });

  test.skipIf(!IGNORES_CASE)("on a file system that ignores case, keeps a file or folder renamed only in case (#581)", () => {
    const { cwd, root } = project();
    writeMarkdown(path.join(root, "notes", "Notes.md"), "title: Notes", "As in the snapshot.\n");
    invoke(cwd, ["snapshot", "base", "--path", root]);
    renameCase(path.join(root, "notes", "Notes.md"), path.join(root, "notes", "notes.md"));
    fs.writeFileSync(path.join(root, "notes", "notes.md"), "---\ntitle: Notes\n---\nEdited since.\n");
    renameCase(path.join(root, "chapters"), path.join(root, "Chapters"));
    fs.rmSync(path.join(root, "Chapters", "chapter-02.md"));
    renameCase(path.join(root, "worldbuilding", "locations"), path.join(root, "worldbuilding", "Locations"));
    writeMarkdown(path.join(root, "worldbuilding", "Locations", "harbour.md"), "title: Harbour");

    const preview = json(invoke(cwd, ["snapshot", "--restore", "base", "--dry-run", "--json", "--path", root])).data;
    const real = json(invoke(cwd, ["snapshot", "--restore", "base", "--json", "--path", root]));
    expect(real.data).toMatchObject({ updated: ["notes/notes.md"], created: ["Chapters/chapter-02.md"], deleted: ["worldbuilding/Locations/harbour.md"], removedFolders: [] });
    expect(real.data.changes).toEqual(preview.changes);
    expect(fs.readdirSync(path.join(root, "notes"))).toEqual(["notes.md"]);
    expect(fs.readFileSync(path.join(root, "notes", "Notes.md"), "utf8")).toContain("As in the snapshot.");
    expect(fs.readFileSync(path.join(root, "chapters", "chapter-02.md"), "utf8")).toContain("Cut me later.");
    expect(fs.existsSync(path.join(root, "worldbuilding", "Locations"))).toBe(true);

    // The same text under another case: nothing to restore, and nothing lost.
    renameCase(path.join(root, "notes", "notes.md"), path.join(root, "notes", "NOTES.md"));
    expect(invoke(cwd, ["snapshot", "--restore", "base", "--path", root]).out).toBe("The project already matches snapshot base: nothing to restore\n");
    expect(fs.readdirSync(path.join(root, "notes"))).toEqual(["NOTES.md"]);
  });
});

describe("story similarity --snapshot", () => {
  test("compares the chapters with a saved snapshot, found by name or id", () => {
    const { cwd, root } = small();
    writeChapter(root, 1, "The lighthouse keeper climbed the stairs every night before the storm came in.");
    invoke(cwd, ["snapshot", "Draft One", "--path", root]);
    writeChapter(root, 1, "Years later, the lighthouse keeper climbed the stairs every night before the storm came in, alone.");
    const result = invoke(cwd, ["similarity", root, "--snapshot", "Draft One"]);
    expect(result.code).toBe(0);
    expect(result.out).toStartWith("Similarity against snapshot draft-one: ");
    expect(result.err).toContain("with .snapshots/draft-one/chapters/chapter-01.md (ch01-p1)");
    const data = json(invoke(cwd, ["similarity", root, "--snapshot", "draft-one", "--json"])).data;
    expect(data.label).toBe("snapshot draft-one");
    expect(data.passages[0]).toMatchObject({ file: "chapters/chapter-01.md", words: 13 });
    expect(invoke(cwd, ["similarity", root, "--snapshot", "draft-one", "--against", "x"]).err).toContain("one of --against <file|folder|git-ref> or --snapshot <name>, not both");
    expect(invoke(cwd, ["similarity", root, "--snapshot", "nope"]).err).toContain("No snapshot named nope");
    // A snapshot folder without story.md is not read as loose text.
    writeMarkdown(path.join(root, ".snapshots", "by-hand", "notes.md"), "title: Notes", "The lighthouse keeper climbed the stairs every night before the storm came in.");
    const loose = invoke(cwd, ["similarity", root, "--snapshot", "by-hand"]);
    expect(loose.code).toBe(3);
    expect(loose.err).toContain("Cannot check similarity with snapshot by-hand: .snapshots/by-hand has no story.md");

    // --snapshot on the command line drops a cli-defaults --against.
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^---\n/, "---\ncli-defaults:\n  - command: similarity\n    against: ../missing.txt\n"));
    expect(invoke(cwd, ["similarity", root, "--snapshot", "draft-one"]).out).toStartWith("Similarity against snapshot draft-one: ");
  });
});
