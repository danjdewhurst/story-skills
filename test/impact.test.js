import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { projectImpact } from "../src/impact.js";
import { splitChapter } from "../src/mutate-split.js";
import { COMMANDS } from "../src/commands.js";
import { UNDO_LOG } from "../src/files.js";
import { LOCK_FILE } from "../src/lock.js";
import { EXIT_CODES } from "../src/exit-codes.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { createStoryProject, reindexProject } from "../src/story.js";
import { memoryIo, reusableFixture, treeSnapshot, writeMarkdown } from "./helpers.js";

const RESULT_SCHEMA = JSON.parse(fs.readFileSync(RESULT_SCHEMA_PATH, "utf8"));

// A small book with no findings but a no-scene-records warning for each of
// chapters 1 to 3. Old Pike is in the casts of
// chapters 4 and 5 and their scenes, and continuity/state.md tracks Mara, who
// is in chapter 1 only.
const book = reusableFixture("story-impact-", (dir) => {
  const { root } = createStoryProject({ cwd: dir, title: "Book" });
  // The test and each impact copy whatever is here, so leave out what no
  // test needs: the files and the folders of the kinds the book has none of.
  for (const spare of [".gitignore", "style-sheet.md", "glossary/terms", "plot/arcs", ...["artifacts", "factions", "locations", "systems"].map((dir) => `worldbuilding/${dir}`)]) {
    fs.rmSync(path.join(root, spare), { recursive: true });
  }
  for (const [id, name] of [["bo", "Bo"], ["mara", "Mara"], ["old-pike", "Old Pike"]]) {
    writeMarkdown(path.join(root, "characters", `${id}.md`), `name: ${name}\nrole: supporting\nstatus: alive`, `\n# ${name}\n`);
  }
  const casts = [["bo", "mara"], ["bo"], ["bo"], ["bo", "old-pike"], ["old-pike"]];
  casts.forEach((cast, index) => {
    const number = index + 1;
    const characters = `characters:\n${cast.map((id) => `  - ${id}\n`).join("")}status: draft`;
    writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: C${number}\nnumber: ${number}\n${characters}\nword-count: 3`, `\n# Chapter ${number}: C${number}\n\n## Chapter Text\n\n${cast.includes("old-pike") ? "Old Pike" : "The town"} waited.\n`);
    if (cast.includes("old-pike")) {
      writeMarkdown(path.join(root, "scenes", `chapter-0${number}-scene-01.md`), `title: S${number}\nchapter: chapter-0${number}\nscene: 1\n${characters}`, `\n# S${number}\n`);
    }
  });
  const state = path.join(root, "continuity", "state.md");
  fs.writeFileSync(state, fs.readFileSync(state, "utf8").replace("current-chapter: 0", "current-chapter: 5").replace("character-state: []", "character-state:\n  - character: mara\n    physical: unscarred"));
  reindexProject(root);
  return path.basename(root);
});

function copyBook() {
  const { copy, value } = book();
  return path.join(copy, value);
}

