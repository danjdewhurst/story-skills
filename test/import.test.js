import { describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { importFootnotes } from "../src/footnotes.js";
import { runCli } from "../src/cli.js";
import { compareImportNames, extractNameCandidates, importManuscript } from "../src/import.js";
import { lstatIfExists } from "../src/files.js";
import { cleanHeadingText } from "../src/packaging.js";
import { languagePack } from "../src/languages/index.js";
import { withStyleLists } from "../src/languages/style.js";
import { LOCK_FILE } from "../src/lock.js";
import { exportManuscript, scanProject, validateProject } from "../src/story.js";
import { validateProjectOf } from "../src/validate.js";
import { CHMOD_IGNORED, otherLivePid, makeTempDir, memoryIo, messages, reusableFixture, SYMLINKS_SUPPORTED, treeDiff, treeSnapshot, whileWriting, writeMarkdown, expectLinearGrowth, expectLinearTime } from "./helpers.js";

const PROSE = [
  "Mara Quill walked The Long Pier at dawn. The gulls followed Mara Quill past the locked door,",
  "and Mara Quill did not look back along The Long Pier. She asked Harrow for the key, but he said, I think not.",
  "Old Harrow laughed on The Long Pier, so they paid Harrow in salt and told Harrow nothing more.",
  "It was over. And Then he ran."
].join(" ");

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// Import splits each file on its own, so tests that only read what one
// manuscript became share one folder import with the same options. Register a
// manuscript, with the number of chapters it holds, while the tests are
// defined: the function returned imports the folder on its first call and
// gives that file's chapters, import warnings, and validate warnings. A
// chapter with no title takes its number in the book, given here as its
// number in the manuscript.
function manuscripts(options = {}) {
  const sources = [];
  let imported;
  const importAll = () => {
    const cwd = makeTempDir();
    const folder = path.join(cwd, "stories");
    fs.mkdirSync(folder);
    for (const { name, text } of sources) {
      fs.writeFileSync(path.join(folder, name), text);
    }
    const result = importManuscript({ source: "stories", title: "Shared", cwd, dir: "shared", ...options });
    const project = scanProject(result.root);
    const { errors, warnings } = validateProjectOf(project);
    expect(messages(errors)).toEqual([]);
    const owners = sources.flatMap(({ name, chapters }) => Array(chapters).fill(name));
    expect(project.chapters.length, `chapters: ${titles(project).join(", ")}`).toBe(owners.length);
    return sources.map(({ name }) => {
      const own = project.chapters.filter((chapter, index) => owners[index] === name);
      return {
        name,
        warnings: result.warnings.filter((warning) => warning.source === path.join(folder, name)),
        findings: messages(warnings.filter((finding) => own.some((chapter) => path.basename(finding.file ?? "") === path.basename(chapter.file)))),
        chapters: own.map((chapter, index) => {
          const file = chapterFile(result.root, chapter.number);
          return {
            title: chapter.title === `Chapter ${chapter.number}` ? `Chapter ${index + 1}` : chapter.title,
            author: chapter.frontmatter.author, words: chapter.frontmatter["word-count"],
            number: chapter.number, file, text: file.split("## Chapter Text\n")[1]
          };
        })
      };
    });
  };
  return (text, { chapters = 1, extension = "md" } = {}) => {
    const index = sources.push({ name: `${sources.length + 101}.${extension}`, text, chapters }) - 1;
    return () => (imported ??= importAll())[index];
  };
}

// --fail-on-loss refuses only a document whose content is left out, so no
// markdown or text file here is refused.
const manuscript = manuscripts({ failOnLoss: true });
const bylined = manuscripts({ bylines: true });
const titles = ({ chapters }) => chapters.map((chapter) => chapter.title);
const authors = ({ chapters }) => chapters.map((chapter) => chapter.author);

function chapterFile(root, number) {
  return fs.readFileSync(path.join(root, "chapters", `chapter-${String(number).padStart(2, "0")}.md`), "utf8");
}

function chapterText(root, number) {
  return chapterFile(root, number).split("## Chapter Text\n")[1];
}

// A project with chapters One and Two, beside the manuscripts it came from
// and a shorter redraft.
const twice = reusableFixture("import-twice-", (cwd) => {
  fs.writeFileSync(path.join(cwd, "draft.md"), "# Chapter 1: One\n\nOne two three.\n\n# Chapter 2: Two\n\nFour five six.\n", "utf8");
  fs.writeFileSync(path.join(cwd, "redraft.md"), "# Chapter 1: Only\n\nOnly this.\n", "utf8");
  expect(invoke(cwd, ["import", "draft.md", "--title", "Twice", "--dir", "twice"]).code).toBe(0);
});

// The same, with only story.md and the chapters in the project, for runs that
// are refused: an import that writes would first add the missing files.
const bareTwice = reusableFixture("import-bare-", (cwd) => {
  const { copy } = twice();
  for (const name of ["draft.md", "redraft.md", path.join("twice", "story.md"), path.join("twice", "chapters")]) {
    fs.cpSync(path.join(copy, name), path.join(cwd, name), { recursive: true });
  }
});

function importedTwice(fixture = twice) {
  const { copy } = fixture();
  return { cwd: copy, root: path.join(copy, "twice") };
}

describe("manuscript footnotes (#1014)", () => {
  test("builds both chapters with the definitions at the end of the file", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "fn.md"), "# Tale\n\n## Chapter 1: A\n\nThe bell rang.[^1]\n\n## Chapter 2: B\n\nIt stopped.[^2]\n\n[^1]: Cast in 1702.\n[^2]: Local legend.\n");
    const result = importManuscript({ source: "fn.md", title: "Fn", cwd });
    expect(result.warnings).toEqual([]);
    expect(chapterText(result.root, 1).trim()).toBe("The bell rang.[^1]\n\n[^1]: Cast in 1702.");
    expect(chapterText(result.root, 2).trim()).toBe("It stopped.[^2]\n\n[^2]: Local legend.");
    expect(invoke(cwd, ["build", "fn", "--format", "html"]).code).toBe(0);
    const html = fs.readFileSync(path.join(result.root, "dist/fn.html"), "utf8");
    expect(html).not.toContain("[^");
    expect(html).toContain('href="#ch01-fn1"');
    expect(html).toContain('href="#ch02-fn1"');
    expect(html.match(/Cast in 1702\.|Local legend\./g)).toEqual(["Cast in 1702.", "Local legend."]);
  });

  const separated = manuscript("# Chapter 1\nFirst.\n[^n]: A note.\n---\nLast.\n\n# Chapter 2\nHere.[^n]", { chapters: 2 });
  const other = manuscript("# Chapter 1\nElsewhere.[^n]");
  test("leaves a paragraph break at the old site and never supplies a different file", () => {
    expect(separated().chapters.map(({ text }) => text.trim())).toEqual(["First.\n\n---\nLast.", "Here.[^n]\n\n[^n]: A note."]);
    expect(other().chapters[0].text.trim()).toBe("Elsewhere.[^n]");
  });

  const shared = manuscript([
    "# Chapter 1", "First.[^A] Again.[^a] <!-- [^unused] -->", "",
    "# Chapter 2", "Second.[^a]", "", "[^a]: A line", "continued.", "[^unused]: Keep.", "",
    "# Chapter 3", "Third.[^a]"
  ].join("\n"), { chapters: 3 });
  test("copies a shared note only once per chapter and leaves unused notes alone", () => {
    const { chapters, warnings } = shared();
    expect(warnings).toEqual([]);
    expect(chapters.map(({ text }) => text.trim())).toEqual([
      "First.[^A] Again.[^a] <!-- [^unused] -->\n\n[^a]: A line\ncontinued.",
      "Second.[^a]\n\n[^a]: A line\ncontinued.\n[^unused]: Keep.",
      "Third.[^a]\n\n[^a]: A line\ncontinued."
    ]);
  });

  const duplicate = "# Chapter 1\nOne.[^a]\n\n[^a]: First.\n\n# Chapter 2\nTwo.[^A]\n\n[^A]: Second.";
  const local = manuscript(duplicate, { chapters: 2 });
  const ambiguous = manuscript(duplicate + "\n\n# Chapter 3\nThree.[^a]", { chapters: 3 });
  test("keeps local numbering and warns only when another chapter needs an ambiguous note", () => {
    expect(local().warnings).toEqual([]);
    const { chapters, warnings } = ambiguous();
    expect(warnings.map(({ code }) => code)).toEqual(["unresolved-import-footnote"]);
    expect(chapters.map(({ text }) => text.trim())).toEqual(["One.[^a]\n\n[^a]: First.", "Two.[^A]\n\n[^A]: Second.", "Three.[^a]"]);
  });

  const several = manuscript([
    "# Chapter 1", "One.[^a][^b][^local]", "", "[^a]: First.", "[^b]: Second.", "[^local]: Here.", "",
    "# Chapter 2", "Two.[^A][^B][^local]", "", "[^A]: Third.", "[^B]: Fourth.", "[^local]: There.", "",
    "# Chapter 3", "Three.[^A][^b][^a]", "", "# Chapter 4", "Four.[^B]"
  ].join("\n"), { chapters: 4 });
  test("reports each ambiguous footnote once across chapters, ignoring local numbering", () => {
    const { warnings } = several();
    expect(warnings.map(({ code }) => code)).toEqual(["unresolved-import-footnote", "unresolved-import-footnote"]);
    expect(warnings[0].message).toContain("[^a]");
    expect(warnings[1].message).toContain("[^b]");
  });

  for (const [extension, note] of [
    ["md", "[^1]: First.\n\n    Second."],
    ["md", "[^1]: First.\n\n\tSecond."],
    ["txt", "[^1]: First.\n\n    Second."],
    ["txt", "[^1]: First.\n\n    ```\n    code\n    ```\n\nPlain text."],
    ["text", "[^1]: First.\n\n\tSecond."],
    ["md", "[^1]: First.\n<!-- c -->\n\n    Second."],
    ["md", "> [^1]: First.\n>\n>     Second."]
  ]) {
    test(`keeps a possible continuation in .${extension} beside ${JSON.stringify(note)}`, () => {
      const cwd = makeTempDir();
      const source = `draft.${extension}`;
      fs.writeFileSync(path.join(cwd, source), `# Chapter 1\nA.[^1]\n\n# Chapter 2\nB.\n\n${note}`);
      const { root, warnings } = importManuscript({ source, title: "Draft", cwd });
      expect(warnings.map(({ code }) => code)).toEqual(["unresolved-import-footnote"]);
      expect(warnings[0].message).toContain("indented paragraph");
      const expected = extension === "md" ? note : note.replace(/^[ \t]+/gm, "");
      expect(chapterText(root, 1).trim()).toBe("A.[^1]");
      expect(chapterText(root, 2).trim()).toBe(`B.\n\n${expected}`);
    });
  }

  const indentedNotes = manuscript("Chapter 1\n\n\tA.[^1]\n\nChapter 2\n\n\tB.[^2]\n\n\t[^1]: First.\n\n\t[^2]: Second.", { chapters: 2, extension: "txt" });
  test("a second indented plain-text definition starts a separate note", () => {
    const { chapters, warnings } = indentedNotes();
    expect(warnings).toEqual([]);
    expect(chapters.map(({ text }) => text.trim())).toEqual(["A.[^1]\n\n[^1]: First.", "B.[^2]\n\n[^2]: Second."]);
  });

  const fence = "```\ncode\n```\n\n    Plain text.";
  const fenced = manuscript(`# Chapter 1\nA.[^1]\n\n# Chapter 2\nB.\n\n[^1]: First.\n\n${fence}`, { chapters: 2 });
  test("an unindented fence separates a note from an indented paragraph", () => {
    const { chapters, warnings } = fenced();
    expect(warnings).toEqual([]);
    expect(chapters.map(({ text }) => text.trim())).toEqual(["A.[^1]\n\n[^1]: First.", `B.\n\n${fence}`]);
  });

  const indentedHeading = manuscript("# Chapter 1\nB.\n\n[^1]: First.\n\n    # Chapter 2\n    A.[^1]", { chapters: 2, extension: "txt" });
  test("an indented plain-text chapter heading does not continue a note", () => {
    const { chapters, warnings } = indentedHeading();
    expect(warnings).toEqual([]);
    expect(chapters.map(({ text }) => text.trim())).toEqual(["B.", "A.[^1]\n\n[^1]: First."]);
  });

  test("limits cumulative shared definition bytes before copying and does not charge moves", () => {
    const note = "[^1]: é";
    const second = "[^2]: 三";
    const original = ["A.[^1][^2]", "B.[^1][^2]", `C.[^2]\n\n${note}\n${second}`];
    const chapters = original.map((prose) => ({ prose }));
    const limit = Buffer.byteLength(note) + 2 * Buffer.byteLength(second);
    expect(importFootnotes(chapters, limit - 1)[0].reason).toContain("byte limit");
    expect(chapters.map(({ prose }) => prose)).toEqual(original);
    expect(importFootnotes(chapters, limit)).toEqual([]);
    expect(chapters[0].prose).toBe(`A.[^1][^2]\n\n${note}\n${second}`);
    expect(chapters[2].prose).toBe(`C.[^2]\n\n${second}`);
  });

  const unsafe = manuscript("# Chapter 1\nOne.[^a]\n\n# Chapter 2\nTwo.\n\n[^a]: Start <!--\n\nend -->\n\nStill here.", { chapters: 2 });
  test("leaves a note in place when moving it would split a comment", () => {
    const { chapters, warnings } = unsafe();
    expect(warnings.map(({ code }) => code)).toEqual(["unresolved-import-footnote"]);
    expect(chapters[0].text.trim()).toBe("One.[^a]");
    expect(chapters[1].text.trim()).toBe("Two.\n\n[^a]: Start <!--\n\nend -->\n\nStill here.");
  });
});

