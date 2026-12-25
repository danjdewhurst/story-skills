import { afterEach, describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { COMMANDS } from "../src/commands.js";
import { EXIT_CODES, exitCodeFor, projectError, refusedError, usageError, withDefaultExitCode, withExitCode } from "../src/exit-codes.js";
import { LOCK_FILE } from "../src/lock.js";
import { CHMOD_IGNORED, makeTempDir, memoryIo, reusableFixture, treeSnapshot, writeMarkdown } from "./helpers.js";

const { ok, findings, usage, project, refused } = EXIT_CODES;

function invoke(cwd, argv, stdin) {
  const io = memoryIo(cwd);
  if (stdin !== undefined) {
    io.readStdin = () => Buffer.from(stdin);
  }
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// A --json run: stdout must be one envelope whose `ok` is true exactly when
// the exit code is 0, and nothing goes to stderr.
function invokeJson(cwd, argv, stdin) {
  const result = invoke(cwd, [...argv, "--json"], stdin);
  expect(result.err).toBe("");
  const envelope = JSON.parse(result.out);
  expect(envelope.ok).toBe(result.code === ok);
  return { ...result, envelope };
}

const JSON_COMMANDS = COMMANDS.filter((command) => command.options?.includes("json")).map((command) => command.name);

// A small valid project: one chapter, one character.
const completeFixture = reusableFixture("story-exit-codes-", (cwd) => {
  expect(invoke(cwd, ["init", "Exit Codes", "--dir", "book"]).code).toBe(ok);
  const root = path.join(cwd, "book");
  expect(invoke(root, ["add", "chapter", "One"]).code).toBe(ok);
  expect(invoke(root, ["add", "character", "Mara Quill"]).code).toBe(ok);
});

function completeProject() {
  return path.join(completeFixture().copy, "book");
}

// The same book without its other registries and starter files, which only
// validate, check, and migrate miss. Most commands exit as they do in the
// complete project, and far fewer files are copied, scanned, and removed.
const smallFixture = reusableFixture("story-exit-codes-", (cwd) => {
  const complete = completeProject();
  for (const file of ["story.md", "chapters/_index.md", "chapters/chapter-01.md", "characters/_index.md", "characters/mara-quill.md"]) {
    const copy = path.join(cwd, "book", file);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(path.join(complete, file), copy);
  }
});

function newProject() {
  return path.join(smallFixture().copy, "book");
}

const NEEDS_COMPLETE = ["validate", "check", "migrate"];

// A folder without story.md. It sits inside a temp folder of its own, so
// the files OK_ARGS writes beside the project (a draft, a reference text, a
// new book) stay in that temp folder too.
function emptyFolder() {
  const folder = path.join(makeTempDir(), "empty");
  fs.mkdirSync(folder);
  return folder;
}

// A chapter whose frontmatter fails to parse is an error finding.
function breakChapter(root) {
  fs.writeFileSync(path.join(root, "chapters", "chapter-01.md"), "---\ntitle: One\ntitle: Again\n---\nText.\n", "utf8");
}

// A second chapter, for the commands that need one.
function addChapterTwo(root) {
  writeMarkdown(path.join(root, "chapters", "chapter-02.md"), "title: Two\nnumber: 2\nstatus: outline\nword-count: 0", "\n## Chapter Text\n");
}

// A story project beside the book, named in the book's story.md
// `stories`, so story collect has a story to collect. Nothing is made in a
// folder without story.md.
function shelve(root) {
  if (fs.existsSync(path.join(root, "story.md"))) {
    const shelf = path.join(path.dirname(root), "shelf-story");
    writeMarkdown(path.join(shelf, "story.md"), "title: Shelf Story\nschema-version: 2");
    writeMarkdown(path.join(shelf, "chapters", "chapter-01.md"), "title: Shelf\nnumber: 1\nstatus: outline\nword-count: 0", "\n## Chapter Text\n");
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^title: (.*)\n/m, (line) => `${line}stories:\n  - ../shelf-story\n`), "utf8");
  }
  return ["collect"];
}

