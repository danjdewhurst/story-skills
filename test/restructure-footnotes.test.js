import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { divideFootnotes, separateFootnotes } from "../src/footnotes.js";
import { chapterProse, footnoteUses } from "../src/markdown.js";
import { parseFrontmatter } from "../src/frontmatter.js";
import { createStoryProject, mergeChapters, splitChapter } from "../src/story.js";
import { expectLinearGrowthFresh, makeTempDir, startTimer, writeMarkdown } from "./helpers.js";

function book(...chapters) {
  const root = createStoryProject({ cwd: makeTempDir(), title: "Notes" }).root;
  chapters.forEach((text, index) => {
    const number = index + 1;
    writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: C${number}\nnumber: ${number}\nstatus: draft`, `# Chapter ${number}: C${number}\n\n## Chapter Text\n\n${text}`);
  });
  return root;
}

function body(root, id) {
  return parseFrontmatter(fs.readFileSync(path.join(root, "chapters", `${id}.md`), "utf8")).body;
}

function prose(root, id) {
  return chapterProse(body(root, id)).trim();
}

describe("separateFootnotes", () => {
  const separate = (...texts) => separateFootnotes(texts, 0);

  test("gives a later text's clashing numbers the next free ones, markers and definitions alike", () => {
    expect(separate("A.[^1] B.[^2]\n\n[^1]: a\n[^2]: b", "C.[^1] D.[^2] E.[^1]\n\n[^1]: c\n[^2]: d", "F.[^1]\n\n[^1]: f")).toEqual([
      "A.[^1] B.[^2]\n\n[^1]: a\n[^2]: b",
      "C.[^3] D.[^4] E.[^3]\n\n[^3]: c\n[^4]: d",
      "F.[^5]\n\n[^5]: f"
    ]);
  });

  test("gives any other label a suffix no text uses, in any letter case", () => {
    expect(separate("A.[^Note] B.[^note-2]\n\n[^note]: a\n[^note-2]: b", "C.[^NOTE]\n\n[^Note]: c", "D.[^note]\n\n[^note]: d")).toEqual([
      "A.[^Note] B.[^note-2]\n\n[^note]: a\n[^note-2]: b",
      "C.[^Note-3]\n\n[^Note-3]: c",
      "D.[^note-4]\n\n[^note-4]: d"
    ]);
  });

  test("leaves labels that do not clash, and text that only looks like a marker", () => {
    const first = "A.[^1]\n\n[^1]: a";
    expect(separate(first, "B.[^2]\n\n[^2]: b")).toEqual([first, "B.[^2]\n\n[^2]: b"]);
    expect(separate(first, "B.[^1] `[^1]` <!-- [^1] -->\n\n```\n[^1]\n```\n\n> [^1]: b")[1]).toBe("B.[^2] `[^1]` <!-- [^1] -->\n\n```\n[^1]\n```\n\n> [^2]: b");
    expect(separate("A.[^1]", "B.[^1]")).toEqual(["A.[^1]", "B.[^1]"]);
  });

  test("a marker without a note never takes a used note of another text, but gets back an unused one", () => {
    expect(separate("A.[^1]\n\n[^1]: a", "B.[^1]")[1]).toBe("B.[^2]");
    expect(separate("A.[^1]", "B.[^1]\n\n[^1]: b")[1]).toBe("B.[^2]\n\n[^2]: b");
    expect(separate("A.[^1]", "B.\n\n[^1]: a")[1]).toBe("B.\n\n[^1]: a");
    expect(separate("A.\n\n[^1]: b", "B.[^1]")[1]).toBe("B.[^1]");
  });

  test("stays linear over many chapters", () => {
    expectLinearGrowthFresh((size) => {
      const texts = Array.from({ length: size }, () => "A.[^1] B.[^2]\n\n[^1]: a\n[^2]: b");
      const elapsed = startTimer();
      separateFootnotes(texts, 0);
      return elapsed();
    }, 20000);
  }, 60000);
});

