import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runCli } from "../src/cli.js";
import { MAX_READ_BYTES, MAX_UNDO_LINE_BYTES, TEMPORARY_FILE_PATTERN, UNDO_LOG, contentHash, removeFile, withUndoLog, writeFile } from "../src/files.js";
import { LOCK_FILE } from "../src/lock.js";
import { assertNoInterruptedChange, interruptedChange, undoInterruptedChange } from "../src/undo.js";
import { createStoryProject, mergeChapters, moveEntity, removeEntity, renameEntity, splitChapter, validateProject } from "../src/story.js";
import { collectStories } from "../src/collect.js";
import { makeTempDir, memoryIo, otherLivePid, reusableFixture, whileWriting, writeMarkdown } from "./helpers.js";

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// Every file under `root` with its text, hidden files included.
function snapshot(root) {
  const files = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        files[path.relative(root, full).split(path.sep).join("/")] = fs.readFileSync(full, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

function edit(root, file, change) {
  const full = path.join(root, file);
  fs.writeFileSync(full, change(fs.readFileSync(full, "utf8")), "utf8");
}

function writeChapter(root, number, title, text) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: ${title}\nnumber: ${number}\ncharacters:\n  - mara-quill\nstatus: draft`, `\n# Chapter ${number}: ${title}\n\n## Chapter Text\n\n${text}`);
}

const MARA = "characters/mara-quill.md";

// Three chapters with a character in each, two scenes in chapter 2 with a
// scene break between their text, a clue planted in chapter 2 and paid off
// in chapter 3, story.md queries that name the character and a chapter, and
// style-sheet.md samples that name chapters 2 and 3, so each command changes several files.
const copyBook = reusableFixture("story-undo-", (cwd) => {
  const root = createStoryProject({ cwd, title: "Undo Book" }).root;
  writeMarkdown(path.join(root, MARA), "name: Mara Quill\nrole: supporting\nstatus: alive", "\n# Mara Quill\n");
  writeChapter(root, 1, "One", "Mara woke.\n");
  writeChapter(root, 2, "Two", "Mara walked to the quay.\n\n* * *\n\nThe boat was late.\n");
  writeChapter(root, 3, "Three", "The ferry crossed.\n\n* * *\n\nThe gulls rose.\n");
  for (const [scene, title] of [[1, "The Quay"], [2, "The Boat"]]) {
    writeMarkdown(path.join(root, "scenes", `chapter-02-scene-0${scene}.md`), `title: ${title}\nchapter: chapter-02\nscene: ${scene}\ncharacters:\n  - mara-quill\nstatus: outline`, `\n# ${title}\n`);
  }
  writeMarkdown(path.join(root, "continuity", "clues", "the-ticket.md"), "title: The Ticket\nstatus: paid-off\nplanted: chapter-02\npayoff: chapter-03\ncharacters:\n  - mara-quill", "\n# The Ticket\n");
  const queries = ["queries:", "  - name: with-mara", "    kind: chapters", "    where: [characters=mara-quill]", "  - name: quay", "    kind: scenes", "    where: [chapter=chapter-02]"];
  edit(root, "story.md", (text) => text.replace("\n---\n", `\n${queries.join("\n")}\n---\n`));
  edit(root, "style-sheet.md", (text) => text.replace("type: style-sheet\n", "type: style-sheet\nsamples:\n  - chapters/chapter-02.md\n  - chapters/chapter-03.md\n"));
  expect(invoke(root, ["reindex"]).code).toBe(0);
  expect(invoke(root, ["wordcount", "--write"]).code).toBe(0);
  return path.basename(root);
});

function book() {
  const { copy, value } = copyBook();
  return path.join(copy, value);
}

// book() with a fourth chapter, made branching: chapter 1 leads to chapter
// 2 or chapter 4, so a split of chapter 2 adds a choice to it and a split
// or merge rewrites the choice into chapter 4.
function branching() {
  const root = book();
  writeChapter(root, 4, "Four", "They landed.\n");
  edit(root, "chapters/chapter-01.md", (text) => text.replace(/\nstatus: /, "\nchoices:\n  - text: Take the ferry\n    to: chapter-02\n  - text: Walk the coast\n    to: chapter-04\nstatus: "));
  return root;
}

// A collection collected once from three sibling story projects, then
// changed so the next collect rewrites one chapter, moves another, and
// removes a third.
function shelf() {
  const parent = makeTempDir();
  for (const title of ["Low Tide", "Salt", "Lantern"]) {
    const story = path.join(parent, title.toLowerCase().replace(" ", "-"));
    writeMarkdown(path.join(story, "story.md"), `title: ${title}\nschema-version: 2\nstatus: drafting`, `\n# ${title}\n`);
    writeChapter(story, 1, title, `${title} begins.\n`);
    edit(story, "chapters/chapter-01.md", (text) => text.replace("characters:\n  - mara-quill\n", ""));
  }
  const root = createStoryProject({ cwd: parent, title: "Shelf" }).root;
  const withStories = (list) => edit(root, "story.md", (text) => text.replace(/^stories:\n(?: {2}- .*\n)*/m, "").replace(/^title: Shelf\n/m, `title: Shelf\nstories:\n${list.map((entry) => `  - ../${entry}\n`).join("")}`));
  withStories(["low-tide", "salt", "lantern"]);
  expect(collectStories(root).stories).toHaveLength(3);
  edit(path.join(parent, "salt"), "chapters/chapter-01.md", (text) => text.replace("Salt begins.", "Salt changed."));
  withStories(["salt", "lantern"]);
  return root;
}

// Each command that keeps an undo log, as the API runs it, as typed, and as
// its log names it, with the project the kill test runs it on when that is
// not book().
const COMMANDS = {
  split: { run: (root) => splitChapter(root, { id: "chapter-02", at: "1" }), argv: ["split", "chapter-02", "--at", "1"], name: "story split chapter-02 --at 1", fixture: branching },
  merge: { run: (root) => mergeChapters(root, { id: "chapter-01", next: "chapter-02" }), argv: ["merge", "chapter-01", "chapter-02"], name: "story merge chapter-01 chapter-02" },
  move: { run: (root) => moveEntity(root, { kind: "chapter", id: "chapter-02", number: "5" }), argv: ["move", "chapter", "chapter-02", "--number", "5"], name: "story move chapter chapter-02 --number 5" },
  rename: { run: (root) => renameEntity(root, { kind: "character", id: "mara-quill", name: "Mara Tide" }), argv: ["rename", "character", "mara-quill", "Mara Tide"], name: "story rename character mara-quill 'Mara Tide'" },
  remove: { run: (root) => removeEntity(root, { kind: "character", id: "mara-quill" }), argv: ["remove", "character", "mara-quill"], name: "story remove character mara-quill" },
  collect: { run: (root) => collectStories(root), name: "story collect", fixture: shelf },
  "merge in a branching book": { run: (root) => mergeChapters(root, { id: "chapter-02", next: "chapter-03" }), name: "story merge chapter-02 chapter-03", fixture: branching }
};

// A split of the last chapter, which moves no other chapter or scene, so it
// takes a third of the work of COMMANDS.split and makes three changes.
const LAST_SPLIT = { run: (root) => splitChapter(root, { id: "chapter-03", at: "1" }), argv: ["split", "chapter-03", "--at", "1"], name: "story split chapter-03 --at 1" };

const POSIX = process.platform !== "win32";

// Runs `run` and stops it, as a kill would, at its `at`th change to a file
// in `root`: a rename into place or a delete. With `at` 0 it runs to the
// end. Every change must find its line in the undo log, naming the file and
// what it is about to hold, written and flushed to disk, and the log's own
// name flushed to its folder; the folder is flushed again once the finished
// run deletes the log. `reached`, when given, is called just before each
// change with its file and the temporary file a rename would put there.
function stoppedAt(root, at, run, reached = () => {}) {
  const real = { openSync: fs.openSync, writeFileSync: fs.writeFileSync, fsyncSync: fs.fsyncSync, renameSync: fs.renameSync, rmSync: fs.rmSync };
  const log = path.join(root, UNDO_LOG);
  const folders = new Map();
  let logDescriptor = null;
  let unflushed = false;
  let named = false;
  let deleted = null;
  let count = 0;
  const change = (file, after, temporary = null) => {
    const name = path.basename(String(file));
    if (!String(file).startsWith(root) || name === UNDO_LOG || TEMPORARY_FILE_PATTERN.test(name)) {
      return;
    }
    const last = JSON.parse(fs.readFileSync(log, "utf8").trimEnd().split("\n").at(-1));
    expect(last).toMatchObject({ path: path.relative(root, String(file)).split(path.sep).join("/"), after });
    expect({ unflushed, named }).toEqual({ unflushed: false, named: POSIX });
    count += 1;
    reached(String(file), temporary);
    if (count === at) {
      throw new Error("killed");
    }
  };
  fs.openSync = (file, ...rest) => {
    const descriptor = real.openSync(file, ...rest);
    folders.set(descriptor, fs.statSync(file).isDirectory() ? path.resolve(String(file)) : null);
    if (String(file) === log) {
      logDescriptor = descriptor;
    } else if (descriptor === logDescriptor) {
      // The log was closed, and its number given to this.
      logDescriptor = null;
    }
    return descriptor;
  };
  fs.writeFileSync = (target, ...rest) => {
    if (target === logDescriptor) {
      unflushed = true;
    }
    return real.writeFileSync(target, ...rest);
  };
  fs.fsyncSync = (descriptor) => {
    const result = real.fsyncSync(descriptor);
    if (descriptor === logDescriptor) {
      unflushed = false;
    } else if (folders.get(descriptor) === root) {
      named ||= logDescriptor !== null;
      deleted = deleted === false ? true : deleted;
    }
    return result;
  };
  fs.renameSync = (from, to) => {
    change(to, contentHash(fs.readFileSync(from)), String(from));
    return real.renameSync(from, to);
  };
  fs.rmSync = (file, options) => {
    if (String(file) === log) {
      deleted = false;
    } else if (fs.existsSync(file)) {
      change(file, null);
    }
    return real.rmSync(file, options);
  };
  let finished = false;
  try {
    run();
    finished = true;
  } catch (error) {
    if (!error.message.endsWith("killed")) {
      throw error;
    }
  } finally {
    Object.assign(fs, real);
  }
  if (finished) {
    expect(deleted).toBe(POSIX);
  }
}

// The project's files without the temporary files a killed write leaves.
function withoutTemporary(files) {
  return Object.fromEntries(Object.entries(files).filter(([file]) => !TEMPORARY_FILE_PATTERN.test(path.posix.basename(file))));
}

// book() with a command stopped at its change number `at`, and what it held
// before.
const stoppedBook = (command, at) => {
  let original;
  const make = reusableFixture("story-undo-", (cwd) => {
    const from = book();
    original = snapshot(from);
    const root = path.join(cwd, path.basename(from));
    fs.cpSync(from, root, { recursive: true });
    stoppedAt(root, at, () => command.run(root));
    return path.basename(root);
  });
  return () => {
    const { copy, value } = make();
    return { root: path.join(copy, value), original };
  };
};
const stoppedSplit = stoppedBook(COMMANDS.split, 8);
const stoppedLastSplit = stoppedBook(LAST_SPLIT, 3);
const stoppedMerge = stoppedBook(COMMANDS.merge, 4);

// The changes an undo log lists, as { path, after, before, mode }.
function loggedChanges(root) {
  return fs.readFileSync(path.join(root, UNDO_LOG), "utf8").trimEnd().split("\n").slice(1).map((line) => JSON.parse(line));
}

// A folder with just enough of a project for a command to find its log.
function smallProject() {
  const root = makeTempDir();
  writeMarkdown(path.join(root, "story.md"), "title: Small\nschema-version: 2", "\n# Small\n");
  writeChapter(root, 1, "One", "Mara woke.\n");
  return root;
}

const unreadable = `${UNDO_LOG} is not an undo log story can read (line 2), so nothing was changed. Delete it, then check the project with story validate and story links`;

describe("undo logs (#604)", () => {
  for (const [command, { run, name, fixture: make = book }] of Object.entries(COMMANDS)) {
    test(`${command} stopped at any change is put back whole`, () => {
      const root = make();
      const textOf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
      const put = (file, text) => (text === null ? fs.rmSync(file, { force: true }) : fs.writeFileSync(file, text));
      const kept = fs.existsSync(path.join(root, MARA));
      if (kept) {
        fs.chmodSync(path.join(root, MARA), 0o600);
      }
      const original = snapshot(root);
      const originalText = (file) => original[path.relative(root, file).split(path.sep).join("/")] ?? null;
      // What a kill at each change would leave: the files changed before it,
      // the log, and the temporary file of the change itself.
      const kills = [];
      const changed = new Map();
      let last = null;
      const log = path.join(root, UNDO_LOG);
      stoppedAt(root, 0, () => run(root), (file, temporary) => {
        if (last !== null) {
          changed.set(last, textOf(last));
        }
        last = file;
        kills.push(new Map([...changed, [log, textOf(log)], ...(temporary === null ? [] : [[temporary, textOf(temporary)]])]));
      });
      changed.set(last, textOf(last));
      expect(kills.length).toBeGreaterThan(2);
      expect(fs.existsSync(log)).toBe(false);
      // The run changed the files that name what it changed: the saved
      // queries, which name the character and chapter 2, and a branching
      // book's choices.
      const names = [...changed].filter(([file, text]) => originalText(file) !== text).map(([file]) => path.relative(root, file).split(path.sep).join("/"));
      if (["rename", "move", "merge"].includes(command)) {
        expect(names).toContain("story.md");
      }
      if (["split", "move", "merge"].includes(command)) {
        expect(names).toContain("style-sheet.md");
      }
      if (make === branching) {
        expect(names).toContain("chapters/chapter-01.md");
      }
      // Every change was logged: with the logged ones put back, nothing differs.
      for (const file of changed.keys()) {
        put(file, originalText(file));
      }
      expect(snapshot(root)).toEqual(original);

      // One project takes on each state in turn. The undo writes only files
      // the log names; the last check covers the others.
      for (const [index, state] of kills.entries()) {
        for (const [file, text] of state) {
          put(file, text);
        }
        expect(interruptedChange(root)).toEqual({ command: name });
        // The first line is in the log before its change is made.
        expect({ index, putBack: undoInterruptedChange(root).files.length > 0 }).toEqual({ index, putBack: index > 0 });
        for (const file of changed.keys()) {
          expect({ index, file, text: textOf(file) }).toEqual({ index, file, text: originalText(file) });
        }
        // A file the change deleted comes back with its own permissions.
        if (POSIX && kept && state.get(path.join(root, MARA)) === null) {
          expect(fs.statSync(path.join(root, MARA)).mode & 0o777).toBe(0o600);
        }
        for (const file of state.keys()) {
          if (TEMPORARY_FILE_PATTERN.test(path.basename(file))) {
            fs.rmSync(file);
          }
        }
      }
      expect(kills.some((state) => state.get(path.join(root, MARA)) === null)).toBe(command === "rename" || command === "remove");
      expect(snapshot(root)).toEqual(original);
    });
  }

  test.skipIf(!POSIX)("a command killed for real leaves a log that puts the project back", () => {
    const root = book();
    const original = snapshot(root);
    // In a child, which kills itself just before its third change, after
    // that change's line is in the log.
    const script = `
      const fs = (await import("node:fs")).default;
      const { splitChapter } = await import(${JSON.stringify(pathToFileURL(path.join(import.meta.dir, "..", "src", "story.js")).href)});
      const root = ${JSON.stringify(root)};
      let changes = 0;
      const change = (file) => {
        if (String(file).startsWith(root) && (changes += 1) === 3) {
          process.kill(process.pid, "SIGKILL");
        }
      };
      const { renameSync, rmSync } = fs;
      fs.renameSync = (from, to) => {
        change(to);
        return renameSync(from, to);
      };
      fs.rmSync = (file, options) => {
        if (fs.existsSync(file)) {
          change(file);
        }
        return rmSync(file, options);
      };
      splitChapter(root, { id: "chapter-02", at: "1" });
    `;
    const result = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 30000 });
    expect(result.signal).toBe("SIGKILL");
    const lines = fs.readFileSync(path.join(root, UNDO_LOG), "utf8").trimEnd().split("\n");
    expect(lines.length).toBe(4);
    expect(interruptedChange(root)).toEqual({ command: COMMANDS.split.name });
    expect(undoInterruptedChange(root).files.length).toBeGreaterThan(0);
    expect(withoutTemporary(snapshot(root))).toEqual(original);
  });

  test("the same command run again puts the change back first and says so, also when it then fails, and its dry run previews that", () => {
    const { root } = stoppedLastSplit();
    const stopped = snapshot(root);
    // Every file it had changed: the last change logged was never made.
    const files = [...new Set(loggedChanges(root).slice(0, -1).map((change) => change.path))];
    expect(files).toHaveLength(2);

    const preview = invoke(root, [...LAST_SPLIT.argv, "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.err).toStartWith(`note: story split chapter-03 --at 1 stopped part way, so this would first put back the ${files.length} files it had changed\nwarning: `);
    // The log is the command's own bookkeeping, not a change it lists.
    expect(preview.out).toContain("chapters/chapter-03.md");
    expect(preview.out).not.toContain(UNDO_LOG);
    expect(snapshot(root)).toEqual(stopped);

    const rerun = invoke(root, [...LAST_SPLIT.argv, "--json"]);
    expect(rerun.code).toBe(0);
    const { undone, newId, changes } = JSON.parse(rerun.out).data;
    expect(undone).toEqual({ command: LAST_SPLIT.name, files });
    expect(newId).toBe("chapter-04");
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.map((change) => change.path)).not.toContain(UNDO_LOG);

    // Another rerun, whose first change after the put-back fails.
    const { root: clean, original } = stoppedLastSplit();
    const real = { renameSync: fs.renameSync, rmSync: fs.rmSync };
    let putBack = false;
    fs.rmSync = (file, options) => {
      putBack ||= file === path.join(clean, UNDO_LOG);
      return real.rmSync(file, options);
    };
    fs.renameSync = (from, to) => {
      if (putBack) {
        throw Object.assign(new Error("EIO"), { code: "EIO" });
      }
      return real.renameSync(from, to);
    };
    let error = null;
    try {
      LAST_SPLIT.run(clean);
    } catch (caught) {
      error = caught;
    } finally {
      Object.assign(fs, real);
    }
    expect(error.message).toEndWith(": EIO");
    expect(error.hint).toBe(`${LAST_SPLIT.name} had stopped part way, so the ${files.length} files it changed were put back first`);
    expect(snapshot(clean)).toEqual(original);
    // The first rerun made what a split of the untouched book makes.
    LAST_SPLIT.run(clean);
    expect(snapshot(root)).toEqual(snapshot(clean));
  });

  test("the log of another command, or of the same one with other arguments, is refused rather than put back", () => {
    const { root } = stoppedSplit();
    const stopped = snapshot(root);
    const refusal = (command) => `${COMMANDS.split.name} stopped part way, and ${UNDO_LOG} holds what it changed, so ${command} would build on a change made only in part; nothing was changed. Run story doctor --fix to put those files back first, or run ${COMMANDS.split.name} again to finish it`;
    // Putting the split back first would make this remove a different
    // chapter from the one the writer named.
    expect(invoke(root, ["remove", "chapter", "chapter-03"])).toEqual({ code: 4, out: "", err: `${refusal("story remove chapter chapter-03")}\n` });
    expect(invoke(root, ["split", "chapter-02", "--at", "2", "--dry-run"])).toEqual({ code: 4, out: "", err: `${refusal("story split chapter-02 --at 2")}\n` });
    expect(invoke(root, ["rename", "character", "mara-quill", "Mara Tide", "--prose", "--id", "tide"]).err).toBe(`${refusal("story rename character mara-quill 'Mara Tide' --id tide --prose")}\n`);
    expect(invoke(root, ["move", "scene", "chapter-02-scene-01", "--chapter", "chapter-01", "--scene", "2"]).err).toBe(`${refusal("story move scene chapter-02-scene-01 --chapter chapter-01 --scene 2")}\n`);
    expect(() => mergeChapters(root, { id: "chapter-01", next: "chapter-02" })).toThrow(refusal("story merge chapter-01 chapter-02"));
    expect(snapshot(root)).toEqual(stopped);
  });

  for (const flag of ["--follows", "--precedes"]) {
    test(`init ${flag} leaves an interrupted book recoverable (#1091)`, () => {
      const { root, original } = stoppedMerge();
      const cwd = path.dirname(root);
      const stopped = snapshot(root);
      const result = invoke(cwd, ["init", "New Book", flag, path.basename(root)]);
      expect(result.code).toBe(4);
      expect(result.err).toContain(UNDO_LOG);
      expect(fs.existsSync(path.join(cwd, "new-book"))).toBe(false);
      expect(snapshot(root)).toEqual(stopped);
      invoke(root, ["doctor", "--fix"]);
      expect(snapshot(root)).toEqual(original);
    });
  }

  test("while the log is there, validate reports it, other write commands are refused, and doctor --fix puts the change back", () => {
    const { root, original } = stoppedMerge();
    expect(validateProject(root).errors.filter((finding) => finding.code === "interrupted-change")).toEqual([{
      code: "interrupted-change",
      message: `${COMMANDS.merge.name} stopped part way, and ${UNDO_LOG} holds what it changed: run story doctor --fix to put those files back, or run ${COMMANDS.merge.name} again to finish it`,
      file: UNDO_LOG,
      chapter: null
    }]);
    expect(invoke(root, ["check"]).code).toBe(1);

    const stopped = snapshot(root);
    const refusal = (command) => `${COMMANDS.merge.name} stopped part way, and ${UNDO_LOG} holds what it changed, so story ${command} would build on a change made only in part; nothing was changed. Run story doctor --fix to put those files back first, or run ${COMMANDS.merge.name} again to finish it\n`;
    expect(invoke(root, ["reindex"])).toEqual({ code: 4, out: "", err: refusal("reindex") });
    expect(invoke(root, ["reindex", "--dry-run"])).toEqual({ code: 4, out: "", err: refusal("reindex") });
    expect(invoke(root, ["add", "character", "Ilse"]).code).toBe(4);
    // A command that writes only with a flag is refused with it.
    expect(invoke(root, ["wordcount", "--write"])).toEqual({ code: 4, out: "", err: refusal("wordcount") });
    expect(invoke(root, ["snapshot", "--restore", "first"])).toEqual({ code: 4, out: "", err: refusal("snapshot") });
    // init --force and import --force into the folder are refused too.
    const parent = path.dirname(root);
    const folder = path.basename(root);
    expect(invoke(parent, ["init", "Undo Book", "--dir", folder, "--force"])).toEqual({ code: 4, out: "", err: refusal("init --force") });
    const manuscript = path.join(makeTempDir(), "draft.md");
    fs.writeFileSync(manuscript, "# Undo Book\n\n## Chapter 1\n\nNew words.\n");
    expect(invoke(parent, ["import", manuscript, "--title", "Undo Book", "--dir", folder, "--force"])).toEqual({ code: 4, out: "", err: refusal("import --force") });
    // So are the commands that write output, a --dry-run too (#723).
    for (const argv of [["export"], ["export", "--dry-run"], ["build"], ["build", "--dry-run"], ["synopsis"], ["diagram", "arcs", "--out", "arcs.mmd"], ["diagram", "arcs", "--out", "arcs.mmd", "--dry-run"]]) {
      expect(invoke(root, argv)).toEqual({ code: 4, out: "", err: refusal(argv[0]) });
    }
    // Reading commands still run.
    expect(invoke(root, ["wordcount"]).code).toBe(0);
    expect(invoke(root, ["doctor"]).out).toContain("Fix validation errors");
    expect(snapshot(root)).toEqual(stopped);

    // The preview's checks read the restored copy, so what they find has no
    // positions in the project.
    const mara = fs.readFileSync(path.join(root, MARA), "utf8");
    edit(root, MARA, (text) => text.replace("status: alive", "status: deceased\ndied-in: chapter-01"));
    const edited = snapshot(root);
    const preview = JSON.parse(invoke(root, ["doctor", "--fix", "--dry-run", "--json"]).out);
    const posthumous = preview.diagnostics.filter((finding) => finding.code === "posthumous-appearance");
    expect(posthumous.length).toBeGreaterThan(0);
    expect(posthumous.every((finding) => !("locations" in finding))).toBe(true);
    const { repairs, stopped: why } = preview.data.fix;
    expect(why).toBeNull();
    expect(repairs.map((repair) => [repair.command, repair.codes])).toEqual([["undo", ["interrupted-change"]], ["reindex", ["stale-registry"]]]);
    expect(repairs[0].changes.length).toBeGreaterThan(0);
    expect(repairs[0].changes.map((change) => change.path)).not.toContain(UNDO_LOG);
    expect(snapshot(root)).toEqual(edited);
    fs.writeFileSync(path.join(root, MARA), mara);

    // Its other repairs are chosen from the project the undo puts back: a
    // character added by hand, so no registry lists it, needs one.
    writeMarkdown(path.join(root, "characters", "ilse.md"), "name: Ilse\nrole: supporting\nstatus: alive", "# Ilse\n");
    const fixed = invoke(root, ["doctor", "--fix"]);
    expect(fixed.code).toBe(0);
    expect(fixed.out).toMatch(/^Repairs:\n- Put back an interrupted change \(interrupted-change\): \d+ changes\n(?: {2}.*\n)+- story reindex \(stale-registry\): 1 change\n {2}update {2}characters\/_index\.md\n\n/);
    expect(fixed.out).not.toContain(UNDO_LOG);
    const registry = "characters/_index.md";
    const { "characters/ilse.md": added, [registry]: listed, ...others } = snapshot(root);
    expect(added).toContain("name: Ilse");
    expect(listed).toContain("(ilse.md)");
    expect({ ...others, [registry]: original[registry] }).toEqual(original);
    expect(invoke(root, ["reindex"]).code).toBe(0);
  });

  test.skipIf(!POSIX)("a link at the log's path refuses nothing, and is left as it is (#723)", () => {
    const root = book();
    const outside = path.join(makeTempDir(), "outside.md");
    fs.writeFileSync(outside, "outside\n");
    fs.symlinkSync(outside, path.join(root, UNDO_LOG));
    expect(invoke(root, ["export"]).code).toBe(0);
    expect(invoke(root, ["build", "--dry-run"]).code).toBe(0);
    expect(fs.readFileSync(outside, "utf8")).toBe("outside\n");
    expect(fs.lstatSync(path.join(root, UNDO_LOG)).isSymbolicLink()).toBe(true);
  });

  test("the log of a command still running is its own: it is not reported, refused, or put back", () => {
    const { root } = stoppedMerge();
    const lock = path.join(root, LOCK_FILE);
    fs.writeFileSync(lock, `${otherLivePid()}\n${os.hostname()}\n${new Date().toISOString()}\n`);
    const stopped = snapshot(root);
    expect(interruptedChange(root)).toBeNull();
    expect(validateProject(root).errors.map((finding) => finding.code)).not.toContain("interrupted-change");
    expect(() => assertNoInterruptedChange(root, "story reindex")).not.toThrow();
    const preview = invoke(root, ["doctor", "--fix", "--dry-run"]);
    expect(preview.out).not.toContain("Put back an interrupted change");
    expect(invoke(root, [...COMMANDS.merge.argv, "--dry-run"]).err).not.toContain("note:");
    expect(snapshot(root)).toEqual(stopped);
    // Once that command has gone, the log is one it left.
    fs.rmSync(lock);
    expect(interruptedChange(root)).toEqual({ command: COMMANDS.merge.name });
  });

  test("a file edited since the change stopped is never overwritten, and deleting the log keeps the project as it is", () => {
    const { root } = stoppedSplit();
    const log = path.join(root, UNDO_LOG);
    const lines = loggedChanges(root);
    const edited = lines.find((line) => typeof line.before === "string").path;
    fs.appendFileSync(path.join(root, edited), "Edited since.\n");
    const before = snapshot(root);
    const refusal = `Cannot put back what ${COMMANDS.split.name} changed before it stopped part way: ${edited} has changed since, or is reached through a folder outside the project, and putting it back would lose that change, so nothing was changed. Undo that change and run this again, or delete ${UNDO_LOG} to keep the project as it is, then check it with story validate and story links`;
    expect(() => undoInterruptedChange(root)).toThrow(refusal);
    expect(snapshot(root)).toEqual(before);
    expect(invoke(root, COMMANDS.split.argv)).toEqual({ code: 3, out: "", err: `${refusal}\n` });
    const fixed = invoke(root, ["doctor", "--fix"]);
    expect(fixed.code).toBe(1);
    expect(fixed.out).toContain(`- Stopped: ${refusal}\n`);
    expect(snapshot(root)).toEqual(before);

    // A folder in the place of a file the log names is a change too.
    const created = lines.find((line) => line.before === null && fs.existsSync(path.join(root, line.path))).path;
    fs.rmSync(path.join(root, created));
    fs.mkdirSync(path.join(root, created));
    expect(() => undoInterruptedChange(root)).toThrow(`${edited}, ${created} have changed since, or are reached through a folder outside the project, and putting them back would lose that change`);
    fs.rmdirSync(path.join(root, created));

    fs.rmSync(log);
    expect(interruptedChange(root)).toBeNull();
    expect(undoInterruptedChange(root)).toBeNull();
    expect(validateProject(root).errors.map((finding) => finding.code)).not.toContain("interrupted-change");
  });

  test("a put-back stopped part way, by a file saved meanwhile, which is left as saved, or for good, is finished by running it again", () => {
    const { root, original } = stoppedSplit();
    // The first two files written back.
    const [first, later] = loggedChanges(root).filter((change) => typeof change.before === "string").map((change) => change.path);
    const target = path.join(root, later);
    const held = fs.readFileSync(target, "utf8");
    const spy = whileWriting(path.join(root, first), () => fs.appendFileSync(target, "Saved meanwhile.\n"));
    try {
      expect(() => undoInterruptedChange(root)).toThrow(`${later} changed on disk while story was putting back what ${COMMANDS.split.name} changed, so it was left as it is. Run this again to finish`);
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(target, "utf8")).toBe(`${held}Saved meanwhile.\n`);
    expect(interruptedChange(root)).toEqual({ command: COMMANDS.split.name });
    fs.writeFileSync(target, held);

    // The put-back's own writes keep no log, so it is stopped by hand.
    const { renameSync } = fs;
    let renames = 0;
    fs.renameSync = (from, to) => {
      renames += 1;
      if (renames === 2) {
        throw new Error("killed");
      }
      return renameSync(from, to);
    };
    try {
      expect(() => undoInterruptedChange(root)).toThrow("killed");
    } finally {
      fs.renameSync = renameSync;
    }
    expect(interruptedChange(root)).toEqual({ command: COMMANDS.split.name });
    undoInterruptedChange(root);
    expect(snapshot(root)).toEqual(original);
  });

  test.skipIf(!POSIX)("a file the log names through a folder that leads outside the project is never read or changed", () => {
    const root = smallProject();
    const outside = makeTempDir();
    fs.writeFileSync(path.join(outside, "secret.md"), "a guess\n");
    fs.symlinkSync(outside, path.join(root, "ext"));
    const original = snapshot(outside);
    for (const before of ["a guess\n", "another guess\n", null]) {
      fs.writeFileSync(path.join(root, UNDO_LOG), `${JSON.stringify({ command: COMMANDS.split.name })}\n${JSON.stringify({ path: "ext/secret.md", after: null, before })}\n`);
      // The same refusal whatever the file outside holds.
      expect(() => undoInterruptedChange(root)).toThrow("ext/secret.md has changed since, or is reached through a folder outside the project");
    }
    expect(snapshot(outside)).toEqual(original);
  });

  test("a log story cannot read, or that names a file no command of its own writes, puts nothing back", () => {
    const root = smallProject();
    const original = snapshot(root);
    const log = path.join(root, UNDO_LOG);
    const header = JSON.stringify({ command: COMMANDS.split.name, started: "2026-10-07T09:00:00.000Z" });
    const chapter = "chapters/chapter-01.md";
    const text = fs.readFileSync(path.join(root, chapter), "utf8");
    const lines = [
      "{",
      "[]",
      JSON.stringify({ path: ".git/config", after: null, before: "[core]\n" }),
      JSON.stringify({ path: "../outside.md", after: null, before: "x\n" }),
      JSON.stringify({ path: "/etc/outside.md", after: null, before: "x\n" }),
      JSON.stringify({ path: "chapters\\..\\..\\outside.md", after: null, before: "x\n" }),
      JSON.stringify({ path: "dist/cover.png", after: null, before: "x\n" }),
      JSON.stringify({ path: ".snapshots/a/story.md", after: null, before: "x\n" }),
      JSON.stringify({ path: "chapters/bell\u0007.md", after: null, before: "x\n" }),
      JSON.stringify({ path: "chapters/‮dnm.md", after: null, before: "x\n" }),
      JSON.stringify({ path: chapter, after: "not a hash", before: null }),
      JSON.stringify({ path: chapter, after: null }),
      JSON.stringify({ path: chapter, after: null, before: 7 }),
      JSON.stringify({ path: chapter, after: null, before: text, mode: 0o4755 }),
      // Longer than any file story reads, so not a file story logged.
      JSON.stringify({ path: chapter, after: null, before: "x".repeat(MAX_READ_BYTES + 1) })
    ];
    for (const line of lines) {
      fs.writeFileSync(log, `${header}\n${line}\n`);
      expect(() => undoInterruptedChange(root)).toThrow(unreadable);
    }
    // A log whose one change was never made puts nothing back.
    fs.writeFileSync(log, `${header}\n${JSON.stringify({ path: chapter, after: contentHash("never written\n"), before: text, mode: 0o644 })}\n`);
    expect(validateProject(root).errors.map((finding) => finding.code)).toContain("interrupted-change");
    expect(undoInterruptedChange(root)).toEqual({ command: COMMANDS.split.name, files: [] });
    expect(snapshot(root)).toEqual(original);
    // The rename marker is a file a rename writes.
    fs.writeFileSync(log, `${header}\n${JSON.stringify({ path: ".story-rename.tmp", after: null, before: null })}\n`);
    expect(undoInterruptedChange(root)).toEqual({ command: COMMANDS.split.name, files: [] });
    expect(snapshot(root)).toEqual(original);

    // A last line a crash cut short is left out: its change waited for it,
    // even when the cut falls inside a character.
    const entry = JSON.stringify({ path: chapter, after: null, before: text });
    fs.writeFileSync(log, Buffer.concat([Buffer.from(`${header}\n${entry}\n{"path":"chapters/caf`), Buffer.from("é").subarray(0, 1)]));
    expect(undoInterruptedChange(root)).toEqual({ command: COMMANDS.split.name, files: [] });
    fs.writeFileSync(log, `${header}\n${JSON.stringify({ path: chapter, after: null, before: "x\n" })}\n{"path":"chap`);
    expect(() => undoInterruptedChange(root)).toThrow(`Cannot put back what ${COMMANDS.split.name} changed before it stopped part way: ${chapter} has changed since`);
    fs.writeFileSync(log, `${header}\n{"path":"chap`);
    expect(undoInterruptedChange(root)).toEqual({ command: COMMANDS.split.name, files: [] });
    expect(fs.existsSync(log)).toBe(false);

    // A log killed as it was made, or with a first line that is not one,
    // still counts, under no command's name.
    for (const content of ["", "garbage\n"]) {
      fs.writeFileSync(log, content);
      expect(interruptedChange(root)).toEqual({ command: "a story command" });
      expect(undoInterruptedChange(root)).toEqual({ command: "a story command", files: [] });
    }
    // Control characters and marks that reorder text never reach the
    // terminal.
    fs.writeFileSync(log, `${JSON.stringify({ command: "story split \u001b[2Jx‮" })}\n`);
    expect(interruptedChange(root)).toEqual({ command: "story split  [2Jx " });
    fs.rmSync(log);
    expect(snapshot(root)).toEqual(original);

    // A path to a file, not a project folder, has no log.
    const file = path.join(root, "story.md");
    expect(interruptedChange(file)).toBeNull();
    expect(undoInterruptedChange(file)).toBeNull();
  });

  test("a line longer than any line story logs is refused, by the command and its dry run alike", () => {
    const root = smallProject();
    const original = snapshot(root);
    const log = path.join(root, UNDO_LOG);
    const header = `${JSON.stringify({ command: COMMANDS.split.name })}\n`;
    fs.writeFileSync(log, header);
    fs.truncateSync(log, header.length + MAX_UNDO_LINE_BYTES + 1);
    fs.appendFileSync(log, "\n");
    expect(invoke(root, [...COMMANDS.split.argv, "--dry-run"])).toEqual({ code: 3, out: "", err: `${unreadable}\n` });
    expect(invoke(root, COMMANDS.split.argv)).toEqual({ code: 3, out: "", err: `${unreadable}\n` });
    fs.rmSync(log);
    expect(snapshot(root)).toEqual(original);
  });
});