// The arguments that make each command succeed in a project made by
// newProject(), run from its root.
const OK_ARGS = {
  init: (cwd) => ["init", "Fresh", "--dir", path.join(cwd, "..", "fresh")],
  import: (cwd) => {
    const draft = path.join(cwd, "..", "draft.md");
    fs.writeFileSync(draft, "# Chapter 1\n\nThe tide came in.\n", "utf8");
    return ["import", draft, "--title", "Imported", "--dir", path.join(cwd, "..", "imported")];
  },
  collect: (cwd) => shelve(cwd),
  validate: () => ["validate"],
  reindex: () => ["reindex"],
  wordcount: () => ["wordcount", "--write"],
  links: () => ["links"],
  continuity: () => ["continuity"],
  check: () => ["check"],
  knowledge: () => ["knowledge", "mara-quill", "--at", "chapter-01"],
  context: () => ["context", "chapter-01"],
  compare: () => ["compare", "--against", "."],
  // A Word build of the project, outside it, as an editor returns it.
  notes: (cwd) => {
    const file = path.join(cwd, "..", "returned.docx");
    if (fs.existsSync(path.join(cwd, "story.md"))) {
      expect(invoke(cwd, ["build", "--format", "docx", "--out", file]).code).toBe(ok);
    }
    return ["notes", file];
  },
  // The same Word build, applied back: nothing changes.
  apply: (cwd) => {
    const file = path.join(cwd, "..", "returned.docx");
    if (fs.existsSync(path.join(cwd, "story.md"))) {
      expect(invoke(cwd, ["build", "--format", "docx", "--out", file]).code).toBe(ok);
    }
    return ["apply", file];
  },
  similarity: (cwd) => {
    const reference = path.join(cwd, "..", "reference.txt");
    fs.writeFileSync(reference, "The tide came in over the rocks and the lamp was lit.\n", "utf8");
    return ["similarity", "--against", reference];
  },
  progress: () => ["progress"],
  submissions: () => ["submissions"],
  timeline: () => ["timeline"],
  prose: () => ["prose"],
  diagram: () => ["diagram", "relationships"],
  names: () => ["names", "Tobin"],
  mentions: () => ["mentions", "character", "mara-quill"],
  pacing: () => ["pacing"],
  clues: () => ["clues"],
  grid: () => ["grid"],
  list: () => ["list", "characters", "--where", "name"],
  voices: () => ["voices"],
  series: () => ["series"],
  // A copy of the project beside it is its source, so the editions match.
  translation: (cwd) => {
    const story = path.join(cwd, "story.md");
    if (fs.existsSync(story)) {
      fs.cpSync(cwd, path.join(cwd, "..", "source"), { recursive: true });
      fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace("\nschema-version:", "\ntranslation-of: ../source\nschema-version:"), "utf8");
    }
    return ["translation"];
  },
  passes: () => ["passes", "--init"],
  snapshot: () => ["snapshot", "draft"],
  report: () => ["report"],
  next: () => ["next"],
  doctor: () => ["doctor"],
  migrate: () => ["migrate"],
  add: () => ["add", "character", "Tobin Reed"],
  rename: () => ["rename", "character", "mara-quill", "Mara Vell"],
  remove: () => ["remove", "character", "mara-quill"],
  move: () => ["move", "chapter", "chapter-01", "--number", "2"],
  split: (cwd) => {
    const chapter = path.join(cwd, "chapters", "chapter-01.md");
    if (fs.existsSync(chapter)) {
      fs.appendFileSync(chapter, "The tide came in.\n\n* * *\n\nThe lamp was lit.\n", "utf8");
    }
    return ["split", "chapter-01", "--at", "1"];
  },
  merge: (cwd) => {
    if (fs.existsSync(path.join(cwd, "story.md"))) {
      addChapterTwo(cwd);
    }
    return ["merge", "chapter-01", "chapter-02"];
  },
  impact: () => ["impact", "remove", "character", "mara-quill"],
  export: () => ["export"],
  build: () => ["build"],
  synopsis: () => ["synopsis"],
  // The server starts and waits for the editor on the memoryIo stdin.
  lsp: () => ["lsp"]
};

// The commands whose OK_ARGS run cannot succeed twice on one project, so the
// --json run gets another.
const ONCE = ["init", "import", "snapshot", "add", "rename", "remove", "move", "split", "merge"];

// The commands whose OK_ARGS run neither writes to the project nor needs any
// file beside it, so they can share one project. build and export write their
// output into it.
const READERS = COMMANDS.filter(({ name, writes, project: takesProject }) => writes === undefined && !["build", "export"].includes(name) && takesProject !== "none" && OK_ARGS[name].length === 0).map(({ name }) => name);