function invoke(root, argv) {
  const io = memoryIo(root);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// A --json run: one envelope that matches the result schema, ok exactly
// when the exit code is 0, and nothing on stderr.
function invokeJson(root, argv) {
  const result = invoke(root, [...argv, "--json"]);
  expect(result.err).toBe("");
  const envelope = JSON.parse(result.out);
  expect(validateAgainstSchema(envelope, RESULT_SCHEMA)).toEqual([]);
  expect(envelope.ok).toBe(result.code === EXIT_CODES.ok);
  return { code: result.code, envelope };
}

function edit(root, file, from, to) {
  const target = path.join(root, file);
  const text = fs.readFileSync(target, "utf8");
  expect(text).toContain(from);
  fs.writeFileSync(target, text.replace(from, () => to), "utf8");
}

// Old Pike dead since chapter 2, though chapters 4 and 5 still list him.
function killPike(root) {
  edit(root, "characters/old-pike.md", "status: alive", "status: deceased\ndied-in: chapter-02");
  reindexProject(root);
}

describe("story impact", () => {
  test("losing a cast suggestion leaves the same broken reference", () => {
    const root = copyBook();
    edit(root, "chapters/chapter-05.md", "  - old-pike\n", "  - old-pkie\n");
    expect(invoke(root, ["links"]).err).toContain("did you mean old-pike?");
    const result = invoke(root, ["impact", "remove", "character", "old-pike"]);
    expect(result.code).toBe(EXIT_CODES.ok);
    expect(result.out).not.toContain("old-pkie");
  });

  test("die lists the posthumous appearances the death adds, exits 1, writes nothing, and neither takes nor waits for the project lock", () => {
    const root = copyBook();
    fs.writeFileSync(path.join(root, LOCK_FILE), `${process.pid}\nhost\n`);
    const before = treeSnapshot(root);
    const saved = process.env.STORY_LOCK_WAIT_MS;
    process.env.STORY_LOCK_WAIT_MS = "0";
    let result;
    try {
      result = invoke(root, ["impact", "die", "old-pike", "chapter-02"]);
    } finally {
      if (saved === undefined) {
        delete process.env.STORY_LOCK_WAIT_MS;
      } else {
        process.env.STORY_LOCK_WAIT_MS = saved;
      }
    }
    expect(result.err).toBe("");
    expect(result.code).toBe(EXIT_CODES.findings);
    expect(result.out).toContain("Impact of die old-pike chapter-02 (tested on a copy; nothing was written)");
    expect(result.out).toContain("  update  characters/old-pike.md\n");
    expect(result.out).toContain("  error: [continuity] chapters/chapter-04.md lists old-pike, who died in chapter-02; move posthumous appearances to mentions\n");
    expect(result.out).toContain("Adds 4 errors; clears nothing. Before: 0 errors, 3 warnings. After: 4 errors, 3 warnings\n");
    // The lock is as it was, and there is no undo log.
    expect(treeSnapshot(root)).toEqual(before);
  });

  test("a change that adds nothing exits 0 and lists what it clears, and one already made changes nothing", () => {
    const root = copyBook();
    killPike(root);
    const result = invoke(root, ["impact", "remove", "character", "old-pike"]);
    expect(result.code).toBe(EXIT_CODES.ok);
    expect(result.out).toContain("Clears:\n  error: [continuity] chapters/chapter-04.md lists old-pike, who died in chapter-02; move posthumous appearances to mentions\n");
    expect(result.out).not.toContain("Adds:\n");
    expect(result.out).toContain("Adds nothing; clears 4 errors.");
    const { envelope } = invokeJson(root, ["impact", "remove", "character", "old-pike"]);
    expect(envelope.data.cleared).toHaveLength(4);
    expect(envelope.data.cleared[0]).toMatchObject({ severity: "error", code: "posthumous-appearance", check: "continuity", file: "chapters/chapter-04.md" });
    expect(fs.existsSync(path.join(root, "characters", "old-pike.md"))).toBe(true);

    // He is already dead in that chapter.
    const again = invoke(root, ["impact", "die", "old-pike", "chapter-02"]);
    expect(again.code).toBe(EXIT_CODES.ok);
    expect(again.out).toContain("The change would make no changes\n");
    expect(again.out).toContain("Adds nothing; clears nothing.");
  });

  test("--strict fails on the warnings the change adds, and a story.md severity entry promotes them", () => {
    const root = copyBook();
    const plain = invoke(root, ["impact", "die", "mara", "chapter-01"]);
    expect(plain.code).toBe(EXIT_CODES.ok);
    expect(plain.out).toContain("  warning: [continuity] continuity/state.md character-state[0] tracks mara, who died in chapter-01; remove the entry once they are dead [state-tracks-dead-character]\n");
    const { code, envelope: json } = invokeJson(root, ["impact", "die", "mara", "chapter-01", "--strict"]);
    expect(code).toBe(EXIT_CODES.findings);
    expect(json).toMatchObject({ ok: false, data: { strict: true, added: { errors: 0, warnings: 1 } } });
    expect(json.diagnostics).toEqual([expect.objectContaining({ severity: "warning", code: "state-tracks-dead-character", check: "continuity" })]);

    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: state-tracks-dead-character\n    level: error\n");
    const promoted = invokeJson(root, ["impact", "die", "mara", "chapter-01"]);
    expect(promoted.code).toBe(EXIT_CODES.findings);
    expect(promoted.envelope.data.added).toEqual({ errors: 1, warnings: 0 });
  });

  test("--json gives the changes, the counts, and the added findings as diagnostics", () => {
    const root = copyBook();
    const { code, envelope } = invokeJson(root, ["impact", "die", "old-pike", "chapter-02"]);
    expect(code).toBe(EXIT_CODES.findings);
    expect(envelope).toMatchObject({ command: "impact", ok: false, writes: [] });
    expect(envelope.data).toMatchObject({
      change: "die",
      args: ["old-pike", "chapter-02"],
      result: { kind: "character", id: "old-pike", chapter: "chapter-02", file: "characters/old-pike.md" },
      strict: false,
      added: { errors: 4, warnings: 0 },
      cleared: [],
      before: { errors: 0, warnings: 3, dismissed: 0 },
      after: { errors: 4, warnings: 3, dismissed: 0 }
    });
    expect(envelope.data.changes).toEqual([{ action: "update", path: "characters/_index.md" }, { action: "update", path: "characters/old-pike.md" }]);
    expect(envelope.diagnostics).toHaveLength(4);
    expect(envelope.diagnostics[0]).toEqual({
      severity: "error",
      file: "chapters/chapter-04.md",
      chapter: "chapter-04",
      message: "chapters/chapter-04.md lists old-pike, who died in chapter-02; move posthumous appearances to mentions",
      code: "posthumous-appearance",
      check: "continuity"
    });
  });

  test("it reads the change's arguments and flags as the command does, and refuses what it refuses", () => {
    const root = copyBook();
    const before = treeSnapshot(root);
    const cases = [
      ["move", "chapter", "chapter-02", "--number", "3"],
      ["move", "chapter", "chapter-99", "--number", "30"],
      ["remove", "character", "nobody"],
      ["split", "chapter-02"],
      ["merge", "chapter-02"]
    ];
    for (const argv of cases) {
      const command = invoke(root, [...argv, "--dry-run"]);
      const impact = invoke(root, ["impact", ...argv]);
      expect({ argv, code: impact.code, err: impact.err }).toEqual({ argv, code: command.code, err: command.err });
      expect(impact.code).not.toBe(EXIT_CODES.ok);
    }
    expect(treeSnapshot(root)).toEqual(before);
  });

  test("a flag or argument the change does not read is a usage error, as is an unknown change or a project path in the new name", () => {
    const root = copyBook();
    const cases = [
      [["impact"], "impact requires a change to test"],
      [["impact", "add", "character", "Tobin"], "story impact cannot test add: it tests rename, remove, move, split, merge, or die"],
      [["impact", "move", "chapter", "chapter-02", "--number", "30", "--at", "1"], "--at does not apply to story impact move"],
      [["impact", "remove", "character", "bo", "--dry-run"], "--dry-run does not apply to story impact"],
      [["impact", "remove", "character", "bo", "extra"], "Unexpected argument for story impact remove <kind> <id>: extra"],
      [["impact", "die"], "impact die requires a character id and a chapter id"],
      [["impact", "die", "old-pike"], "impact die requires a chapter id"],
      [["impact", "die", "nobody", "chapter-02"], "character nobody does not exist"],
      [["impact", "die", "old-pike", "chapter-99"], "chapter chapter-99 does not exist"],
      [["impact", "rename", "character", "old-pike", "Pike", "."], '"." looks like a project path: story impact rename takes the project as --path .']
    ];
    for (const [argv, message] of cases) {
      const result = invoke(root, argv);
      expect({ argv, code: result.code }).toEqual({ argv, code: EXIT_CODES.usage });
      expect(result.err).toContain(message);
    }
  });

  test("the flags impact reads are its own and every flag of the changes it tests", () => {
    const impact = COMMANDS.find((command) => command.name === "impact");
    const tested = ["rename", "remove", "move", "split", "merge"].flatMap((name) => COMMANDS.find((command) => command.name === name).options);
    const expected = new Set(["strict", "json", ...tested.filter((name) => name !== "dry-run")]);
    expect([...impact.options].sort()).toEqual([...expected].sort());
  });

  test("it refuses while a change stopped part way is in the project", () => {
    const root = copyBook();
    fs.writeFileSync(path.join(root, UNDO_LOG), `${JSON.stringify({ command: "story split chapter-02 --at 1" })}\n`);
    const result = invoke(root, ["impact", "die", "old-pike", "chapter-02"]);
    expect(result.code).toBe(EXIT_CODES.refused);
    expect(result.err).toContain("so story impact would build on a change made only in part; nothing was changed");
  });

  test("die in an outline chapter keeps the status and warns that the death is planned", () => {
    const root = copyBook();
    edit(root, "chapters/chapter-04.md", "status: draft", "status: outline");
    // --strict fails on the change's own warnings, as on those it adds.
    const { code, envelope } = invokeJson(root, ["impact", "die", "old-pike", "chapter-04", "--strict"]);
    expect(code).toBe(EXIT_CODES.findings);
    expect(envelope.diagnostics).toContainEqual(expect.objectContaining({ severity: "warning", code: "planned-death", check: "die", file: "chapters/chapter-04.md" }));
    expect(envelope.diagnostics.filter((entry) => entry.code === "posthumous-appearance")).toEqual([]);
    expect(envelope.data.changes).toContainEqual({ action: "update", path: "characters/old-pike.md" });
    expect(fs.readFileSync(path.join(root, "characters", "old-pike.md"), "utf8")).not.toContain("died-in: chapter-04");

    const text = invoke(root, ["impact", "die", "old-pike", "chapter-04"]);
    expect(text.code).toBe(EXIT_CODES.ok);
    expect(text.out).toContain("The change warns:\n  warning: chapters/chapter-04.md is an outline chapter, so continuity treats a death there as planned and checks no later cast against it until the chapter is drafted [planned-death]\n");

    // A story.md severity entry that promotes the change's own warning fails
    // the run, as it fails the command the change comes from.
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: planned-death\n    level: error\n");
    const promoted = invoke(root, ["impact", "die", "old-pike", "chapter-04"]);
    expect(promoted.code).toBe(EXIT_CODES.findings);
    expect(promoted.out).toContain("The change warns:\n  error: chapters/chapter-04.md is an outline chapter");
  });

  test("a finding the change only gives new ids is carried over, not added and cleared", () => {
    const root = copyBook();
    killPike(root);
    // A warning that names him, to be carried over with the errors.
    edit(root, "continuity/state.md", "character: mara", "character: old-pike");
    const renamed = invokeJson(root, ["impact", "rename", "character", "old-pike", "Pike", "Valemont"]);
    expect(renamed.code).toBe(EXIT_CODES.ok);
    expect(renamed.envelope.data).toMatchObject({ added: { errors: 0, warnings: 0 }, cleared: [] });
    expect(renamed.envelope.data.carried).toHaveLength(5);
    expect(renamed.envelope.data.carried).toContainEqual(expect.objectContaining({ severity: "warning", code: "state-tracks-dead-character" }));
    expect(renamed.envelope.data.carried[0]).toMatchObject({ code: "posthumous-appearance", message: "chapters/chapter-04.md lists pike-valemont, who died in chapter-02; move posthumous appearances to mentions" });
    const text = invoke(root, ["impact", "rename", "character", "old-pike", "Pike", "Valemont"]);
    expect(text.out).not.toContain("Adds:\n");
    expect(text.out).toContain("carries over 4 errors and 1 warning");

    // Another character in the same cast after death is a new error: same
    // code and file, another message.
    const second = invokeJson(root, ["impact", "die", "bo", "chapter-02"]);
    expect(second.envelope.diagnostics.filter((entry) => entry.file === "chapters/chapter-04.md" && entry.code === "posthumous-appearance").map((entry) => entry.message)).toEqual(["chapters/chapter-04.md lists bo, who died in chapter-02; move posthumous appearances to mentions"]);
  });

  test("findings that read the same once ids are set aside are each carried over once, and an exemption follows its chapter", () => {
    // Merging chapter 2 into chapter 1 renumbers chapters 4 and 5 and their
    // scenes and moves the death to chapter 1, so no finding keeps its text,
    // and the two chapter errors (and the two scene errors) read the same
    // with the chapter ids set aside.
    const root = copyBook();
    killPike(root);
    // Merge rewrites the exemption to follow the chapter it renumbers, so
    // the finding stays dismissed.
    edit(root, "chapters/chapter-05.md", "word-count: 3", "word-count: 99");
    fs.writeFileSync(path.join(root, "continuity", "exemptions.md"), "---\ntype: exemption-log\nstory: book\nexemptions:\n  - code: stale-word-count\n    file: chapters/chapter-05.md\n    reason: Counted by hand.\n---\n", "utf8");
    const merged = invokeJson(root, ["impact", "merge", "chapter-01", "chapter-02", "--strict"]);
    expect(merged.code).toBe(EXIT_CODES.ok);
    expect(merged.envelope.data).toMatchObject({ added: { errors: 0, warnings: 0 }, after: { errors: 4, dismissed: 1 } });
    // Two of the three chapters without scene records are now one.
    expect(merged.envelope.data.cleared).toEqual([expect.objectContaining({ severity: "warning", code: "no-scene-records", check: "validate" })]);
    expect(merged.envelope.data.carried.filter((entry) => entry.severity === "error").map((entry) => entry.file).sort()).toEqual(["chapters/chapter-03.md", "chapters/chapter-04.md", "scenes/chapter-03-scene-01.md", "scenes/chapter-04-scene-01.md"]);
  });

  test("the flags the change reads reach it: split --at --title, move scene --chapter, rename --id --prose", () => {
    const root = copyBook();
    fs.appendFileSync(path.join(root, "chapters", "chapter-02.md"), "\nThe moon was gone.\n\n* * *\n\nBo went looking.\n", "utf8");
    const before = treeSnapshot(root);
    const split = invokeJson(root, ["impact", "split", "chapter-02", "--at", "1", "--title", "The Search"]);
    expect(split.envelope.data.result).toMatchObject({ id: "chapter-02", newId: "chapter-03", title: "The Search" });

    // The header names the flags, so two options can be told apart.
    const moved = invoke(root, ["impact", "move", "scene", "chapter-04-scene-01", "--chapter", "chapter-05"]);
    expect(moved.out).toStartWith("Impact of move scene chapter-04-scene-01 --chapter chapter-05 (tested on a copy; nothing was written)\n");
    expect(moved.out).toContain("  delete  scenes/chapter-04-scene-01.md\n");
    expect(moved.out).toContain("  create  scenes/chapter-05-scene-02.md\n");

    const renamed = invokeJson(root, ["impact", "rename", "character", "old-pike", "Pike", "--id", "the-pike", "--prose"]);
    expect(renamed.envelope.data.result).toMatchObject({ kind: "character", oldId: "old-pike", id: "the-pike" });
    expect(renamed.envelope.data.result.prose.edits.length).toBeGreaterThan(0);
    expect(treeSnapshot(root)).toEqual(before);
  });

  for (const status of ["missing", "deceased"]) {
    test(`die after revival reuses a ${status} progression from the same chapter`, () => {
      const root = copyBook();
      edit(root, "characters/old-pike.md", "status: alive\n", `status: deceased
died-in: chapter-01
revived-in: chapter-02
progressions:
  - from: chapter-03
    field: status
    value: ${status}
`);
      reindexProject(root);
      const { code, envelope } = invokeJson(root, ["impact", "die", "old-pike", "chapter-03"]);
      expect(envelope.data.added.errors).toBe(0);
      expect(code).toBe(0);
      expect(envelope.data.changes).toEqual(status === "deceased" ? [] : [{ action: "update", path: "characters/old-pike.md" }]);
    });
  }

  test("die after a revival is a second death; at or before it, the first death moves", () => {
    const root = copyBook();
    edit(root, "characters/old-pike.md", "status: alive\n", "status: alive\ndied-in: chapter-01\nrevived-in: chapter-03\n");
    const second = invokeJson(root, ["impact", "die", "old-pike", "chapter-04"]);
    expect(second.envelope.data.added).toEqual({ errors: 0, warnings: 2 });
    expect(second.envelope.diagnostics.map((entry) => entry.code)).toEqual(Array(2).fill("progression-deceased-in-cast"));
    const moved = invokeJson(root, ["impact", "die", "old-pike", "chapter-02"]);
    expect(moved.envelope.data.added).toEqual({ errors: 0, warnings: 0 });
    expect(moved.envelope.data.changes).toContainEqual({ action: "update", path: "characters/old-pike.md" });
  });
});

test("impact separates backward clocks on different scenes", () => {
  const root = copyBook();
  for (const [chapter, scene, title, day] of [[1, 1, "Ball", 20], [1, 2, "Memory", 12], [2, 1, "Wreck", 25]]) {
    writeMarkdown(path.join(root, "scenes", `chapter-0${chapter}-scene-0${scene}.md`), `title: ${title}\nchapter: chapter-0${chapter}\nscene: ${scene}\nstatus: draft\ndate: 2020-01-${day}`, "");
  }
  reindexProject(root);
  const { code, envelope: { data, diagnostics } } = invokeJson(root, ["impact", "move", "scene", "chapter-01-scene-01", "--chapter", "chapter-02", "--strict"]);
  expect(diagnostics).toContainEqual(expect.objectContaining({ code: "clock-backward", file: "scenes/chapter-02-scene-02.md" }));
  expect(data.cleared).toContainEqual(expect.objectContaining({ code: "clock-backward", file: "scenes/chapter-01-scene-02.md" }));
  expect(code).toBe(1);
});

test("impact carries numbered dates and state through a split", () => {
  const root = copyBook();
  edit(root, "continuity/state.md", "current-chapter: 5", "current-chapter: 9");
  edit(root, "chapters/chapter-01.md", "The town waited.", "The town waited.\n\n* * *\n\nNobody came.");
  edit(root, "chapters/chapter-01.md", "word-count: 3", "word-count: 5\ndate: 2020-01-02");
  edit(root, "chapters/chapter-02.md", "status: draft", "status: draft\ndate: 2020-01-01");
  const { code, envelope: { data, diagnostics } } = invokeJson(root, ["impact", "split", "chapter-01", "--at", "1"]);
  expect(data.carried.map((entry) => entry.code)).toContain("current-chapter-ahead");
  expect(data.carried.map((entry) => entry.code)).toContain("clock-backward");
  expect(diagnostics.map((entry) => entry.file)).toEqual(["chapters/chapter-02.md"]);
  expect(code).toBe(0);
});

test("impact carries a quoted character name through a prose rename", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-02.md", "The town waited.", "Old Pike waited.");
  const { envelope: { data } } = invokeJson(root, ["impact", "rename", "character", "old-pike", "Anna Vale", "--prose"]);
  expect(data.carried).toContainEqual(expect.objectContaining({ code: "named-not-listed", message: expect.stringContaining('"Anna Vale"') }));
});