describe("manuscript import", () => {
  test("imports a manuscript file split on chapter headings", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "book.md"), [
      "---",
      "title: Old Export",
      "---",
      "# The Lost Coast",
      "",
      "A short preface paragraph.",
      "",
      "## Chapter 1: The Door",
      "",
      PROSE,
      "",
      "## Chapter 2 — Smoke",
      "",
      "Smoke rolled in over the harbor wall.",
      "",
      "### Chapter IV: Storm",
      "",
      "The storm arrived without a bell. <!-- fix this later please -->"
    ].join("\n"), "utf8");

    const result = importManuscript({ source: "book.md", title: "The Lost Coast", cwd });

    expect(result.storyId).toBe("the-lost-coast");
    expect(result.chapters).toBe(4);
    expect(result.words).toBeGreaterThan(60);

    const project = scanProject(result.root);
    expect(project.chapters.map((chapter) => chapter.title)).toEqual(["Opening", "The Door", "Smoke", "Storm"]);
    expect(project.chapters.map((chapter) => chapter.number)).toEqual([1, 2, 3, 4]);
    expect(project.chapters[1].declaredWordCount).toBe(project.chapters[1].wordCount);
    // The total leaves out the HTML comment, as each chapter count does (#124).
    expect(result.words).toBe(project.chapters.reduce((total, chapter) => total + chapter.declaredWordCount, 0));
    expect(fs.readFileSync(path.join(result.root, "chapters", "_index.md"), "utf8")).toContain("chapter-04");
    expect(validateProjectOf(project).ok).toBe(true);

    const names = result.candidates.map((candidate) => candidate.name);
    expect(result.candidates).toContainEqual({ name: "Mara Quill", count: 3 });
    expect(result.candidates).toContainEqual({ name: "Long Pier", count: 3 });
    expect(result.candidates).toContainEqual({ name: "Harrow", count: 3 });
    expect(names).not.toContain("I");
    expect(names).not.toContain("Old Harrow");
  });

  // One folder import for the tests of which files a folder gives, and in
  // which order.
  let imported;
  const importFiles = () => {
    const cwd = makeTempDir();
    const source = path.join(cwd, "drafts");
    fs.mkdirSync(source);
    const files = {
      "chapter-1.md": "# The Door\n\nThe door would not open.", "chapter-2.md": "# Two\n\nTwo.", "chapter-10.md": "Ten.",
      "11-smoke.txt": "Smoke rolled in without a heading.", "notes.json": "{}",
      "~$apter-1.md": "lock junk\n", ".chapter-1.md": "# Chapter 1\n\nOld hidden copy.\n", "._chapter-1.md": Buffer.from([0, 5, 22, 7, 0, 2])
    };
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(source, name), text);
    }
    if (SYMLINKS_SUPPORTED) {
      const linked = path.join(cwd, "real-sub");
      fs.mkdirSync(linked);
      fs.writeFileSync(path.join(linked, "z.md"), "Hidden body.\n");
      fs.symlinkSync(linked, path.join(source, "sub"));
      fs.symlinkSync(path.join(source, "missing.md"), path.join(source, "dead.md"));
    }
    const result = importManuscript({ source: "drafts", title: "Door And Smoke", cwd, dir: "imported" });
    const chapters = scanProject(result.root).chapters.map((chapter) => [chapter.title, chapterText(result.root, chapter.number).trim()]);
    return { folder: path.relative(cwd, result.root), count: result.chapters, chapters };
  };
  const FOLDER_CHAPTERS = [["The Door", "The door would not open."], ["Two", "Two."], ["Chapter 3", "Ten."], ["11 Smoke", "Smoke rolled in without a heading."]];
  test("imports a directory of chapter files in numeric order, without hidden, AppleDouble, and Word lock files (#177)", () => {
    imported ??= importFiles();
    expect(imported).toEqual({ folder: "imported", count: 4, chapters: FOLDER_CHAPTERS });
  });

  test.each([
    ["en", ["chapter-01.txt", "chapter-02.txt", "Chapter Three.txt", "chapter-04-smoke.txt"], ["# Chapter 1", "# Chapter 2", "# Chapter 3: Chapter 04 Smoke", "# Chapter 4"]],
    ["en", [`chapter-${"0".repeat(81)}1.txt`], ["# Chapter 1"]],
    ["de", ["kapitel-01.txt", "kapitel-02.txt"], ["# Kapitel 1", "# Kapitel 2"]]
  ])("a file named only by its chapter number has no title of its own, so builds print the number once (#1015, %s)", (language, names, headings) => {
    const cwd = makeTempDir();
    fs.mkdirSync(path.join(cwd, "pad"));
    for (const name of names) {
      fs.writeFileSync(path.join(cwd, "pad", name), "Text.\n");
    }
    const { root } = importManuscript({ source: "pad", title: "Padded", cwd, language });
    expect(invoke(cwd, ["build", root, "--format", "md"]).code).toBe(0);
    const [built] = fs.readdirSync(path.join(root, "dist"));
    const lines = fs.readFileSync(path.join(root, "dist", built), "utf8").split("\n");
    expect(lines.filter((line) => line.startsWith("# ")).slice(-names.length)).toEqual(headings);
  });

  test("headingless prologue and epilogue files take no chapter number", () => {
    const cwd = makeTempDir();
    fs.mkdirSync(path.join(cwd, "pages"));
    for (const name of ["prologue-the-fire", "chapter-01", "interlude-2", "epilogue"]) {
      fs.writeFileSync(path.join(cwd, "pages", `${name}.md`), "Text.\n");
    }
    const { root } = importManuscript({ source: "pages", title: "Door", cwd });
    expect(scanProject(root).chapters.map((chapter) => chapter.numbered)).toEqual([false, true, false, false]);
    const { outFile } = exportManuscript(root);
    expect(fs.readFileSync(outFile, "utf8").match(/^# .+$/gm)).toEqual(["# Door", "# Prologue The Fire", "# Chapter 1", "# Interlude 2", "# Epilogue"]);
  });

  test("a bare imported title follows a merge and a move without changing a distinct title", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "draft.md"), "# Chapitre 1\n\nUn.\n\n# Chapitre 2\n\nDeux.\n\n# Chapitre 3\n\nTrois.\n\n# Chapitre 4: Chapter 30\n\nFin.\n");
    const { root } = importManuscript({ source: "draft.md", title: "Livre", language: "fr", cwd });
    const headings = () => fs.readFileSync(exportManuscript(root).outFile, "utf8").match(/^# .+$/gm);
    expect(headings()).toEqual(["# Livre", "# Chapitre 1", "# Chapitre 2", "# Chapitre 3", "# Chapitre 4\u00a0: Chapter 30"]);
    expect(invoke(root, ["merge", "chapter-01", "chapter-02"]).code).toBe(0);
    expect(headings()).toEqual(["# Livre", "# Chapitre 1", "# Chapitre 2", "# Chapitre 3\u00a0: Chapter 30"]);
    expect(invoke(root, ["move", "chapter", "chapter-02", "--number", "5"]).code).toBe(0);
    expect(headings()).toEqual(["# Livre", "# Chapitre 1", "# Chapitre 3\u00a0: Chapter 30", "# Chapitre 5"]);
  });

  test("a chapter file with only a number after a prologue prints just its book number", () => {
    const cwd = makeTempDir();
    fs.mkdirSync(path.join(cwd, "book"));
    fs.writeFileSync(path.join(cwd, "book", "prologue.md"), "# Prologue\n\nBefore.\n");
    fs.writeFileSync(path.join(cwd, "book", "chapter-01.txt"), "Text.\n");
    const { root } = importManuscript({ source: "book", title: "Padded", cwd });
    const { outFile } = exportManuscript(root);
    expect(fs.readFileSync(outFile, "utf8").match(/^# .+$/gm)).toEqual(["# Padded", "# Prologue", "# Chapter 1"]);
  });

  test.skipIf(!SYMLINKS_SUPPORTED)("skips directory symlinks and dangling symlinks instead of aborting the import", () => {
    imported ??= importFiles();
    expect(imported.chapters).toEqual(FOLDER_CHAPTERS);
  });

  test("rejects missing sources and empty content", () => {
    const cwd = makeTempDir();
    expect(() => importManuscript({ cwd, title: "X" })).toThrow("An import source file or directory is required");
    expect(() => importManuscript({ cwd, source: "missing.md", title: "X" })).toThrow("Import source not found");

    const emptyDir = path.join(cwd, "empty");
    fs.mkdirSync(emptyDir);
    expect(() => importManuscript({ cwd, source: "empty", title: "X" })).toThrow("No markdown, text, Word, OpenDocument, or EPUB files found");

    fs.writeFileSync(path.join(cwd, "blank.md"), "---\ntitle: Blank\n---\n", "utf8");
    expect(() => importManuscript({ cwd, source: "blank.md", title: "X" })).toThrow("No chapter content found in import source");
  });

  test("extracts candidates deterministically", () => {
    expect(extractNameCandidates("plain prose with no names at all")).toEqual([]);
    const repeated = "He met Vex Marrow today. She trusted Vex Marrow once. They feared Vex Marrow forever.";
    expect(extractNameCandidates(repeated)).toEqual([{ name: "Vex Marrow", count: 3 }]);
  });

  test("offers the name next to a word that is never a name, but not the word (#586)", () => {
    const prose = [
      "Nobody saw Mara. Nobody heard Mara. Nobody told Mara.",
      "Everything changed. Everything broke. Everything burned.",
      "What Harrow wanted. What Harrow feared. What Harrow knew."
    ].join(" ");
    expect(extractNameCandidates(prose)).toEqual([{ name: "Harrow", count: 3 }, { name: "Mara", count: 3 }]);
  });

  test("breaks candidate count ties by name", () => {
    const tied = [
      "He saw Zephyr, then Anvil, then Marrow.",
      "She saw Zephyr, then Anvil, then Marrow.",
      "They saw Zephyr, then Anvil, then Marrow."
    ].join(" ");
    expect(extractNameCandidates(tied)).toEqual([
      { name: "Anvil", count: 3 },
      { name: "Marrow", count: 3 },
      { name: "Zephyr", count: 3 }
    ]);
  });

  const preamble = manuscript("A quiet preface paragraph.\n\n# The Real Title\n\nThe chapter body goes here.");
  test("preserves pre-H1 preamble in single-chapter imports", () => {
    expect(titles(preamble())).toEqual(["The Real Title"]);
    expect(preamble().chapters[0].file).toContain("A quiet preface paragraph.");
    expect(preamble().chapters[0].file).toContain("The chapter body goes here.");
  });

  const house = manuscript("# Chapterhouse\n\nBody about the house.");
  const overview = manuscript("# Chapters Overview\n\nOverview body.");
  test("does not treat Chapterhouse or Chapters headings as chapter splits", () => {
    expect(titles(house())).toEqual(["Chapterhouse"]);
    expect(titles(overview())).toEqual(["Chapters Overview"]);
  });

  const initials = manuscript("## Chapter Cover\n\nCover body.\n\n## Chapter Introduction\n\nIntro body.", { chapters: 2 });
  test("keeps title initials after Chapter instead of parsing them as numerals", () => {
    expect(titles(initials())).toEqual(["Cover", "Introduction"]);
  });

  const breaks = manuscript("---\nAlpha still stands.\n---\n\n## Chapter I Am Legend\n\nAlpha body.\n\n## Chapter II: The Door\n\nDoor body.", { chapters: 3 });
  test("keeps a leading scene break and roman-numeral title words", () => {
    expect(titles(breaks())).toEqual(["Opening", "I Am Legend", "The Door"]);
    expect(breaks().chapters[0].file).toContain("Alpha still stands.");
  });

  test.skipIf(!SYMLINKS_SUPPORTED)("force import refuses a symlinked destination instead of deleting its chapters", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "novel.md"), "# Chapter 1\n\nHello there.", "utf8");
    fs.mkdirSync(path.join(cwd, "real", "chapters"), { recursive: true });
    const kept = path.join(cwd, "real", "chapters", "chapter-09.md");
    fs.writeFileSync(kept, "keep", "utf8");
    fs.symlinkSync(path.join(cwd, "real"), path.join(cwd, "linked"), "dir");

    expect(() => importManuscript({ source: "novel.md", title: "Linked", cwd, dir: "linked", force: true })).toThrow("symlinked project directory");
    expect(fs.readFileSync(kept, "utf8")).toBe("keep");
  });

  test("sorts unnumbered front matter first and other unnumbered files last", () => {
    const names = ["epilogue.md", "chapter-2.md", "prologue.md", "chapter-1.md", "afterword.md"];
    expect(names.sort(compareImportNames)).toEqual(["prologue.md", "chapter-1.md", "chapter-2.md", "afterword.md", "epilogue.md"]);
  });

  const romans = manuscript("## Chapter IV\n\nThe first.\n\n## Chapter V The Storm\n\nThe second.\n\n## Chapter Civil War\n\nThe third.", { chapters: 3 });
  test("uses standalone roman numerals as chapter numbers, not titles", () => {
    expect(titles(romans())).toEqual(["Chapter 1", "The Storm", "Civil War"]);
  });

  const spacedNumerals = manuscript("# Chapter I — The Well\n\nA.\n\n# Chapter II — The Dunes\n\nB.\n\n# Chapter I  : The Wall\n\nC.\n", { chapters: 3 });
  const spacedLines = manuscript("The Salt Road\n\nCHAPTER I - THE WELL\n\nThe caravan left.\n\nCHAPTER II - THE DUNES\n\nThe dunes moved.\n", { chapters: 2, extension: "txt" });
  const frenchNumeral = manuscripts({ language: "fr" })("# Chapitre I : Le puits\n\nA.\n");
  test("reads I before a spaced separator as chapter one (#1012)", () => {
    expect(titles(spacedNumerals())).toEqual(["The Well", "The Dunes", "The Wall"]);
    expect(titles(spacedLines())).toEqual(["THE WELL", "THE DUNES"]);
    expect(titles(frenchNumeral())).toEqual(["Le puits"]);
  });

  const unsplitNumeral = manuscript("CHAPTER I - THE WELL\nThe caravan left.\n", { extension: "txt" });
  test("warns about a chapter I line that did not split (#1012)", () => {
    expect(messages(unsplitNumeral().warnings)[0]).toContain('(first "CHAPTER I - THE WELL" at line 1)');
  });

  const pandoc = manuscript("---\ntitle: Pandoc Export\nauthor:\n  name: Someone\n  - odd: shape\n---\n# Pandoc\n\nProse after metadata.");
  const sceneBreak = manuscript("---\nThe ship left at dawn.\n---\n\nNobody waved.");
  test("strips frontmatter the strict parser rejects but keeps a leading scene break", () => {
    expect(pandoc().chapters[0].file).not.toContain("Someone");
    expect(pandoc().chapters[0].file).toContain("Prose after metadata.");
    expect(sceneBreak().chapters[0].file).toContain("The ship left at dawn.");
  });

  test("sorts chapter filenames by each number group and then by name", () => {
    expect(compareImportNames("a-1.md", "a-1-2.md")).toBe(-1);
    expect(compareImportNames("a-1-2.md", "a-1.md")).toBe(1);
    expect(compareImportNames("a-1.md", "b-1.md")).toBe(-1);
    expect(compareImportNames("b-1.md", "a-1.md")).toBe(1);
    expect(compareImportNames("a-1.md", "a-1.md")).toBe(0);
    expect(compareImportNames("chapter-2.md", "chapter-10.md")).toBeLessThan(0);
  });

  const bare = manuscript("# Chapter 1\n\nOne.\n");
  const onward = manuscript("# Chapter Two: Onward\n\nTwo.\n");
  test("gives a bare numbered heading in a one-chapter file a plain Chapter N title", () => {
    const [first] = bare().chapters;
    expect(first.file).toContain(`title: Chapter ${first.number}\n`);
    expect(first.file).toContain(`\n# Chapter ${first.number}\n`);
    expect(titles(onward())).toEqual(["Onward"]);
    expect(onward().chapters[0].file).toContain(`\n# Chapter ${onward().chapters[0].number}: Onward\n`);
  });
});