// Commands whose report counts error findings: a chapter that fails to
// parse (or, for names, a clashing name) exits 1.
const FINDINGS_ARGS = {
  validate: ["validate"],
  links: ["links"],
  continuity: ["continuity"],
  check: ["check"],
  compare: ["compare", "--against", "../clean"],
  progress: ["progress"],
  timeline: ["timeline"],
  prose: ["prose"],
  diagram: ["diagram", "arcs"],
  names: ["names", "Mara Quill"],
  mentions: ["mentions"],
  pacing: ["pacing"],
  clues: ["clues"],
  grid: ["grid"],
  list: ["list", "chapters"],
  voices: ["voices"],
  series: ["series"]
};

// The error line each findings command prints for its broken project. Most
// break chapter-01's frontmatter; the other commands are listed by name.
const DUPLICATE_KEY_ERROR = "error: chapters/chapter-01.md: Duplicate frontmatter key: title (line 3)";
const FINDING_ERRORS = {
  compare: "error: progress.md: Duplicate frontmatter key: a (line 3)",
  names: 'error: "Mara Quill" clashes with character mara-quill (Mara Quill)',
  series: "error: .: chapters/chapter-01.md: Duplicate frontmatter key: title (line 3)"
};

// A write each command refuses, with the project left as it was.
const REFUSED = {
  init: (root) => ["init", "Exit Codes", "--dir", root],
  import: (root) => {
    const draft = path.join(root, "..", "draft.md");
    fs.writeFileSync(draft, "# Chapter 1\n\nText.\n", "utf8");
    return ["import", draft, "--title", "Imported", "--dir", root];
  },
  add: () => ["add", "character", "Mara Quill"],
  // A collected chapter edited in the book.
  collect: (root) => {
    expect(invoke(root, shelve(root)).code).toBe(ok);
    const chapter = path.join(root, "chapters", "chapter-02.md");
    fs.writeFileSync(chapter, `${fs.readFileSync(chapter, "utf8")}An edit.\n`, "utf8");
    return ["collect"];
  },
  rename: (root) => {
    writeMarkdown(path.join(root, "characters", "tobin-reed.md"), "name: Tobin Reed\nrole: supporting\nstatus: alive");
    return ["rename", "character", "tobin-reed", "Mara Quill"];
  },
  move: (root) => {
    addChapterTwo(root);
    return ["move", "chapter", "chapter-01", "--number", "2"];
  },
  // impact refuses what the change it tests refuses, with the same code.
  impact: (root) => {
    addChapterTwo(root);
    return ["impact", "move", "chapter", "chapter-01", "--number", "2"];
  },
  snapshot: (root) => {
    invoke(root, ["snapshot", "draft"]);
    return ["snapshot", "draft"];
  },
  // A branching book is refused.
  split: (root) => {
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace("\nstatus:", "\nchoices:\n  - text: Again\n    to: chapter-01\nstatus:"), "utf8");
    return ["split", "chapter-01", "--at", "1"];
  },
  export: () => ["export", "--out", "chapters/chapter-01.md"],
  build: () => ["build", "--out", "story.md"],
  synopsis: () => ["synopsis", "--out", "story.md"],
  diagram: () => ["diagram", "arcs", "--out", "characters/mara-quill.md"]
};

// Commands that change project files hold the project lock, so a held lock
// refuses them.
const LOCKED = {
  init: ["init", "Exit Codes", "--dir", ".", "--force"],
  reindex: ["reindex"],
  collect: ["collect"],
  wordcount: ["wordcount", "--write"],
  progress: ["progress", "--log"],
  passes: ["passes", "--init"],
  translation: ["translation", "--record"],
  migrate: ["migrate"],
  doctor: ["doctor", "--fix"],
  add: ["add", "character", "Tobin Reed"],
  rename: ["rename", "character", "mara-quill", "Mara Vell"],
  remove: ["remove", "character", "mara-quill"],
  move: ["move", "chapter", "chapter-01", "--number", "2"],
  snapshot: ["snapshot", "draft"],
  split: ["split", "chapter-01", "--at", "1"],
  merge: ["merge", "chapter-01", "chapter-02"],
  apply: ["apply", "returned.docx"]
};

const savedLockWait = process.env.STORY_LOCK_WAIT_MS;
afterEach(() => {
  if (savedLockWait === undefined) {
    delete process.env.STORY_LOCK_WAIT_MS;
  } else {
    process.env.STORY_LOCK_WAIT_MS = savedLockWait;
  }
});