test("moving a chapter leaves a character with the same id alone", () => {
  const root = copyBook();
  writeMarkdown(path.join(root, "characters/chapter-01.md"), "name: One\nrole: minor\nstatus: invalid");
  reindexProject(root);
  expect(invoke(root, ["check"]).err).toContain("unsupported value invalid");
  const result = invokeJson(root, ["impact", "move", "chapter", "chapter-01", "--number", "9"]);
  expect(result.envelope.data.added.errors).toBe(0);
  expect(result.code).toBe(0);
});

test("moving a scene carries errors when it repairs a nonstandard filename", () => {
  const root = copyBook();
  writeMarkdown(path.join(root, "scenes/opening.md"), "title: Opening\nchapter: chapter-01\nscene: 1\nstatus: invalid");
  reindexProject(root);
  const result = invokeJson(root, ["impact", "move", "scene", "opening", "--chapter", "chapter-02"]);
  expect(result.envelope.data.added.errors).toBe(0);
  expect(result.envelope.data.carried).toContainEqual(expect.objectContaining({ code: "unsupported-value", file: "scenes/chapter-02-scene-01.md" }));
  expect(result.code).toBe(0);
});

test("doctor and impact read the build stylesheet on the copy", () => {
  const root = copyBook();
  edit(root, "story.md", "title: Book", "title: Book\nbuild-style:\n  - css: \"\\u0009book.CSS\\u0009\"");
  fs.writeFileSync(path.join(root, "book.CSS"), "</style>");
  expect(invokeJson(root, ["impact", "remove", "character", "mara"]).envelope.data.before.errors).toBe(1);
  fs.writeFileSync(path.join(root, "book.CSS"), Buffer.from([0xe9]));
  for (const flags of [["--dry-run"], []]) {
    const result = invoke(root, ["doctor", "--fix", ...flags]);
    expect(result.out).toContain("Validate: failed (1 errors");
    expect(result.code).toBe(1);
  }
});