describe("import source hardening", () => {
  test.skipIf(!SYMLINKS_SUPPORTED)("rejects symlinked import sources", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "real.md"), "## Chapter 1: Real\n\nReal body.\n", "utf8");
    fs.symlinkSync(path.join(cwd, "real.md"), path.join(cwd, "linked.md"));
    expect(() => importManuscript({ source: "linked.md", title: "Linked", cwd })).toThrow("symlinked source");

    const dir = path.join(cwd, "drafts");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "a.md"), "Body text here.\n", "utf8");
    fs.symlinkSync(path.join(dir, "a.md"), path.join(dir, "b.md"));
    expect(() => importManuscript({ source: "drafts", title: "Linked Dir", cwd })).toThrow("symlinked source");
  });

  test("rejects oversized import files", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "huge.md"), "");
    fs.truncateSync(path.join(cwd, "huge.md"), 5 * 1024 * 1024 + 1);
    expect(() => importManuscript({ source: "huge.md", title: "Huge", cwd })).toThrow("oversized");
  });

  test("caps the number of import files", () => {
    const cwd = makeTempDir();
    const dir = path.join(cwd, "many");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "file.md"), "Text.");
    // One file listed 501 times stands in for a folder of 501.
    const [entry] = fs.readdirSync(dir, { withFileTypes: true });
    const listing = spyOn(fs, "readdirSync").mockReturnValue(Array(501).fill(entry));
    try {
      expect(() => importManuscript({ source: "many", title: "Many", cwd })).toThrow("Too many import files");
    } finally {
      listing.mockRestore();
    }
  });
});
describe("import encoding and headings", () => {
  const bom = manuscript("\uFEFF---\nauthor: x\n---\n# Chapter 1: Dawn\n\nMorning came.\n");
  test("strips a UTF-8 BOM before removing source frontmatter", () => {
    expect(titles(bom())).toEqual(["Dawn"]);
    expect(bom().chapters[0].file).not.toContain("author: x");
  });

  const numerals = manuscript("## Chapter Civil War\n\nOne.\n\n## Chapter Ill Omens\n\nTwo.\n\n## Chapter Vivid Dreams\n\nThree.\n\n## Chapter IV: Dawn\n\nFour.", { chapters: 4 });
  test("keeps title words made of Roman-numeral letters", () => {
    expect(titles(numerals())).toEqual(["Civil War", "Ill Omens", "Vivid Dreams", "Dawn"]);
  });
});