describe("exit codes", () => {
  test("the codes are stable", () => {
    expect(EXIT_CODES).toEqual({ ok: 0, findings: 1, usage: 2, project: 3, refused: 4 });
    expect(Object.isFrozen(EXIT_CODES)).toBe(true);
  });

  test("every command is covered by the contract tables", () => {
    const names = COMMANDS.map((command) => command.name).sort();
    expect(Object.keys(OK_ARGS).sort()).toEqual(names);
    for (const name of [...Object.keys(FINDINGS_ARGS), ...Object.keys(REFUSED), ...Object.keys(LOCKED)]) {
      expect(names).toContain(name);
    }
  });

  test("each command that only reads the project exits 0 on success, with and without --json, and changes nothing", () => {
    const complete = completeProject();
    const small = newProject();
    const before = [complete, small].map(treeSnapshot);
    for (const name of READERS) {
      const root = NEEDS_COMPLETE.includes(name) ? complete : small;
      const argv = OK_ARGS[name]();
      const { code, err } = invoke(root, argv);
      expect({ name, code, err }).toEqual({ name, code: ok, err: expect.not.stringContaining("error:") });
      if (JSON_COMMANDS.includes(name)) {
        expect({ name, code: invokeJson(root, argv).code }).toEqual({ name, code: ok });
      }
    }
    expect([complete, small].map(treeSnapshot)).toEqual(before);
  });

  for (const { name } of COMMANDS.filter((command) => !READERS.includes(command.name))) {
    test(`${name} exits 0 on success, with and without --json`, () => {
      const root = NEEDS_COMPLETE.includes(name) ? completeProject() : newProject();
      const argv = OK_ARGS[name](root);
      const result = invoke(root, argv);
      expect(result.err).not.toContain("error:");
      expect(result.code).toBe(ok);

      if (JSON_COMMANDS.includes(name)) {
        const again = ONCE.includes(name) ? newProject() : root;
        expect(invokeJson(again, again === root ? argv : OK_ARGS[name](again)).code).toBe(ok);
      }
    });
  }

  test("every command exits 2 on a usage error, and changes nothing", () => {
    const root = newProject();
    const before = treeSnapshot(root);
    for (const { name } of COMMANDS) {
      for (const argv of [[name, "--no-such-flag"], [name, "--path"], ["help", `${name}x`]]) {
        expect({ argv, code: invoke(root, argv).code }).toEqual({ argv, code: usage });
      }
    }
    expect(treeSnapshot(root)).toEqual(before);
  });

  for (const { name, project: takesProject } of COMMANDS) {
    test(`${name} exits 3 outside a story project, and --json reports it and a usage error`, () => {
      const empty = emptyFolder();
      const argv = [...OK_ARGS[name](empty), "--path", empty];
      if (takesProject !== "none") {
        const result = invoke(empty, argv);
        expect(result.err).toContain("is not a story project: missing story.md");
        expect(result.code).toBe(project);
      }
      if (JSON_COMMANDS.includes(name)) {
        const misuse = invokeJson(empty, [name, "--no-such-flag"]);
        expect(misuse.envelope.diagnostics[0].message).toContain("Unknown option --no-such-flag");
        expect(misuse.code).toBe(usage);

        // init and import make a project, so --path is a usage error.
        const missing = invokeJson(empty, argv);
        expect(missing.envelope.diagnostics[0].message).toContain(takesProject === "none" ? `${name} uses --dir for the target directory` : "is not a story project");
        expect(missing.code).toBe(takesProject === "none" ? usage : project);
      }
    });
  }

  // Each command reads the same broken project, as text and as JSON.
  test("each command that counts errors exits 1 on findings, with and without --json", () => {
    const broken = newProject();
    fs.cpSync(broken, path.join(broken, "..", "clean"), { recursive: true });
    breakChapter(broken);
    // compare refuses a broken chapter outright, but reports a broken
    // progress log as a finding.
    const brokenLog = newProject();
    fs.cpSync(brokenLog, path.join(brokenLog, "..", "clean"), { recursive: true });
    fs.writeFileSync(path.join(brokenLog, "progress.md"), "---\na: 1\na: 2\n---\n", "utf8");
    const roots = { compare: brokenLog, names: newProject() };
    for (const [name, args] of Object.entries(FINDINGS_ARGS)) {
      const root = roots[name] ?? broken;
      const { code, err } = invoke(root, args);
      const line = FINDING_ERRORS[name] ?? DUPLICATE_KEY_ERROR;
      expect({ name, code, err }).toEqual({ name, code: findings, err: expect.stringContaining(line) });
      const json = invokeJson(root, args);
      expect({ name, code: json.code, errors: json.envelope.diagnostics.filter((entry) => entry.severity === "error").map((entry) => `error: ${entry.message}`) })
        .toEqual({ name, code: findings, errors: expect.arrayContaining([expect.stringContaining(line)]) });
    }
  });

  for (const [name, args] of Object.entries(REFUSED)) {
    test(`${name} exits 4 on a refused write, with and without --json`, () => {
      const root = newProject();
      const argv = args(root);
      const story = fs.readFileSync(path.join(root, "story.md"), "utf8");
      expect(invoke(root, argv).code).toBe(refused);
      if (JSON_COMMANDS.includes(name)) {
        const result = invokeJson(root, argv);
        expect(result.envelope).toMatchObject({ ok: false, data: null, writes: [] });
        expect(result.envelope.diagnostics).toEqual([expect.objectContaining({ code: "write-refused" })]);
        expect(result.code).toBe(refused);
      }
      expect(fs.readFileSync(path.join(root, "story.md"), "utf8")).toBe(story);
    });
  }

  test("every command that changes the project exits 4, and changes nothing, while another command holds the lock", () => {
    const root = newProject();
    expect(invoke(root, ["snapshot", "draft"]).code).toBe(ok);
    fs.writeFileSync(path.join(root, LOCK_FILE), `${process.pid}\nhost\n`);
    process.env.STORY_LOCK_WAIT_MS = "0";
    const before = treeSnapshot(root);
    for (const args of [...Object.values(LOCKED), ["passes", "--start", "structure"], ["passes", "--done", "structure"], ["snapshot", "--restore", "draft"]]) {
      const { code, err } = invoke(root, args);
      expect({ args, code, err }).toEqual({ args, code: refused, err: expect.stringContaining("is modifying this project") });
    }
    expect(treeSnapshot(root)).toEqual(before);
  });

  test("a run of a write command that only reads neither takes nor waits for the lock", () => {
    const root = newProject();
    expect(invoke(root, ["snapshot", "draft"]).code).toBe(ok);
    const lock = `${process.pid}\nhost\n`;
    fs.writeFileSync(path.join(root, LOCK_FILE), lock);
    process.env.STORY_LOCK_WAIT_MS = "0";
    for (const args of [["wordcount"], ["progress"], ["passes"], ["snapshot", "--list"], ["doctor"], ["rename", "character", "mara-quill", "Mara Vell", "--dry-run"]]) {
      const result = invoke(root, args);
      expect(result.err).not.toContain("is modifying this project");
      expect(result.code).toBe(ok);
    }
    expect(fs.readFileSync(path.join(root, LOCK_FILE), "utf8")).toBe(lock);
  });

  test.skipIf(CHMOD_IGNORED)("a write the file system refuses exits 4", () => {
    const root = newProject();
    const story = path.join(root, "story.md");
    fs.chmodSync(story, 0o444);
    try {
      const result = invoke(root, ["passes", "--init"]);
      expect(result.err).toContain("permission denied");
      expect(result.code).toBe(refused);
    } finally {
      fs.chmodSync(story, 0o644);
    }
  });

  test.skipIf(CHMOD_IGNORED)("a folder migrate cannot create exits 4", () => {
    const root = completeProject();
    // Only an upgrade from an older schema restores a missing folder.
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace("schema-version: 2", "schema-version: 1"));
    const parent = path.join(root, "worldbuilding");
    fs.rmSync(path.join(parent, "factions"), { recursive: true, force: true });
    fs.chmodSync(parent, 0o555);
    try {
      const result = invoke(root, ["migrate"]);
      expect(result.err).toContain("permission denied");
      expect(result.code).toBe(refused);
    } finally {
      fs.chmodSync(parent, 0o755);
    }
  });

  test("a symlinked project file exits 3; writing through a symlink exits 4", () => {
    const root = newProject();
    const outside = makeTempDir();
    const registry = path.join(root, "characters", "_index.md");
    fs.renameSync(registry, path.join(outside, "_index.md"));
    fs.symlinkSync(path.join(outside, "_index.md"), registry);
    const reindex = invoke(root, ["reindex"]);
    expect(reindex.err).toContain("Refusing to read through symlink");
    expect(reindex.code).toBe(project);

    const target = path.join(outside, "book.md");
    fs.writeFileSync(target, "old\n");
    fs.mkdirSync(path.join(root, "dist"), { recursive: true });
    fs.symlinkSync(target, path.join(root, "dist", "book.md"));
    const exported = invoke(root, ["export", "--out", "dist/book.md"]);
    expect(exported.err).toContain("Refusing to write through symlink");
    expect(exported.code).toBe(refused);
    expect(fs.readFileSync(target, "utf8")).toBe("old\n");
  });

  test.skipIf(CHMOD_IGNORED)("an import source that cannot be read exits 2", () => {
    const cwd = makeTempDir();
    const draft = path.join(cwd, "draft.md");
    fs.writeFileSync(draft, "# Chapter 1\n\nText.\n", "utf8");
    fs.chmodSync(draft, 0o000);
    try {
      const result = invoke(cwd, ["import", draft, "--title", "Locked"]);
      expect(result.err).toContain("permission denied");
      expect(result.code).toBe(usage);
    } finally {
      fs.chmodSync(draft, 0o644);
    }
  });

  test("a project that cannot be built or updated exits 3", () => {
    const root = newProject();
    breakChapter(root);
    for (const args of [["reindex"], ["export"], ["build"], ["add", "character", "Tobin"], ["wordcount", "--write"], ["context", "chapter-02"]]) {
      const result = invoke(root, args);
      expect(result.err).toContain("chapters/chapter-01.md");
      expect(result.code).toBe(project);
    }
    writeMarkdown(path.join(root, "story.md"), "title: Newer\nschema-version: 99");
    expect(invoke(root, ["migrate"]).code).toBe(project);
  });

  test("a newer schema-version exits 3 only for migrate; validate and check exit 1", () => {
    const root = completeProject();
    const small = newProject();
    for (const storyPath of [path.join(root, "story.md"), path.join(small, "story.md")]) {
      fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace("schema-version: 2", "schema-version: 99"), "utf8");
    }
    for (const args of [["validate"], ["check"]]) {
      const result = invoke(root, args);
      expect(`${result.out}${result.err}`).toContain("story.md uses schema-version 99, newer than this CLI (2)");
      expect(result.code).toBe(findings);
    }
    expect(invoke(root, ["migrate"]).code).toBe(project);
    // report, next, and doctor count the validate error but exit 0, as do the commands that read or build the project.
    for (const args of [["report"], ["next"], ["doctor"], ["synopsis"], ["export"], ["build"]]) {
      expect(invoke(small, args).code).toBe(ok);
    }
  });

  test("a bad value or an unknown id is a usage error", () => {
    const root = newProject();
    for (const args of [
      ["build", "--format", "pdf"],
      ["diagram", "weather"],
      ["grid", "--format", "pdf"],
      ["grid", "--from", "chapter-09"],
      ["list"],
      ["list", "glass"],
      ["list", "chapters", "--where", "stauts=draft"],
      ["list", "chapters", "--where", "status="],
      ["knowledge", "nobody", "--at", "chapter-01"],
      ["knowledge", "mara-quill"],
      ["context", "chapter-09"],
      ["context"],
      ["rename", "character", "nobody", "Someone"],
      ["mentions", "character"],
      ["mentions", "character", "nobody"],
      ["mentions", "arc", "mara-quill"],
      ["mentions", "glass", "pane"],
      ["add", "glass", "Pane"],
      ["compare"],
      ["notes"],
      ["notes", "missing.docx"],
      ["notes", "story.md"],
      ["apply"],
      ["apply", "missing.docx"],
      ["apply", "story.md"],
      ["similarity"],
      ["similarity", "--against", "no-such-reference"],
      ["synopsis", "--pages", "2"],
      ["validate", ".", "extra"]
    ]) {
      expect(invoke(root, args).code).toBe(usage);
    }
  });
});