describe("divideFootnotes", () => {
  test("puts each note with its marker, and one both halves use in both", () => {
    expect(divideFootnotes("A.[^1] B.[^3]\n", "C.[^2] D.[^3]\n\n[^1]: one\n[^2]: two\n[^3]: three\nwrapped\n")).toEqual([
      "A.[^1] B.[^3]\n\n[^1]: one\n[^3]: three\nwrapped\n",
      "C.[^2] D.[^3]\n\n[^2]: two\n[^3]: three\nwrapped\n"
    ]);
    expect(divideFootnotes("A.[^1]\n\n[^2]: two\n\n[^1]: one\n", "C.[^2]\n")).toEqual(["A.[^1]\n\n[^1]: one\n", "C.[^2]\n\n[^2]: two\n"]);
  });

  test("adds a note below the notes a half ends with", () => {
    expect(divideFootnotes("A.[^1] B.[^2]\n\n[^1]: one\n", "C.\n\n[^2]: two\n")[0]).toBe("A.[^1] B.[^2]\n\n[^1]: one\n[^2]: two\n");
  });

  test("the definition builds use stays the first of its label", () => {
    expect(divideFootnotes("A.[^1]\n\n[^1]: used\n", "B.[^1]\n\n[^1]: spare\n")[1]).toBe("B.[^1]\n\n[^1]: used\n[^1]: spare\n");
  });

  test("a note taken from between two lines leaves them apart", () => {
    expect(divideFootnotes("A.[^1]\n", "B.\n[^1]: one\n---\nC. [^x]\n")[1]).toBe("B.\n\n---\nC. [^x]\n");
  });

  test("leaves unused notes, and a note a comment runs out of", () => {
    const unused = ["A. [^x]\n", "B.\n\n[^1]: one\n"];
    expect(divideFootnotes(...unused)).toEqual(unused);
    const comment = ["A.[^1]\n", "B.\n\n[^1]: one <!-- a\n\nb -->\n"];
    expect(divideFootnotes(...comment)).toEqual(comment);
  });
});

describe("split and merge with footnotes", () => {
  test("split keeps notes with their markers, in a file with CRLF line ends too, and merge joins them again", () => {
    for (const eol of ["\n", "\r\n"]) {
      const root = book("First.[^1]\n\n* * *\n\nSecond.[^2]\n\n[^1]: One.\n[^2]: Two.\n");
      const file = path.join(root, "chapters", "chapter-01.md");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/\n/g, eol), "utf8");
      splitChapter(root, { id: "chapter-01", at: "1" });
      expect(prose(root, "chapter-01")).toBe(["First.[^1]", "", "[^1]: One."].join(eol));
      expect(prose(root, "chapter-02")).toBe(["Second.[^2]", "", "[^2]: Two."].join(eol));
      mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
      expect(prose(root, "chapter-01")).toBe(["First.[^1]", "", "[^1]: One.", "", "* * *", "", "Second.[^2]", "", "[^2]: Two."].join(eol));
    }
  });

  test("split refuses a half that would hold only the other's notes", () => {
    const root = book("First.[^1]\n\n* * *\n\n[^1]: One.\n");
    const before = body(root, "chapter-01");
    expect(() => splitChapter(root, { id: "chapter-01", at: "1" })).toThrow("so the new chapter would be empty");
    expect(body(root, "chapter-01")).toBe(before);
  });

  test("merge keeps both chapters' notes", () => {
    const root = book("First.[^1]\n\n[^1]: One.\n", "Second.[^1]\n\n[^1]: Two.\n");
    mergeChapters(root, { id: "chapter-01", next: "chapter-02" });
    expect(prose(root, "chapter-01")).toBe("First.[^1]\n\n[^1]: One.\n\n* * *\n\nSecond.[^2]\n\n[^2]: Two.");
    const { definitions, markers } = footnoteUses(body(root, "chapter-01"));
    expect(definitions.map((entry) => entry.label)).toEqual(["1", "2"]);
    expect(markers.map((entry) => entry.label)).toEqual(["1", "2"]);
  });
});