// #541: import --force replaces chapters, so the refusal says so, and the
// whole import holds the project lock.
describe("import --force into an existing project", () => {
  const savedLockWait = process.env.STORY_LOCK_WAIT_MS;
  function withNoLockWait(run) {
    process.env.STORY_LOCK_WAIT_MS = "0";
    try {
      return run();
    } finally {
      if (savedLockWait === undefined) {
        delete process.env.STORY_LOCK_WAIT_MS;
      } else {
        process.env.STORY_LOCK_WAIT_MS = savedLockWait;
      }
    }
  }

  function holdLock(root) {
    // A live command holds the lock.
    const lock = `${otherLivePid()}\n${os.hostname()}\n${new Date().toISOString()}\n`;
    fs.writeFileSync(path.join(root, LOCK_FILE), lock);
    return lock;
  }

  test("the refusal says --force replaces the chapters, unlike init's", () => {
    const { cwd, root } = importedTwice(bareTwice);
    const refused = invoke(cwd, ["import", "redraft.md", "--title", "Twice", "--dir", "twice"]);
    expect(refused.code).toBe(4);
    expect(refused.err).toContain(`${root} already exists. Use --force to import into it: --force saves the project as snapshot before-import-<n>, then deletes every chapters/chapter-NN.md and writes the imported chapters in their place, adds missing starter files, keeps story.md and the other files, and reindexes. story snapshot --restore before-import-<n> puts the old chapters back.`);
    expect(refused.err).not.toContain("never overwritten");
    const init = invoke(cwd, ["init", "Twice", "--dir", "twice"]);
    expect(init.code).toBe(4);
    expect(init.err).toContain(`${root} already exists. Use --force to add missing starter files; existing files are never overwritten.`);
  });

  test("a held lock refuses it before it reads the project or changes anything", () => {
    const { cwd, root } = importedTwice(bareTwice);
    holdLock(root);
    const before = treeSnapshot(root);
    const result = withNoLockWait(() => invoke(cwd, ["import", "redraft.md", "--title", "Twice", "--dir", "twice", "--force"]));
    expect(result.code).toBe(4);
    expect(result.err).toContain("is modifying this project; nothing was changed");
    expect(treeSnapshot(root)).toEqual(before);
    // The lock comes before the manuscript is split with the project's
    // settings, so even a manuscript with no chapters waits for it.
    fs.writeFileSync(path.join(cwd, "empty.md"), "\n", "utf8");
    const early = withNoLockWait(() => invoke(cwd, ["import", "empty.md", "--title", "Twice", "--dir", "twice", "--force"]));
    expect(early.code).toBe(4);
    expect(early.err).toContain("is modifying this project; nothing was changed");
    expect(treeSnapshot(root)).toEqual(before);
  });

  test("a folder without story.md is locked too (#601), and saved once the starter files make it a project", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "redraft.md"), "# Chapter 1: Only\n\nOnly this.\n", "utf8");
    const old = "# Old\n\nOld words here.\n";
    const root = path.join(cwd, "loose");
    const chapter = path.join(root, "chapters", "chapter-01.md");
    fs.mkdirSync(path.join(root, "chapters"), { recursive: true });
    fs.writeFileSync(chapter, old, "utf8");
    holdLock(root);
    const before = treeSnapshot(root);
    const argv = ["import", "redraft.md", "--title", "Loose", "--dir", "loose", "--force"];
    const held = withNoLockWait(() => invoke(cwd, argv));
    expect(held.code).toBe(4);
    expect(held.err).toContain("is modifying this project; nothing was changed");
    expect(treeSnapshot(root)).toEqual(before);

    fs.rmSync(path.join(root, LOCK_FILE));
    const result = invoke(cwd, argv);
    expect(result.code).toBe(0);
    expect(result.out).toStartWith("Saved the project in snapshot before-import-1 (.snapshots/before-import-1/) before replacing its chapters\n");
    expect(fs.readFileSync(chapter, "utf8")).toContain("Only this.");
    expect(fs.existsSync(path.join(root, LOCK_FILE))).toBe(false);
    const saved = path.join(root, ".snapshots", "before-import-1");
    expect(fs.readFileSync(path.join(saved, "chapters", "chapter-01.md"), "utf8")).toBe(old);
    expect(fs.existsSync(path.join(saved, "story.md"))).toBe(true);
    expect(invoke(cwd, ["snapshot", "--restore", "before-import-1", "--path", "loose"]).code).toBe(0);
    expect(fs.readFileSync(chapter, "utf8")).toBe(old);
  });

  test.skipIf(process.platform === "win32")("a symlinked target is refused without taking the lock through the link", () => {
    const { cwd, root } = importedTwice(bareTwice);
    const lock = holdLock(root);
    fs.symlinkSync(root, path.join(cwd, "linked"), "dir");
    const before = treeSnapshot(root);
    const result = withNoLockWait(() => invoke(cwd, ["import", "redraft.md", "--title", "Twice", "--dir", "linked", "--force"]));
    expect(result.code).toBe(4);
    expect(result.err).toContain("Refusing to use symlinked project directory");
    expect(result.err).not.toContain("is modifying this project");
    expect(treeSnapshot(root)).toEqual(before);
    expect(fs.readFileSync(path.join(root, LOCK_FILE), "utf8")).toBe(lock);
  });

  test("a dry run lists exactly what the real run does, without waiting for the lock", () => {
    const { cwd, root } = importedTwice();
    holdLock(root);
    const locked = treeSnapshot(root);
    const argv = ["import", "redraft.md", "--title", "New Title", "--dir", "twice", "--force"];
    const preview = withNoLockWait(() => invoke(cwd, [...argv, "--dry-run"]));
    expect(preview.code).toBe(0);
    expect(treeSnapshot(root)).toEqual(locked);
    const lines = preview.out.trimEnd().split("\n");
    expect(lines[0]).toBe("Importing would first save the project in snapshot before-import-1 (.snapshots/before-import-1/); story snapshot --restore before-import-1 --path twice would undo it");
    expect(lines.at(-1)).toBe("Dry run: story import would make 32 changes; nothing was written");
    const listed = lines.slice(1, -1).map((line) => ({ action: line.slice(0, 7).trim(), path: line.slice(8) }));

    fs.rmSync(path.join(root, LOCK_FILE));
    const before = treeSnapshot(root);
    const real = invoke(cwd, argv);
    expect(real.code).toBe(0);
    expect(listed).toEqual(treeDiff(before, treeSnapshot(root)));
    expect(listed.filter((change) => !change.path.startsWith(".snapshots"))).toEqual([
      { action: "update", path: "chapters/_index.md" },
      { action: "update", path: "chapters/chapter-01.md" },
      { action: "delete", path: "chapters/chapter-02.md" }
    ]);
    expect(listed.slice(0, 3)).toEqual([
      { action: "mkdir", path: ".snapshots" },
      { action: "create", path: ".snapshots/.gitignore" },
      { action: "mkdir", path: ".snapshots/before-import-1" }
    ]);
    expect(listed).toContainEqual({ action: "create", path: ".snapshots/before-import-1/chapters/chapter-02.md" });
    expect(preview.err).toBe(real.err);
    // #153: the title was kept, and old references may dangle.
    expect(real.err).toContain("so --title was not applied");
    expect(real.err).toContain("Run story links");
    expect(real.err).not.toContain("--synopsis");
    expect(fs.readFileSync(path.join(root, "chapters", "chapter-01.md"), "utf8")).toContain("Only this.");
    expect(fs.existsSync(path.join(root, LOCK_FILE))).toBe(false);
  });

  // #600: the chapters --force deletes are kept in a snapshot first.
  const REDRAFT = ["import", "redraft.md", "--title", "Twice", "--dir", "twice", "--force"];

  // The changes a --dry-run lists, as treeDiff gives them.
  function listedChanges(out) {
    return out.split("\n").filter((line) => /^(create|update|delete|mkdir) /.test(line)).map((line) => ({ action: line.slice(0, 7).trim(), path: line.slice(8) }));
  }

  test("first saves the project as snapshot before-import-<n>, which puts the old chapters back by the command it prints", () => {
    const { cwd, root: made } = importedTwice();
    // A path the restore command must quote.
    const root = path.join(cwd, "my book", "b");
    fs.mkdirSync(path.dirname(root));
    fs.renameSync(made, root);
    const chapters = path.join(root, "chapters");
    const old = treeSnapshot(chapters);
    const result = invoke(cwd, ["import", "redraft.md", "--title", "Twice", "--dir", "my book/b", "--force"]);
    expect(result.code).toBe(0);
    expect(result.out).toStartWith(`Saved the project in snapshot before-import-1 (.snapshots/before-import-1/) before replacing its chapters\nImported 1 chapter (2 words) into ${root}\nUndo it: story snapshot --restore before-import-1 --path 'my book/b'\n`);
    const saved = path.join(root, ".snapshots", "before-import-1");
    expect(treeSnapshot(path.join(saved, "chapters"))).toEqual(old);
    expect(JSON.parse(fs.readFileSync(path.join(saved, "snapshot.json"), "utf8"))).toMatchObject({ name: "before-import-1", id: "before-import-1", chapters: 2, words: 6 });
    expect(fs.readFileSync(path.join(root, ".snapshots", ".gitignore"), "utf8")).toEndWith("\n*\n");
    expect(fs.readFileSync(path.join(chapters, "chapter-01.md"), "utf8")).toContain("Only this.");

    const restored = invoke(cwd, ["snapshot", "--restore", "before-import-1", "--path", "my book/b"]);
    expect(restored.code).toBe(0);
    expect(treeSnapshot(chapters)).toEqual(old);
  });

  test("numbers the snapshot past the highest taken, counts a chapter that does not parse as unparsed, and its dry run lists what the real run does", () => {
    const { root } = importedTwice();
    for (const name of ["before-import-2", "before-import-09", "before-import-x", "before-import-99999999999999999999999", "draft-5"]) {
      fs.mkdirSync(path.join(root, ".snapshots", name), { recursive: true });
    }
    fs.writeFileSync(path.join(root, ".snapshots", ".gitignore"), "*\n");
    fs.writeFileSync(path.join(root, "chapters", "chapter-03.md"), "---\ntitle: [oops\n---\nBroken.\n", "utf8");
    const argv = ["import", "../redraft.md", "--title", "Twice", "--dir", ".", "--force"];
    const preview = invoke(root, [...argv, "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.out).toStartWith("Importing would first save the project in snapshot before-import-3 (.snapshots/before-import-3/); story snapshot --restore before-import-3 would undo it\n");
    const before = treeSnapshot(root);
    const real = invoke(root, argv);
    expect(real.code).toBe(0);
    expect(real.out).toStartWith("Saved the project in snapshot before-import-3 (.snapshots/before-import-3/) before replacing its chapters\n");
    expect(real.out).toContain("\nUndo it: story snapshot --restore before-import-3\n");
    const listed = listedChanges(preview.out);
    expect(listed).toEqual(treeDiff(before, treeSnapshot(root)));
    expect(listed).toContainEqual({ action: "create", path: ".snapshots/before-import-3/snapshot.json" });
    // The folder was there already, so it gets no .gitignore.
    expect(listed.filter((change) => !change.path.startsWith(".snapshots/before-import-3/") && change.path.startsWith(".snapshots"))).toEqual([{ action: "mkdir", path: ".snapshots/before-import-3" }]);
    expect(messages(validateProject(root).errors)).toEqual([]);
    const saved = path.join(root, ".snapshots", "before-import-3");
    expect(fs.readFileSync(path.join(saved, "chapters", "chapter-03.md"), "utf8")).toContain("Broken.");
    expect(JSON.parse(fs.readFileSync(path.join(saved, "snapshot.json"), "utf8"))).toMatchObject({ chapters: 2, words: 6, unparsed: 1 });
    expect(invoke(root, ["snapshot", "--list"]).out).toMatch(/^- before-import-3: .*, 2 chapters, 6 words, 1 file that did not parse, not counted$/m);
  });

  // Only an import that takes a snapshot reads .snapshots/, so no one can read
  // it here, except where chmod is ignored (root and Windows).
  test("takes no snapshot, and reads no .snapshots/, when there is no chapter to replace", () => {
    const { cwd, root } = importedTwice();
    fs.rmSync(path.join(root, "chapters", "chapter-01.md"));
    fs.rmSync(path.join(root, "chapters", "chapter-02.md"));
    const snapshots = path.join(root, ".snapshots");
    fs.mkdirSync(snapshots);
    fs.chmodSync(snapshots, CHMOD_IGNORED ? 0o755 : 0o000);
    try {
      const refused = invoke(cwd, ["import", "draft.md", "--title", "Twice", "--dir", "twice", "--dry-run"]);
      expect(refused.code).toBe(4);
      expect(refused.err).toContain("already exists. Use --force to import into it");
      for (const argv of [[...REDRAFT, "--dry-run"], REDRAFT]) {
        const result = invoke(cwd, argv);
        expect(result.code).toBe(0);
        expect(result.out).not.toContain("snapshot");
      }
    } finally {
      fs.chmodSync(snapshots, 0o755);
    }
    expect(fs.readdirSync(snapshots)).toEqual([]);
  });

  const UNKEEPABLE_ENTRIES = [
    ["chapter-03.MD", (file) => fs.writeFileSync(file, "# Shouting\n"), "does not end in lower-case .md", false],
    ["chapter-03.md", (file) => fs.mkdirSync(file), "is a folder", false],
    ["chapter-03.md", (file) => fs.symlinkSync(path.join(path.dirname(file), "chapter-01.md"), file), "is a symlink", true]
  ];
  for (const [name, make, problem, needsSymlinks] of UNKEEPABLE_ENTRIES) {
    test.skipIf(needsSymlinks && !SYMLINKS_SUPPORTED)(`refuses a chapter entry the snapshot cannot keep, before changing anything: chapters/${name} ${problem}`, () => {
      const { cwd, root } = importedTwice(bareTwice);
      make(path.join(root, "chapters", name));
      const before = treeSnapshot(root);
      for (const argv of [[...REDRAFT, "--dry-run"], REDRAFT]) {
        const result = invoke(cwd, argv);
        expect(result.code).toBe(4);
        expect(result.err).toContain(`Cannot import: chapters/${name} ${problem}, so the snapshot import --force takes before replacing the chapters cannot keep it, and --force would delete it. Rename, move, or delete it, then import again. Nothing was changed`);
      }
      expect(treeSnapshot(root)).toEqual(before);
    });
  }

  // Replaces the project's chapters folder with what `make` creates, then
  // checks that import --force refuses it before it changes anything.
  function refusesChaptersEntry(problem, make) {
    const { cwd, root } = importedTwice(bareTwice);
    fs.mkdirSync(path.join(root, "manuscript"));
    fs.writeFileSync(path.join(root, "manuscript", "chapter-01.md"), "---\ntitle: Old\nnumber: 1\nstatus: draft\n---\n\n# Chapter 1: Old\n\n## Chapter Text\n\nOld prose.\n", "utf8");
    fs.rmSync(path.join(root, "chapters"), { recursive: true });
    make(path.join(root, "chapters"), root);
    const before = treeSnapshot(root);
    const result = invoke(cwd, REDRAFT);
    expect(result.code).toBe(4);
    expect(result.err).toContain(`Cannot import: chapters ${problem}, so --force cannot save its chapters in a snapshot before replacing them.`);
    expect(result.err).toContain("Nothing was changed");
    expect(treeSnapshot(root)).toEqual(before);
  }

  // Creating a symlink needs a privilege Windows runners often lack, so the
  // case is skipped there by name rather than passing without checking.
  test.skipIf(process.platform === "win32")("refuses a chapters entry that is a symlink, before changing anything (#721)", () => {
    refusesChaptersEntry("is a symlink", (chapters, root) => fs.symlinkSync(path.join(root, "manuscript"), chapters, "dir"));
  });

  test("refuses a chapters entry that is not a folder, before changing anything (#721)", () => {
    refusesChaptersEntry("is not a folder", (chapters) => fs.writeFileSync(chapters, "not a folder\n", "utf8"));
  });

  test("a snapshot it cannot save stops it before anything changes, in a dry run as in the real run", () => {
    const outside = makeTempDir();
    fs.mkdirSync(path.join(outside, "before-import-5"));
    const cases = [
      [(root) => fs.writeFileSync(path.join(root, "chapters", "chapter-03.md"), Buffer.from([0xff, 0xfe, 0x41])), 3, "chapters/chapter-03.md: is not valid UTF-8 (byte 0xff at offset 0): re-save it as UTF-8. "],
      // A file or a symlink at .snapshots is refused before anything is
      // looked up through it, on every system. The symlink is not read for
      // numbering either.
      [(root) => fs.writeFileSync(path.join(root, ".snapshots"), ""), 3, (root) => `Project path is not a directory: ${path.join(root, ".snapshots")}. `],
      [(root) => fs.symlinkSync(outside, path.join(root, ".snapshots"), "junction"), 3, (root) => `Refusing to use symlinked project directory: ${path.join(root, ".snapshots")}. `]
    ];
    if (!CHMOD_IGNORED) {
      cases.push([(root) => {
        fs.mkdirSync(path.join(root, ".snapshots"));
        fs.chmodSync(path.join(root, ".snapshots"), 0o555);
      }, 4, "Cannot create the folder twice/.snapshots/before-import-1: permission denied. "]);
    }
    for (const [setup, code, reason] of cases) {
      const { cwd, root } = importedTwice(bareTwice);
      setup(root);
      const before = treeSnapshot(root);
      const preview = invoke(cwd, [...REDRAFT, "--dry-run"]);
      const real = invoke(cwd, REDRAFT);
      expect(real.code).toBe(code);
      expect(real.err).toContain(typeof reason === "function" ? reason(root) : reason);
      expect(real.err).toContain("The import stopped before deleting any chapter: it could not save the project as snapshot before-import-1 first");
      expect(preview.code).toBe(code);
      expect(preview.err).toBe(real.err);
      expect(treeSnapshot(root)).toEqual(before);
      expect(fs.readdirSync(outside)).toEqual(["before-import-5"]);
      if (lstatIfExists(path.join(root, ".snapshots"))?.isDirectory()) {
        fs.chmodSync(path.join(root, ".snapshots"), 0o755);
      }
    }
  });

  test("a failure after the snapshot names it and the command that puts the project back", () => {
    const { cwd, root } = importedTwice();
    const chapter = path.join(root, "chapters", "chapter-02.md");
    const saved = `${fs.readFileSync(chapter, "utf8")}\nSaved meanwhile.\n`;
    // Saved as the snapshot writes its manifest, after it copied the chapter.
    const spy = whileWriting(path.join(root, ".snapshots", "before-import-1", "snapshot.json"), () => fs.writeFileSync(chapter, saved));
    let result;
    try {
      result = invoke(cwd, REDRAFT);
    } finally {
      spy.mockRestore();
    }
    expect(result.code).toBe(4);
    expect(result.err).toContain("chapters/chapter-02.md changed on disk while story was deleting it, so it was left as it is. Snapshot before-import-1 holds the project as it was before this import: story snapshot --restore before-import-1 --path twice puts it back\n");
    expect(fs.readFileSync(chapter, "utf8")).toBe(saved);
    expect(fs.readFileSync(path.join(root, ".snapshots", "before-import-1", "chapters", "chapter-01.md"), "utf8")).toContain("One two three.");
  });

});