describe("exit codes with --json", () => {
  test("the JSON commands are the ones the contract covers", () => {
    expect(JSON_COMMANDS.length).toBeGreaterThan(0);
    for (const name of JSON_COMMANDS) {
      expect(Object.keys(OK_ARGS)).toContain(name);
    }
  });

  test.skipIf(CHMOD_IGNORED)("progress --log --json exits 4 when the log cannot be written", () => {
    const root = newProject();
    const log = path.join(root, "progress.md");
    if (!fs.existsSync(log)) {
      writeMarkdown(log, "type: progress-log\nsessions: []");
    }
    fs.chmodSync(log, 0o444);
    try {
      const result = invokeJson(root, ["progress", "--log"]);
      expect(result.envelope.diagnostics[0].message).toContain("permission denied");
      expect(result.code).toBe(refused);
    } finally {
      fs.chmodSync(log, 0o644);
    }
  });
});

describe("exit codes for stdin", () => {
  const bad = [
    ["empty", ""],
    ["blank", "  \n\n"],
    ["binary", "a\u0000b"],
    ["a zip archive", "PK\u0003\u0004rest"]
  ];

  for (const [label, stdin] of bad) {
    test(`${label} stdin is a usage error for prose, voices, and import`, () => {
      const root = newProject();
      expect(invoke(root, ["prose", "-"], stdin).code).toBe(usage);
      expect(invoke(root, ["voices", "-"], stdin).code).toBe(usage);
      expect(invoke(path.dirname(root), ["import", "-", "--title", "Piped"], stdin).code).toBe(usage);
      expect(invokeJson(root, ["prose", "-"], stdin).code).toBe(usage);
      expect(invokeJson(root, ["voices", "-"], stdin).code).toBe(usage);
    });
  }

  test("a passage on stdin succeeds", () => {
    const root = newProject();
    expect(invoke(root, ["prose", "-"], "The tide came in slowly.\n").code).toBe(ok);
    expect(invokeJson(root, ["voices", "-"], "\"Go,\" Mara said.\n").code).toBe(ok);
  });
});

