import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { divideFootnotes as divide, separateFootnotes } from "../src/footnotes.js";
import { chapterProse, footnoteUses, splitFootnotes, withoutFootnotes } from "../src/markdown.js";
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

  test.each(["[sic]", "[^other]", "[Homer](https://example.com).", "(https://example.com)."])("a marker after %s keeps its note", (prefix) => {
    const text = `${prefix}[^1]`;
    const note = "[^1]: second";
    expect(footnoteUses(text).markers.at(-1)).toEqual({ label: "1", line: 0 });
    expect(separate("A.[^1]\n\n[^1]: first", `${text}\n\n${note}`)[1]).toBe(`${prefix}[^2]\n\n[^2]: second`);
    expect(divide(text, `Elsewhere.\n\n${note}`).halves[0]).toContain(note);
  });

  test("merging preserves destinations joined by comments and renumbers only prose", () => {
    const links = "[x](foo<!--x-->[^1]bar) [y]<!--a\nb-->(url[^1]) <https://example.com/<!--x-->[^1]>";
    // An escaped comment opener is literal, so its following marker is visible.
    const prose = (number) => `${links} \\<!--x-->[^${number}] [^<!--x-->1][^${number}]\n\n[^${number}]: Other`;
    expect(footnoteUses(prose(1)).markers).toEqual([{ label: "1", line: 1 }, { label: "1", line: 1 }]);
    expect(separate("A.[^1]\n\n[^1]: First", prose(1))[1]).toBe(prose(2));
  });

  test("unmatched backticks in separate paragraphs cannot hide a footnote", () => {
    const text = "First ` here.\n\nMiddle.[^1]\n\nLast ` here.\n\n[^1]: second";
    expect(footnoteUses(text).markers).toEqual([{ label: "1", line: 2 }]);
    expect(withoutFootnotes(text)).not.toContain("[^1]");
    expect(separate("A.[^1]\n\n[^1]: first", text)[1]).toBe(text.replaceAll("[^1]", "[^2]"));
    expect(footnoteUses("A ` b\n# H [^1] ` c").markers).toEqual([]);
    expect(footnoteUses("One `long\ncode [^1]` span.").markers).toEqual([]);
  });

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

  test("any number of texts without the note share one that no marker used", () => {
    expect(separate("A.[^Note]", "B.\n\n[^NOTE]: b", "C.[^note]", "D.[^note]\n\n[^note]: d")).toEqual(["A.[^Note]", "B.\n\n[^NOTE]: b", "C.[^note]", "D.[^note-2]\n\n[^note-2]: d"]);
    expect(separate("A.\n\n[^1]: a", "B.[^1]", "C.[^1]")).toEqual(["A.\n\n[^1]: a", "B.[^1]", "C.[^1]"]);
  });

  test("a new label is free and never too long to be read", () => {
    const high = "A.[^999999999] B.[^1000000000]\n\n[^999999999]: a\n[^1000000000]: b";
    expect(separate(high, "C.[^999999999]\n\n[^999999999]: c")[1]).toBe("C.[^1000000001]\n\n[^1000000001]: c");
    const long = `${"n".repeat(996)}🌊n`;
    const [, second] = separate(`A.[^${long}]\n\n[^${long}]: a`, `B.[^${long}]\n\n[^${long}]: b`);
    const label = `${"n".repeat(996)}-2`;
    expect(second).toBe(`B.[^${label}]\n\n[^${label}]: b`);
  });

  test("stays linear over many chapters", () => {
    expectLinearGrowthFresh((size) => {
      const texts = Array.from({ length: size }, () => "A.[^1] B.[^n]\n\n[^1]: a\n[^n]: b");
      const elapsed = startTimer();
      separateFootnotes(texts, 0);
      return elapsed();
    }, 8000);
  }, 60000);
});