// #519: a chapter's author comes through import: from a Story Skills
// chapter's frontmatter always, and with --bylines from each chapter's
// by-line or its file's frontmatter.
describe("import chapter authors", () => {
  function importFolder(files, argv = []) {
    const cwd = makeTempDir();
    fs.mkdirSync(path.join(cwd, "stories"));
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(cwd, "stories", name), text, "utf8");
    }
    const { code, err } = invoke(cwd, ["import", "stories", "--title", "Salt and Lantern", "--dir", "book", ...argv]);
    expect(code).toBe(0);
    const root = path.join(cwd, "book");
    return { root, err, chapters: scanProject(root).chapters };
  }

  const prose = (root, number) => chapterText(root, number).trim();
  const storySkillsChapter = (title, author, text = "The tide went out.") => `---\ntitle: ${title}\nnumber: 1\n${author}\nstatus: draft\n---\n\n# Chapter 1: ${title}\n\n## Chapter Text\n\n${text}\n`;

  const oneAuthor = manuscript(storySkillsChapter("Low Tide", "author: Ben Other"));
  const twoAuthors = manuscript(storySkillsChapter("Salt", "author:\n  - Ada Writer\n  - Cara Third"));
  const noAuthor = manuscript(storySkillsChapter("Lantern", "pov: \"\"", "By Ben Other\n\nThe lamp was lit."));
  test("a Story Skills chapter file keeps its author without --bylines", () => {
    expect([oneAuthor, twoAuthors, noAuthor].flatMap((read) => authors(read()))).toEqual(["Ben Other", ["Ada Writer", "Cara Third"], undefined]);
    expect(noAuthor().chapters[0].text.trim()).toBe("By Ben Other\n\nThe lamp was lit.");
  });

  const authorAndByline = bylined(storySkillsChapter("Low Tide", "author: Ben Other", "By Ada Writer\n\nThe tide went out."));
  const bylineOnly = bylined(storySkillsChapter("Lantern", "pov: \"\"", "By Ben Other\n\nThe lamp was lit."));
  test("with --bylines, a Story Skills chapter without an author reads its by-line", () => {
    expect(authors(authorAndByline())).toEqual(["Ben Other"]);
    expect(authors(bylineOnly())).toEqual(["Ben Other"]);
    expect(authorAndByline().chapters[0].text.trim()).toBe("By Ada Writer\n\nThe tide went out.");
    expect(bylineOnly().chapters[0].text.trim()).toBe("The lamp was lit.");
  });

  const injected = "author: \"Ada\\n\\n## Chapter 9\\n\\nInjected\"";
  const skillInjected = manuscript(storySkillsChapter("Low Tide", injected));
  const plainInjected = bylined(`---\n${injected}\n---\n# Low Tide\n\nThe tide went out.\n`);
  test("an imported author is kept on one line, so it cannot add a heading to an export", () => {
    expect(authors(skillInjected())).toEqual(["Ada ## Chapter 9 Injected"]);
    expect(authors(plainInjected())).toEqual(["Ada ## Chapter 9 Injected"]);
  });

  test("without --bylines, a by-line and frontmatter author stay as they were; the CLI prints the import's warnings (#187)", () => {
    // Through the CLI, so an option that defaults to on is caught too.
    const { root, err, chapters } = importFolder({
      "01-low-tide.md": "# Low Tide\n\nBy Ben Other\n\nThe tide went out.\n",
      "02-salt.md": "---\nauthor: Ada Writer\n---\n# Salt\n\nSalt dried on the rail.\n",
      "03-mix.md": "# Prologue\n\nBefore it all.\n\nChapter 1\n\nFirst text.\n\nChapter 2\n\nSecond text.\n\nChapter 3\n\nThird text.\n"
    });
    expect(chapters.map((entry) => entry.frontmatter.author)).toEqual([undefined, undefined, undefined]);
    expect(prose(root, 1)).toBe("By Ben Other\n\nThe tide went out.");
    expect(err).toContain("warning: 03-mix.md: 3 plain-text chapter lines were not used to split chapters (first \"Chapter 1\" at line 5): the file has markdown chapter headings");
  });

  const forms = [
    ["# Low Tide\n\nBy Ben Other\n\nThe tide went out.\n", "Ben Other", "The tide went out."],
    ["# Salt\n\n*by Ada Writer*\n\nSalt dried on the rail.\n", "Ada Writer", "Salt dried on the rail."],
    ["    BY: Cara Third\n\nSmoke rose.\n", "Cara Third", "Smoke rose.", "txt"],
    ['---\ntítulo: Sal\nauthor: "bad\n---\n# Salt\n\nA.', undefined, "A."],
    ["# Chapter 1: Bell\n\n　<!-- editor note -->\n\nBy Ana Writer\n\nA.", "Ana Writer", "<!-- editor note -->\n\nA."],
    ["<!-- draft -->\n\nBy Ana Writer\n\nA. <!-- end -->", "Ana Writer", "<!-- draft -->\n\nA. <!-- end -->"],
    ["---\ntítulo: Sal\n---\n# Salt\n\nA.", undefined, "A."],
    ["---\nauthor: Dev Fourth\n---\n# Wake\n\nThe wake spread.\n", "Dev Fourth", "The wake spread."],
    ["---\nauthor: Dev Fourth\n---\n# Gull\n\nby _Eli Fifth_\n\nA gull cried.\n", "Eli Fifth", "A gull cried."],
    ["# Close\n\nBy Ben Other\nThe line runs on.\n", undefined, "By Ben Other\nThe line runs on."],
    ["---\ntitle: Pandoc\nauthor:\n  name: Someone\n  - odd: shape\n---\n# Pandoc\n\nProse after metadata.\n", undefined, "Prose after metadata."]
  ].map(([text, author, prose, extension = "md"]) => ({ author, prose, read: bylined(text, { extension }) }));
  test("--bylines reads each chapter's by-line, takes it out of the prose, and falls back to frontmatter", () => {
    expect(forms.map(({ read }) => [authors(read()), read().chapters[0].text.trim()])).toEqual(forms.map(({ author, prose }) => [[author], prose]));
    // The by-line is not prose, so it does not count toward the length.
    expect(forms[0].read().chapters[0].words).toBe(4);
  });
  const spanish = manuscripts({ bylines: true, language: "es" })("# Mar\n\n*por Ana García e Inés López y Luz Pérez*\n\nLas olas.\n");
  test("--bylines reads both Spanish conjunctions", () => {
    expect(authors(spanish())).toEqual([["Ana García", "Inés López", "Luz Pérez"]]);
  });

  const named = ["J. R. R. Tolkien", "Martin Luther King Jr.", "Ludwig van Beethoven", "Ursula K. Le Guin", "Anna-Maria O’Brien", "Gabriel García Márquez"]
    .map((name) => [name, bylined(`# Story\n\nBy ${name}\n\nIt began.\n`)]);
  test("--bylines reads names with initials, particles, apostrophes, and hyphens", () => {
    expect(named.flatMap(([, read]) => authors(read()))).toEqual(named.map(([name]) => name));
  });

  // When unsure, a line stays prose: a missed by-line is set by hand, but
  // deleted prose is lost.
  const german = manuscripts({ bylines: true, language: "de" });
  test.each([
    ["By Christmas he was at sea."],
    ["By God, it was me."],
    ["By Monday the toll had reached 40."],
    ["By Friday, Ma said, \"we leave.\""],
    ["By Monday he was out."],
    ["By God"],
    ["By Monday Morning"],
    ["By Ada Writer."],
    ["*by [TODO x]*"],
    ["By [TODO: author to supply]"],
    ["Von Osten her.", german],
    ["Von Weitem", german]
  ].map(([line, register = bylined]) => [line, register(`# Sea\n\n${line}\n\nThe sea was calm.\n`)]))("--bylines leaves %p in the prose", (line, read) => {
    expect(authors(read())).toEqual([undefined]);
    expect(read().chapters[0].text.trim()).toBe(`${line}\n\nThe sea was calm.`);
  });

  const lighthouse = bylined("# The Lighthouse\n\nBy Ben Other\n\n## Chapter 1: Dusk\n\nThe lamp was lit.\n\n## Chapter 2: Dawn\n\nBy Ada Writer\n\nThe lamp went out.\n", { chapters: 2 });
  const tide = bylined("# Chapter 1: Ebb\n\nBy Ben Other\n\n# Chapter 2: Flow\n\nThe tide came in.\n", { chapters: 2 });
  const credits = ({ chapters }) => chapters.map((entry) => [entry.title, entry.author]);
  test("--bylines credits a file's chapters from the by-line under its title, and only from there", () => {
    expect(credits(lighthouse())).toEqual([["Dusk", "Ben Other"], ["Dawn", "Ada Writer"]]);
    // A chapter whose prose is only its by-line is kept, and credits no other.
    expect(credits(tide())).toEqual([["Ebb", "Ben Other"], ["Flow", undefined]]);
  });

  const plainTitle = bylined("THE LIGHTHOUSE\n\nBy Ben Other\n\nChapter 1\n\nThe lamp was lit.\n\nChapter 2\n\nThe lamp went out.\n", { chapters: 2, extension: "txt" });
  const plainNoTitle = bylined("By Ada Writer\n\nChapter 1\n\nThe tide turned.\n", { extension: "txt" });
  const plainOneChapter = bylined("SMOKE\n\nBy Cara Third\n\nSmoke rose.\n", { extension: "txt" });
  test("--bylines reads a by-line under a plain-text title", () => {
    expect(credits(plainTitle())).toEqual([["Chapter 1", "Ben Other"], ["Chapter 2", "Ben Other"]]);
    expect(credits(plainNoTitle())).toEqual([["Chapter 1", "Ada Writer"]]);
    expect(authors(plainOneChapter())).toEqual(["Cara Third"]);
    expect(plainTitle().chapters[0].text.trim()).toBe("The lamp was lit.");
    expect(plainOneChapter().chapters[0].text.trim()).toBe("SMOKE\n\nSmoke rose.");
  });

  test("--bylines reads back an export: several authors, and a story with no text yet", () => {
    const cwd = makeTempDir();
    const root = path.join(cwd, "lamps");
    writeMarkdown(path.join(root, "story.md"), "title: Lamps");
    const chapter = (number, title, author, text) => writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: ${title}\nnumber: ${number}\nstatus: draft\n${author}`, `# Chapter ${number}: ${title}\n\n## Chapter Text\n\n${text}`);
    chapter(1, "Salt", "author: Ben Other", "");
    chapter(2, "Lamp", "author:\n  - Ada Writer\n  - Ben Other", "The lamp was lit.\n");
    chapter(3, "Wake", "", "The wake spread.\n");

    const exported = exportManuscript(root);
    expect(fs.readFileSync(exported.outFile, "utf8")).toContain("*by Ada Writer and Ben Other*\n\nThe lamp was lit.");
    const again = importManuscript({ source: exported.outFile, title: "Again", cwd, dir: "again", bylines: true });
    const project = scanProject(again.root);
    const { chapters } = project;
    expect(chapters.map((entry) => [entry.title, entry.frontmatter.author])).toEqual([["Salt", "Ben Other"], ["Lamp", ["Ada Writer", "Ben Other"]], ["Wake", undefined]]);
    expect(prose(again.root, 1)).toBe("");
    expect(prose(again.root, 2)).toBe("The lamp was lit.");
    expect(messages(validateProjectOf(project).errors)).toEqual([]);
  });

  test.each(["NFC", "NFD"])("--bylines keeps prose protected by a decomposed stopword (%s)", (form) => {
    const cwd = makeTempDir();
    const root = path.join(cwd, "lamps");
    const opening = "By Café Noir".normalize(form);
    writeMarkdown(path.join(root, "story.md"), "title: Lamps");
    writeMarkdown(path.join(root, "style-sheet.md"), "add-words:\n  - candidate-stopwords: Café".normalize("NFD"));
    fs.writeFileSync(path.join(cwd, "draft.md"), `# Salt\n\n${opening}\n\nSalt dried.\n`);
    importManuscript({ cwd, source: "draft.md", title: "Lamps", dir: "lamps", force: true, bylines: true });
    expect(prose(root, 1)).toBe(`${opening}\n\nSalt dried.`);
    expect(scanProject(root).chapters[0].frontmatter.author).toBeUndefined();
  });

  const ownLabel = "# Chapter 1: Salt\n\n*a story by Ada Writer & Ben Other*\n\nSalt dried.\n";
  const newProjectLabel = bylined(ownLabel);
  test("--bylines reads the byline label of the project it imports into", () => {
    const cwd = makeTempDir();
    const root = path.join(cwd, "lamps");
    writeMarkdown(path.join(root, "story.md"), "labels:\n  - byline: \"a story by {names}\"\n  - and: \"{a} & {b}\"\ntitle: Lamps");
    fs.writeFileSync(path.join(cwd, "draft.md"), ownLabel);
    expect(invoke(cwd, ["import", "draft.md", "--title", "Lamps", "--dir", "lamps", "--force", "--bylines"]).code).toBe(0);
    expect(scanProject(root).chapters[0].frontmatter.author).toEqual(["Ada Writer", "Ben Other"]);
    expect(prose(root, 1)).toBe("Salt dried.");
    // A new project has the language's own labels, so the line is prose.
    expect(newProjectLabel().chapters[0].text.trim()).toStartWith("*a story by Ada Writer & Ben Other*");
  });

  test("--bylines reads the by-word of the manuscript's language, and none where a byline is the name alone", () => {
    const french = importFolder({ "01-sel.md": "# Sel\n\npar Ada Writer et Ben Other\n\nLe sel séchait.\n", "02-nuit.md": "# Nuit\n\nPar la fenêtre, la nuit.\n" }, ["--bylines", "--language", "fr"]);
    expect(french.chapters.map((entry) => entry.frontmatter.author)).toEqual([["Ada Writer", "Ben Other"], undefined]);
    const japanese = importFolder({ "01-umi.md": "# 海\n\nby Ada Writer\n\n海は静かだった。\n" }, ["--bylines", "--language", "ja"]);
    expect(japanese.chapters[0].frontmatter.author).toBeUndefined();
    expect(prose(japanese.root, 1)).toStartWith("by Ada Writer");
    // A Hindi byline is the name alone too (#539), so a लेखक: line stays prose.
    const hindi = importFolder({ "01-hawa.md": "# हवा\n\nलेखक: Asha Rao\n\nहवा चली।\n" }, ["--bylines", "--language", "hi"]);
    expect(hindi.chapters[0].frontmatter.author).toBeUndefined();
    expect(prose(hindi.root, 1)).toStartWith("लेखक: Asha Rao");
  });
});

describe("import performance (#92)", () => {
  test("a long line of spaced hyphens imports in linear time", () => {
    // Only the import is timed: each source is written beforehand, and each
    // run imports it into a new folder.
    let runs = 0;
    const source = (n) => {
      const cwd = makeTempDir();
      fs.writeFileSync(path.join(cwd, "m.md"), `# Chapter 1\n\nHello.\n\n${" -".repeat(n / 2)}x\n`);
      return cwd;
    };
    const result = expectLinearGrowth((cwd) => importManuscript({ source: "m.md", title: "Imported", cwd, dir: `book-${runs += 1}` }), source, 32000);
    expect(scanProject(result.root).chapters).toHaveLength(1);
  });

  test("a line of hashes with a long run of spaces imports in linear time (#1013)", () => {
    let runs = 0;
    const source = (n) => {
      const cwd = makeTempDir();
      fs.writeFileSync(path.join(cwd, "m.md"), `Hello.\n\n#${" ".repeat(n)}#\n\nBye.\n`);
      return cwd;
    };
    expectLinearGrowth((cwd) => importManuscript({ source: "m.md", title: "Imported", cwd, dir: `book-${runs += 1}` }), source, 32000);
  });
});

describe("import word counts (#124)", () => {
  const commentedOut = manuscript("# Chapter 1: One\n\nShe walked.\n\n<!-- note to self: fix this later please -->\n\nHe ran.\n");
  test("words inside HTML comments are not counted", () => {
    expect(commentedOut().chapters[0].words).toBe(4);
    expect(commentedOut().findings.filter((warning) => warning.includes("declares"))).toEqual([]);
  });
});

describe("lone # scene breaks (#143)", () => {
  const oneChapter = manuscript("First paragraph of the story.\n\n#\n\nSecond scene opens here with many words.\n\nThird paragraph.\n");
  test("a lone # in a one-chapter file stays a scene break", () => {
    const { name, chapters: [chapter] } = oneChapter();
    // No heading, so the title comes from the file name.
    expect(chapter.title).toBe(path.basename(name, ".md"));
    expect(chapter.text).toContain("#\n\nSecond scene opens here with many words.");
    expect(chapter.words).toBe(14);
  });

  const loneHash = manuscript("#\n\nA dedication paragraph that should survive.\n\n## Chapter 1\n\nBody text.\n", { chapters: 2 });
  test("a lone # before the first chapter heading keeps the paragraph after it", () => {
    expect(loneHash().chapters[0].text).toContain("A dedication paragraph that should survive.");
  });

  const spacedHashes = manuscript("He left.\n\n# # #\n\nShe came back.\n");
  const hashesThenTitle = manuscript("He left.\n\n# # #\n\n# Smoke #\n\nShe came back.\n");
  test("a # # # line stays a scene break and is never the title (#1013)", () => {
    const { name, chapters: [chapter] } = spacedHashes();
    expect(chapter.title).toBe(path.basename(name, ".md"));
    expect(chapter.text.trim()).toBe("He left.\n\n# # #\n\nShe came back.");
    expect(titles(hashesThenTitle())).toEqual(["Smoke"]);
    expect(hashesThenTitle().chapters[0].text.trim()).toBe("He left.\n\n# # #\n\nShe came back.");
  });

  const plainHashes = manuscript("# # #\n\nChapter 1\n\nBody text.\n", { chapters: 2, extension: "txt" });
  test("a plain-text hash line is not dropped as the book title", () => {
    expect(plainHashes().chapters[0].text.trim()).toBe("# # #");
  });

  const leadingHashes = manuscript("# # #\n\nA dedication.\n\n## Chapter 1\n\nBody text.\n", { chapters: 2 });
  test("a # # # line before the first chapter heading is not dropped as the book title (#1013)", () => {
    expect(leadingHashes().chapters[0].text.trim()).toBe("# # #\n\nA dedication.");
  });
});