describe("exitCodeFor", () => {
  test("uses the code an error carries", () => {
    expect(exitCodeFor(usageError("x"))).toBe(usage);
    expect(exitCodeFor(projectError("x"))).toBe(project);
    expect(exitCodeFor(refusedError("x"))).toBe(refused);
  });

  test("sorts raw file-system errors into reads and writes", () => {
    expect(exitCodeFor(Object.assign(new Error("x"), { code: "EACCES", syscall: "open" }))).toBe(project);
    expect(exitCodeFor(Object.assign(new Error("x"), { code: "EACCES", syscall: "rename" }))).toBe(refused);
    expect(exitCodeFor(Object.assign(new Error("x"), { code: "EACCES", syscall: "mkdtemp" }))).toBe(refused);
    expect(exitCodeFor(Object.assign(new Error("x"), { code: "ENOSPC", syscall: "open" }))).toBe(refused);
  });

  test("anything else is a plain failure", () => {
    expect(exitCodeFor(new Error("x"))).toBe(findings);
    expect(exitCodeFor(Object.assign(new Error("x"), { code: "ERR_SOMETHING" }))).toBe(findings);
    expect(exitCodeFor(undefined)).toBe(findings);
  });

  test("withExitCode replaces a code and withDefaultExitCode keeps one", () => {
    expect(withExitCode(usageError("x"), refused).exitCode).toBe(refused);
    expect(withDefaultExitCode(usageError("x"), refused).exitCode).toBe(usage);
    expect(withDefaultExitCode(new Error("x"), refused).exitCode).toBe(refused);
    expect(withExitCode("text", refused)).toBe("text");
    expect(withDefaultExitCode(null, refused)).toBe(null);
  });
});