test("impact follows a broken image link into the second half of a split", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-01.md", "The town waited.", "The town waited.\n\n* * *\n\nOld Pike waited. ![map](missing.png)");
  edit(root, "story.md", "title: Book", "title: Book\nseverity:\n  - warning: invalid-image\n    level: error");
  expect(invoke(root, ["check"]).err).toContain("missing.png");
  const { code, envelope } = invokeJson(root, ["impact", "split", "chapter-01", "--at", "1"]);
  for (const finding of ["named-not-listed", "invalid-image"]) {
    expect(envelope.data.carried).toContainEqual(expect.objectContaining({ file: "chapters/chapter-02.md", code: finding }));
  }
  expect(code).toBe(0);
});

test("impact carries state drift with the scene that caused it", () => {
  const root = copyBook();
  writeMarkdown(path.join(root, "worldbuilding/artifacts/ring.md"), "name: Ring\nstatus: active");
  edit(root, "continuity/state.md", "object-state: []", "object-state:\n  - artifact: ring\n    owner: mara");
  writeMarkdown(path.join(root, "scenes/chapter-04-scene-02.md"), "title: Return\nchapter: chapter-04\nscene: 2\nstatus: draft\nstate-changes:\n  - target: ring\n    owner: old-pike");
  reindexProject(root);
  expect(invoke(root, ["check"]).err).toContain("state-object-drift");
  const { code, envelope } = invokeJson(root, ["impact", "move", "scene", "chapter-04-scene-02", "--chapter", "chapter-05", "--strict"]);
  expect(code).toBe(0);
  expect(envelope.data.carried).toContainEqual(expect.objectContaining({ code: "state-object-drift", chapter: "chapter-05" }));
});