describe("headings in comments and code (#144)", () => {
  const commented = manuscript("## Chapter 1: Start\n\nText.\n\n<!--\nOutline:\n## Chapter 2: Planned\nsomething\n-->\n\nMore of chapter one.\n\n```\n## Chapter 9: in code\n```\n\nStill chapter one.\n");
  test("a chapter heading inside a comment or code fence does not split", () => {
    expect(titles(commented())).toEqual(["Start"]);
    expect(commented().chapters[0].text).toContain("## Chapter 9: in code");
    expect(commented().findings.join("\n")).not.toContain("never closes");
  });
});

describe("leading scene break with colons (#145)", () => {
  const dialogue = manuscript("---\n\nShe said: go now.\nHe answered: never, not while the tide is high.\n\n---\n\nThe rest of the story.\n");
  test("dialogue with colons after a leading --- is kept", () => {
    expect(dialogue().chapters[0].text).toContain("She said: go now.");
  });

  const note = manuscript("---\n\nNote: the first scene opens at dawn.\n\n---\n\nThe rest.\n");
  test("a note after a leading --- and a blank line is kept", () => {
    expect(note().chapters[0].text).toContain("Note: the first scene opens at dawn.");
  });

  const frontmatter = manuscript("---\ntitle: Old\nauthor:\n  name: Someone\n---\n# Chapter 1\n\nBody.\n");
  test("real frontmatter is still removed", () => {
    expect(frontmatter().chapters[0].text).not.toContain("Someone");
  });
});

describe("byte-order mark (#146)", () => {
  const twoChapters = manuscript("\uFEFF## Chapter 1: One\n\nAlpha text.\n\n## Chapter 2: Two\n\nBeta text.\n", { chapters: 2 });
  test("the first chapter heading is found after a BOM", () => {
    expect(titles(twoChapters())).toEqual(["One", "Two"]);
    expect(twoChapters().chapters[0].text).not.toContain("## Chapter 1");
  });

  const oneChapter = manuscript("\uFEFF# The Only Chapter\n\nText.\n");
  test("a single chapter titled on line 1 after a BOM", () => {
    expect(titles(oneChapter())).toEqual(["The Only Chapter"]);
  });
});

describe("setext headings (#147)", () => {
  const setext = manuscript("The Book\n========\n\nChapter One\n-----------\n\nAlpha text here.\n\nChapter Two\n-----------\n\nBeta text here.\n", { chapters: 2 });
  test("setext chapter headings split and a setext book title is dropped", () => {
    expect(titles(setext())).toEqual(["Chapter 1", "Chapter 2"]);
    expect(setext().chapters[0].text.trim()).toBe("Alpha text here.");
  });
});

describe("heading titles (#148)", () => {
  const forms = manuscript("## Chapter 2: Closing Hashes ##\n\nb\n\n## Chapter 12.5: Half\n\nf\n\n## Chapter One Hundred\n\no\n\n## Chapter One Hundred and Five: Late\n\np\n", { chapters: 4 });
  test("closing hashes, decimal numbers, and hundreds are consumed", () => {
    expect(titles(forms())).toEqual(["Closing Hashes", "Half", "Chapter 3", "Late"]);
  });
});

describe("entity candidates (#149)", () => {
  test("finds accented, curly-apostrophe, hyphenated, and Mc names and skips weekdays", () => {
    const paragraph = "“Where?” asked Élodie Durand. On Monday they left. Élodie laughed. O’Brien nodded; O’Brien always nodded. The King’s Road was shut. I told Anna-Maria to wait. Anna-Maria waited. McAllister argued. Then Élodie smiled, and Sarah ran.\n\n";
    const names = extractNameCandidates(paragraph.repeat(3)).map((candidate) => candidate.name);
    for (const name of ["Élodie", "Élodie Durand", "O’Brien", "King’s Road", "Anna-Maria", "McAllister", "Sarah"]) {
      expect(names).toContain(name);
    }
    for (const name of ["Monday", "Anna", "King", "Road"]) {
      expect(names).not.toContain(name);
    }
  });

  test("a possessive counts toward the name", () => {
    const names = extractNameCandidates("She met Élodie. She took Élodie’s coat. She saw Élodie’s hat.").map((candidate) => candidate.name);
    expect(names).toEqual(["Élodie"]);
  });
});

describe("non-text sources (#150)", () => {
  test("a zip file under another name than .docx, .odt, or .epub, such as .pages, is refused", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "book.pages"), Buffer.from("PK\x03\x04garbage", "latin1"));
    expect(() => importManuscript({ source: "book.pages", title: "Docx", cwd })).toThrow("zip archive");
    expect(fs.existsSync(path.join(cwd, "docx"))).toBe(false);
  });

  test("a binary file is refused", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "b.md"), Buffer.from([0x23, 0x20, 0x41, 0x00, 0x01]));
    expect(() => importManuscript({ source: "b.md", title: "Bin", cwd })).toThrow("not UTF-8 text");
  });

  test("Windows-1252 text is refused rather than corrupted", () => {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "win.txt"), Buffer.from("Chapter 1\r\n\r\n\x93Hello,\x94 she said. Caf\xe9\r\n", "latin1"));
    expect(() => importManuscript({ source: "win.txt", title: "Win", cwd })).toThrow("not valid UTF-8");
  });
});

describe("comment-only preamble (#151)", () => {
  test("an export and Story Skills chapter files (#185) import back as their own chapters", () => {
    const { cwd, root } = importedTwice();
    expect(invoke(cwd, ["add", "chapter", "Three", "--path", "twice"]).code).toBe(0);
    const files = [1, 2, 3].map((number) => path.join(root, "chapters", `chapter-0${number}.md`));
    fs.appendFileSync(files[2], "Prose of three.\n");
    fs.writeFileSync(files[1], fs.readFileSync(files[1], "utf8").replace("title: Two\n", "title: Chapter 2\n"));
    const { outFile } = exportManuscript(root);
    const exported = fs.readFileSync(outFile, "utf8");
    expect(exported).toContain("\n# Chapter 1: One\n");
    expect(exported).toContain("\n# Chapter 2\n");

    const back = path.join(cwd, "back");
    fs.mkdirSync(back);
    fs.copyFileSync(outFile, path.join(back, "1-export.md"));
    fs.copyFileSync(files[0], path.join(back, "2-one.md"));
    fs.copyFileSync(files[2], path.join(back, "3-three.md"));
    const again = importManuscript({ source: "back", title: "Round Trip", cwd, dir: "again" });

    expect(scanProject(again.root).chapters.map((chapter) => [chapter.title, chapterText(again.root, chapter.number).trim()])).toEqual([
      ["One", "One two three."], ["Chapter 2", "Four five six."], ["Three", "Prose of three."],
      ["One", "One two three."], ["Three", "Prose of three."]
    ]);
  });

  const draftNote = manuscript("<!-- draft two -->\n\n## Chapter 1: A\n\nAlpha.\n");
  test("other comments before the first chapter move into it", () => {
    expect(titles(draftNote())).toEqual(["A"]);
    expect(draftNote().chapters[0].text).toContain("<!-- draft two -->\n\nAlpha.");
  });
});

describe("part headings (#152)", () => {
  const parts = manuscript("# Part One: Land\n\n## Chapter 1\n\nAlpha.\n\n# Part Two: Sea\n\n## Chapter 2\n\nBeta.\n", { chapters: 2 });
  test("each part heading opens the chapter after it", () => {
    expect(parts().chapters.map((chapter) => chapter.text.trim())).toEqual(["# Part One: Land\n\nAlpha.", "# Part Two: Sea\n\nBeta."]);
  });

  const titledParts = manuscript("# The Book\n\n# Part One\n\n## Chapter 1\n\nAlpha.\n");
  test("a book title before a part heading is still dropped", () => {
    expect(titledParts().chapters[0].text.trim()).toBe("# Part One\n\nAlpha.");
  });
});

describe("import --force parse check (#178)", () => {
  test("a project file that does not parse stops import before any chapter changes", () => {
    const { cwd, root } = importedTwice(bareTwice);
    fs.writeFileSync(path.join(root, "chapters", "notes.md"), "my notes\n");
    const before = treeSnapshot(root);

    expect(() => importManuscript({ source: "redraft.md", title: "T", cwd, dir: "twice", force: true })).toThrow("chapters/notes.md");

    expect(treeSnapshot(root)).toEqual(before);
  });
});

describe("dash conversion (#183)", () => {
  const escaped = manuscript("# Chapter 1\n\nHe waited \\-- then ran \\-\\-- fast. 3\\--4\n\n\\-\\--\n\nShe stayed.\n");
  test("converts Pandoc escapes in prose and keeps escaped scene breaks (#963)", () => {
    expect(escaped().chapters[0].text.trim()).toBe("He waited – then ran — fast. 3–4\n\n\\-\\--\n\nShe stayed.");
  });

  const quotedBreak = manuscript("# Chapter 1\n\n> One\n> ---\n> Two\n");
  test("quoted scene breaks remain dashes", () => {
    expect(quotedBreak().chapters[0].text.trim()).toBe("> One\n> ---\n> Two");
  });

  const dashes = manuscript("# Chapter 1\n\nVisit www.example.com/a--b and a--b@mail.com and <span class=\"x--y\">t</span>. It was--oh.\n");
  test("www. URLs, email addresses, and HTML attributes keep their hyphens", () => {
    expect(dashes().chapters[0].text.trim()).toBe("Visit www.example.com/a--b and a--b@mail.com and <span class=\"x--y\">t</span>. It was–oh.");
  });
});

describe("Story Skills chapter frontmatter", () => {
  const unnumberedPrologue = manuscript("---\ntitle: Prologue\nnumber: 1\nnumbered: false\nstatus: draft\n---\n\n# Prologue\n\n## Chapter Text\n\nBefore it all.\n");
  const numberedArrival = manuscript("---\ntitle: Arrival\nnumber: 2\nstatus: draft\n---\n\n# Chapter 1: Arrival\n\n## Chapter Text\n\nFirst text.\n");
  test("a chapter file keeps numbered: false (#244)", () => {
    const [prologue] = unnumberedPrologue().chapters;
    expect(prologue.file).toContain(`title: Prologue\nnumber: ${prologue.number}\nnumbered: false`);
    expect(prologue.file).toContain("# Prologue\n");
    expect(numberedArrival().chapters[0].file).not.toContain("numbered:");
  });
});

describe("frontmatter without a chapter number (#718)", () => {
  const preface = manuscript("---\ntitle: The Book\nauthor: Ada\n---\n\nPreface text before the heading.\n\n## Chapter Text\n\n# Chapter 1: Arrival\n\nShip came in.\n\n# Chapter 2: Departure\n\nShip left.\n", { chapters: 3 });
  test("a manuscript with frontmatter and a Chapter Text heading keeps its chapter headings and preface", () => {
    expect(titles(preface())).toEqual(["Opening", "Arrival", "Departure"]);
    expect(preface().chapters[0].file).toContain("Preface text before the heading.");
  });

  const unnumbered = manuscript("---\ntitle: Arrival\nstatus: draft\n---\n\n## Outline\n\n1. Opening beat\n2. Turn\n\n---\n\n## Chapter Text\n\nShip came in.\n");
  test("a chapter file with Story Skills keys but no number is read as a chapter, not split as markdown", () => {
    expect(titles(unnumbered())).toEqual(["Arrival"]);
    expect(unnumbered().chapters[0].text.trim()).toBe("Ship came in.");
    expect(unnumbered().warnings).toEqual([]);
  });

  const twoNotes = manuscript("---\ntitle: Arrival\nnumber: 1\nstatus: draft\n---\n\n# Chapter 1: Arrival\n\nFirst note.\n\nSecond note.\n\n## Chapter Text\n\nShip came in.\n");
  test("several lines above Chapter Text are counted in the plural, and the first one is named", () => {
    const { name, warnings } = twoNotes();
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain(`${name}: 2 lines above ## Chapter Text were not imported (first "First note." at line 9)`);
  });

  const spoof = manuscript("---\ntitle: Arrival\nnumber: 1\nstatus: draft\n---\n\n\x1b]0;SPOOF\x07A note.\n\n## Chapter Text\n\nShip came in.\n");
  test("control characters in a reported line are shown as escapes, not sent to the terminal", () => {
    const { warnings } = spoof();
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain("(first \"\\u001b]0;SPOOF\\u0007A note.\" at line 7)");
    expect(warnings[0].message).not.toMatch(/[\u0000-\u001f\u007f]/u);
  });

  const aboveOutline = manuscript("---\ntitle: Arrival\nnumber: 1\nstatus: outline\n---\n\nA note to self.\n\n## Outline\n\n1. Opening beat\n\n---\n\n## Chapter Text\n\nShip came in.\n");
  test("a note above the outline is still reported as unused, which --fail-on-loss does not refuse", () => {
    const { warnings } = aboveOutline();
    expect(warnings.map((warning) => warning.code)).toEqual(["unused-chapter-text"]);
    expect(warnings[0].message).toContain("1 line above ## Chapter Text was not imported (first \"A note to self.\" at line 7)");
  });

  const outline = manuscript("---\ntitle: Arrival\nnumber: 1\nstatus: outline\n---\n\n# Chapter 1: Arrival\n\n## Outline\n\n1. Opening beat\n2. Escalation\n3. Turn or decision\n\n---\n\n## Chapter Text\n\nShip came in.\n");
  test("the outline story add chapter writes above Chapter Text prints no warning", () => {
    expect(titles(outline())).toEqual(["Arrival"]);
    expect(outline().chapters[0].text.trim()).toBe("Ship came in.");
    expect(outline().warnings).toEqual([]);
  });

  const oneNote = manuscript("---\ntitle: Arrival\nnumber: 1\nstatus: draft\n---\n\n# Chapter 1: Arrival\n\nA note to self.\n\n## Chapter Text\n\nShip came in.\n");
  test("a chapter file with text above its Chapter Text heading warns about the text it does not use", () => {
    const { name, chapters, warnings } = oneNote();
    expect(warnings.map((warning) => warning.code)).toEqual(["unused-chapter-text"]);
    expect(warnings[0].message).toBe(`${name}: 1 line above ## Chapter Text was not imported (first "A note to self." at line 9): a chapter file's prose is only the text under ## Chapter Text. Keep any other text below that heading`);
    expect(chapters[0].text.trim()).toBe("Ship came in.");
  });

  const extraHeading = manuscript("---\ntitle: Arrival\nnumber: 1\nstatus: draft\n---\n\n# Chapter 1: Arrival\n\n# Extra heading\n\n## Chapter Text\n\nShip came in.\n");
  test("another top-level heading above Chapter Text is reported, and the chapter's own heading is not", () => {
    const { chapters, warnings } = extraHeading();
    expect(warnings.map((warning) => warning.code)).toEqual(["unused-chapter-text"]);
    expect(warnings[0].message).toContain("1 line above ## Chapter Text was not imported (first \"# Extra heading\" at line 9)");
    expect(chapters[0].file).not.toContain("Extra heading");
  });

  const titleOnly = manuscript("---\ntitle: Arrival\nnumber: 1\nstatus: draft\n---\n\n# Chapter 1: Arrival\n\n## Chapter Text\n\nShip came in.\n");
  test("a chapter file whose only text above the heading is its title prints no warning", () => {
    expect(titleOnly().warnings).toEqual([]);
  });
});