describe("exit 1 for the craft commands", () => {
  const CRAFT = ["prose", "pacing", "clues", "voices"];
  const PASSAGE = "\"Go,\" Mara said. The tide came in slowly.\n";

  test.skipIf(CHMOD_IGNORED)("each exits 1 for a chapter it cannot read", () => {
    const root = newProject();
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.chmodSync(chapter, 0o000);
    try {
      for (const name of CRAFT) {
        const { code, err } = invoke(root, [name]);
        expect({ name, code, err }).toEqual({ name, code: findings, err: expect.stringContaining("chapters/chapter-01.md: Cannot read: permission denied") });
      }
    } finally {
      fs.chmodSync(chapter, 0o644);
    }
  });

  test("prose - and voices - exit 0 for a broken chapter or scene, since the passage stands in for them", () => {
    const root = newProject();
    breakChapter(root);
    fs.mkdirSync(path.join(root, "scenes"), { recursive: true });
    fs.writeFileSync(path.join(root, "scenes", "chapter-01-scene-01.md"), "---\na: 1\na: 2\n---\n", "utf8");
    expect(invoke(root, ["prose", "-"], PASSAGE).code).toBe(ok);
    expect(invokeJson(root, ["voices", "-"], PASSAGE).code).toBe(ok);
  });

  test("prose - and voices - exit 1 for a broken character file, which the passage does not replace", () => {
    const root = newProject();
    fs.writeFileSync(path.join(root, "characters", "zz-broken.md"), "---\nname: A\nname: B\n---\n", "utf8");
    expect(invoke(root, ["prose", "-"], PASSAGE).code).toBe(findings);
    expect(invoke(root, ["voices", "-"], PASSAGE).code).toBe(findings);
  });

  test("a broken registry does not change the exit code of the craft commands", () => {
    // Registries are generated, and these commands do not read them;
    // validate, links, and reindex are the ones that report them.
    const root = newProject();
    fs.writeFileSync(path.join(root, "chapters", "_index.md"), "---\na: 1\na: 2\n---\n", "utf8");
    for (const name of CRAFT) {
      expect({ name, code: invoke(root, [name]).code }).toEqual({ name, code: ok });
    }
    const { code, err } = invoke(root, ["validate"]);
    expect({ code, err }).toEqual({ code: findings, err: expect.stringContaining("error: chapters/_index.md: Duplicate frontmatter key: a (line 3)") });
  });
});