test("impact tracks a mismatched scene by the chapter it actually moves with", () => {
  const root = copyBook();
  edit(root, "scenes/chapter-04-scene-01.md", "status: draft", "status: draft\ndate: 2020-01-20");
  writeMarkdown(path.join(root, "scenes/chapter-01-scene-02.md"), "title: Memory\nchapter: chapter-04\nscene: 2\nstatus: draft\ndate: 2020-01-12");
  reindexProject(root);
  expect(invoke(root, ["check"]).err).toContain("clock-backward");
  const { envelope } = invokeJson(root, ["impact", "remove", "character", "mara"]);
  expect(envelope.diagnostics.map((entry) => entry.code)).not.toContain("clock-backward");

  const stays = invokeJson(root, ["impact", "move", "chapter", "chapter-01", "--number", "9"]);
  expect(stays.envelope.diagnostics.map((entry) => entry.code)).not.toContain("filename-number-mismatch");
  expect(stays.code).toBe(0);
  const moves = invokeJson(root, ["impact", "move", "chapter", "chapter-04", "--number", "9"]);
  expect(moves.envelope.data.cleared).toContainEqual(expect.objectContaining({ code: "filename-number-mismatch" }));
  expect(moves.envelope.data.carried).toContainEqual(expect.objectContaining({ file: "scenes/chapter-09-scene-02.md", code: "clock-backward" }));
});