describe("divideFootnotes", () => {
  test("a removed comment can precede a quote but cannot end an HTML block", () => {
    const quoted = "<!-- check --> > [^1]: First";
    expect(footnoteUses(quoted).definitions).toEqual([{ label: "1", line: 0 }]);
    expect(splitFootnotes(chapterProse(quoted)).notes.size).toBe(1);
    expect(divide("A.[^1]", "B.\n\n" + quoted).halves[0]).toContain(quoted);
    expect(footnoteUses("<div>\n<!-- a\nb --> [^1]: x\n</div>").definitions).toEqual([]);
  });

  test("comment chains preserve quote markers, indentation and prose", () => {
    for (const opening of ["> <!-- check\n> this -->", "<!-- a --> <!-- b --> <!-- c\nd -->"]) {
      const text = opening + " [^1]: First";
      expect(footnoteUses(text).definitions).toEqual([{ label: "1", line: 1 }]);
      expect(divide("A.[^1]", "B.\n\n" + text).lost).toBe("1");
    }
    expect(footnoteUses("[^1]: One <!-- a\n-->[^2]: two").markers).toEqual([]);
    expect(footnoteUses("A <!-- first\n--> <!-- next\n-->[^1]: Sing.").definitions).toEqual([]);
  });

  test("chained comments take linear time", () => {
    expectLinearGrowthFresh((size) => {
      const text = "<!-- x\n" + "--> [^1] <!-- x\n".repeat(size) + "-->";
      const elapsed = startTimer();
      footnoteUses(text);
      return elapsed();
    }, 4000);
  }, 60000);

  const divideFootnotes = (first, second) => divide(first, second).halves;

  test("puts each note with its marker, and one both halves use in both", () => {
    expect(divideFootnotes("A.[^1] B.[^3]\n", "C.[^2] D.[^3]\n\n[^1]: one\n[^2]: two\n[^3]: three\nwrapped\n")).toEqual([
      "A.[^1] B.[^3]\n\n[^1]: one\n[^3]: three\nwrapped\n",
      "C.[^2] D.[^3]\n\n[^2]: two\n[^3]: three\nwrapped\n"
    ]);
    expect(divideFootnotes("A.[^1]\n\n[^2]: two\n\n[^1]: one\n", "C.[^2]\n")).toEqual(["A.[^1]\n\n[^1]: one\n", "C.[^2]\n\n[^2]: two\n"]);
  });

  test("a wrapped comment cannot turn a prose marker into a definition or end a code span", () => {
    const text = "As Homer says <!-- check\nquote --> [^1]: Sing.";
    expect(footnoteUses(text)).toEqual({ definitions: [], markers: [{ label: "1", line: 1 }] });
    expect(divide(text, "B.\n\n[^1]: Iliad").halves[0]).toContain("[^1]: Iliad");
    expect(footnoteUses("    <!-- check\nquote --> [^1]: Sing.").definitions).toEqual([]);
    expect(footnoteUses("One `code <!-- a\nb -->\n[^1]` end. [^2]").markers).toEqual([{ label: "2", line: 2 }]);
  });

  test("a multiline comment before a definition is preserved on merge and blocks an unsafe split", () => {
    const note = "<!-- check\nthis --> <!-- date --> [^1]: First";
    expect(footnoteUses(note).definitions).toEqual([{ label: "1", line: 1 }]);
    expect(separateFootnotes(["A.[^1]\n\n[^1]: Older", "B.[^1]\n\n" + note], 0)[1])
      .toBe("B.[^2]\n\n" + note.replace("[^1]", "[^2]"));
    expect(divide("A.[^1]\n", "B.\n\n" + note).lost).toBe("1");
  });

  test("a leading comment moves with the definition and keeps the label offset", () => {
    const note = "<!-- check [^old] --> [^1]: Once in 1822.";
    expect(divideFootnotes("A.[^1]\n", "B.\n\n" + note)[0]).toContain(note);
    expect(separateFootnotes(["A.[^1]\n\n[^1]: First", "B.[^1]\n\n" + note], 0)[1])
      .toBe("B.[^2]\n\n<!-- check [^old] --> [^2]: Once in 1822.");
    expect(footnoteUses("    " + note).definitions).toEqual([]);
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

  test("leaves unused notes, and says when a marker would lose its note", () => {
    const unused = ["A. [^x]\n", "B.\n\n[^1]: one\n"];
    expect(divideFootnotes(...unused)).toEqual(unused);
    const comment = ["A.[^1]\n", "B.\n\n[^1]: one <!-- a\n\nb -->\n"];
    expect(divide(...comment)).toEqual({ halves: comment, lost: "1" });
    const unclosed = ["A.\n\n[^Note]: one\n", "B.[^note]\n\n<!-- todo\n"];
    expect(divide(...unclosed)).toEqual({ halves: unclosed, lost: "Note" });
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

  test("split refuses a half that would hold only a note no marker uses", () => {
    const root = book("One.[^1]\n\n* * *\n\n[^1]: Note.\n[^2]: Stray.\n");
    expect(() => splitChapter(root, { id: "chapter-01", at: "1" })).toThrow("so the new chapter would be empty");
    const early = book("[^9]: Stray.\n\nThe tide turned.\n");
    expect(() => splitChapter(early, { id: "chapter-01", at: "The tide" })).toThrow("so nothing would stay in it");
  });

  test("split refuses a half that would hold only the other's notes", () => {
    const root = book("First.[^1]\n\n* * *\n\n[^1]: One.\n");
    const before = body(root, "chapter-01");
    expect(() => splitChapter(root, { id: "chapter-01", at: "1" })).toThrow("so the new chapter would be empty");
    expect(body(root, "chapter-01")).toBe(before);
  });

  test("split refuses to part a marker from its note", () => {
    const root = book("First.\n\n[^1]: One.\n\n* * *\n\nSecond.[^1]\n\n<!-- never closed\n");
    const before = body(root, "chapter-01");
    expect(() => splitChapter(root, { id: "chapter-01", at: "1" })).toThrow("Cannot split chapter-01: footnote [^1] cannot go with its marker");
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
