import { describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { parseFrontmatter } from "../src/frontmatter.js";
import { writeFile } from "../src/files.js";
import { restructureWrites } from "../src/mutate.js";
import { chapterProse, wordCount } from "../src/markdown.js";
import {
  createStoryProject,
  mergeChapters,
  projectCheck,
  splitChapter,
  validateLinks
} from "../src/story.js";
import { makeTempDir, memoryIo, READONLY_IGNORED, REPEATS_LINUX_CI, reusableFixture, whileWriting, writeMarkdown } from "./helpers.js";

const examplesRoot = path.resolve(import.meta.dir, "..", "examples");

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function read(root, ...parts) {
  return fs.readFileSync(path.join(root, ...parts), "utf8");
}

function data(root, ...parts) {
  return parseFrontmatter(read(root, ...parts)).data;
}

function prose(root, id) {
  return chapterProse(parseFrontmatter(read(root, "chapters", `${id}.md`)).body).trim();
}

function snapshot(root) {
  const files = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        files[path.relative(root, full)] = fs.readFileSync(full, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

// Rewrites one file of the project with what `change` makes of its text.
function edit(root, file, change) {
  fs.writeFileSync(path.join(root, file), change(read(root, file)), "utf8");
}

// Changes that replace a chapter's prose, everything after `## Chapter
// Text`, and that put lines in a file's frontmatter before `status`.
const proseOf = (text) => (markdown) => `${markdown.slice(0, markdown.indexOf("## Chapter Text"))}## Chapter Text\n\n${text}`;
const withFields = (fields) => (markdown) => markdown.replace(/\nstatus: /, `\n${fields}status: `);
const setProse = (root, id, text) => edit(root, `chapters/${id}.md`, proseOf(text));
const setFields = (root, file, fields) => edit(root, file, withFields(fields));

// Makes `changes` ({ file: change }, the text null for a file that is not
// there), runs `check`, which must leave those files alone, and puts them
// back, so refusals share one project. Its caller compares the rest.
function whileChanged(root, changes, check) {
  const held = Object.entries(changes).map(([file, change]) => {
    const full = path.join(root, file);
    const before = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
    const after = change(before);
    fs.writeFileSync(full, after, "utf8");
    return { full, before, after };
  });
  check();
  for (const { full, before, after } of held) {
    expect(fs.readFileSync(full, "utf8")).toBe(after);
    if (before === null) {
      fs.rmSync(full);
    } else {
      fs.writeFileSync(full, before, "utf8");
    }
  }
}

function errors(root) {
  const { validate, links, continuity } = projectCheck(root).checks;
  return [...validate.errors, ...links.errors, ...continuity.errors];
}

function codes(result) {
  return result.warnings.map((warning) => warning.code);
}

const CHAPTER_TWO = `Mara walked to the quay.

The tide was out.

* * *

The boat was late.

### The Ferry

The ferry came at noon.
`;

const OUTLINE = "## Outline\n\n1. Opening beat\n2. Escalation\n3. Turn or decision\n\n---\n\n";

function writeChapter(root, number, title, text, body = `# Chapter ${number}: ${title}\n\n${OUTLINE}## Chapter Text\n\n${text}`) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: ${title}\nnumber: ${number}\npov: ""\ncharacters:\n  - mara-quill\nmentions: []\narcs-advanced: []\nstatus: draft\ntime: ""`, `\n${body}`);
}

function writeScene(root, chapter, scene, title) {
  writeMarkdown(path.join(root, "scenes", `chapter-0${chapter}-scene-0${scene}.md`), `title: ${title}\nchapter: chapter-0${chapter}\nscene: ${scene}\nstatus: outline`, `\n# ${title}\n`);
}

function writePromise(root, kind, id, fields) {
  writeMarkdown(path.join(root, "continuity", kind, `${id}.md`), `title: ${id}\n${fields}`, `\n# ${id}\n`);
}

// A project of three chapters with a character in each, whose
// continuity/state.md says chapter 2 is the latest: enough for how a split
// or merge treats the text and fields of a chapter. The files are written
// as `story add` lays them out, and `add` writes more of them.
const storyWith = (title, add = () => {}) => reusableFixture("story-split-", (cwd) => {
  const root = createStoryProject({ cwd, title }).root;
  writeMarkdown(path.join(root, "characters", "mara-quill.md"), "name: Mara Quill\nrole: supporting\nstatus: alive", "\n# Mara Quill\n");
  writeChapter(root, 1, "One", "Mara woke.\n");
  writeChapter(root, 2, "Two", CHAPTER_TWO);
  writeChapter(root, 3, "Three", "The ferry crossed.\n");
  add(root);
  edit(root, "continuity/state.md", (text) => text.replace(/current-chapter: \d+/, "current-chapter: 2"));
  expect(invoke(root, ["reindex"]).code).toBe(0);
  expect(invoke(root, ["wordcount", "--write"]).code).toBe(0);
  return path.basename(root);
});
const copyThree = storyWith("Short Book");
// Four chapters. Chapter 2 has two scenes of text and two scene records, a
// hook, and a clue planted in it and paid off in chapter 3, which has a
// scene of its own.
const copyBook = storyWith("Split Book", (root) => {
  writeChapter(root, 4, "Four", "They landed.\n");
  setFields(root, "chapters/chapter-02.md", "hook: reversal\n");
  writeScene(root, 2, 1, "The Quay");
  writeScene(root, 2, 2, "The Boat");
  writeScene(root, 3, 1, "The Crossing");
  writePromise(root, "clues", "the-ticket", "status: paid-off\nplanted: chapter-02\npayoff: chapter-03");
});

function copied(make) {
  const { copy, value } = make();
  return path.join(copy, value);
}

const book = () => copied(copyBook);
const threeChapters = () => copied(copyThree);

describe("story split", () => {
  test("splits at a scene break, renumbers the chapters after it, and moves the later scenes", () => {
    const root = book();
    const words = data(root, "chapters", "chapter-02.md")["word-count"];

    const result = splitChapter(root, { id: "chapter-02", at: "1" });

    expect(result).toMatchObject({ id: "chapter-02", newId: "chapter-03", title: "Two (continued)", scenesMoved: 1, renumbered: 2 });
    // A linear book gets no choice.
    expect(result.choiceAdded).toBeNull();
    expect(result.choicesRetargeted).toEqual([]);
    expect(fs.readdirSync(path.join(root, "chapters")).sort()).toEqual(["_index.md", "chapter-01.md", "chapter-02.md", "chapter-03.md", "chapter-04.md", "chapter-05.md"]);
    expect(prose(root, "chapter-02")).toBe("Mara walked to the quay.\n\nThe tide was out.");
    expect(prose(root, "chapter-03")).toBe("The boat was late.\n\n### The Ferry\n\nThe ferry came at noon.");
    expect(prose(root, "chapter-04")).toBe("The ferry crossed.");
    expect(prose(root, "chapter-05")).toBe("They landed.");

    const first = data(root, "chapters", "chapter-02.md");
    const second = data(root, "chapters", "chapter-03.md");
    expect(first.hook).toBeUndefined();
    expect(second).toMatchObject({ title: "Two (continued)", number: 3, status: "draft", characters: ["mara-quill"], hook: "reversal", "arcs-advanced": [] });
    expect(first["word-count"]).toBe(wordCount(prose(root, "chapter-02")));
    expect(first["word-count"] + second["word-count"]).toBe(words);
    expect(read(root, "chapters", "chapter-03.md")).toContain("# Chapter 3: Two (continued)\n\n## Chapter Text\n\nThe boat was late.");

    expect(fs.readdirSync(path.join(root, "scenes")).sort()).toEqual(["_index.md", "chapter-02-scene-01.md", "chapter-03-scene-01.md", "chapter-04-scene-01.md"]);
    expect(data(root, "scenes", "chapter-03-scene-01.md")).toMatchObject({ title: "The Boat", chapter: "chapter-03", scene: 1 });
    expect(data(root, "scenes", "chapter-04-scene-01.md")).toMatchObject({ title: "The Crossing", chapter: "chapter-04" });
    expect(data(root, "continuity", "clues", "the-ticket.md")).toMatchObject({ planted: "chapter-02", payoff: "chapter-04" });
    expect(data(root, "continuity", "state.md")["current-chapter"]).toBe(3);
    expect(read(root, "chapters", "_index.md")).toContain("chapter-05.md");

    expect(codes(result)).toEqual(["split-references"]);
    expect(result.warnings[0].message).toContain("continuity/clues/the-ticket.md");
    expect(result.warnings[0].message).toContain("should name chapter-03 instead");
    expect(errors(root)).toEqual([]);
  });

  test("leaves artifacts lost or destroyed in the split chapter out of the new mentions", () => {
    const root = threeChapters();
    for (const [name, status] of [["Key", "destroyed"], ["Map", "lost"], ["Bell", "lost"]]) {
      expect(invoke(root, ["add", "artifact", name, "--status", status]).code).toBe(0);
    }
    edit(root, "chapters/chapter-02.md", (text) => text.replace("mentions: []", "mentions: [key, bell, map]"));
    edit(root, "continuity/state.md", (text) => text.replace("object-state: []", `object-state:
  - artifact: key
    status: destroyed
    since: chapter-02
  - artifact: map
    status: lost
    since: chapter-02
  - artifact: bell
    status: lost
    since: chapter-03`));
    expect(errors(root)).toEqual([]);

    const result = splitChapter(root, { id: "chapter-02", at: "1" });

    expect(data(root, "chapters", "chapter-02.md").mentions).toEqual(["key", "bell", "map"]);
    expect(data(root, "chapters", "chapter-03.md").mentions).toEqual(["bell"]);
    expect(result.warnings).toContainEqual(expect.objectContaining({
      code: "split-references", message: expect.stringContaining("left key, map out of chapter-03")
    }));
    expect(errors(root)).toEqual([]);
  });

  test("keeps a lost artifact's mention when it could name a character", () => {
    const root = threeChapters();
    expect(invoke(root, ["add", "artifact", "Key", "--status", "lost"]).code).toBe(0);
    writeMarkdown(path.join(root, "characters", "key.md"), "name: Key\nrole: supporting\nstatus: alive", "\n# Key\n");
    edit(root, "chapters/chapter-02.md", (text) => text.replace("mentions: []", "mentions: [key]"));
    edit(root, "continuity/state.md", (text) => text.replace("object-state: []", "object-state:\n  - artifact: key\n    status: lost\n    since: chapter-02"));
    expect(errors(root)).toEqual([]);

    const result = splitChapter(root, { id: "chapter-02", at: "1" });

    expect(data(root, "chapters", "chapter-03.md").mentions).toEqual(["key"]);
    expect(result.warnings).toContainEqual(expect.objectContaining({
      code: "split-references", message: expect.stringContaining("kept key in chapter-03's mentions")
    }));
    expect(errors(root).map(({ code }) => code)).toEqual(["gone-artifact-mentioned"]);
  });

  test("splits before a heading, which --title can repeat, and keeps an unnumbered chapter unnumbered and its dead out of the cast", () => {
    const root = book();
    edit(root, "characters/mara-quill.md", (text) => text.replace("status: alive", "status: deceased\ndied-in: chapter-02"));
    edit(root, "chapters/chapter-02.md", (text) => text.replace('time: ""', 'time: "09:00"\nnumbered: false'));
    // A planned scene id under chapter 5 is no reference to the chapter, so
    // the split goes on: the renumbering warns about it, naming the split.
    fs.appendFileSync(path.join(root, "plot", "timeline.md"), "\n- chapter-05-scene-01: planned\n");
    const result = splitChapter(root, { id: "chapter-02", at: "The Ferry", title: "The Ferry" });
    expect(result.scenesMoved).toBe(0);
    expect(prose(root, "chapter-02")).toBe("Mara walked to the quay.\n\nThe tide was out.\n\n* * *\n\nThe boat was late.");
    expect(prose(root, "chapter-03")).toBe("### The Ferry\n\nThe ferry came at noon.");
    expect(data(root, "chapters", "chapter-03.md")).toMatchObject({ title: "The Ferry", characters: [], mentions: ["mara-quill"], numbered: false, time: "09:00" });
    expect(read(root, "chapters", "chapter-03.md")).toContain("\n# The Ferry\n\n## Chapter Text\n");
    const [scenes, references, adopted, ...others] = result.warnings;
    expect(others).toEqual([]);
    // The split falls inside the second scene, whose record stays.
    expect(scenes.code).toBe("split-scenes");
    expect(scenes.message).toContain("falls inside the text of chapter-02-scene-02");
    expect(references.code).toBe("split-references");
    expect(references.message).toContain("characters/mara-quill.md");
    expect([adopted.code, adopted.message]).toEqual(["adopted-references", "chapter-05 was already referenced before this split, and those references now point at the moved chapter: plot/timeline.md. Check them"]);
  });

  test("splits before a line, warns when the scene records do not match the scenes of text, and the CLI says what moved", () => {
    const root = book();
    writeScene(root, 2, 3, "Extra");
    const split = invoke(root, ["split", "chapter-02", "--at", "boat was"]);
    expect(split.code).toBe(0);
    expect(split.out).toMatch(/^Split chapter chapter-02: the rest is chapter-03 "Two \(continued\)": .*chapter-03\.md \(moved 2 scenes, renumbered 2 chapters\)\n$/);
    expect(prose(root, "chapter-03")).toStartWith("The boat was late.");
    // A scene break just before the split point is dropped.
    expect(prose(root, "chapter-02")).toBe("Mara walked to the quay.\n\nThe tide was out.");
    expect(split.err).toContain("has 3 scene records but 2 scenes of text");
    expect(split.err).toContain("moved chapter-02-scene-02, chapter-02-scene-03 to chapter-03");
    expect(fs.readdirSync(path.join(root, "scenes")).sort()).toEqual(["_index.md", "chapter-02-scene-01.md", "chapter-03-scene-01.md", "chapter-03-scene-02.md", "chapter-04-scene-01.md"]);
  });

  test("refuses a marker that matches nothing, several lines, or an end of the text, and changes nothing", () => {
    const root = book();
    const before = snapshot(root);
    const refusals = [
      [{ id: "chapter-02", at: "The" }, '--at "The" matches 4 lines in chapter-02'],
      [{ id: "chapter-02", at: "dragon" }, '--at "dragon" matches no line in the chapter text of chapter-02'],
      [{ id: "chapter-02", at: "Mara walked" }, "is at the start of the chapter text"],
      [{ id: "chapter-02", at: "2" }, "chapter chapter-02 has 1 scene break, so give a number from 1 to 1"],
      [{ id: "chapter-03", at: "1" }, "chapter chapter-03 has no scene breaks"],
      [{ id: "chapter-02" }, "split requires --at <marker>"],
      [{ id: "chapter-09", at: "1" }, "chapter chapter-09 does not exist"],
      [{ id: "chapter-02", at: "1", title: " " }, "--title cannot be empty"],
      ...["Two\nParts", "Two\rParts", "Two\u2028Parts", "Two\u2029Parts"].map((title) => [{ id: "chapter-02", at: "1", title }, "A chapter title must be a single line"])
    ];
    for (const [options, message] of refusals) {
      expect(() => splitChapter(root, options)).toThrow(message);
    }
    whileChanged(root, { "chapters/chapter-04.md": proseOf("They landed.\n\n* * *\n\n<!-- later -->\n") }, () => {
      expect(() => splitChapter(root, { id: "chapter-04", at: "1" })).toThrow("is at the end of the chapter text of chapter-04");
    });
    // Markers and scene breaks inside comments and code fences do not count.
    whileChanged(root, { "chapters/chapter-02.md": proseOf("Mara walked.\n\n<!--\n* * *\nhidden line\n-->\n\n```\n* * *\n```\n\nThe end.\n") }, () => {
      expect(() => splitChapter(root, { id: "chapter-02", at: "1" })).toThrow("has no scene breaks");
      expect(() => splitChapter(root, { id: "chapter-02", at: "hidden line" })).toThrow("matches no line");
    });
    expect(snapshot(root)).toEqual(before);
  });

  // Where the text divides is the same on every system.
  test.skipIf(REPEATS_LINUX_CI)("splits at an exact line rather than one that contains it, or at a later scene break, and keeps comments and code fences", () => {
    const root = threeChapters();
    for (const [text, at, first, second] of [
      ["The tide was out, and the tide was turning.\n\nThe tide was out\n\nThe end.\n", "The tide was out",
        "The tide was out, and the tide was turning.\n", "The tide was out\n\nThe end.\n"],
      ["Mara walked.\n\n<!-- before -->\n\n<!-- left --> * * * <!-- right\nwrapped -->\n\n```\nA letter.\n```\n\nThe end.\n", "1",
        "Mara walked.\n\n<!-- before -->\n\n<!-- left -->\n", " <!-- right\nwrapped -->\n\n```\nA letter.\n```\n\nThe end.\n"],
      // A comment that ends on the first line of the second half goes with it.
      ["Mara walked. <!-- note to self\n\nends here --> The boat came.\n", "The boat",
        "Mara walked.\n", "<!-- note to self\n\nends here --> The boat came.\n"],
      ["Mara walked.\n\n* * *\n\nShe waited.\n\n* * *\n\nThe end.\n", "2",
        "Mara walked.\n\n* * *\n\nShe waited.\n", "The end.\n"]
    ]) {
      fs.rmSync(path.join(root, "chapters", "chapter-03.md"));
      setProse(root, "chapter-02", text);
      splitChapter(root, { id: "chapter-02", at });
      expect(read(root, "chapters", "chapter-02.md")).toEndWith(`## Chapter Text\n\n${first}`);
      expect(read(root, "chapters", "chapter-03.md")).toEndWith(`## Chapter Text\n\n${second}`);
    }
  });

  test("warns when the new last chapter takes an id an abandoned thread still names, and refuses any other reference to it (#578, #537)", () => {
    const root = book();
    setProse(root, "chapter-04", "They landed.\n\n* * *\n\nNight fell.\n");
    writeScene(root, 4, 1, "The Landing");
    writeScene(root, 4, 2, "The Night");
    fs.appendFileSync(path.join(root, "plot", "timeline.md"), "\n- chapter-05-scene-01: the night, planned\n");
    writePromise(root, "promises", "the-duel", "status: abandoned\nplanted: chapter-05");
    writePromise(root, "clues", "the-ring", "status: planted\nplanted: chapter-05");
    const before = snapshot(root);
    expect(() => splitChapter(root, { id: "chapter-04", at: "Night fell." })).toThrow("continuity/clues/the-ring.md names chapter-05, which has no file yet, and this split would give that id to its new chapter, the rest of chapter-04, so it would point at that chapter. Point it at the chapter it means first: chapter-04 if it belongs in the text that moves (then point it at chapter-05 after the split), or chapter-06 for the chapter after it; nothing was changed");
    expect(snapshot(root)).toEqual(before);
    edit(root, "continuity/clues/the-ring.md", (text) => text.replace("planted: chapter-05", "planted: chapter-06"));
    const result = splitChapter(root, { id: "chapter-04", at: "Night fell." });
    expect(data(root, "continuity", "clues", "the-ring.md").planted).toBe("chapter-06");
    expect(result.newId).toBe("chapter-05");
    // The moved scene's warning names the split too.
    expect(result.warnings.map(({ code, message }) => [code, message])).toEqual([
      ["adopted-references", "chapter-05 was already named by abandoned threads, and those references now point at the new chapter: continuity/promises/the-duel.md. Clear them if the cut threads do not belong there"],
      ["adopted-references", "chapter-05-scene-01 was already referenced before this split, and those references now point at the moved scene: plot/timeline.md. Check them"]
    ]);
  });

  test("refuses to renumber a chapter onto an id that references already name, so a later merge cannot carry them back (#578)", () => {
    const root = threeChapters();
    // A scene-break line with text right above and below it is one, as builds
    // read it; one indented four columns, or in a code fence, is not.
    setProse(root, "chapter-02", "Mara walked to the quay.\n*  *  *\nThe boat was late.\n    ---\nIt came.\n```\n---\n```\n");
    writePromise(root, "promises", "the-return", "status: planted\nplanted: chapter-01\npayoff: chapter-04");
    writePromise(root, "promises", "the-landing", "status: planted\nplanted: chapter-01\npayoff: chapter-03");
    const before = snapshot(root);
    const failed = invoke(root, ["split", "chapter-02", "--at", "1"]);
    expect(failed.code).toBe(4);
    expect(failed.err).toContain("continuity/promises/the-return.md names chapter-04, which has no file yet, and this split would renumber chapter-03 to chapter-04, so it would point at that chapter. Point it at the chapter it means first: chapter-03 if it belongs there (the split then carries it to chapter-04), or chapter-05 for the chapter after it; nothing was changed");
    expect(snapshot(root)).toEqual(before);

    // Pointed at the chapter after chapter-03, the payoff stays put through
    // the split and a merge that undoes it. One pointed at chapter-03 itself
    // follows that chapter there and back.
    edit(root, "continuity/promises/the-return.md", (text) => text.replace("payoff: chapter-04", "payoff: chapter-05"));
    const payoffs = () => ["the-return", "the-landing"].map((id) => data(root, "continuity", "promises", `${id}.md`).payoff);
    expect(codes(splitChapter(root, { id: "chapter-02", at: "1" }))).not.toContain("adopted-references");
    expect(payoffs()).toEqual(["chapter-05", "chapter-04"]);
    expect(data(root, "chapters", "chapter-04.md").title).toBe("Three");
    expect(prose(root, "chapter-02")).toBe("Mara walked to the quay.");
    expect(prose(root, "chapter-03")).toBe("The boat was late.\n    ---\nIt came.\n```\n---\n```");
    expect(() => splitChapter(root, { id: "chapter-03", at: "1" })).toThrow("has no scene breaks");
    mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
    expect(payoffs()).toEqual(["chapter-05", "chapter-03"]);
    expect(data(root, "chapters", "chapter-03.md").title).toBe("Three");
    // Neither half has a break left, so the merge puts the usual one back.
    expect(prose(root, "chapter-02")).toBe("Mara walked to the quay.\n\n* * *\n\nThe boat was late.\n    ---\nIt came.\n```\n---\n```");
  });

  test("keeps a CRLF chapter CRLF, without a trailing newline or continuity/state.md, leaves the chapters after a numbering gap alone, and rebuilds a stale registry (#578)", () => {
    const root = threeChapters();
    setProse(root, "chapter-02", "Mara walked.\n\n* * *\n\nThe end.");
    edit(root, "chapters/chapter-02.md", (text) => text.replace(/\r?\n/g, "\r\n"));
    fs.rmSync(path.join(root, "continuity", "state.md"));
    writeMarkdown(path.join(root, "chapters", "chapter-10.md"), "title: Ten\nnumber: 10\nstatus: draft", "\n# Chapter 10: Ten\n");
    // The registry still lists a chapter 4 deleted by hand, which is no
    // reference to refuse.
    edit(root, "chapters/_index.md", (text) => text.replace(/^\| 3 (.*)\[chapter-03\]\(chapter-03\.md\) \|$/m, "$&\n| 4 $1[chapter-04](chapter-04.md) |"));
    expect(read(root, "chapters", "_index.md")).toContain("(chapter-04.md)");
    const result = splitChapter(root, { id: "chapter-02", at: "1" });
    expect(result).toMatchObject({ newId: "chapter-03", renumbered: 1 });
    expect(fs.readdirSync(path.join(root, "chapters")).sort()).toEqual(["_index.md", "chapter-01.md", "chapter-02.md", "chapter-03.md", "chapter-04.md", "chapter-10.md"]);
    expect(data(root, "chapters", "chapter-04.md").title).toBe("Three");
    expect(read(root, "chapters", "_index.md")).toMatch(/^\| 4 \| Three /m);
    for (const [id, text] of [["chapter-02", "Mara walked."], ["chapter-03", "The end."]]) {
      expect(read(root, "chapters", `${id}.md`).replace(/\r\n/g, "")).not.toContain("\n");
      expect(prose(root, id)).toBe(text);
    }
  });

  test("a step that fails after another wrote says a rerun puts the changes back and starts over", () => {
    const root = makeTempDir();
    const file = path.join(root, "notes.md");
    const fail = (wrote) => () => {
      if (wrote) {
        writeFile(file, "partial\n", { root });
      }
      throw Object.assign(new Error("disk full"), { hint: "run it again" });
    };
    expect(() => restructureWrites(root, fail(false))).toThrow(expect.objectContaining({ hint: "run it again" }));
    expect(() => restructureWrites(root, fail(true))).toThrow(expect.objectContaining({ hint: expect.stringContaining("run the same command again, which puts them back and starts over, or run story doctor --fix to put them back") }));
  });

  test("refuses a file in the way of the renumbering, or another file that names its new id, and changes nothing", () => {
    const root = book();
    const before = snapshot(root);
    const refuses = (changes, message) => whileChanged(root, changes, () => {
      expect(() => splitChapter(root, { id: "chapter-02", at: "1" })).toThrow(message);
    });
    const numbered = (number) => (text) => text.replace(/^number: \d+$/m, `number: ${number}`);
    refuses({ "chapters/chapter-04.md": numbered(9) }, "chapters/chapter-04.md already exists and is not a chapter this command renumbers");
    refuses({ "chapters/chapter-04.md": numbered(8), "chapters/chapter-03.md": numbered(7) }, "chapters/chapter-03.md already exists and is not a chapter this command renumbers");
    refuses({ "chapters/chapter-3.md": () => read(root, "chapters", "chapter-03.md") }, /chapter-0?3\.md and chapters.chapter-0?3\.md share chapter number 3/);
    // A scene file whose frontmatter names another chapter would stay put
    // when its chapter is renumbered, so the scene the split moves would
    // find it part way.
    refuses({ "scenes/chapter-03-scene-01.md": (text) => text.replace("chapter: chapter-03", "chapter: chapter-09") }, "scenes/chapter-03-scene-01.md is scene 1 of chapter-09 by its frontmatter but not by its file name");
    // A link in the chapter that moves, to the chapter after it, and a bare
    // id in the timeline: the plural message.
    refuses({
      "chapters/chapter-04.md": (text) => `${text}\nNext: [chapter five](chapter-05.md).\n`,
      "plot/timeline.md": (text) => `${text}\n- chapter-05: the return, planned\n`
    }, "chapters/chapter-04.md, plot/timeline.md name chapter-05, which has no file yet, and this split would renumber chapter-04 to chapter-05, so they would point at that chapter. Point them at the chapter they mean first: chapter-04 if they belong there (the split then carries them to chapter-05), or chapter-06 for the chapter after it; nothing was changed");
    expect(snapshot(root)).toEqual(before);
  });

  test("merge carries chapter and scene id filters before reusing the chapter number", () => {
    const root = book();
    setFields(root, "story.md", `queries:
  - name: crossing
    kind: chapters
    where: [id=chapter-03]
  - name: boat
    kind: scene
    where: [id=chapter-03-scene-01]
  - name: landing
    kind: chapter
    where: [id!=chapter-04]
`);
    mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
    expect(data(root, "story.md").queries.map((query) => query.where)).toEqual([
      ["id=chapter-02"], ["id=chapter-02-scene-03"], ["id!=chapter-03"]
    ]);
  });

  test.skipIf(READONLY_IGNORED)("a read-only file a split or merge would rewrite stops it before its first write", () => {
    const root = book();
    const before = snapshot(root);
    for (const [file, change] of [
      ["continuity/clues/the-ticket.md", (text) => text],
      ["style-sheet.md", (text) => text.replace("type: style-sheet\n", "type: style-sheet\nsamples:\n  - chapters/chapter-03.md\n")],
      ["story.md", withFields("queries:\n  - name: middle\n    kind: scenes\n    where: [chapter=chapter-03]\n")],
      ["story.md", withFields("queries:\n  - name: crossing\n    kind: scenes\n    where: [id=chapter-03-scene-01]\n")],
      // A reference to the last chapter the renumbering moves.
      ["notes.md", () => "[Finale](chapters/chapter-04.md)\n"]
    ]) {
      whileChanged(root, { [file]: change }, () => {
        fs.chmodSync(path.join(root, file), 0o444);
        const refusal = `Cannot write to ${file} (permission denied); nothing was changed`;
        expect(() => splitChapter(root, { id: "chapter-02", at: "1" })).toThrow(refusal);
        expect(() => mergeChapters(root, { id: "chapter-02", next: "chapter-03" })).toThrow(refusal);
        fs.chmodSync(path.join(root, file), 0o644);
      });
    }
    expect(snapshot(root)).toEqual(before);
  });

  test.skipIf(READONLY_IGNORED)("a read-only filter or sample that names the chapter that keeps its id stops neither, and both say what the samples now hold", () => {
    const root = sampled("chapters/chapter-02.md");
    setFields(root, "story.md", "queries:\n  - name: kept\n    kind: scenes\n    where: [chapter=chapter-02]\n");
    const files = ["story.md", "style-sheet.md"];
    const before = files.map((file) => read(root, file));
    for (const file of files) {
      fs.chmodSync(path.join(root, file), 0o444);
    }
    expect(told(splitChapter(root, { id: "chapter-02", at: "1" }))).toEqual([
      ["split-references", "style-sheet.md samples lists chapter-02, which now holds only the text before the split: add chapters/chapter-03.md to samples if the rest should stay a sample"]
    ]);
    expect(told(mergeChapters(root, { id: "chapter-02", next: "chapter-03" }))).toEqual([["merge-conflicts", oneSampled("chapter-02", "chapter-03", "chapter-02")]]);
    expect(files.map((file) => read(root, file))).toEqual(before);
  });
});

describe("story merge", () => {
  test("joins the prose, notes, lists, and scenes, rewrites references, and closes the gap", () => {
    const root = book();
    writeMarkdown(path.join(root, "characters", "ilse-marrow.md"), "name: Ilse Marrow\nrole: supporting\nstatus: deceased\ndied-in: chapter-03", "\n# Ilse Marrow\n");
    setFields(root, "chapters/chapter-03.md", "hook: cliffhanger\n");
    edit(root, "chapters/chapter-03.md", (text) => text
      .replace("  - mara-quill\n", "  - mara-quill\n  - ilse-marrow\n")
      .replace("1. Opening beat\n2. Escalation\n3. Turn or decision\n", "1. The crossing\n\n## Notes\n\nRough water.\n"));
    fs.appendFileSync(path.join(root, "plot", "timeline.md"), "\n- chapter-03: the crossing; chapter-04: the landing\n- chapter-02-scene-03: a third scene, planned\n");
    const words = data(root, "chapters", "chapter-02.md")["word-count"] + data(root, "chapters", "chapter-03.md")["word-count"];

    const result = mergeChapters(root, { id: "chapter-02", next: "chapter-03" });

    expect(result).toMatchObject({ id: "chapter-02", mergedId: "chapter-03", scenesMoved: 1, renumbered: 1 });
    // The one warning, of the moved scene, names the merge (#537).
    expect(result.warnings.map(({ code, message }) => [code, message])).toEqual([
      ["adopted-references", "chapter-02-scene-03 was already referenced before this merge, and those references now point at the moved scene: plot/timeline.md. Check them"]
    ]);
    expect(fs.readdirSync(path.join(root, "chapters")).sort()).toEqual(["_index.md", "chapter-01.md", "chapter-02.md", "chapter-03.md"]);
    expect(prose(root, "chapter-02")).toBe(`${CHAPTER_TWO.trim()}\n\n* * *\n\nThe ferry crossed.`);
    expect(prose(root, "chapter-03")).toBe("They landed.");
    const merged = data(root, "chapters", "chapter-02.md");
    expect(merged).toMatchObject({ title: "Two", number: 2, hook: "cliffhanger", characters: ["mara-quill", "ilse-marrow"], "word-count": words });
    const text = read(root, "chapters", "chapter-02.md");
    expect(text).toContain("## Outline\n\n1. Opening beat\n2. Escalation\n3. Turn or decision\n1. The crossing\n\n## Notes\n\nRough water.\n\n---\n\n## Chapter Text\n\nMara walked");
    expect(data(root, "scenes", "chapter-02-scene-03.md")).toMatchObject({ title: "The Crossing", chapter: "chapter-02", scene: 3 });
    expect(data(root, "continuity", "clues", "the-ticket.md")).toMatchObject({ planted: "chapter-02", payoff: "chapter-02" });
    expect(data(root, "characters", "ilse-marrow.md")["died-in"]).toBe("chapter-02");
    expect(read(root, "plot", "timeline.md")).toContain("- chapter-02: the crossing; chapter-03: the landing");
    expect(read(root, "chapters", "_index.md")).not.toContain("chapter-04.md");
    expect(errors(root)).toEqual([]);
  });

  test("keeps the first chapter's value for a field both set, never its numbering, and says what it leaves out (#578)", () => {
    const root = threeChapters();
    writeMarkdown(path.join(root, "characters", "ilse-marrow.md"), "name: Ilse Marrow\nrole: supporting\nstatus: alive", "\n# Ilse Marrow\n");
    // Malformed revision passes are left for validate, and a done one that
    // has no reviewed-hash is reopened.
    edit(root, "chapters/chapter-02.md", (text) => withFields("hook: reversal\nrevision-passes:\n  - pass: line\n    status: done\n  - pass: proof\n  - pass: theme\n    status: done\n  - loose\n  - pass: pacing\n    status: started\n")(text).replace("pov: \"\"", "pov: mara-quill"));
    edit(root, "chapters/chapter-03.md", (text) => withFields("numbered: false\nrevision-passes:\n  - pass: line\n    status: done\n  - pass: proof\n    status: in-progress\n  - pass: theme\n  - pass: pacing\n    status: in-progress\n")(text).replace("pov: \"\"", "pov: ilse-marrow").replace("status: draft", "status: outline"));
    const { out, err } = invoke(root, ["merge", "chapter-02", "chapter-03"]);
    expect(out).toMatch(/^Merged chapter chapter-03 into chapter-02: .*chapter-02\.md\n$/);
    expect(err.trimEnd().split("\n")).toEqual([
      expect.stringContaining('chapter-03 set pov "ilse-marrow", which the merged chapter-02 does not take'),
      expect.stringContaining('chapter-02\'s hook "reversal" was dropped'),
      expect.stringContaining("revision passes line (now pending), theme (now pending) are no longer done in the merged chapter-02"),
      expect.stringContaining("chapter-03 is unnumbered (numbered: false) but chapter-02 is not: the merged chapter-02 stays numbered. Set numbered: false on it if it should not be")
    ]);
    const merged = data(root, "chapters", "chapter-02.md");
    expect(merged.pov).toBe("mara-quill");
    expect(merged.status).toBe("outline");
    expect(merged.hook).toBeUndefined();
    expect(merged.numbered).toBeUndefined();
    expect(merged["revision-passes"]).toEqual([
      { pass: "line", status: "pending" },
      { pass: "proof" },
      { pass: "theme", status: "pending" },
      "loose",
      { pass: "pacing", status: "started" }
    ]);
  });

  // How text joins is the same on every system.
  test.skipIf(REPEATS_LINUX_CI)("joins the notes, comments, and prose of two chapters (#578)", () => {
    const root = threeChapters();
    const beats = "1. Opening beat\n2. Escalation\n3. Turn or decision";
    const notes = (closing = "", heading = "# Chapter 3: Three\n\n") => `${heading}${OUTLINE.replace(beats, `${beats}${closing}`)}## Chapter Text\n\n`;
    const chapter = (number, text) => `# Chapter ${number}: ${number === 2 ? "Two" : "Three"}\n\n## Chapter Text\n\n${text}`;
    const crossed = `${notes()}The ferry crossed.\n`;
    const own = (closing) => `# Chapter 2: Two\n\n${OUTLINE.replace(beats, `${beats}${closing}`)}## Chapter Text\n\nMara woke.\n`;
    const joined = "\n\n---\n\n## Chapter Text\n\nMara woke.\n\n* * *\n\nThe ferry crossed.\n";
    for (const [first, second, merged] of [
      // Text above the second heading and comments after its notes stay.
      [own(""), `<!-- KEEP-ME -->\nA note above the heading.\n${notes("\n\n<!-- after the beats -->").replace("---\n\n", "---\n\n<!-- after the divider -->\n\n")}The ferry crossed.\n`,
        `# Chapter 2: Two\n\n<!-- KEEP-ME -->\nA note above the heading.\n\n## Outline\n\n${beats}\n${beats}\n\n<!-- after the beats -->\n\n<!-- after the divider -->${joined}`],
      // A comment on a last beat stays on its line, and no beat goes inside one.
      [own(" <!-- two -->"), `${notes(" <!-- three -->")}The ferry crossed.\n`, `# Chapter 2: Two\n\n## Outline\n\n${beats} <!-- two -->\n${beats} <!-- three -->${joined}`],
      [own(" <!-- TODO:\nrework this\n-->"), crossed, `# Chapter 2: Two\n\n## Outline\n\n${beats} <!-- TODO:\nrework this\n-->\n\n${beats}${joined}`],
      // No chapter heading, and a level-1 heading inside the outline.
      [own(""), `${notes("\n\n# Ideas\n\n- a ferry strike", "")}The ferry crossed.\n`, `# Chapter 2: Two\n\n## Outline\n\n${beats}\n${beats}\n\n# Ideas\n\n- a ferry strike${joined}`],
      // No `## Chapter Text` or outline, and text above the heading: the
      // heading still goes, and the text joins the notes.
      ["# Chapter 2: Two\n\nFirst words.\n", "A note above the heading.\n# Chapter 3: Three\n\nSecond words.\n",
        "# Chapter 2: Two\n\nA note above the heading.\n\n## Chapter Text\n\nFirst words.\n\n* * *\n\nSecond words.\n"],
      ["# Chapter 2: Two\n\nFirst words.\n", "# Chapter 3: Three\n\n## Outline\n\n1. A beat\n\n---\n\nSecond words.\n",
        "# Chapter 2: Two\n\n## Outline\n\n1. A beat\n\n## Chapter Text\n\nFirst words.\n\n* * *\n\nSecond words.\n"],
      // The scene break is copied without the comment beside it.
      [chapter(2, "Mara woke.\n\n* * * <!-- leave\nthis here -->\n\nNoon.\n"), chapter(3, "Dusk.\n\n<!-- tone -->\n\nNight.\n"),
        chapter(2, "Mara woke.\n\n* * * <!-- leave\nthis here -->\n\nNoon.\n\n* * *\n\nDusk.\n\n<!-- tone -->\n\nNight.\n")],
      // Unclosed comments that hide nothing in the joined text.
      [chapter(2, "Mara woke. <!-- check\n"), chapter(3, "The ferry crossed.\n"), chapter(2, "Mara woke. <!-- check\n\n* * *\n\nThe ferry crossed.\n")],
      [chapter(2, "Mara <!-- quiet -->woke.\n"), chapter(3, "The ferry crossed. <!-- check\n"), chapter(2, "Mara <!-- quiet -->woke.\n\n* * *\n\nThe ferry crossed. <!-- check\n")],
      // A fence the join closes shows a comment again, but hides nothing.
      [chapter(2, "Mara woke. <!-- check\n\n```\n"), chapter(3, "<!-- tone\n\nThe ferry crossed.\n\n```\n"), chapter(2, "Mara woke. <!-- check\n\n```\n\n* * *\n\n<!-- tone\n\nThe ferry crossed.\n\n```\n")]
    ]) {
      writeChapter(root, 2, "Two", "", first);
      writeChapter(root, 3, "Three", "", second);
      mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
      const markdown = read(root, "chapters", "chapter-02.md");
      expect(markdown.slice(markdown.indexOf("\n---\n\n") + 6)).toBe(merged);
      expect(data(root, "chapters", "chapter-02.md")["word-count"]).toBe(wordCount(prose(root, "chapter-02")));
    }
  });

  test("merge and impact die keep progressions in validation order on a backwards path", () => {
    const root = threeChapters();
    for (const number of [4, 5, 6]) {
      writeChapter(root, number, `Part ${number}`, "Words.\n");
    }
    for (const [number, targets] of [[1, [4, 3]], [3, [5]], [4, [2]]]) {
      setFields(root, `chapters/chapter-0${number}.md`, "choices:\n" + targets.map((to) => `  - text: Go to ${to}\n    to: chapter-0${to}\n`).join(""));
    }
    const file = "characters/jonas.md";
    const changes = [2, 4, 6].map((number) => `  - from: chapter-0${number}\n    field: mood\n    value: calm\n`).join("");
    writeMarkdown(path.join(root, file), `name: Jonas\nrole: supporting\nstatus: alive\nprogressions:\n${changes}`, "# Jonas\n");
    mergeChapters(root, { id: "chapter-05", next: "chapter-06" });
    expect(data(root, file).progressions.map((item) => item.from)).toEqual(["chapter-02", "chapter-04", "chapter-05"]);
    expect(invoke(root, ["validate"]).code).toBe(0);
    setFields(root, file, "died-in: chapter-01\nrevived-in: chapter-04\n");
    const impact = invoke(root, ["impact", "die", "jonas", "chapter-02"]);
    expect(impact.out).toContain("Adds nothing");
  });

  test("separates an open outline from list dialogue in the count and build", () => {
    const root = threeChapters();
    const dialogue = "- Come in, said Ann.\n- I would rather not, said Bob.\n\nThe door banged.";
    writeChapter(root, 1, "One", "", "# Chapter 1: One\n\n## Outline\n\n1. Ann waits\n");
    writeChapter(root, 2, "Two", "", `# Chapter 2: Two\n\n${dialogue}\n`);
    mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
    expect(prose(root, "chapter-01")).toBe(dialogue);
    expect(data(root, "chapters/chapter-01.md")["word-count"]).toBe(13);
    expect(invoke(root, ["build", "--format", "markdown"]).code).toBe(0);
    expect(read(root, "dist/short-book.md")).toContain(dialogue);
  });

  test("updates current-chapter without adding a missing object-state list", () => {
    const root = threeChapters();
    edit(root, "continuity/state.md", (text) => text.replace("object-state: []\n", ""));
    mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
    const state = data(root, "continuity/state.md");
    expect(state["current-chapter"]).toBe(1);
    expect(state).not.toHaveProperty("object-state");
  });

  test.each(["chapter", "scene"])("keeps the recovery when %s dates put the loss in a flashback", (source) => {
    const root = threeChapters();
    for (const [index, year] of [2030, 2020, 2040].entries()) {
      const chapter = index + 1;
      if (source === "scene" && chapter !== 3) {
        writeScene(root, chapter, 1, "The key");
        setFields(root, `scenes/chapter-0${chapter}-scene-01.md`, `date: ${year}-01-01\n`);
      } else {
        setFields(root, `chapters/chapter-0${chapter}.md`, `date: ${year}-01-01\n`);
      }
    }
    expect(invoke(root, ["add", "artifact", "Brass Key", "--owner", "mara-quill"]).code).toBe(0);
    writeScene(root, 3, 1, "Gate");
    setFields(root, "scenes/chapter-03-scene-01.md", "state-changes:\n  - target: brass-key\n    change: Opens the gate\n");
    edit(root, "continuity/state.md", (text) => text.replace("object-state: []", `object-state:
  - artifact: brass-key
    status: lost
    since: chapter-02
  - artifact: brass-key
    status: active
    since: chapter-01`));
    expect(errors(root)).toEqual([]);
    const result = mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
    expect(result.warnings.some((warning) => warning.code === "merge-conflicts" && warning.message.includes("object-state from chapter-01"))).toBe(true);
    expect(data(root, "continuity/state.md")["object-state"]).toEqual([{ artifact: "brass-key", status: "active", since: "chapter-01" }]);
    expect(errors(root)).toEqual([]);
  });

  test("an unreachable recovery follows an undated loss even when the path inherits a later date", () => {
    const root = threeChapters();
    writeChapter(root, 4, "Four", "The quay.\n");
    setFields(root, "chapters/chapter-01.md", "choices:\n  - text: Continue\n    to: chapter-04\n");
    setFields(root, "chapters/chapter-04.md", "date: 2030-01-01\nchoices:\n  - text: Return\n    to: chapter-02\n");
    setFields(root, "chapters/chapter-03.md", "date: 2020-01-01\n");
    expect(invoke(root, ["add", "artifact", "Brass Key", "--owner", "mara-quill"]).code).toBe(0);
    edit(root, "continuity/state.md", (text) => text.replace("object-state: []", `object-state:
  - artifact: brass-key
    status: lost
    since: chapter-02
  - artifact: brass-key
    status: active
    since: chapter-03`));
    expect(errors(root)).toEqual([]);
    const result = mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
    expect(data(root, "continuity/state.md")["object-state"]).toEqual([{ artifact: "brass-key", status: "active", since: "chapter-02" }]);
    expect(result.warnings.some((warning) => warning.code === "merge-conflicts" && warning.message.includes("object-state from chapter-03"))).toBe(true);
    expect(errors(root)).toEqual([]);
  });

  test("keeps recovery regardless of row order, preserves destruction and leaves other chapters alone", () => {
    const root = threeChapters();
    const row = (artifact, status, chapter) => `  - artifact: ${artifact}\n    status: ${status}\n    since: chapter-0${chapter}`;
    edit(root, "continuity/state.md", (text) => text.replace("object-state: []", [
      "object-state:", row("key", "active", 2), row("key", "lost", 1),
      row("map", "destroyed", 1), row("map", "active", 2), row("map", "lost", 2), row("key", "lost", 3)
    ].join("\n")));
    const result = mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
    expect(codes(result).filter((code) => code === "merge-conflicts")).toHaveLength(2);
    expect(data(root, "continuity/state.md")["object-state"]).toEqual([
      { artifact: "key", status: "active", since: "chapter-01" },
      { artifact: "map", status: "destroyed", since: "chapter-01" },
      { artifact: "key", status: "lost", since: "chapter-02" }
    ]);
  });

  test("refuses to collapse a death and revival before moving any scenes", () => {
    const root = book();
    setFields(root, "characters/mara-quill.md", "died-in: chapter-01\nrevived-in: chapter-02\n");
    const before = snapshot(root);
    expect(() => mergeChapters(root, { id: "chapter-01", next: "chapter-02" })).toThrow("died-in and revived-in");
    expect(snapshot(root)).toEqual(before);
  });

  test("keeps the later of two progressions that now start in the same chapter, and moves current-chapter off the merged one", () => {
    const root = threeChapters();
    edit(root, "characters/mara-quill.md", (text) => text.replace("\n---\n", "\nprogressions:\n  - from: chapter-01\n    field: occupation\n    value: clerk\n  - from: chapter-02\n    field: occupation\n    value: ferry hand\n  - from: chapter-03\n    field: occupation\n    value: pilot\n---\n"));
    const result = mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
    expect(codes(result)).toContain("merge-conflicts");
    expect(data(root, "characters", "mara-quill.md").progressions).toEqual([
      { from: "chapter-01", field: "occupation", value: "ferry hand" },
      { from: "chapter-02", field: "occupation", value: "pilot" }
    ]);
    expect(data(root, "continuity", "state.md")["current-chapter"]).toBe(1);
    expect(errors(root)).toEqual([]);
  });

  test("refuses chapters that are not neighbours in order, a scene file in the way, and text a comment would hide, and changes nothing", () => {
    const root = book();
    const before = snapshot(root);
    whileChanged(root, { "scenes/chapter-02-scene-03.md": () => read(root, "scenes", "chapter-03-scene-01.md").replace("scene: 1", "scene: 3").replace("chapter: chapter-03", "chapter: chapter-09") }, () => {
      expect(() => mergeChapters(root, { id: "chapter-02", next: "chapter-03" })).toThrow("scenes/chapter-02-scene-03.md already exists; nothing was changed");
    });
    expect(() => mergeChapters(root, { id: "chapter-03", next: "chapter-02" })).toThrow("chapter-02 comes before chapter-03: name the earlier chapter first (story merge chapter-02 chapter-03)");
    expect(() => mergeChapters(root, { id: "chapter-01", next: "chapter-03" })).toThrow("chapter-03 does not follow chapter-01: merge takes neighbouring chapters, and chapter-02 comes between them");
    expect(() => mergeChapters(root, { id: "chapter-02", next: "chapter-02" })).toThrow("merge needs two different chapters");
    expect(() => mergeChapters(root, { id: "chapter-02" })).toThrow("merge requires two chapter ids");
    expect(() => mergeChapters(root, { id: "chapter-02", next: "chapter-09" })).toThrow("chapter chapter-09 does not exist");
    // The unclosed comment, and the chapter to fix.
    const hidden = "Cannot merge: chapters/chapter-02.md opens an HTML comment (<!--) that never closes, and in the merged chapter it would run to the next --> and hide the text before it; nothing was changed. Close the comment, or delete its <!--, first\n";
    for (const [first, second, message] of [
      [proseOf("The bell rang twice. <!-- check the time\n\nNobody came to the door.\n"), proseOf("The ferry crossed.\n\n<!-- tone -->\n\nIt was late.\n"), hidden],
      // It counts the comments it joins.
      [proseOf("<!-- check\n\n* * *\n\nDusk.\n--> Mara woke. <!-- check\n"), proseOf("Dusk.\n--> The ferry crossed.\n"), hidden],
      // The second chapter's notes go above the first chapter's prose.
      [proseOf("Mara woke. <!-- tone -->\n"), (text) => text.replace("## Chapter Text", "## Notes\n\nAsk Edran. <!-- when\n\n## Chapter Text"), hidden.replace("chapter-02", "chapter-03")]
    ]) {
      whileChanged(root, { "chapters/chapter-02.md": first, "chapters/chapter-03.md": second }, () => {
        expect(invoke(root, ["merge", "chapter-02", "chapter-03"])).toEqual({ code: 4, out: "", err: message });
      });
    }
    expect(snapshot(root)).toEqual(before);
  });

  test("keeps one entry for a revision pass both chapters list, and never calls the merged text reviewed", () => {
    const root = threeChapters();
    const [line, other, proof] = ["a", "b", "c"].map((digit) => digit.repeat(12));
    const passes = (entries) => `revision-passes:\n${entries.map(([pass, status, hash]) => `  - pass: ${pass}\n    status: ${status}\n${hash ? `    reviewed-hash: ${hash}\n` : ""}`).join("")}`;
    setFields(root, "chapters/chapter-02.md", `numbered: true\n${passes([["line", "done", line], ["copyedit", "done", other], ["pacing", "in-progress"]])}`);
    setFields(root, "chapters/chapter-03.md", passes([["line", "done", other], ["copyedit", "in-progress"], ["theme", "in-progress"], ["proof", "done", proof]]));

    const result = mergeChapters(root, { id: "chapter-02", next: "chapter-03" });

    expect(data(root, "chapters", "chapter-02.md")["revision-passes"]).toEqual([
      { pass: "line", status: "done", "reviewed-hash": line },
      { pass: "copyedit", status: "in-progress" },
      { pass: "pacing", status: "in-progress" },
      { pass: "theme", status: "in-progress" },
      { pass: "proof", status: "done", "reviewed-hash": proof }
    ]);
    // A chapter with numbered: true and one with none do not differ (#578).
    expect(result.warnings.map((warning) => warning.message)).toEqual([
      "revision pass copyedit (now in-progress) is no longer done in the merged chapter-02, whose text is new. It was not done in both chapters, or had no reviewed-hash to show the change. Record a new review with story passes --chapter chapter-02 --done <pass>"
    ]);
    // A done pass is shown as stale, as after any other edit of the text.
    const shown = JSON.parse(invoke(root, ["passes", ".", "--chapter", "chapter-02", "--json"]).out).data.passes;
    expect(shown.map(({ pass, status }) => [pass, status])).toEqual([["line", "stale"], ["copyedit", "in-progress"], ["pacing", "in-progress"], ["theme", "in-progress"], ["proof", "stale"]]);
    expect(errors(root)).toEqual([]);
  });
  // Which fields a merged pass keeps is the same on every system.
  test.skipIf(REPEATS_LINUX_CI)("a merged revision pass keeps the writer's own fields, whatever they are called, and names the ones that differ", () => {
    const root = threeChapters();
    // A field left blank is not set, as in the chapter's own fields.
    setFields(root, "chapters/chapter-02.md", "numbered: false\nrevision-passes:\n  - pass: line\n    status: in-progress\n    editor: Ada\n  - pass: theme\n    status: pending\n    note:\n    editor: Ada\n  - pass: proof\n    status: in-progress\n");
    setFields(root, "chapters/chapter-03.md", "revision-passes:\n  - pass: line\n    status: pending\n    editor: Bo\n    note: Check final page\n  - pass: theme\n    status: pending\n    note: Check final page\n    editor:\n  - pass: proof\n    status: in-progress\n    toString: kept\n    __proto__: kept as well\n");
    const result = mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
    const merged = data(root, "chapters", "chapter-02.md");
    expect(merged.numbered).toBe(false);
    expect(merged["revision-passes"].map((entry) => Object.entries(entry))).toEqual([
      [["pass", "line"], ["status", "pending"], ["editor", "Ada"], ["note", "Check final page"]],
      [["pass", "theme"], ["status", "pending"], ["note", "Check final page"], ["editor", "Ada"]],
      [["pass", "proof"], ["status", "in-progress"], ["toString", "kept"], ["__proto__", "kept as well"]]
    ]);
    expect(result.warnings.map((warning) => warning.message)).toEqual([
      expect.stringContaining("chapter-03 set editor \"Bo\" of revision pass line, which the merged chapter-02 does not take"),
      "chapter-02 is unnumbered (numbered: false) but chapter-03 is not: the merged chapter-02 stays unnumbered. Remove numbered: false from it if it should be numbered"
    ]);
  });

  test("keeps the merged-away chapter when it is saved meanwhile, puts the merged one back, and a rerun merges the save (#547)", () => {
    const root = threeChapters();
    setProse(root, "chapter-02", "First words.\n");
    const [first, second] = ["chapter-02", "chapter-03"].map((id) => path.join(root, "chapters", `${id}.md`));
    const before = fs.readFileSync(first, "utf8");
    const saved = fs.readFileSync(second, "utf8").replace("The ferry crossed.", "The ferry crossed, saved.");
    const spy = whileWriting(first, () => fs.writeFileSync(second, saved));
    let result;
    try {
      result = invoke(root, ["merge", "chapter-02", "chapter-03"]);
    } finally {
      spy.mockRestore();
    }
    expect(result.code).toBe(4);
    expect(result.err).toBe("chapters/chapter-03.md changed on disk while story was merging it into chapter-02, so it was left as it is and chapters/chapter-02.md was put back. Run the same command again to merge it with the change\n");
    expect(fs.readFileSync(second, "utf8")).toBe(saved);
    expect(fs.readFileSync(first, "utf8")).toBe(before);
    expect(invoke(root, ["merge", "chapter-02", "chapter-03"]).code).toBe(0);
    expect(prose(root, "chapter-02")).toBe("First words.\n\n* * *\n\nThe ferry crossed, saved.");
    expect(fs.readdirSync(path.join(root, "chapters")).sort()).toEqual(["_index.md", "chapter-01.md", "chapter-02.md"]);
  });

  test("refuses hidden text in a chapter saved while its scenes move", () => {
    const root = threeChapters();
    setProse(root, "chapter-02", "First words.\n");
    setProse(root, "chapter-03", "Second words. <!-- done -->\n");
    writeScene(root, 3, 1, "Dock");
    const first = path.join(root, "chapters", "chapter-02.md");
    const saved = read(root, "chapters", "chapter-02.md").replace("First words.", "First words. <!-- check\n\nMore.");
    const second = read(root, "chapters", "chapter-03.md");
    const spy = whileWriting(path.join(root, "scenes", "chapter-02-scene-01.md"), () => fs.writeFileSync(first, saved));
    let result;
    try {
      result = invoke(root, ["merge", "chapter-02", "chapter-03"]);
    } finally {
      spy.mockRestore();
    }
    expect(result.code).toBe(4);
    expect(result.err).toContain("Cannot merge: chapters/chapter-02.md opens an HTML comment (<!--) that never closes");
    expect(result.err).not.toContain("nothing was changed");
    expect(result.err).toContain("run the same command again before you edit anything, which puts them back and names the comment to close");
    const rerun = invoke(root, ["merge", "chapter-02", "chapter-03"]);
    expect(rerun.code).toBe(4);
    expect(rerun.err).toContain("nothing was changed. Close the comment, or delete its <!--, first");
    expect(fs.readFileSync(first, "utf8")).toBe(saved);
    expect(read(root, "chapters", "chapter-03.md")).toBe(second);
    fs.writeFileSync(first, saved.replace("<!-- check", "<!-- check -->"));
    expect(invoke(root, ["merge", "chapter-02", "chapter-03"]).code).toBe(0);
  });
});

// Changes that give each chapter `choices`, as [text, to] pairs.
const choicesOf = (choices) => Object.fromEntries(Object.entries(choices).map(([id, entries]) => [`chapters/${id}.md`,
  withFields(`choices:\n${entries.map(([text, to]) => `  - text: ${text}\n    to: ${to}\n`).join("")}`)]));

function unreachable(root) {
  return validateLinks(root).warnings.filter((warning) => warning.code === "unreachable-chapter").map((warning) => warning.file);
}

function setSamples(root, ...entries) {
  writeMarkdown(path.join(root, "style-sheet.md"), `type: style-sheet\ndialect: unspecified\nsamples:\n${entries.map((entry) => `  - ${entry}\n`).join("")}`, "# Style Sheet\n");
}

// The three chapters with `entries` as the style sheet's samples.
function sampled(...entries) {
  const root = threeChapters();
  setSamples(root, ...entries);
  return root;
}
const samples = (root) => data(root, "style-sheet.md").samples;
const told = (result) => result.warnings.filter((warning) => warning.file === "style-sheet.md").map(({ code, message }) => [code, message]);
const oneSampled = (listed, other, merged) => `style-sheet.md samples listed ${listed} but not ${other}, and now lists the merged ${merged}, with the text of both: take it out if ${other}'s text should not be a sample`;

describe("style-sheet samples (split, merge, move, remove)", () => {
  test("split and move take a listed chapter's entry along with it, leave an absolute one, and drop one that is listed already", () => {
    const root = threeChapters();
    const absolute = path.join(root, "chapters", "chapter-03.md");
    setSamples(root, "../another-book", JSON.stringify(absolute), "./chapters//chapter-03.md", "chapters/chapter-01.md", "chapters/chapter-03.md", "research/approved.md");
    // --dry-run lists the style sheet and writes nothing.
    const before = snapshot(root);
    const preview = invoke(root, ["split", "chapter-02", "--at", "1", "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.out).toContain("style-sheet.md");
    expect(snapshot(root)).toEqual(before);

    const listed = (chapter) => ["../another-book", absolute, chapter, "chapters/chapter-01.md", "research/approved.md"];
    expect(told(splitChapter(root, { id: "chapter-02", at: "1" }))).toEqual([]);
    expect(samples(root)).toEqual(listed("chapters/chapter-04.md"));
    expect(prose(root, "chapter-04")).toBe("The ferry crossed.");
    expect(invoke(root, ["move", "chapter", "chapter-04", "--number", "9"]).code).toBe(0);
    expect(samples(root)).toEqual(listed("chapters/chapter-09.md"));
  });

  test("a merge lists the merged chapter once, and warns when only one of the two was listed", () => {
    // A read-only sample above covers a merge with only the first listed.
    const root = sampled("chapters/chapter-01.md", "chapters/chapter-02.md", "chapters/chapter-03.md");
    expect(told(mergeChapters(root, { id: "chapter-01", next: "chapter-02" }))).toEqual([]);
    expect(samples(root)).toEqual(["chapters/chapter-01.md", "chapters/chapter-02.md"]);
    setSamples(root, "chapters/chapter-02.md");
    expect(told(mergeChapters(root, { id: "chapter-01", next: "chapter-02" }))).toEqual([["merge-conflicts", oneSampled("chapter-02", "chapter-01", "chapter-01")]]);
    expect(samples(root)).toEqual(["chapters/chapter-01.md"]);
  });

  test("remove leaves a listed chapter's entry and says so, and a chapter that would take it over is refused by split and warned about by move", () => {
    const root = sampled("chapters/chapter-03.md");
    const removed = invoke(root, ["remove", "chapter", "chapter-03"]);
    expect(removed.code).toBe(0);
    expect(removed.err).toBe("warning: style-sheet.md samples still lists chapter-03, which remove does not change: delete the entry, or list another chapter [leftover-references]\n");
    expect(samples(root)).toEqual(["chapters/chapter-03.md"]);

    const refused = invoke(root, ["split", "chapter-02", "--at", "1"]);
    expect(refused.code).toBe(4);
    expect(refused.err).toContain("style-sheet.md names chapter-03, which has no file yet");
    const moved = invoke(root, ["move", "chapter", "chapter-02", "--number", "3"]);
    expect(moved.code).toBe(0);
    expect(moved.err).toContain("chapter-03 was already referenced before this move, and those references now point at the moved chapter: style-sheet.md. Check them");
  });
});

describe("split and merge in a branching book", () => {
  test("splits an ending, leading its first half on to the rest, then merges a chapter no choice leads to into it, pointing every choice at the renumbered chapters (#535)", () => {
    // Chapter 1 leads to chapter 2 or chapter 3, and chapter 3 on to
    // chapter 4, so chapters 2 and 4 are endings. An empty choices list is
    // no choices, and the split fills it.
    const root = book();
    for (const [file, change] of Object.entries(choicesOf({
      "chapter-01": [["Take the ferry", "chapter-02"], ["Walk the coast", "chapter-03"]],
      "chapter-03": [["Go ashore", "chapter-04"]]
    }))) {
      edit(root, file, change);
    }
    setFields(root, "chapters/chapter-02.md", "choices: []\n");

    // the-gull-rock-light below checks the text of a split and its preview.
    const split = invoke(root, ["split", "chapter-02", "--at", "1", "--json"]);
    expect(split.code).toBe(0);
    const { data: result, diagnostics } = JSON.parse(split.out);
    expect(result.choiceAdded).toEqual({ file: "chapters/chapter-02.md", index: 0, text: "Continue", to: "chapter-03" });
    expect(result.choicesRetargeted).toEqual([
      { file: "chapters/chapter-01.md", index: 1, text: "Walk the coast", from: "chapter-03", to: "chapter-04" },
      { file: "chapters/chapter-04.md", index: 0, text: "Go ashore", from: "chapter-04", to: "chapter-05" }
    ]);
    expect(data(root, "chapters", "chapter-01.md").choices).toEqual([{ text: "Take the ferry", to: "chapter-02" }, { text: "Walk the coast", to: "chapter-04" }]);
    expect(data(root, "chapters", "chapter-02.md").choices).toEqual([{ text: "Continue", to: "chapter-03" }]);
    expect(data(root, "chapters", "chapter-03.md").choices).toBeUndefined();
    expect(data(root, "chapters", "chapter-04.md").choices).toEqual([{ text: "Go ashore", to: "chapter-05" }]);
    expect(data(root, "chapters", "chapter-05.md").choices).toBeUndefined();
    expect(read(root, "chapters", "chapter-02.md").match(/^choices:/gm)).toHaveLength(1);
    // The choice into chapter 2 still leads to its start, so the split does
    // not list it as a reference to check.
    const references = diagnostics.find((warning) => warning.code === "split-references");
    expect(references.message).toStartWith("continuity/clues/the-ticket.md still names chapter-02");
    expect(errors(root)).toEqual([]);
    expect(unreachable(root)).toEqual([]);

    // The first half's new choice is all that keeps the merge back.
    edit(root, "chapters/chapter-02.md", (text) => text.replace(/choices:\n  - text: Continue\n    to: chapter-03\n/, ""));
    expect(unreachable(root)).toEqual(["chapters/chapter-03.md"]);
    const preview = invoke(root, ["merge", "chapter-02", "chapter-03", "--dry-run"]);
    expect(preview.out).toStartWith("Would point chapters/chapter-01.md choices[1] at chapter-03, not chapter-04\nWould point chapters/chapter-03.md choices[0] at chapter-04, not chapter-05\nupdate  ");
    const merge = invoke(root, ["merge", "chapter-02", "chapter-03"]);
    expect(merge.code).toBe(0);
    expect(merge.out).toEndWith(" (moved 1 scene, renumbered 2 chapters)\nPointed chapters/chapter-01.md choices[1] at chapter-03, not chapter-04\nPointed chapters/chapter-03.md choices[0] at chapter-04, not chapter-05\n");
    expect(["chapter-01", "chapter-02", "chapter-03", "chapter-04"].map((id) => data(root, "chapters", `${id}.md`).choices)).toEqual([
      [{ text: "Take the ferry", to: "chapter-02" }, { text: "Walk the coast", to: "chapter-03" }],
      undefined,
      [{ text: "Go ashore", to: "chapter-04" }],
      undefined
    ]);
    expect(prose(root, "chapter-03")).toBe("The ferry crossed.");
    expect(errors(root)).toEqual([]);
    expect(unreachable(root)).toEqual([]);
  });

  test("lists a draft choice the renumbering rewrites, and adds no choice to a book whose only choices are drafts (#535)", () => {
    const root = threeChapters();
    setFields(root, "chapters/chapter-01.md", "choices:\n  - to: chapter-03\n");
    // The renumbering needs no style sheet, and moves a death with its chapter.
    fs.rmSync(path.join(root, "style-sheet.md"));
    edit(root, "characters/mara-quill.md", (text) => text.replace("status: alive", "status: deceased\ndied-in: chapter-03"));
    const result = splitChapter(root, { id: "chapter-02", at: "1" });
    expect(data(root, "characters", "mara-quill.md")["died-in"]).toBe("chapter-04");
    expect(result.choiceAdded).toBeNull();
    expect(result.choicesRetargeted).toEqual([{ file: "chapters/chapter-01.md", index: 0, text: null, from: "chapter-03", to: "chapter-04" }]);
    expect(data(root, "chapters", "chapter-01.md").choices).toEqual([{ to: "chapter-04" }]);
    expect(data(root, "chapters", "chapter-02.md").choices).toBeUndefined();
  });

  test("refuses to split or merge a chapter with choices, malformed ones too, naming them, and changes nothing (#535)", () => {
    const root = book();
    const before = snapshot(root);
    const third = choicesOf({ "chapter-03": [["Go ashore", "chapter-04"]] });
    whileChanged(root, { ...third, ...choicesOf({ "chapter-01": [["Take the ferry", "chapter-02"], ["Walk the coast", "chapter-03"]] }) }, () => {
      expect(() => splitChapter(root, { id: "chapter-01", at: "Mara" })).toThrow("story split works on a branching book only when the chapter it splits has no choices, since a chapter's choices end it and a split would change the passage they end: chapters/chapter-01.md choices[0] (to chapter-02), chapters/chapter-01.md choices[1] (to chapter-03). Restructure the book by hand with story add chapter, story move, and story remove");
      expect(() => mergeChapters(root, { id: "chapter-02", next: "chapter-03" })).toThrow("story merge works on a branching book only when the chapters it merges have no choices, since a chapter's choices end it and a merge would change the passage they end: chapters/chapter-03.md choices[0] (to chapter-04). Restructure");
    });
    for (const field of ["choices:\n", "choices: \"\"\n", "choices: Go home\n", "choices: null\n"]) {
      whileChanged(root, { "chapters/chapter-04.md": withFields(field) }, () => {
        expect(() => splitChapter(root, { id: "chapter-04", at: "They" })).toThrow("would change the passage they end: chapters/chapter-04.md choices[0]. Restructure");
      });
    }
    // A control character in a choice is not printed.
    whileChanged(root, { ...third, "chapters/chapter-04.md": withFields("choices:\n  - to: \"chapter-01\\u001b[2J\"\n") }, () => {
      const failed = invoke(root, ["merge", "chapter-03", "chapter-04"]);
      expect(failed.code).toBe(4);
      expect(failed.out).toBe("");
      expect(failed.err).toContain("chapters/chapter-03.md choices[0] (to chapter-04), chapters/chapter-04.md choices[0] (to chapter-01\ufffd[2J). Restructure");
    });
    // At most ten are listed.
    whileChanged(root, choicesOf({ "chapter-02": Array.from({ length: 12 }, () => ["Go on", "chapter-03"]) }), () => {
      expect(() => splitChapter(root, { id: "chapter-02", at: "1" })).toThrow("chapters/chapter-02.md choices[9] (to chapter-03), and 2 more. Restructure");
    });
    expect(snapshot(root)).toEqual(before);
  });

  test("refuses to fold away a chapter a choice leads to, or to give a chapter the id one is scheduled for, naming the choices (#535)", () => {
    const root = book();
    const before = snapshot(root);
    const folds = (leading) => `story merge works on a branching book only when no choice leads to the chapter it folds into the one before, since a reader who took it would land at the start of chapter-02 instead: ${leading} first, or restructure the book by hand with story add chapter, story move, and story remove`;
    // A draft choice with no text counts.
    whileChanged(root, { ...choicesOf({ "chapter-01": [["Take the ferry", "chapter-02"], ["Walk the coast", "chapter-04"]] }), "chapters/chapter-04.md": withFields("choices:\n  - to: chapter-03\n") }, () => {
      expect(() => mergeChapters(root, { id: "chapter-02", next: "chapter-03" })).toThrow(folds("chapters/chapter-04.md choices[0] leads to chapter-03. Point it at another chapter"));
    });
    const coast = ["Walk the coast", "chapter-03"];
    whileChanged(root, choicesOf({ "chapter-01": [["Take the ferry", "chapter-02"], coast], "chapter-04": [["Go back", "chapter-03"]] }), () => {
      expect(() => mergeChapters(root, { id: "chapter-02", next: "chapter-03" })).toThrow(folds("chapters/chapter-01.md choices[1], chapters/chapter-04.md choices[0] lead to chapter-03. Point them at another chapter"));
    });
    whileChanged(root, {
      ...choicesOf({ "chapter-01": [["Take the ferry", "chapter-02"], coast], "chapter-03": [["Go ashore", "chapter-04"], ["Swim out", "chapter-05"]] }),
      "chapters/chapter-04.md": proseOf("They landed.\n\nThe gulls rose.\n")
    }, () => {
      expect(errors(root)).toEqual([]);
      expect(() => splitChapter(root, { id: "chapter-02", at: "1" })).toThrow("chapters/chapter-03.md choices[1] names chapter-05, which has no file yet, and this split would renumber chapter-04 to chapter-05, so it would point at that chapter. Point it at the chapter it means first: chapter-04 if it belongs there (the split then carries it to chapter-05), or chapter-06 for the chapter after it; nothing was changed");
      expect(() => splitChapter(root, { id: "chapter-04", at: "The gulls" })).toThrow("chapters/chapter-03.md choices[1] names chapter-05, which has no file yet, and this split would give that id to its new chapter, the rest of chapter-04");
      // A link in the same chapter's text names it too, and the message says
      // so, so pointing the choice elsewhere is not the whole fix.
      whileChanged(root, { "chapters/chapter-03.md": proseOf("The ferry crossed. [Later](chapter-05.md)\n") }, () => {
        expect(() => splitChapter(root, { id: "chapter-04", at: "The gulls" })).toThrow("chapters/chapter-03.md choices[1], other references in chapters/chapter-03.md name chapter-05, which has no file yet");
      });
    });
    expect(snapshot(root)).toEqual(before);
  });

  // How work grows with the book is the same on every system.
  test.skipIf(REPEATS_LINUX_CI)("names the choices that block a split in time linear in the size of the book (#535)", () => {
    // Chapters 1 to 6 each have 30 choices scheduled for chapter-08, the id
    // a split of chapter 7 would give its new chapter.
    const root = path.join(makeTempDir(), "wide-book");
    writeMarkdown(path.join(root, "story.md"), "title: Wide Book\nschema-version: 2");
    const choices = `choices:\n${Array.from({ length: 30 }, () => "  - text: Go on\n    to: chapter-08").join("\n")}`;
    for (let number = 1; number <= 7; number += 1) {
      writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: Part ${number}\nnumber: ${number}\nstatus: draft${number < 7 ? `\n${choices}` : ""}`, `\n# Chapter ${number}: Part ${number}\n\n## Chapter Text\n\nFirst.\n\nSecond.\n`);
    }
    // The refusal finds each choice's file by its path from the project. Once
    // for each choice is linear; again for each chapter is not.
    const relative = spyOn(path, "relative");
    let paths;
    try {
      const listed = Array.from({ length: 10 }, (_, index) => `chapters/chapter-01.md choices[${index}]`).join(", ");
      expect(() => splitChapter(root, { id: "chapter-07", at: "Second." })).toThrow(`${listed}, and 170 more name chapter-08`);
      paths = relative.mock.calls.filter(([from, to]) => from === root && path.dirname(to) === path.join(root, "chapters")).length;
    } finally {
      relative.mockRestore();
    }
    expect(paths).toBeGreaterThanOrEqual(180);
    expect(paths).toBeLessThan(3 * 180);
  });
});

describe("split and merge on the examples", () => {
  test("the-gull-rock-light: splitting an ending prints what docs/cli-reference.md shows and leaves no errors (#535)", () => {
    const root = path.join(makeTempDir(), "the-gull-rock-light");
    fs.cpSync(path.join(examplesRoot, "the-gull-rock-light"), root, { recursive: true });
    const argv = ["split", "chapter-05", "--at", "At dawn", "--title", "Dawn"];
    const reference = fs.readFileSync(path.resolve(import.meta.dir, "..", "docs", "cli-reference.md"), "utf8");
    const shown = reference.slice(reference.indexOf(`$ story ${argv.slice(0, 3).join(" ")} "At dawn" --title "Dawn" --dry-run\n`)).split("\n```")[0].split("\n").slice(1);
    const preview = invoke(root, [...argv, "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(`${preview.out}${preview.err}`.trimEnd().split("\n")).toEqual(shown);

    const split = invoke(root, argv);
    expect(split.code).toBe(0);
    expect(split.out).toEndWith("(renumbered 1 chapter)\nGave chapters/chapter-05.md a choice to chapter-06, the rest of chapter-05: Continue\nPointed chapters/chapter-04.md choices[1] at chapter-07, not chapter-06\n");
    expect(data(root, "chapters", "chapter-04.md").choices.map((choice) => choice.to)).toEqual(["chapter-05", "chapter-07"]);
    expect(data(root, "chapters", "chapter-05.md").choices).toEqual([{ text: "Continue", to: "chapter-06" }]);
    expect(errors(root)).toEqual([]);
    expect(unreachable(root)).toEqual([]);
  });

  test("salt-and-lantern: merging chapters 1 and 2, each with a scene break, and splitting them again keeps the prose and leaves no errors", () => {
    const root = path.join(makeTempDir(), "salt-and-lantern");
    fs.cpSync(path.join(examplesRoot, "salt-and-lantern"), root, { recursive: true });
    // Text as the examples in other languages hold it is kept to the letter:
    // full-width marks, a script with no Latin letters, and in both
    // chapters a no-break space and a narrow one.
    for (const [id, text] of [["chapter-01", "「忘れ物ですか？」　駅員は言った！\n\n« Encore\u00a0? Dix\u202fh. »"], ["chapter-02", "* * *\n\nوصلت الحافلة.\n\n« Encore\u00a0? Dix\u202fh. »  \nイ短調"]]) {
      edit(root, `chapters/${id}.md`, (chapter) => `${chapter.trimEnd()}\n\n${text}\n`);
    }
    // A field only the second chapter sets is kept.
    setFields(root, "chapters/chapter-02.md", "target-words: 900\n");
    // A second scene, so the merge moves two.
    fs.writeFileSync(path.join(root, "scenes", "chapter-02-scene-02.md"), read(root, "scenes", "chapter-02-scene-01.md").replace(/^scene: 1$/m, "scene: 2"));
    const firstProse = prose(root, "chapter-01");
    const secondProse = prose(root, "chapter-02");
    const chapters = fs.readdirSync(path.join(root, "chapters")).length;

    mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
    expect(errors(root)).toEqual([]);
    expect(data(root, "chapters", "chapter-01.md")["target-words"]).toBe(900);
    expect(fs.readdirSync(path.join(root, "chapters")).length).toBe(chapters - 1);

    // Chapter 1 has one scene break, so the second is the merge's own.
    splitChapter(root, { id: "chapter-01", at: "2" });
    expect(errors(root)).toEqual([]);
    expect(fs.readdirSync(path.join(root, "chapters")).length).toBe(chapters);
    expect(prose(root, "chapter-01")).toBe(firstProse);
    expect(prose(root, "chapter-02")).toBe(secondProse);
  });
});

describe("chapter edit safeguards", () => {
  test.each([
    ["move", "chapter", "chapter-03", "--number", "7"],
    ["split", "chapter-02", "--at", "1"],
    ["merge", "chapter-01", "chapter-02"]
  ].map((args) => [args]))("%j refuses copied scenes before writing", (args) => {
    const root = book();
    const stem = "scenes/chapter-03-scene-01";
    fs.copyFileSync(path.join(root, stem + ".md"), path.join(root, stem + " copy.md"));
    const before = snapshot(root);
    const result = invoke(root, args);
    expect(result.code).toBe(4);
    expect(result.err).toContain("share scene number 1");
    expect(result.err).toContain(stem + ".md");
    expect(result.err).toContain(stem + " copy.md");
    expect(snapshot(root)).toEqual(before);
  });

  test("merge refuses a copy of its second chapter before writing", () => {
    const root = threeChapters();
    const copy = "chapters/chapter-02.sync-conflict.md";
    fs.copyFileSync(path.join(root, "chapters/chapter-02.md"), path.join(root, copy));
    const before = snapshot(root);
    const result = invoke(root, ["merge", "chapter-01", "chapter-02"]);
    expect(result.code).toBe(4);
    expect(result.err).toContain("share chapter number 2");
    expect(result.err).toContain(copy);
    expect(snapshot(root)).toEqual(before);
  });

  test("split reports references at the new chapter and scene paths", () => {
    const root = threeChapters();
    writeScene(root, 3, 1, "Crossing");
    for (const file of ["chapters/chapter-03.md", "scenes/chapter-03-scene-01.md"]) {
      edit(root, file, (text) => text + "\nSee [two](../chapters/chapter-02.md).\n");
    }
    const result = splitChapter(root, { id: "chapter-02", at: "1" });
    expect(result.warnings.find(({ code }) => code === "split-references")?.message)
      .toContain("chapters/chapter-04.md, scenes/chapter-04-scene-01.md still name");
  });

  test.each([
    ["story.md", "queries:\n  - name: middle\n    kind: scenes\n    where: [chapter=chapter-02]"],
    ["story.md", "checks:\n  - id: middle\n    kind: scenes\n    where: [chapter=chapter-02]\n    level: error\n    message: check this"],
    ["continuity/exemptions.md", "exemptions:\n  - file: chapters/chapter-02.md"],
    ["continuity/exemptions.md", "exemptions:\n  - pattern: chapter-02"]
  ])("split reports %s containing %s", (file, fields) => {
    const root = threeChapters();
    if (file === "story.md") {
      edit(root, file, (text) => text.replace("\n---\n", "\n" + fields + "\n---\n"));
    } else {
      writeMarkdown(path.join(root, file), fields, "");
    }
    const result = splitChapter(root, { id: "chapter-02", at: "1" });
    expect(result.warnings.find(({ code }) => code === "split-references")?.file).toBe(file);
  });

  test("scene-only exemptions follow their scenes without a chapter warning", () => {
    const root = threeChapters();
    writeScene(root, 2, 1, "First");
    writeScene(root, 2, 2, "Second");
    const file = "continuity/exemptions.md";
    writeMarkdown(path.join(root, file), "exemptions:\n  - file: scenes/chapter-02-scene-02.md\n    pattern: chapter-02-scene-02\n    reason: Intentional", "");
    const result = splitChapter(root, { id: "chapter-02", at: "1" });
    expect(codes(result)).not.toContain("split-references");
    expect(data(root, file).exemptions[0]).toMatchObject({ file: "scenes/chapter-03-scene-01.md", pattern: "chapter-03-scene-01" });
  });

  test("merge keeps the first occurrence of a shared research reference", () => {
    const root = threeChapters();
    expect(invoke(root, ["add", "research", "Oil", "--used-in", "chapter-02", "--used-in", "chapter-03", "--used-in", "chapter-01"]).code).toBe(0);
    expect(invoke(root, ["merge", "chapter-01", "chapter-02"]).code).toBe(0);
    expect(data(root, "research/oil.md")["used-in"]).toEqual(["chapter-01", "chapter-02"]);
    expect(read(root, "research/_index.md")).toContain("| chapter-01, chapter-02 |");
  });

  test("reindex resolves generated conflicts across the total but preserves notes", () => {
    const root = threeChapters();
    const file = "chapters/_index.md";
    const clean = read(root, file);
    const conflict = "<<<<<<< HEAD\n| 4 | Old |  | draft | 9 | [chapter-04](chapter-04.md) |\n\n## Total Word Count: 12\n=======\n| 5 | Other |  | draft | 1 | [chapter-05](chapter-05.md) |\n\n## Total Word Count: 4\n>>>>>>> edits";
    for (const note of ["Keep me", "<!-- Keep me too -->", ""]) {
      edit(root, file, () => clean.replace(/## Total Word Count: .*/, conflict.replace("=======", note + "\n=======") + "\nKeep below total."));
      expect(invoke(root, ["reindex"]).code).toBe(0);
      if (note) {
        for (const text of [note, "<<<<<<< HEAD", "=======", ">>>>>>> edits"]) expect(read(root, file)).toContain(text);
      } else {
        expect(read(root, file)).toBe(clean + "\nKeep below total.\n");
      }
    }
  });
});

test("reindex preserves conflicts outside generated chapter tables", () => {
  const root = threeChapters();
  const file = "chapters/_index.md";
  const clean = read(root, file);
  const custom = "| Item | Note | Team | State | Size | Link |\n| --- | --- | --- | --- | --- | --- |\n";
  for (const [prefix, id] of [["## Editorial notes\n\n", "chapter-99"], ["", "memo"], [custom, "chapter-99"]]) {
    const note = `| 99 | Private note | Editorial | note | 7 | [${id}](${id}.md) |`;
    const conflict = `<<<<<<< HEAD\n${note}\n=======\n## Total Word Count: 12\n>>>>>>> edits`;
    edit(root, file, () => clean.replace(/## Total Word Count: .*/, prefix + conflict));
    expect(invoke(root, ["reindex"]).code).toBe(0);
    for (const line of [note, "<<<<<<< HEAD", "=======", ">>>>>>> edits"]) {
      expect(read(root, file)).toContain(line);
    }
  }
});

test("reindex resolves a conflict that starts before both generated headers in one pass", () => {
  const root = threeChapters();
  const file = "chapters/_index.md";
  const clean = read(root, file);
  const table = clean.slice(clean.indexOf("| # |")).trimEnd();
  const other = table.replaceAll("Word Count", "Character Count");
  edit(root, file, () => clean.replace(table, `<<<<<<< HEAD\n${table}\n=======\n${other}\n>>>>>>> edits`));
  for (let pass = 0; pass < 2; pass++) {
    expect(invoke(root, ["reindex"]).code).toBe(0);
    expect(read(root, file)).toBe(clean);
  }
});

describe("renumbering a run (#1213)", () => {
  for (const action of ["split", "merge"]) {
    test.each([false, true])(`${action} reads the project a bounded number of times (dry run: %j)`, (dryRun) => {
      function opens(count) {
        const root = threeChapters();
        for (let number = 4; number <= count; number++) {
          writeMarkdown(path.join(root, "chapters", `chapter-${String(number).padStart(2, "0")}.md`),
            `title: Day ${number}\nnumber: ${number}\nstatus: draft`, `\n# Day ${number}\n\n## Chapter Text\n\nRain.\n`);
        }
        const spy = spyOn(fs, "openSync");
        try {
          const args = action === "split" ? ["split", "chapter-02", "--at", "1"] : ["merge", "chapter-02", "chapter-03"];
          if (dryRun) args.push("--dry-run");
          const { code, out } = invoke(root, [...args, "--json"]);
          expect(code).toBe(0);
          const { data: result } = JSON.parse(out);
          expect(Boolean(result.dryRun)).toBe(dryRun);
          expect(result.renumbered).toBe(count - (action === "split" ? 2 : 3));
          return spy.mock.calls.length;
        } finally {
          spy.mockRestore();
        }
      }
      const small = opens(12);
      expect(small).toBeGreaterThan(0);
      expect(opens(36)).toBeLessThan(3 * small);
    });
  }

  test("adjacent chapter and scene references follow their original text in both directions", () => {
    const root = threeChapters();
    writeChapter(root, 4, "Four", "They landed.\n");
    for (const n of [3, 4]) writeScene(root, n, 1, `Visit ${n}`);
    writeMarkdown(path.join(root, "continuity/exemptions.md"),
      "exemptions:\n  - chapter: chapter-03\n    file: chapters/chapter-03.md\n    pattern: chapter-03 and chapter-04\n    reason: Intentional", "");
    edit(root, "style-sheet.md", (text) => text.replace("type: style-sheet\n", "type: style-sheet\nsamples: [chapters/chapter-03.md, chapters/chapter-04.md]\n"));
    const links = (n) => `[chapter-0${n}](chapter-0${n}.md#start) [visit](../scenes/chapter-0${n}-scene-01.md)`;
    setProse(root, "chapter-03", `${links(3)} and ${links(4)}\n`);
    const timeline = path.join(root, "plot/timeline.md");
    fs.appendFileSync(timeline, "\nchapter-03 chapter-04-scene-01 chapter-03-scene-09\n");
    edit(root, "continuity/state.md", (text) => text.replace("current-chapter: 2", "current-chapter: 3"));
    splitChapter(root, { id: "chapter-02", at: "1" });
    expect(data(root, "continuity/exemptions.md").exemptions[0]).toMatchObject({
      chapter: "chapter-04", file: "chapters/chapter-04.md", pattern: "chapter-04 and chapter-05"
    });
    expect(data(root, "style-sheet.md").samples).toEqual(["chapters/chapter-04.md", "chapters/chapter-05.md"]);
    expect(prose(root, "chapter-04")).toBe(`${links(4)} and ${links(5)}`);
    expect(read(root, "plot/timeline.md")).toContain("chapter-04 chapter-05-scene-01 chapter-04-scene-09");
    expect(data(root, "continuity/state.md")["current-chapter"]).toBe(4);
    expect(data(root, "scenes/chapter-04-scene-01.md")).toMatchObject({ chapter: "chapter-04", title: "Visit 3" });
    mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
    expect(prose(root, "chapter-03")).toBe(`${links(3)} and ${links(4)}`);
    expect(read(root, "plot/timeline.md")).toContain("chapter-03 chapter-04-scene-01 chapter-03-scene-09");
    expect(data(root, "continuity/state.md")["current-chapter"]).toBe(3);
    expect(data(root, "scenes/chapter-04-scene-01.md")).toMatchObject({ chapter: "chapter-04", title: "Visit 4" });
  });

  test.each(["split", "merge"])("%s follows nonstandard scene filenames in registry labels", (action) => {
    const root = threeChapters();
    writeChapter(root, 4, "Four", "They landed.\n");
    const from = action === "split" ? 3 : 4;
    const to = action === "split" ? 4 : 3;
    for (const [i, id] of ["opening", "chapter-04"].entries()) {
      writeScene(root, from, i + 1, id);
      fs.renameSync(path.join(root, `scenes/chapter-0${from}-scene-0${i + 1}.md`), path.join(root, `scenes/${id}.md`));
    }
    const link = (id) => `[${id}](../scenes/${id}.md)`;
    fs.appendFileSync(path.join(root, "plot/timeline.md"), `\n${link("opening")} ${link("chapter-04")} chapter-04\n`);
    if (action === "split") splitChapter(root, { id: "chapter-02", at: "1" });
    else mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
    expect(read(root, "plot/timeline.md")).toContain(
      `${link(`chapter-0${to}-scene-01`)} ${link(`chapter-0${to}-scene-02`)} chapter-0${action === "split" ? 5 : 3}`);
  });

  test("timeline and arc link labels shift once with their destinations", () => {
    const root = threeChapters();
    writeChapter(root, 4, "Four", "They landed.\n");
    for (const n of [3, 4]) writeScene(root, n, 1, `Visit ${n}`);
    const arc = "plot/arcs/arrival.md";
    writeMarkdown(path.join(root, arc), "title: Arrival\nstatus: active");
    const links = (n, prefix) => {
      const id = `chapter-0${n}`;
      return `[${id}](${prefix}chapters/${id}.md) [${id}-scene-01](${prefix}scenes/${id}-scene-01.md)`;
    };
    const files = [["plot/timeline.md", "../"], [arc, "../../"]];
    for (const [file, prefix] of files) {
      fs.appendFileSync(path.join(root, file), `\n${links(3, prefix)} ${links(4, prefix)}\n`);
    }
    splitChapter(root, { id: "chapter-02", at: "1" });
    for (const [file, prefix] of files) expect(read(root, file)).toContain(`${links(4, prefix)} ${links(5, prefix)}`);
    mergeChapters(root, { id: "chapter-02", next: "chapter-03" });
    for (const [file, prefix] of files) expect(read(root, file)).toContain(`${links(3, prefix)} ${links(4, prefix)}`);
  });

  test.each(["split", "merge"])("%s refuses an occupied shift destination before changing references", (action) => {
    const root = threeChapters();
    writeChapter(root, 4, "Four", "They landed.\n");
    if (action === "split") {
      fs.renameSync(path.join(root, "chapters/chapter-03.md"), path.join(root, "chapters/chapter-05.md"));
    } else {
      writeChapter(root, 5, "Five", "They waited.\n");
      fs.renameSync(path.join(root, "chapters/chapter-03.md"), path.join(root, "chapters/third.md"));
      fs.renameSync(path.join(root, "chapters/chapter-05.md"), path.join(root, "chapters/chapter-03.md"));
    }
    writePromise(root, "clues", "the-ring", "status: planted\nplanted: chapter-04");
    const before = snapshot(root);
    const run = () => action === "split" ? splitChapter(root, { id: "chapter-02", at: "1" })
      : mergeChapters(root, { id: "chapter-02", next: "third" });
    expect(run).toThrow("already exists");
    expect(snapshot(root)).toEqual(before);
  });

  test("refuses a chapter already filed under its destination number", () => {
    const root = threeChapters();
    fs.renameSync(path.join(root, "chapters/chapter-03.md"), path.join(root, "chapters/chapter-04.md"));
    const before = snapshot(root);
    expect(() => splitChapter(root, { id: "chapter-02", at: "1" })).toThrow("chapter-04 is already chapter 4");
    expect(snapshot(root)).toEqual(before);
  });

  test("a save during a shift survives refusal and retry", () => {
    const root = threeChapters();
    writeChapter(root, 4, "Four", "They landed.\n");
    const third = path.join(root, "chapters/chapter-03.md");
    const saved = fs.readFileSync(third, "utf8").replace("The ferry crossed.", "Saved meanwhile.");
    const spy = whileWriting(path.join(root, "chapters/chapter-05.md"), () => fs.writeFileSync(third, saved));
    const args = ["split", "chapter-02", "--at", "1"];
    try {
      expect(invoke(root, args).code).toBe(4);
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(third, "utf8")).toBe(saved);
    expect(invoke(root, args).code).toBe(0);
    expect(prose(root, "chapter-04")).toBe("Saved meanwhile.");
    expect(prose(root, "chapter-05")).toBe("They landed.");
  });
});