test("impact carries a short given name through a prose rename", () => {
  const root = copyBook();
  writeMarkdown(path.join(root, "characters/ann-vale.md"), "name: Ann Vale\nrole: supporting\nstatus: alive");
  edit(root, "chapters/chapter-02.md", "The town waited.", "Ann waited there.");
  reindexProject(root);
  const { code, envelope } = invokeJson(root, ["impact", "rename", "character", "ann-vale", "Beth Vale", "--prose", "--strict"]);
  expect(envelope.data.carried).toContainEqual(expect.objectContaining({ code: "named-not-listed", message: expect.stringContaining('"Beth"') }));
  expect(code).toBe(0);
});

test.skipIf(process.platform === "win32")("doctor and impact read CSS through an internal directory symlink", () => {
  const root = copyBook();
  edit(root, "story.md", "title: Book", "title: Book\nbuild-style:\n  - css: styles/book.css");
  fs.mkdirSync(path.join(root, "assets"));
  fs.writeFileSync(path.join(root, "assets/book.css"), "</style>");
  fs.symlinkSync("assets", path.join(root, "styles"));
  expect(invokeJson(root, ["impact", "remove", "character", "mara"]).envelope.data.before.errors).toBe(1);
  expect(invoke(root, ["doctor", "--fix", "--dry-run"]).out).toContain("Validate: failed (1 errors");
});