describe("withUndoLog (#604)", () => {
  test("logs each change before it is made, and keeps the log only for a run that stopped after one", () => {
    const root = makeTempDir();
    const notes = path.join(root, "notes.md");
    const log = path.join(root, UNDO_LOG);
    fs.writeFileSync(notes, "first\n");

    // Finished, or stopped before its first change: no log.
    withUndoLog(root, "story test", () => writeFile(notes, "second\n", { root }));
    expect(fs.existsSync(log)).toBe(false);
    expect(() => withUndoLog(root, "story test", () => {
      throw new Error("refused");
    })).toThrow("refused");
    expect(fs.existsSync(log)).toBe(false);
    // Only files a log can put back are changed, and only those in the
    // project are logged.
    expect(() => withUndoLog(root, "story test", () => writeFile(path.join(root, "cover.png"), "x", { root }))).toThrow("cover.png is not a file the undo log of story test can put back");
    expect(fs.readdirSync(root).sort()).toEqual(["notes.md"]);
    const outside = path.join(makeTempDir(), "outside.txt");
    withUndoLog(root, "story test", () => writeFile(outside, "x\n"));
    expect(fs.existsSync(log)).toBe(false);
    // A first change that fails leaves no log either.
    const { renameSync } = fs;
    fs.renameSync = () => {
      throw Object.assign(new Error("EIO"), { code: "EIO" });
    };
    try {
      expect(() => withUndoLog(root, "story test", () => writeFile(notes, "third\n", { root }))).toThrow(`Cannot write to ${notes}: EIO`);
    } finally {
      fs.renameSync = renameSync;
    }
    expect(fs.existsSync(log)).toBe(false);

    // Stopped after a change: the log stays, with an inner call's changes.
    const made = path.join(root, "made.md");
    expect(() => withUndoLog(root, "story test", () => {
      writeFile(notes, "third\n", { root });
      withUndoLog(root, "story inner", () => {
        writeFile(made, "made\n", { root });
        removeFile(notes);
      });
      throw new Error("disk full");
    })).toThrow("disk full");
    const lines = fs.readFileSync(log, "utf8").split("\n");
    expect(JSON.parse(lines[0])).toEqual({ command: "story test", started: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(lines.slice(1).map((line) => (line === "" ? line : JSON.parse(line)))).toEqual([
      { path: "notes.md", after: contentHash("third\n"), before: "second\n", mode: fs.statSync(made).mode & 0o777 },
      { path: "made.md", after: contentHash("made\n"), before: null },
      { path: "notes.md", after: null },
      ""
    ]);
    if (process.platform !== "win32") {
      // It holds the text of the files it names, so only its owner reads it.
      expect(fs.statSync(log).mode & 0o777).toBe(0o600);
    }
    expect(undoInterruptedChange(root)).toEqual({ command: "story test", files: ["notes.md", "made.md"] });
    expect(fs.readdirSync(root).sort()).toEqual(["notes.md"]);
    expect(fs.readFileSync(notes, "utf8")).toBe("second\n");
  });
});