describe("exit 1 for a story.md severity that promotes a craft warning", () => {
  // Each command and the warning its fixture makes. The fixture's one
  // said-bookism, "hissed", only counts against a limit of 0.
  const WARNINGS = [
    ["prose", ["--max-bookisms", "0"], "prose-bookisms"],
    ["pacing", [], "pacing-no-hook"],
    ["clues", [], "clue-herring-unresolved"],
    ["voices", [], "voice-avoid"]
  ];

  // A project where each craft command warns once and none errs.
  function warnedProject() {
    const root = newProject();
    expect(invoke(root, ["add", "clue", "Torn map", "--red-herring"]).code).toBe(ok);
    const chapter = path.join(root, "chapters", "chapter-01.md");
    const text = fs.readFileSync(chapter, "utf8");
    // A drafted chapter with no hook, and dialogue for the voice checks.
    fs.writeFileSync(chapter, `${text.replace("status: outline", "status: draft")}\n"I reckon we go," Mara said.\n\n"Go," Mara hissed.\n`, "utf8");
    const character = path.join(root, "characters", "mara-quill.md");
    fs.writeFileSync(character, fs.readFileSync(character, "utf8").replace('arc: ""', 'arc: ""\nvoice-avoid:\n  - reckon'), "utf8");
    return root;
  }

  // Runs `check` with `code` promoted to an error at the top of story.md's
  // frontmatter, then puts story.md back.
  function promoted(root, code, check) {
    const story = path.join(root, "story.md");
    const text = fs.readFileSync(story, "utf8");
    fs.writeFileSync(story, text.replace(/^---\n/, `---\nseverity:\n  - warning: ${code}\n    level: error\n`), "utf8");
    check();
    fs.writeFileSync(story, text, "utf8");
  }

  test("each exits 0 with a warning, and 1 once story.md promotes it", () => {
    const root = warnedProject();
    for (const [name, extra, code] of WARNINGS) {
      const plain = invoke(root, [name, ...extra]);
      expect({ name, code: plain.code, err: plain.err }).toEqual({ name, code: ok, err: expect.stringMatching(new RegExp(`^warning: .*\\[${code}\\]$`, "m")) });
      promoted(root, code, () => {
        const result = invoke(root, [name, ...extra]);
        expect({ name, code: result.code, err: result.err }).toEqual({ name, code: findings, err: expect.stringMatching(new RegExp(`^error: .*\\[${code}\\]$`, "m")) });
      });
    }
  });

  test("each exits 3 when story.md severity names an unknown warning", () => {
    const root = newProject();
    promoted(root, "no-such-warning", () => {
      for (const [name, extra] of WARNINGS) {
        const { code, err } = invoke(root, [name, ...extra]);
        expect({ name, code, err }).toEqual({ name, code: project, err: expect.stringContaining("story.md severity[0] names unknown warning no-such-warning") });
      }
    });
  });
});