test("impact carries a missing image to its new line after a merge", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-02.md", "The town waited.", "The town waited. ![map](missing.png)");
  edit(root, "story.md", "title: Book", "title: Book\nseverity:\n  - warning: invalid-image\n    level: error");
  const { code, envelope } = invokeJson(root, ["impact", "merge", "chapter-01", "chapter-02"]);
  expect(envelope.data.carried).toContainEqual(expect.objectContaining({ file: "chapters/chapter-01.md", code: "invalid-image" }));
  expect(code).toBe(0);
});

test("impact carries a footnote when removing a cast member moves the prose up", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-01.md", "The town waited.", "The town waited.[^lost]");
  const { code, envelope } = invokeJson(root, ["impact", "remove", "character", "bo", "--strict"]);
  expect(envelope.data.carried).toContainEqual(expect.objectContaining({ file: "chapters/chapter-01.md", code: "missing-footnote" }));
  expect(code).toBe(0);
});

test("impact carries a footnote when moving a scene adds to the target cast", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-01.md", "The town waited.", "The town waited.[^lost]");
  const { envelope } = invokeJson(root, ["impact", "move", "scene", "chapter-04-scene-01", "--chapter", "chapter-01"]);
  expect(envelope.data.carried).toContainEqual(expect.objectContaining({ file: "chapters/chapter-01.md", code: "missing-footnote" }));
});

test("impact follows a missing footnote renumbered by merge", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-01.md", "The town waited.", "The town waited.[^1]\n\n[^1]: First note.");
  edit(root, "chapters/chapter-02.md", "The town waited.", "The town waited.[^1]");
  const { envelope } = invokeJson(root, ["impact", "merge", "chapter-01", "chapter-02", "--strict"]);
  expect(envelope.data.carried).toContainEqual(expect.objectContaining({ code: "missing-footnote", message: expect.stringContaining("[^2]") }));
});