describe("chapter title whitespace (#719)", () => {
  const longTitle = manuscript("---\ntitle: |\n  The Long\n  Night\nnumber: 1\nstatus: draft\n---\n\n## Chapter Text\n\nProse here.\n");
  test("a multi-line title in a chapter file stays on one line of the chapter heading", () => {
    const [chapter] = longTitle().chapters;
    expect(chapter.title).toBe("The Long Night");
    expect(chapter.file).toContain(`\n# Chapter ${chapter.number}: The Long Night\n\n## Chapter Text\n`);
  });
});

describe("CR line endings (#201)", () => {
  const carriageReturns = manuscript("# Chapter 1: A\r\rShe ran.\r\r# Chapter 2: B\r\rHe hid.\r", { chapters: 2 });
  test("a CR-only source splits into chapters", () => {
    expect(titles(carriageReturns())).toEqual(["A", "B"]);
    expect(carriageReturns().chapters[0].file).not.toContain("\r");
  });
});

describe("#187 import warns about chapter lines it did not split on", () => {
  const unspaced = manuscript("Chapter 1\nIt was dark.\n\nChapter 2\nMorning came.\n", { extension: "txt" });
  test("chapter lines not followed by a blank line, counted from the top of the file", () => {
    expect(messages(unspaced().warnings)[0]).toContain("2 plain-text chapter lines were not used to split chapters (first \"Chapter 1\" at line 1): a chapter line splits only when it stands alone between blank lines");
  });

  const clean = manuscript("Chapter 1\n\nIt was dark.\n\nChapter 2\n\nMorning came.\n", { chapters: 2, extension: "txt" });
  test("a clean split prints no warning", () => {
    expect(clean().chapters).toHaveLength(2);
    expect(clean().warnings).toEqual([]);
  });
});

describe("import edge cases", () => {
  const noFrontmatter = manuscript("# Chapter 1: Arrival\n\nOutline notes.\n\n## Chapter Text\n\nThe ship came in at dawn.\n", { chapters: 2 });
  test("a document with a Chapter Text heading but no frontmatter is split as plain markdown", () => {
    const [first] = noFrontmatter().chapters;
    expect(first.title).toBe("Arrival");
    // Not read as a Story Skills chapter, so the outline stays in the prose.
    expect(first.file).toContain("Outline notes.");
  });

  const listed = manuscript("# Chapter 1: Lists\n\nBefore the list.\n\n- Chapter Two\n---\n\nAfter the list.");
  test("a list item over a dash line is not a setext chapter heading", () => {
    expect(titles(listed())).toEqual(["Lists"]);
  });
});

describe("import", () => {
  const plainText = manuscript("The Book\n\nChapter 1\n\nHello there.\n\nCHAPTER TWO: Arrival\n\nChapter and verse were quoted.\n\nEpilogue\n\nAfter.\n", { chapters: 3, extension: "txt" });
  test("splits plain-text chapter lines", () => {
    expect(titles(plainText())).toEqual(["Chapter 1", "Arrival", "Epilogue"]);
  });

  const sections = manuscript("# Book\n\n## Prologue\n\nBefore.\n\n## Chapter One: Arrival\n\nA.\n\n## Chapter Twenty-One\n\nB.\n\n## Epilogue\n\nAfter.\n", { chapters: 4 });
  test("prologue and epilogue headings are chapters and spelled-out numbers leave titles", () => {
    expect(titles(sections())).toEqual(["Prologue", "Arrival", "Chapter 3", "Epilogue"]);
  });
});

describe("sweep fixes", () => {
  const sentences = manuscript("Chapter 1\n\nIt began.\n\nChapter 12 was the worst.\n\nEpilogue of his life, he thought, was near.\n\nChapter Nine Lives of a Cat\n\nCHAPTER TWO: Arrival\n\nNext.\n\nEpilogue\n\nEnd.\n", { chapters: 3, extension: "txt" });
  test("plain-text import leaves sentences that start like headings alone", () => {
    expect(titles(sentences())).toEqual(["Chapter 1", "Arrival", "Epilogue"]);
    expect(sentences().chapters[0].file).toContain("Chapter 12 was the worst.");
  });

  const attributes = manuscript("# Chapter 1: Arrival {#arrival .unnumbered}\n\nShe walked on --- faster now -- then stopped.\n\n---\n\nAfter the break `a--b`.\n");
  const scrivener = manuscript("Chapter 1:\n\n\tFirst paragraph.\n\n\tSecond paragraph.\n\nPrologue:\n\nEarlier.\n", { chapters: 2, extension: "txt" });
  test("import cleans Pandoc and Scrivener conventions", () => {
    const [arrival] = attributes().chapters;
    expect(arrival.title).toBe("Arrival");
    expect(arrival.file).toContain("She walked on — faster now – then stopped.");
    expect(arrival.text).toContain("\n---\n");
    expect(arrival.file).toContain("`a--b`");
    expect(titles(scrivener())).toEqual(["Chapter 1", "Prologue"]);
    expect(scrivener().chapters[0].file).toContain("\nSecond paragraph.");
  });

  const codeAndComments = manuscript("# Chapter 1: One\n\nText <!-- a -- note --> more -- then.\n\n```\nx -- y\n```\n");
  test("import leaves comments and fenced code alone when converting dashes", () => {
    const prose = codeAndComments().chapters[0].file;
    expect(prose).toContain("Text <!-- a -- note --> more – then.");
    expect(prose).toContain("x -- y");
  });

  const protectedDashes = manuscript([
    "# Chapter 1: One",
    "",
    "See [the site](https://example.com/a--b) and https://x.org/--flag now -- then.",
    "",
    "| a | b |",
    "|---|---|",
    "",
    "    indented -- code",
    "",
    "End -- here <!-- note -- unclosed"
  ].join("\n"));
  test("import dash conversion leaves URLs, tables, indented code, and unclosed comments", () => {
    const text = protectedDashes().chapters[0].file;
    expect(text).toContain("(https://example.com/a--b)");
    expect(text).toContain("https://x.org/--flag now – then.");
    expect(text).toContain("|---|---|");
    expect(text).toContain("    indented -- code");
    expect(text).toContain("End – here <!-- note -- unclosed");
  });

  const continuation = manuscript("# Chapter 1: One\n\n- Item one\n\n    Continued -- still prose.\n\nWrite to mailto:someone--x@example.com today.\n");
  test("import converts dashes in list continuations and leaves mailto addresses", () => {
    const text = continuation().chapters[0].file;
    expect(text).toContain("    Continued – still prose.");
    expect(text).toContain("mailto:someone--x@example.com");
  });

  test("import refuses a folder that is already a story project", () => {
    const { cwd, root } = importedTwice(bareTwice);
    expect(() => importManuscript({ source: root, title: "Again", cwd, dir: "again" })).toThrow("is already a story project");
  });
});

test("orders Unicode decimal digits numerically within filenames", () => {
  for (const digits of ["０１２", "٠١٢", "०१२", "𝟘𝟙𝟚"]) {
    const [zero, one, two] = digits;
    const names = [one, two, one + zero].map((number) => `第${number}章.txt`);
    expect([...names].reverse().sort(compareImportNames)).toEqual(names);
  }
});

describe("import manuscript boundaries", () => {
  function draft(text) {
    const cwd = makeTempDir();
    fs.writeFileSync(path.join(cwd, "draft.md"), text);
    return importManuscript({ cwd, source: "draft.md", title: "Draft" });
  }

  test("comments do not suggest names", () => {
    expect(draft("# Chapter 1\n\nThe door opened.\n\n<!-- so Mara goes here, then Mara again, and Mara once more -->").candidates).toEqual([]);
  });

  for (const metadata of ["título: La sal\n---", "title: Salt\n..."]) {
    test(`removes frontmatter with ${metadata}`, () => {
      expect(draft(`---\n${metadata}\n\n# Chapter 1\n\nHola.`).chapters).toBe(1);
    });
  }

  for (const opening of ["<!-- draft -->\n# Salt", "# Salt\n\n---", "<!-- draft -->\n# Salt\n\n***"]) {
    test(`keeps only notes before chapter one in ${opening}`, () => {
      const result = draft(`${opening}\n\n## Chapter 1: The Well\n\nA.`);
      expect(result.chapters).toBe(1);
      expect(chapterText(result.root, 1).trim()).toBe(opening.startsWith("<") ? "<!-- draft -->\n\nA." : "A.");
    });
  }

  test("keeps typed indents in split, single and copied chapters", () => {
    for (const prefix of ["# Chapter 1", "# Night", "", "---\nnumber: 1\n---\n## Chapter Text"]) {
      expect(chapterText(draft(`${prefix}\n\n　彼は走った。`).root, 1)).toContain("\n　彼は走った。");
    }
  });

  test("an unclosed comment leaves later chapters visible", () => {
    expect(draft("# Chapter 1\n\nA. <!-- fix this\n\n# Chapter 2\n\nB.").chapters).toBe(2);
  });

  test("a chapters folder omits its registry", () => {
    const { root } = draft("# Chapter 1: The Bell\n\nA.");
    const copy = importManuscript({ cwd: path.dirname(root), source: path.join(root, "chapters"), title: "Copy" });
    expect(titles(scanProject(copy.root))).toEqual(["The Bell"]);
  });

  test("recognises emphasised and indented headings", () => {
    const { root } = draft("# *Prologue*\n\nA.\n\n# **Chapter 1: The Well**\n\nB.\n\n   ## Chapter 2: Salt\n\nC.\n\n    # Chapter 3");
    expect(titles(scanProject(root))).toEqual(["Prologue", "The Well", "Salt"]);
    expect(chapterText(root, 3)).toContain("# Chapter 3");
  });

  test("stores plain titles without comments", () => {
    const { root } = draft("# Chapter 1: Don\\'t Look <!-- retitle? -->\n\nA.\n\n# Chapter 2: The *Mary Rose*\n\nB.");
    expect(titles(scanProject(root))).toEqual(["Don't Look", "The Mary Rose"]);
  });

  test("a multiline note on a heading stays private when the heading becomes a title", () => {
    const note = "<!-- retitle?\n# Chapter 3: Spoiler -->";
    const result = draft(`# Chapter 1: Bell ${note}\n\nA.\n\n# Chapter 2: Salt\n\nB.`);
    expect(titles(scanProject(result.root))).toEqual(["Bell", "Salt"]);
    expect(result.words).toBe(2);
    expect(chapterText(result.root, 1)).toContain(note);
  });

  test("a chapter key alone does not turn a manuscript into a copied chapter", () => {
    const { root } = draft("---\nstatus: draft\n---\n<!-- ## Outline -->\n# Chapter 1: Bell\n\nA.\n\n# Chapter 2: Salt\n\nB.");
    expect(titles(scanProject(root))).toEqual(["Bell", "Salt"]);
  });

  for (const boundary of ["## Outline\n\n1. Spoiler\n\n---", "  ## chapter text ##"]) {
    test(`reads copied chapter prose after ${boundary}`, () => {
      const result = draft(`---\nnumber: 1\ntitle: Bell\n---\n# Chapter 1: Bell\n\n${boundary}\n\nThe bell was ringing.`);
      expect(result.chapters).toBe(1);
      expect(result.words).toBe(4);
      expect(chapterText(result.root, 1).trim()).toBe("The bell was ringing.");
      expect(result.warnings).toEqual([]);
    });
  }

  test("opening prose before one interlude does not replace chapter metadata", () => {
    const { root } = draft("---\ntitle: Arrival\nnumber: 1\n---\n## Outline\n- beat\n\n---\n\nProse.\n\n## Interlude\nMore.");
    expect(titles(scanProject(root))).toEqual(["Arrival"]);
    expect(chapterText(root, 1)).toContain("## Interlude");
  });

  for (const boundary of ["## Chapter Text", "## Outline\n- beat\n\n---"]) {
    test(`keeps the chapter's own heading note above ${boundary.split("\n")[0]}`, () => {
      const { root } = draft(`---\ntitle: Bell\nnumber: 1\n---\n# Chapter 1: Bell <!-- note -->\n${boundary}\n\nA.`);
      expect(chapterText(root, 1).trim()).toBe("<!-- note -->\n\nA.");
    });
  }

  test("an interlude within a copied chapter keeps its author and title", () => {
    const { root } = draft("---\ntitle: Arrival\nnumber: 1\nauthor: Ana\n---\n# Chapter 1: Arrival\n## Outline\n- beat\n\n---\n\nProse.\n\n## Interlude\nMore.");
    const project = scanProject(root);
    expect(titles(project)).toEqual(["Arrival"]);
    expect(project.chapters[0].frontmatter.author).toContain("Ana");
    expect(chapterText(root, 1)).toContain("## Interlude");
  });

  test("nested headings keep Markdown precedence over plain chapter lines", () => {
    const { root } = draft("---\ntitle: Arrival\nnumber: 1\nauthor: Ana\n---\n# Chapter 1: Arrival\n## Outline\n- beat\n\n---\n\nA.\n\n## Interlude\n\nChapter 2\n\nB.");
    expect(titles(scanProject(root))).toEqual(["Arrival"]);
    expect(chapterText(root, 1)).toContain("Chapter 2");
  });

  test("an inferred heading keeps its editorial note", () => {
    const { root } = draft("---\nstatus: draft\n---\n# Prologue <!-- note -->\n## Outline\n- beat\n\n---\n\nA.");
    expect(chapterText(root, 1).trim()).toBe("<!-- note -->\n\nA.");
  });

  test("a copied heading keeps the whole multiline note", () => {
    const result = draft("---\ntitle: Bell\nnumber: 1\n---\n# Chapter 1: Bell <!-- retitle?\nmaybe Salt -->\n## Chapter Text\n\nA.");
    expect(chapterText(result.root, 1).trim()).toBe("<!-- retitle?\nmaybe Salt -->\n\nA.");
    expect(result.warnings).toEqual([]);
  });

  for (const heading of ["# Chapter 2: Interlude", "# Epilogue"]) {
    test(`a sibling ${heading} still starts a chapter after an outline`, () => {
      const { root } = draft(`---\ntitle: Arrival\nnumber: 1\n---\n# Chapter 1: Arrival\n## Outline\n- beat\n\n---\n\nA.\n\n${heading}\nB.`);
      expect(titles(scanProject(root))).toEqual(["Arrival", heading.endsWith("Interlude") ? "Interlude" : "Epilogue"]);
    });
  }

  test("reports unused text after a multiline heading comment", () => {
    const result = draft("---\ntitle: Bell\nnumber: 1\n---\n# Chapter 1: Bell <!-- retitle?\nmaybe Salt --> Keep this sentence.\n## Chapter Text\n\nA.");
    expect(chapterText(result.root, 1).trim()).toBe("<!-- retitle?\nmaybe Salt -->\n\nA.");
    expect(result.warnings[0].message).toContain("Keep this sentence.");
  });

  for (const heading of ["## Interlude", "# Chapter 2: Salt"]) {
    test(`a titled chapter keeps ${heading} after its opening outline`, () => {
      const { root } = draft(`---\ntitle: Arrival\nnumber: 1\n---\n## Outline\n- beat\n\n---\n\n${heading}\n\nA.`);
      const [chapter] = scanProject(root).chapters;
      expect(chapter.frontmatter.numbered).not.toBe(false);
      expect(chapterText(root, 1).trim()).toBe(`${heading}\n\nA.`);
    });
  }

  test("uniformly indented metadata stays outside the prose", () => {
    const { root } = draft("---\n  title: Bell\n  author: Ana\n---\n\nA.");
    expect(chapterText(root, 1).trim()).toBe("A.");
  });

  test("a single heading after an opening outline supplies missing chapter fields", () => {
    const { root } = draft("---\nstatus: draft\n---\n## Outline\n- beat\n\n---\n\n# Prologue\n\nA.");
    expect(scanProject(root).chapters[0].frontmatter).toMatchObject({ title: "Prologue", numbered: false });
    expect(chapterText(root, 1).trim()).toBe("A.");
  });

  test("keeps indented opening prose between a scene break and ellipsis", () => {
    const { root } = draft("---\n　The bell rang.\n...\n\nA.");
    expect(chapterText(root, 1)).toContain("　The bell rang.");
  });

  test("splits chapters after an opening outline with chapter metadata", () => {
    const { root } = draft("---\nstatus: draft\n---\n## Outline\n- beat\n\n---\n\n# Chapter 1: Bell\nA.\n# Chapter 2: Salt\nB.");
    expect(titles(scanProject(root))).toEqual(["Bell", "Salt"]);
    expect(chapterText(root, 1).trim()).toBe("A.");
  });

  test("a heading on the closing line of a comment stays private", () => {
    const note = "<!-- note\n## Chapter 2 -->";
    const { root } = draft(`# Chapter 1: Bell\nA.\n${note}\nB.`);
    expect(titles(scanProject(root))).toEqual(["Bell"]);
    expect(chapterText(root, 1)).toContain(note);
  });

  test("keeps editorial notes from chapter headings in prose", () => {
    const { root } = draft("# Chapter 1 <!-- editorial note -->\n\nA.\n\nChapter 2: Salt <!-- second -->\n===\n\nB.");
    expect(titles(scanProject(root))).toEqual(["Chapter 1", "Salt"]);
    expect(chapterText(root, 1)).toContain("<!-- editorial note -->");
    expect(chapterText(root, 2)).toContain("<!-- second -->");
  });

  test("keeps manuscript chapters before a trailing outline", () => {
    const { root } = draft("---\nstatus: draft\n---\n# Chapter 1\nProse.\n# Chapter 2\nMore.\n## Outline\n- beat");
    expect(titles(scanProject(root))).toEqual(["Chapter 1", "Chapter 2"]);
    expect(chapterText(root, 1).trim()).toBe("Prose.");
    expect(chapterText(root, 2).trim()).toBe("More.");
  });

  test("keeps a single chapter before a divider when another chapter follows", () => {
    const { root } = draft("---\nstatus: draft\n---\n# Chapter 1\nA.\n## Outline\n- beat\n\n---\n\n# Chapter 2\nB.");
    expect(titles(scanProject(root))).toEqual(["Chapter 1", "Chapter 2"]);
    expect(chapterText(root, 1).trim()).toBe("A.");
  });

  test("keeps chapters on both sides of an outline divider", () => {
    const { root } = draft("---\nstatus: draft\n---\n# Chapter 1\nA.\n# Chapter 2\nB.\n## Outline\n- beat\n\n---\n\n# Chapter 3\nC.");
    expect(titles(scanProject(root))).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
    expect(chapterText(root, 2).trim()).toBe("B.");
  });

  test("a copied outline keeps explicit fields and warns about notes before the divider", () => {
    const result = draft("---\ntitle: The Bell\nnumbered: true\n---\n# Prologue\n\nMemo.\n\n## Outline\n- beat\n\n---\n\nA.");
    const [chapter] = scanProject(result.root).chapters;
    expect(chapter.frontmatter.title).toBe("The Bell");
    expect(chapter.frontmatter.numbered).not.toBe(false);
    expect(result.warnings[0].message).toContain("2 lines above ## Outline were not imported");
    expect(chapterText(result.root, 1).trim()).toBe("A.");
  });

  test("reports notes skipped before a copied outline", () => {
    const result = draft("---\nnumber: 1\ntitle: Bell\n---\n# Chapter 1: Bell\nNote.\n## Outline\n- beat\n\n---\n\nA.");
    expect(result.warnings[0].message).toContain('1 line above ## Outline was not imported (first "Note." at line 6)');
    expect(chapterText(result.root, 1).trim()).toBe("A.");
  });

  for (const body of ["## Outline\n- beat\n\n---\n\nA.", "A.\n\n## Outline\n- beat"]) {
    for (const title of ["Arrival", "Prologue"]) {
      test(`uses the ${title} heading for missing chapter fields with ${body}`, () => {
        const result = draft(`---\nstatus: draft\n---\n# ${title}\n\n${body}`);
        const [chapter] = scanProject(result.root).chapters;
        expect(chapter.frontmatter.title).toBe(title);
        expect(chapter.frontmatter.numbered === false).toBe(title === "Prologue");
        expect(chapterText(result.root, 1).trim()).toBe("A.");
        expect(result.warnings).toEqual([]);
      });
    }

    test(`frontmatter wins over a stale heading with ${body}`, () => {
      const result = draft(`---\ntitle: The Bell\nnumber: 1\nnumbered: false\nauthor: Ana Writer\n---\n# Chapter 1: Old Name\n\n${body}`);
      const [chapter] = scanProject(result.root).chapters;
      expect(chapter.frontmatter).toMatchObject({ title: "The Bell", numbered: false, author: "Ana Writer" });
      expect(chapterText(result.root, 1).trim()).toBe("A.");
    });
  }

  test("cleaning heading hashes scales with internal whitespace", () => {
    expectLinearTime(cleanHeadingText, (length) => "Bell" + " ".repeat(length) + "Salt");
  });

  for (const title of ["Bell--Salt", "Bell---Salt", "\\[Redacted](https://example.test)", "The *Real* One __init__ C:\\[x] &amp;", "Bell <!-- x -->", "Bell #", "Bell {#x}", "Bell {.unnumbered}"]) {
    test(`round-trips literal Markdown chapter title ${title} through export`, () => {
      const { root } = draft("# Chapter 1: Bell\n\nA.");
      const file = path.join(root, "chapters", "chapter-01.md");
      fs.writeFileSync(file, chapterFile(root, 1).replace("title: Bell", "title: " + JSON.stringify(title)));
      const { outFile } = exportManuscript(root);
      if (title.includes("Redacted")) expect(fs.readFileSync(outFile, "utf8")).not.toContain("[Redacted](");
      const copy = importManuscript({ cwd: path.dirname(root), source: outFile, title: "Copy" });
      const project = scanProject(copy.root);
      expect(titles(project)).toEqual([title]);
      expect(project.chapters[0].frontmatter.numbered).not.toBe(false);
    });
  }

  for (const indent of ["  ", ""]) {
    test(`reads authors in a list indented by ${indent.length} beside a Unicode key`, () => {
      const cwd = makeTempDir();
      fs.writeFileSync(path.join(cwd, "book.md"), `---\ntítulo: Sal\nauthor:\n${indent}- Ana Writer\n${indent}- Ben Other\nstatus: draft\n---\n# Chapter 1\n\nA.`);
      const result = importManuscript({ cwd, source: "book.md", title: "Book", bylines: true });
      expect(scanProject(result.root).chapters[0].frontmatter.author).toEqual(["Ana Writer", "Ben Other"]);
    });
  }

  test("escaped punctuation at the end of a heading stays literal", () => {
    const { root } = draft("# Chapter 1: Bell \\{.unnumbered}\n\nA.\n\n# Chapter 2: Salt \\#\n\nB.");
    const project = scanProject(root);
    expect(titles(project)).toEqual(["Bell {.unnumbered}", "Salt #"]);
    expect(project.chapters[0].frontmatter.numbered).not.toBe(false);
  });

  test("skips sections with only typed spaces", () => {
    const { root } = draft("# Chapter 1: Spacer\n\n　\u00a0\n\n# Chapter 2: Bell\n\n　A.");
    expect(titles(scanProject(root))).toEqual(["Bell"]);
    expect(chapterText(root, 1)).toContain("　A.");
  });

  for (const header of ["---\ntítulo: Sal\nauthor: Ana Writer\n---", "---\nauthor: Ana Writer\n...", "<!-- note -->\n# Salt\n\nBy Ana Writer"]) {
    test(`reads the byline in ${header}`, () => {
      const cwd = makeTempDir();
      fs.writeFileSync(path.join(cwd, "book.md"), header + "\n\n# Chapter 1: Bell\n\nA.");
      const result = importManuscript({ cwd, source: "book.md", title: "Book", bylines: true });
      expect(scanProject(result.root).chapters.map((chapter) => chapter.frontmatter.author)).toEqual(["Ana Writer"]);
    });
  }

  test("reads attributes before trailing comments on emphasised setext headings", () => {
    const { root } = draft("**Chapter 1: Bell** {.unnumbered} <!-- note -->\n===\n\nA.");
    expect(scanProject(root).chapters[0].frontmatter.numbered).toBe(false);
    expect(titles(scanProject(root))).toEqual(["Bell"]);
  });

  for (const format of ["docx", "epub"]) {
    test(`round-trips literal punctuation through ${format}`, () => {
      const { root } = draft("# Chapter 1: [Redacted]\n\nA.");
      const cwd = path.dirname(root);
      const source = path.join(cwd, `book.${format}`);
      expect(invoke(cwd, ["build", root, "--format", format, "--out", source]).code).toBe(0);
      const copy = importManuscript({ cwd, source, title: "Copy" });
      expect(titles(scanProject(copy.root))).toEqual(["[Redacted]"]);
    });
  }
});

test("import matches style lists and names across accent encodings", () => {
  const pack = withStyleLists(languagePack("de"), {
    "add-words": [
      { determiners: "dé".normalize("NFD") },
      { "relative-words": "dé".normalize("NFD") },
      { "noun-suffixes": "ité".normalize("NFD") },
      { "title-words": "pré".normalize("NFD") },
      { "candidate-stopwords": "Pré".normalize("NFD") }
    ]
  });
  for (const form of ["NFC", "NFD"]) {
    expect(extractNameCandidates("mit dé alten Baum. ".repeat(3).normalize(form), pack)).toEqual([]);
    expect(extractNameCandidates(("Dé Cité. " + "mit Cité. ".repeat(4)).normalize(form), pack)).toEqual([]);
    expect(extractNameCandidates("hier, dé Baum. ".repeat(3).normalize(form), pack)).toEqual([{ name: "Baum", count: 3 }]);
    expect(extractNameCandidates(("Pré Baum. " + "dé Baum. ".repeat(3)).normalize(form), pack)).toEqual([{ name: "Baum", count: 4 }]);
    expect(extractNameCandidates("mit Émile. ".repeat(3).normalize(form), pack)).toEqual([{ name: "Émile", count: 3 }]);
  }
});