test("impact distinguishes a retained scene from a scene given the same number after a split", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-01.md", "The town waited.", "The town waited.\n\n* * *\n\nNobody came.");
  for (const number of [1, 2]) {
    writeMarkdown(path.join(root, "scenes", `chapter-01-scene-0${number}.md`),
      `title: Scene ${number}\nchapter: chapter-01\nscene: ${number}\nstatus: draft${number === 1 ? "\nlocation: nowhere" : ""}`, "");
  }
  // Move the same diagnostic between the two records in the preview.
  const first = "scenes/chapter-01-scene-01.md";
  const second = "scenes/chapter-02-scene-01.md";
  const impact = projectImpact(root, (copy, tracking) => {
    const outcome = splitChapter(copy, { id: "chapter-01", at: "1", tracking });
    edit(copy, first, "\nlocation: nowhere", "");
    edit(copy, second, "status: draft", "status: draft\nlocation: nowhere");
    return outcome;
  }, { overridesAt: () => undefined, strict: true });
  expect(impact.added.errors).toContainEqual(expect.objectContaining({ file: second, message: expect.stringContaining("nowhere") }));
  expect(impact.cleared.errors).toContainEqual(expect.objectContaining({ file: first, message: expect.stringContaining("nowhere") }));
  expect(impact.ok).toBe(false);
});

test("moving a chapter carries only the exact scene path it repairs", () => {
  const root = copyBook();
  writeMarkdown(path.join(root, "scenes/opening.md"), "title: Opening\nchapter: chapter-01\nscene: 1\nstatus: invalid");
  writeMarkdown(path.join(root, "scenes/reopening.md"), "title: Return\nchapter: chapter-02\nscene: 2\nstatus: invalid");
  writeMarkdown(path.join(root, "characters/opening.md"), "name: Opening\nrole: minor\nstatus: invalid");
  reindexProject(root);
  const { code, envelope: { data } } = invokeJson(root, ["impact", "move", "chapter", "chapter-01", "--number", "9"]);
  expect(data.carried.filter((entry) => entry.code === "unsupported-value").map((entry) => entry.file)).toEqual(["scenes/chapter-09-scene-01.md"]);
  expect(data.added.errors).toBe(0);
  expect(code).toBe(0);
});

test("impact follows both a chapter and a repaired scene with the same id", () => {
  const root = copyBook();
  edit(root, "chapters/chapter-01.md", "The town waited.", "The town waited.[^lost]");
  writeMarkdown(path.join(root, "scenes/chapter-01.md"), "title: Opening\nchapter: chapter-01\nscene: 1\nstatus: invalid");
  reindexProject(root);
  const { code, envelope: { data } } = invokeJson(root, ["impact", "move", "chapter", "chapter-01", "--number", "9"]);
  expect(data.carried).toContainEqual(expect.objectContaining({ code: "missing-footnote", file: "chapters/chapter-09.md" }));
  expect(data.carried).toContainEqual(expect.objectContaining({ code: "unsupported-value", file: "scenes/chapter-09-scene-01.md" }));
  expect(code).toBe(0);
});

test("renaming a location leaves errors on a character with the same id alone", () => {
  const root = copyBook();
  edit(root, "characters/old-pike.md", "status: alive", "status: invalid");
  fs.mkdirSync(path.join(root, "worldbuilding/locations"), { recursive: true });
  writeMarkdown(path.join(root, "worldbuilding/locations/old-pike.md"), "name: Old Pike\ntype: town");
  reindexProject(root);
  expect(invoke(root, ["check"]).err).toContain("unsupported value invalid");
  const result = invokeJson(root, ["impact", "rename", "location", "old-pike", "New Pike"]);
  expect(result.envelope.data.added.errors).toBe(0);
  expect(result.envelope.data.cleared).not.toContainEqual(expect.objectContaining({ file: "characters/old-pike.md" }));
  expect(result.code).toBe(0);
});

test("renaming a character carries errors on its own file to the new id", () => {
  const root = copyBook();
  edit(root, "characters/old-pike.md", "status: alive", "status: invalid");
  const result = invokeJson(root, ["impact", "rename", "character", "old-pike", "New Pike"]);
  expect(result.envelope.data.carried).toContainEqual(expect.objectContaining({ file: "characters/new-pike.md", code: "unsupported-value" }));
  expect(result.code).toBe(0);
});

test("renaming a deceased character preserves a matching death chapter id", () => {
  const root = copyBook();
  writeMarkdown(path.join(root, "characters/chapter-02.md"), "name: Pike\nrole: supporting\nstatus: deceased\ndied-in: chapter-02");
  edit(root, "chapters/chapter-04.md", "  - old-pike", "  - old-pike\n  - chapter-02");
  reindexProject(root);
  const { code, envelope: { data } } = invokeJson(root, ["impact", "rename", "character", "chapter-02", "Pike Valemont"]);
  expect(data.carried).toContainEqual(expect.objectContaining({
    code: "posthumous-appearance",
    message: "chapters/chapter-04.md lists pike-valemont, who died in chapter-02; move posthumous appearances to mentions"
  }));
  expect(data.added.errors).toBe(0);
  expect(code).toBe(0);
});
