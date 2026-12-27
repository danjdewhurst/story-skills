import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  breaksParagraph,
  chapterHeading,
  chapterProse,
  characterCount,
  countTodoMarkers,
  countedText,
  extractSection,
  flattenHeadings,
  footnoteUses,
  splitFootnotes,
  isSceneBreakLine,
  kebabCase,
  maskLinkTargets,
  maskMarkup,
  outlineRunsIntoProse,
  plainLinks,
  proseStart,
  separateSceneBreaks,
  setextSceneBreakLines,
  softBreak,
  splitWords,
  titleCaseSlug,
  wordCount,
  scanComments,
  quotedFenceLines
} from "../src/markdown.js";
import { buildBook, computeWordCounts, createEntity, createStoryProject, exportManuscript, validateProject } from "../src/story.js";
import { backtickRuns, expectComparableTime, expectLinearGrowthFresh, startTimer, expectLinearTime, messages, reusableFixture, writeMarkdown } from "./helpers.js";

const emptyStory = reusableFixture("story-skills-", (cwd) => path.basename(createStoryProject({ cwd, title: "Bugs" }).root));

function newProject() {
  const { copy, value } = emptyStory();
  return path.join(copy, value);
}

const chapterStory = reusableFixture("story-skills-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "Bugs" });
  createEntity(root, { kind: "chapter", name: "One", number: 1 });
  return path.basename(root);
});

// A project with one empty chapter.
function chapterProject() {
  const { copy, value } = chapterStory();
  return path.join(copy, value);
}

function appendProse(root, file, prose) {
  fs.appendFileSync(path.join(root, file), `\n${prose}\n`);
}

function writeChapter(root, body, number = 1) {
  const file = path.join(root, "chapters", `chapter-${String(number).padStart(2, "0")}.md`);
  writeMarkdown(file, `title: One\nnumber: ${number}\nstatus: draft\nword-count: 0`, body);
}

function build(root, format) {
  return fs.readFileSync(buildBook(root, { format, out: `dist/book.${format}` }).outFile, "utf8");
}

describe("markdown utilities", () => {
  test("normalizes labels and counts prose words", () => {
    expect(kebabCase(" Sera's Last Ember! ")).toBe("seras-last-ember");
    expect(titleCaseSlug("seras-last-ember")).toBe("Seras Last Ember");
    expect(wordCount("# Title\n\nSera's [lost heir](x.md) `code` **returns**.")).toBe(6);
  });

  test("omits a chapter title that is blank or only repeats the number", () => {
    expect(chapterHeading(3, "Arrival")).toBe("Chapter 3: Arrival");
    expect(chapterHeading(3, "Chapter 3")).toBe("Chapter 3");
    expect(chapterHeading(3, "chapter 3")).toBe("Chapter 3");
    expect(chapterHeading(3, "")).toBe("Chapter 3");
    expect(chapterHeading(3, "Chapter 30")).toBe("Chapter 3: Chapter 30");
  });

  test("counts the visible text of links but not their targets or images", () => {
    expect(wordCount("She walked to [the old stone mill](../locations/mill.md) at dawn.")).toBe(9);
    expect(wordCount("A map ![harbor chart](map.png) hung there.")).toBe(4);
  });

  test("an escaped quote or parenthesis in a reference title adds no words", () => {
    for (const title of [String.raw`"Say \"yes\""`, String.raw`'She\'s here'`, String.raw`(At \(low\) tide)`]) {
      const text = `Read [the book][book].\n\n[book]: ../book/chapters/chapter-01.md ${title}`;
      expect(splitWords(text)).toEqual(["Read", "the", "book"]);
    }
  });

  test("masks link targets, URLs, HTML tags, and reference definitions, keeping link text, offsets, and line breaks", () => {
    const blank = (part) => part.replace(/[^\n]/g, "_");
    const text = [
      "![Ines](img/Ines.png) met [Ines](https://en.wikipedia.org/wiki/Ines_(name) \"Ines\") and [Ines][ines-ref].",
      "Write to <mailto:ines@example.com>, ines.achebe@example.com, or https://example.com/Ines today.",
      "<img src=\"img/Ines.png\" alt=\"Ines\"> <a href=\"Ines.html\">Ines</a> and [the map](",
      "maps/Ines.png \"Ines's",
      "map\").",
      "[Ines] and [Ines][] are defined; [Ruth] is not. [^1] is a note.",
      "",
      "[ines]: https://example.com/Ines \"Ines\"",
      "[p]:",
      "img/Ines.png",
      "'Ines'",
      "> [q]: img/Ines.png",
      "- item",
      "",
      "      [r]: img/Ines.png",
      "# Heading",
      "[s]: img/Ines.png",
      "[^1]: Ines wrote this.",
      "[Ines]: are you there?",
      "She read the log.",
      "[t]: Ines"
    ].join("\n");
    const { text: masked, references } = maskLinkTargets(text, "_");
    expect(masked.length).toBe(text.length);
    expect(masked.split("\n")).toEqual([
      `![Ines]${blank("(img/Ines.png)")} met [Ines]${blank("(https://en.wikipedia.org/wiki/Ines_(name) \"Ines\")")} and [Ines]${blank("[ines-ref]")}.`,
      `Write to ${blank("<mailto:ines@example.com>")}, ${blank("ines.achebe@example.com")}, or ${blank("https://example.com/Ines")} today.`,
      `${blank("<img src=\"img/Ines.png\" alt=\"Ines\">")} ${blank("<a href=\"Ines.html\">")}Ines${blank("</a>")} and [the map]_`,
      blank("maps/Ines.png \"Ines's"),
      `${blank("map\")")}.`,
      `[Ines] and [Ines]${blank("[]")} are defined; [Ruth] is not. [^1] is a note.`,
      "",
      blank("[ines]: https://example.com/Ines \"Ines\""),
      blank("[p]:"),
      blank("img/Ines.png"),
      blank("'Ines'"),
      blank("> [q]: img/Ines.png"),
      "- item",
      "",
      blank("      [r]: img/Ines.png"),
      "# Heading",
      blank("[s]: img/Ines.png"),
      "[^1]: Ines wrote this.",
      "[Ines]: are you there?",
      "She read the log.",
      "[t]: Ines"
    ]);
    // The text of a shortcut or collapsed reference whose label is defined,
    // a line that is not a definition included.
    const line = text.indexOf("[Ines] and");
    const question = text.indexOf("[Ines]: are");
    expect(references).toEqual([[line + 1, line + 5], [line + 12, line + 16], [question + 1, question + 5]]);
    // A line of nothing but the blank, as a masked comment leaves, ends a
    // paragraph; without a definition, a bracketed name is prose. The
    // default blank is a space.
    expect(maskLinkTargets("Text.\n_____\n[a]: b\n[a]").text).toBe("Text.\n_____\n      \n[a]");
    expect(maskLinkTargets("[Ines] (Ines) <Ines").text).toBe("[Ines] (Ines) <Ines");
    expect(maskLinkTargets("[a](b)")).toEqual({ text: "[a]   ", references: [] });
  });

  test("masks nested, escaped, and wrapped destinations, URLs with brackets, and titles on the next line", () => {
    const blank = (part) => part.replace(/[^\n]/g, "_");
    const mask = (text) => maskLinkTargets(text, "_").text;
    expect(mask("![map](images/a(b(c-Ines))) and [x](img/Ines\\(draft.png) end")).toBe(`![map]${blank("(images/a(b(c-Ines)))")} and [x]${blank("(img/Ines\\(draft.png)")} end`);
    expect(mask("![x](\n img/Ines.png) end")).toBe(`![x]${blank("(\n img/Ines.png)")} end`);
    expect(mask("See https://example.com/(Ines) and http://[::1]/Ines now.")).toBe(`See ${blank("https://example.com/(Ines)")} and ${blank("http://[::1]/Ines")} now.`);
    // Where an address ends in Chinese or Japanese text is a guess, so all of
    // it stays masked: a rename must never change an address.
    for (const address of ["https://example.org/A東京/Ines", "www.東京.jp/Ines", "Ines@東京.jp", "https://ja.wikipedia.org/wiki/東京（Ines）"]) {
      expect(mask(`見 ${address} Ines`)).toBe(`見 ${blank(address)} Ines`);
    }
    // A blank line ends the paragraph, and the destination with it.
    expect(mask("[a](Ines\n\nInes) and \\\\(x)")).toBe("[a](Ines\n\nInes) and \\\\(x)");
    expect(mask("[ref]: /url\n  \"Ines\"\n[Ines]:\n\n[Ines]")).toBe(`${blank("[ref]: /url\n  \"Ines\"")}\n[Ines]:\n\n[Ines]`);
    expect(maskLinkTargets("[Ines]:\n\n[Ines]").references).toEqual([]);
  });

  test("counts curly apostrophes, accents, and hyphenated words as single words", () => {
    expect(wordCount("don\u2019t stop")).toBe(2);
    expect(wordCount("na\u00efve caf\u00e9 \u00c9lodie")).toBe(3);
    expect(wordCount("well-known - list item\n\n---\n\nend")).toBe(4);
    expect(kebabCase("O\u2019Brien")).toBe("obrien");
    expect(kebabCase("O'Brien")).toBe("obrien");
  });

  test("Hebrew maqaf, geresh, and gershayim and Armenian marks inside a word join it", () => {
    expect(splitWords("בית־ספר צה״ל ג׳ירפה צה\"ל")).toEqual(["בית־ספר", "צה״ל", "ג׳ירפה", "צה\"ל"]);
    expect(splitWords("Ո՞վ է, Ո՛չ, Ո՜վ")).toEqual(["Ո՞վ", "է", "Ո՛չ", "Ո՜վ"]);
    // A `"` joins Hebrew letters only, as a typed gershayim.
    expect(splitWords("She said \"no\"yes")).toEqual(["She", "said", "no", "yes"]);
  });

  test("footnote markers, entities, HTML tags, reference definitions, and task boxes are not words", () => {
    // A footnote's own text is a note, not the text, so it does not count.
    expect(splitWords("The end.[^1] Then[^note] more.\n\n[^1]: A note counts.")).toEqual(["The", "end", "Then", "more"]);
    expect(splitWords("Tom &amp; Jerry don&rsquo;t pay caf&eacute; prices&#8202;&mdash;&#X2014;today&nbsp;now &alpha;&AMP;&ast;"))
      .toEqual(["Tom", "Jerry", "don\u2019t", "pay", "caf\u00e9", "prices", "today", "now", "\u03b1"]);
    expect(splitWords("<span class=\"smallcaps\">Lord</span> said <i>un</i>known, line<br/>two <p data-x='1'\nhidden>three</p> <book-note class=\"small\">four</book-note> <details open>five</details>"))
      .toEqual(["Lord", "said", "unknown", "line", "two", "three", "four", "five"]);
    expect(splitWords("See [the mill][mill] at [dawn][] and [Dusk].\n\n[mill]: https://example.com/mill \"The Mill\"\n[dawn]: <dawn.md>\n[dusk]: dusk.md"))
      .toEqual(["See", "the", "mill", "at", "dawn", "and", "Dusk"]);
    expect(splitWords("- [x] Done\n- [ ] Todo\n> * [X] Quoted\n\nA [x] in prose.")).toEqual(["Done", "Todo", "Quoted", "A", "x", "in", "prose"]);
    expect(splitWords("snake_case and __init__ but _emphasis_ and a_ b")).toEqual(["snake_case", "and", "init", "but", "emphasis", "and", "a", "b"]);
  });

  test("an entity is its character, an invalid number U+FFFD, and a name HTML does not define, in its case, text", () => {
    expect(countedText("a&#0;b&#xD800;c&#x110000;d&#x41;")).toBe("a\ufffdb\ufffdc\ufffddA");
    expect(splitWords("&bogus; Smith&Wesson; &Amp; &amp")).toEqual(["bogus", "Smith", "Wesson", "Amp", "amp"]);
  });

  test("words a build prints are never dropped as markup", () => {
    // Speech in angle brackets: not a lowercase element name, or plain words after one.
    const speech = ["<I hear you>", "<I am here> she thought.", "<A ship comes.>", "<Time is short>", "<Small talk bores me>", "<Head north now>", "<i hear you>", "<Can you hear me?>"];
    expect(speech.map(wordCount)).toEqual([3, 5, 3, 3, 4, 3, 3, 4]);
    // A definition whose label no reference uses, as in a chat log, or one
    // indented as code, is prose, and so is a full reference to a label
    // that is not defined.
    expect(splitWords("[Mira]: Hello?\n[10:42]: Here.\n[Mira]: Fine.")).toEqual(["Mira", "Hello", "10:42", "Here", "Mira", "Fine"]);
    expect(splitWords("Use [x][code].\n\n    [code]: indented.md")).toEqual(["Use", "x", "code", "code", "indented", "md"]);
    expect(splitWords("[sic][1], See [foo][missing], [a][b][c].")).toEqual(["sic", "1", "See", "foo", "missing", "a", "b", "c"]);
  });

  test("markup in code, or escaped, is printed, so it counts", () => {
    expect(splitWords("Type `<b>&amp;[^1]</b>` here, not <b>there</b>.")).toEqual(["Type", "b", "amp", "1", "b", "here", "not", "there"]);
    expect(splitWords("```\n<div>&amp;</div>\n[mill]: mill.md\n```\n<div>x</div> ` <b>tick</b> [the mill][mill]"))
      .toEqual(["div", "amp", "div", "mill", "mill", "md", "x", "tick", "the", "mill", "mill"]);
    expect(splitWords("\\<b> and \\&amp; and \\[^1] but \\\\<b>bold</b>")).toEqual(["b", "and", "amp", "and", "1", "but", "bold"]);
    // An escaped backtick opens no code span; the rest of an escaped run does.
    expect(splitWords("\\`<b>x</b>`\n\\``<b>y</b>`")).toEqual(["x", "b", "y", "b"]);
  });

  test("a line that opens with a backtick run closed on that line is not a fence (#704)", () => {
    const text = "```x``` a paragraph of prose.\n\n```\nsome code\n```\n\nend words";
    expect(wordCount(text)).toBe(9);
    expect(splitWords(text)).toEqual(["x", "a", "paragraph", "of", "prose", "some", "code", "end", "words"]);
    // A real fence, with an info string, still hides its fence lines.
    expect(wordCount("```x\ncode here\n```\nend words")).toBe(4);
    // A comment after such a span is still a comment.
    expect(scanComments("```x``` <!-- c --> y").text).toBe("```x```  y");
  });

  test("a line with a backtick after its run is not a fence, even before a closing fence (#704)", () => {
    // Without the check, the first line opens a fence that the bare line
    // closes, and the comment on the first line stays in the chapter.
    const text = "```x``` The lamp <!-- draft note: rewrite this --> flickered.\n\n```\nsome code\n```\n\nend words";
    expect(chapterProse(text)).not.toContain("draft note");
    expect(wordCount(chapterProse(text))).toBe(8);
  });

  test("a backslash-escaped backtick opens no code span, so a comment after it is still a comment (#706)", () => {
    expect(scanComments("\\`a <!-- c --> b` tail").text).toBe("\\`a  b` tail");
    expect(scanComments("\\``a <!-- c --> b``").text).toBe("\\``a  b``");
    // The rest of an escaped run opens a span, and the comment sits inside it.
    expect(scanComments("\\``a <!-- c --> b`").text).toBe("\\``a <!-- c --> b`");
  });

  test("an entity in a link is read after the link is", () => {
    expect(splitWords("[chapter&#93; two](notes/a-b.md) and [the mill](https://x.org/a&#41;b) ran")).toEqual(["chapter", "two", "and", "the", "mill", "ran"]);
  });

  test("markup stays linear on long runs", () => {
    // Each input is built from a count m: 50000 is the size of the runs.
    // The backtick runs in the third input grow with m too, about 0.8 m
    // characters of them, so a fixed prefix cannot hide growth in the rest.
    const inputs = [
      (m) => `a${"_".repeat(m)}b ${"<b x=".repeat(m / 5)} <i title="${"a".repeat(m)} ${"[^".repeat(m / 2)} ${"&a".repeat(m / 2)}`,
      (m) => `${"- [".repeat(m * 0.3)}\n${" ".repeat(m)}x\n${"[a]".repeat(m * 0.3)}\n${"> ".repeat(m / 2)}[x]: y`,
      (m) => `${Array.from({ length: Math.round(Math.sqrt(1.6 * m)) }, (_, index) => "`".repeat(index + 1)).join(" ")}\n${"\\`".repeat(m * 0.3)}\n${"[a]: b\n".repeat(m * 0.2)}${"[x][a]".repeat(m * 0.1)}`,
      (m) => `<b${" hidden".repeat(m / 5)} ${"<i open ".repeat(m / 5)}`,
    ];
    for (const make of inputs) {
      expectLinearTime(wordCount, make, { length: 50000 });
    }
  });

  test("extracts chapter prose from template, outline, and natural formats", () => {
    expect(chapterProse("# Chapter\n\n## Chapter Text\n\nActual prose.").trim()).toBe("Actual prose.");
    expect(chapterProse("# Chapter\n\n## Outline\n\n1. Beat\n\n---\n\nActual prose.").trim()).toBe("Actual prose.");
    // With no divider, the outline's list is not prose (#713).
    expect(chapterProse("# Chapter\n\n## Outline\n\n1. Beat").trim()).toBe("");
    expect(chapterProse("# Chapter\n\nNo outline.").trim()).toBe("No outline.");
    expect(chapterProse("No leading heading.").trim()).toBe("No leading heading.");
  });

  test("extracts named sections", () => {
    const markdown = "# Index\n\n## Registry\n\nRows\n\n## Family Trees\n\nTrees\n\n## Notes\n\nEnd";
    expect(extractSection(markdown, "Family Trees")).toBe("Trees");
    expect(extractSection(markdown, "Missing")).toBe("");
  });

  test("heading hashes and markup scans stay linear on long runs (#587)", () => {
    expect(flattenHeadings("# Title   ##\n## A # B ###  \n#")).toBe("Title\nA # B\n#");
    expect(flattenHeadings("> ## Notice ##\n>> # Nested\n> ##\n> #\n>## Tight\n > # Set in\n # Indented\n> text")).toBe("> Notice\n>> Nested\n> \n> #\n>Tight\n > Set in\n # Indented\n> text");
    expect(maskMarkup("a `<!--` b\n<!-- c -->\nd")).toBe("a `<!--` b\n          \nd");
    expectLinearTime(flattenHeadings, (n) => `# a${" ".repeat(n)}b`);
    expectLinearTime(flattenHeadings, (n) => "> ".repeat(n / 2));
    // Many lines and no backtick: each line once searched the rest of the
    // text for one. That search is fast, so the text is longer.
    expectLinearTime(maskMarkup, (n) => "a\n".repeat(n / 2), { length: 512000 });
  });

  test("code spans and fences are matched in linear time (#587)", () => {
    // The ``` finds no closer, so the line is read once; `y` still closes,
    // and the `` after it still finds no closer.
    expect(maskMarkup("```x `y` <!--z--> `` <!--w-->")).toBe("```x `y`          ``         ");
    // The five-backtick fence never closes; the three-backtick one does.
    expect(maskMarkup("`````\n```\ncode <!-- x -->\n```\n<!-- y -->")).toBe("`````\n   \n               \n   \n          ");
    // A shorter line of backticks inside a fence does not close it.
    expect(maskMarkup("````\n```\n# a\n````\n# b")).toBe("    \n   \n   \n    \n# b");
    // One long line of code spans: the line's end was found again after
    // each span. A search for a newline is fast, so the text is longer.
    expectLinearTime(maskMarkup, (n) => "`a` ".repeat(n / 4), { length: 1024000 });
    // Runs of backticks of every length, none closed: each run read to the
    // end of the line.
    expectLinearTime(maskMarkup, backtickRuns, { length: 512000, pieces: 256 });
    // Fence openers that nothing closes, each shorter than the last, then
    // many lines: each opener read every line after it.
    const fences = (n) => {
      let text = "";
      for (let length = Math.floor(Math.sqrt(n)); length >= 3; length -= 1) {
        text += `${"`".repeat(length)}\n`;
      }
      return text + "a\n".repeat(n / 4);
    };
    expectLinearTime(maskMarkup, fences, { length: 512000, pieces: 256 });
    // No line can close the quoted opener. Scan the quote only once.
    expectLinearTime(maskMarkup, (n) => "> ```log\n".repeat(n / 8), { length: 128000 });
  });

  test("links and images print as their text at any length, in linear time (#587)", () => {
    const destination = "x/".repeat(600);
    expect(plainLinks(`See [the map](${destination}map.md "Map") and ![a gull](${"y".repeat(1200)}.png) here.`)).toBe("See the map and  here.");
    expect(plainLinks("[a](b) [c] (d) ![e](f [g](h")).toBe("a [c] (d) ![e](f [g](h");
    // Unclosed openers once each read up to a thousand characters ahead.
    expectComparableTime(plainLinks, "![".repeat(128000), "!x".repeat(128000));
    expectComparableTime(plainLinks, "[a](".repeat(256000), "[a]x".repeat(256000));
    // Openers that share one `]` with no `(` after it: each one searched
    // for that `]` again. A search for `]` is fast, so the text is longer.
    expectLinearTime(plainLinks, (n) => `${"[".repeat(n)}]x`, { length: 512000 });
    expectLinearTime(plainLinks, (n) => `${"![".repeat(n / 2)}]x`, { length: 512000 });
  });
});

describe("scene-break lines (#551)", () => {
  test("a line of three or more markers, however spaced, is a scene break", () => {
    for (const line of ["* * *", "*  *\t*", "*\u00a0*\u202f*", "---", "  ***  ", "~~~", "___", "#", "\\* \\* \\*"]) {
      expect({ line, sceneBreak: isSceneBreakLine(line) }).toEqual({ line, sceneBreak: true });
    }
    for (const line of ["He left.", "* *", "--", "# Heading", "#hashtag", "* * * and more"]) {
      expect({ line, sceneBreak: isSceneBreakLine(line) }).toEqual({ line, sceneBreak: false });
    }
  });

  test("only a break line indented by fewer than four columns ends a paragraph, as in CommonMark", () => {
    expect(["---", "   ***", "    ---", "\t---", " \t* * *"].map(breaksParagraph)).toEqual([true, true, false, false, false]);
  });

  test("sets each break line apart with blank lines, but not one in a code fence", () => {
    expect(separateSceneBreaks("He left.\n* * *\nShe came.")).toBe("He left.\n\n* * *\n\nShe came.");
    expect(separateSceneBreaks("---\nOne\ntwo.\n#\n\n***")).toBe("---\n\nOne\ntwo.\n\n#\n\n***");
    expect(separateSceneBreaks("One\n    ---\ntwo.")).toBe("One\n    ---\ntwo.");
    expect(separateSceneBreaks("```\nINCOMING\n----------\n```\nOne\r\n---\r\nTwo")).toBe("```\nINCOMING\n----------\n```\nOne\r\n\n---\r\n\nTwo");
  });

  // Each `---` line pandoc's CommonMark reader (pandoc -f commonmark) takes
  // for a setext heading underline, counted from the first line of the prose,
  // where builds print a scene break.
  const setextCases = [
      ["He left.\n---\nShe came.\n", [1]],
      ["One\ntwo.\n  ---  \nThree.\n---\n", [2, 4]],
      ["> He said.\n> ---\n", [1]],
      ["He wrote:\n1999. The year it ended.\n---\n", [2]],
      ["He left.\n\n---\n", []],
      ["He left.\n* * *\n", []],
      ["He left.\n- - -\n", []],
      ["> He said.\n---\n", []],
      ["> He said.\nlazily.\n---\n", []],
      ["He left.\n> She said.\n---\n", []],
      ["- An item\n---\n", []],
      ["1999. The year it ended.\n---\n", []],
      ["He left.\n1. An item\n---\n", []],
      ["### Part Two\n---\n", []],
      ["Part Two\n===\n---\n", []],
      ["    indented code\n---\n", []],
      ["---\n---\n", []],
      ["```\nHe left.\n---\n```\n", []],
      ["<!--\nHe left.\n---\n-->\n", []],
      ["> Outer\n>> ---\n", []],
      [">> foo\n> ---\n", []],
      [">> foo\n> bar\n> ---\n", []],
      ["> foo\nbar\n> ---\n", [2]],
      ["- item\n  ---\n", [1]],
      ["- item\n\n  more\n---\n", []],
      ["- item\n\n  more\n  ---\n", [3]],
      ["<div>\n---\n", []],
      ["<div>\n\nHe left.\n---\n", [3]],
      ["foo\n    ---\n", []],
      ["foo\n\t---\n", []],
      ["~~~\nHe left.\n---\n~~~\n", []],
      ["~~~\nHe left.\n---\n", []],
      ["Text\n~~~\nHe left.\n---\n~~~\nAfter.\n---\n", [6]],
      ["- item\n    ---\n", []],
      ["1. item\n   ---\n", [1]],
      ["- a\n- b\n  ---\n", [2]],
      ["* item\n  text\n  ---\n", [2]],
      ["- item\nlazy\n---\n", []],
      ["- item\nlazy\n  ---\n", [2]],
      ["> - item\n>   ---\n", [1]],
      ["> - item\n> ---\n", []],
      ["- > quote\n  > ---\n", [1]],
      ["- > quote\n  ---\n", []],
      ["<span>text</span>\n---\n", [1]],
      ["Text <!-- c -->\n---\n", [1]],
      ["Text\n<!-- c -->\n---\n", []],
      ["<p>\ntext\n</p>\n---\n", []],
      ["<p>text</p>\n\nPara\n---\n", [3]],
      ["Text\n<custom-tag>\n---\n", [2]],
      ["<custom-tag>\n---\n", []],
      ["<script>\nx\n</script>\nText\n---\n", [4]],
      ["Para\n  ---\n", [1]],
      ["Para\n   ---\n", [1]],
      ["> > nested\n> > ---\n", [1]],
      ["> a\n>\n> b\n> ---\n", [3]],
      ["a\n> b\n> ---\n", [2]],
      ["1) item\n   para\n   ---\n", [2]],
      ["2. item\n   ---\n", [1]],
      ["-\n  foo\n  ---\n", [2]],
      ["- \n\n  foo\n---\n", [3]],
      ["``` js\ncode\n```\nText\n---\n", [4]],
      ["````\n```\n---\n````\nText\n---\n", [5]],
      ["Text\n```\n---\n", []],
      ["  > quote\n  > ---\n", [1]],
      ["    > not quote\n---\n", []],
      ["Text\n    ---\n    more\n", []],
      ["*\tx\n ---\n", []],
      ["- a\n\n\n  b\n  ---\n", [4]],
      ["-\n\n  foo\n---\n", [3]],
      ["-\n  foo\n\n  bar\n  ---\n", [4]],
      ["- \n  foo\n---\n", []],
      ["-\n\n  foo\n  ---\n", [3]],
      ["> -\n>\n>   foo\n> ---\n", [3]],
      ["- a\n  - b\n    ---\n", []],
      ["- a\n  - b\n  ---\n", []],
      ["- a\n  - b\n\n    c\n---\n", []],
      ["10. x\n    y\n    ---\n", []],
      ["-    code?\n     ---\n", []],
      ["-     code\n  ---\n", []],
      ["> foo\n    bar\n> ---\n", [2]],
      ["- foo\n      bar\n  ---\n", [2]]
  ];

  test("finds a --- that CommonMark reads as a heading underline and builds as a scene break", () => {
    const lines = (prose) => setextSceneBreakLines(`## Chapter Text\n\n${prose}`).map((index) => index - 2);
    for (const [prose, expected] of setextCases) {
      expect({ prose, lines: lines(prose) }).toEqual({ prose, lines: expected });
    }
  });

  test("ends an HTML block where a browser ends it", () => {
    const lines = (prose) => setextSceneBreakLines(`## Chapter Text\n\n${prose}`).map((index) => index - 2);
    // A comment ends at --!> as well as -->, a processing instruction or a
    // CDATA section at its first >, and a script at an end tag with a space.
    expect(lines("<!--\nnote --!>\n\nHe left.\n---\n")).toEqual([4]);
    expect(lines("<!--\nnote -->\n\nHe left.\n---\n")).toEqual([4]);
    expect(lines("<?php\necho 1 >\n\nHe left.\n---\n")).toEqual([4]);
    expect(lines("<![CDATA[\nx >\n\nHe left.\n---\n")).toEqual([4]);
    expect(lines("<script>\nx\n</script >\n\nHe left.\n---\n")).toEqual([5]);
    // Until then, a --- is inside the block.
    expect(lines("<!--\nHe left.\n---\n")).toEqual([]);
    expect(lines("<script>\nHe left.\n---\n</scripts>\n")).toEqual([]);
  });

  test("stays linear on deeply nested list and quote markers", () => {
    expectLinearTime((text) => expect(setextSceneBreakLines(text)).toEqual([]), (n) => `${"- ".repeat(n / 2)}x\n---\n\n${"> ".repeat(n / 2)}x\n---\n`, { length: 20000 });
  });

  test("counts body lines from the top, past an outline and its divider, and in CRLF files", () => {
    expect(setextSceneBreakLines("He left.\n---\n")).toEqual([1]);
    expect(setextSceneBreakLines("## Outline\n\n1. Beat\n---\n\nHe left.\n---\n")).toEqual([6]);
    expect(setextSceneBreakLines("\r\n## Chapter Text\r\n\r\nHe left.\r\n---\r\nShe came.\r\n")).toEqual([4]);
  });
});

describe("soft line breaks (#599)", () => {
  test("join two Chinese or Japanese characters with no space", () => {
    expect(softBreak("一行目の文。", "二行目の文。")).toBe("");
    expect(softBreak("カタカナ", "ひらがな")).toBe("");
    expect(softBreak("他说：", "我来了。")).toBe("");
    expect(softBreak("ｶﾀｶﾅ", "ＡＢＣ")).toBe("");
    expect(softBreak("文。", "\u3000次の段落")).toBe("");
    // Characters outside the BMP, and a trailing variation selector or
    // combining mark, which belongs to the character before it.
    expect(softBreak("吉\u{20bb7}", "\u{20bb7}野家")).toBe("");
    expect(softBreak("葛\u{e0100}", "城")).toBe("");
    expect(softBreak("神\ufe00", "社")).toBe("");
    expect(softBreak("か\u3099", "き")).toBe("");
  });

  test("join curly quotes, dashes, ellipses, and a name's middle dot to a Chinese or Japanese character", () => {
    expect(softBreak("他说：", "\u201c你好。\u201d")).toBe("");
    expect(softBreak("\u201c你好。\u201d", "他说。")).toBe("");
    expect(softBreak("彼は言った", "\u2026\u2026")).toBe("");
    expect(softBreak("\u2014\u2014", "そうか")).toBe("");
    expect(softBreak("列夫\u00b7", "托尔斯泰")).toBe("");
    expect(softBreak("列夫", "\u00b7托尔斯泰")).toBe("");
  });

  test("keep the space everywhere else", () => {
    expect(softBreak("The lamp", "is dark.")).toBe(" ");
    expect(softBreak("東京で", "Alice")).toBe(" ");
    expect(softBreak("Alice", "に会った。")).toBe(" ");
    expect(softBreak("He said\u2014", "\u201cthere.\u201d")).toBe(" ");
    expect(softBreak("Jean\u00b7", "Paul")).toBe(" ");
    // Korean sets spaces between words, halfwidth Hangul included.
    expect(softBreak("안녕하세요", "반갑습니다")).toBe(" ");
    expect(softBreak("\uffa1", "文")).toBe(" ");
    expect(softBreak("", "文")).toBe(" ");
    expect(softBreak("文", "")).toBe(" ");
    expect(softBreak("\u0301", "文")).toBe(" ");
  });

  test("keep the space beside an emphasis or code marker, so the markup on either side never runs together", () => {
    expect(softBreak("**強調**", "**次**")).toBe(" ");
    expect(softBreak("*彼は*", "*言った*")).toBe(" ");
    expect(softBreak("他说`东京`", "`大阪`很远")).toBe(" ");
    expect(softBreak("強調", "_です_")).toBe(" ");
  });
});

describe("countTodoMarkers", () => {
  test("counts only the [TODO markers a reader sees (#557)", () => {
    for (const prefix of ["fact.[^1]", "[sic]", "[a](https://example.com)"]) {
      expect(countTodoMarkers(prefix + "[TODO: check]")).toBe(1);
    }
    expect(countTodoMarkers("[a][TODO: label]\n\n[TODO: label]: https://example.com")).toBe(0);
    expect(countTodoMarkers("ISBN [TODO: author to supply], [todo: later], [TODO check]")).toBe(3);
    expect(countTodoMarkers("No markers, not even TODO or [TODOS].")).toBe(0);
    // Link text is printed; a destination, link title, URL, or tag is not.
    expect(countTodoMarkers("[TODO: the sequel](https://example.com) and [TODO: notes][ref]\n\n[ref]: https://example.com/[TODO]")).toBe(2);
    expect(countTodoMarkers("[notes](notes.md \"[TODO: title]\") [site](https://example.com/[TODO]) https://example.com/[TODO] <span title=\"[TODO]\">x</span>")).toBe(0);
  });
});

describe("inline markdown edge cases (#592)", () => {
  // Each line as pandoc's CommonMark reader (pandoc -f commonmark) reads it,
  // with each link printed as its text and each image left out. Code spans,
  // escapes, and autolinks stay as written for the builds to read. Pandoc
  // alone takes `[a](<b>"t")` for a link: CommonMark, cmark, and markdown-it
  // want a space before a title.
  const linkCases = [
    ["[Foo](https://en.wikipedia.org/wiki/Foo_(bar))", "Foo"],
    ["[Foo](https://x.com \"Title (x)\")", "Foo"],
    ["[Aside](not a link)", "[Aside](not a link)"],
    ["`[x](y)` and ``[a](b)``", "`[x](y)` and ``[a](b)``"],
    ["[a [b] c](d)", "a [b] c"],
    ["[a [b](c) d](e)", "[a b d](e)"],
    ["[x [a](b) ] [c](d)", "[x a ] c"],
    ["![x [a](b) y](c) after", " after"],
    ["[![cover](a.png)](b)", ""],
    ["[a](<b c>) [d](<e\nf>)", "a [d](<e\nf>)"],
    ["[a](<b<c>) [d](<e>\"t\")", "[a](<b<c>) [d](<e>\"t\")"],
    ["[a](b\n\"title\") [c](d 'e') [f](g (h))", "a c f"],
    ["[a](b\r\n\"t\")", "a"],
    ["[a](b (t) [c](d ((e)))", "[a](b (t) [c](d ((e)))"],
    ["[a]() [b](<>)", "a b"],
    ["[a](\\(b) [c](d\\))", "a c"],
    ["[a](foo(and(bar)) [b](foo\\(and\\(bar\\))", "[a](foo(and(bar)) b"],
    ["[a](b(c d)) [e](f(g)h)", "[a](b(c d)) e"],
    ["[a](b 't' x)", "[a](b 't' x)"],
    ["[a]\n(b)", "[a]\n(b)"],
    ["[a\n\nb](c)", "[a\n\nb](c)"],
    ["[a](b \"t\n\nt\")", "[a](b \"t\n\nt\")"],
    ["> [a](b\n> \"t\")", "> a"],
    ["> [a\n>\n> b](c)", "> [a\n>\n> b](c)"],
    ["> [a\nb](c)", "> a\nb"],
    ["[a\n> b](c)", "[a\n> b](c)"],
    // A scene break and a heading end the paragraph, as in the builds, so
    // neither a link nor a code span pairs across them.
    ["It`s [here](x).\n* * *\nShe`d gone.", "It`s here.\n* * *\nShe`d gone."],
    ["[no](\n***\n) later.", "[no](\n***\n) later."],
    ["a `b\n# [c](d)\ne` f", "a `b\n# c\ne` f"],
    ["[not a `link](/foo`)", "[not a `link](/foo`)"],
    ["<http://a.com/[x](y)>", "<http://a.com/[x](y)>"],
    // A scheme has 32 characters at most.
    [`<${"a".repeat(32)}:[x](y)> <${"a".repeat(33)}:[x](y)>`, `<${"a".repeat(32)}:[x](y)> <${"a".repeat(33)}:x>`],
    ["\\[a](b) [a\\](b) \\![c](d)", "\\[a](b) [a\\](b) \\!c"],
    [`[a](${"(".repeat(32)}x${")".repeat(32)}) [b](${"(".repeat(33)}x${")".repeat(33)})`, `a [b](${"(".repeat(33)}x${")".repeat(33)})`],
    ["```\n[a](b)\n\n[c](d)\n```\n[e](f)", "```\n[a](b)\n\n[c](d)\n```\ne"]
  ];

  test("links read as CommonMark reads them: parentheses in pairs, titles, and nothing in code", () => {
    for (const [markdown, plain] of linkCases) {
      expect({ markdown, plain: plainLinks(markdown) }).toEqual({ markdown, plain });
    }
  });

  test("word and character counts read links, code, autolinks, and character references as builds print them", () => {
    // A code span prints as written, and so does text that is not a link.
    expect(splitWords("`[x](y)` [Aside](not a link) [Foo](https://x.com/Foo_(bar))")).toEqual(["x", "y", "Aside", "not", "a", "link", "Foo"]);
    expect(splitWords("```\n[a](b)\n\n[c](d)\n```\n[e](f)")).toEqual(["a", "b", "c", "d", "e"]);
    expect(splitWords("He left&mdash;then&nbsp;stopped &#8212; &#x2014; &amp; &madeup;")).toEqual(["He", "left", "then", "stopped", "madeup"]);
    // A reference in code, in an autolink, or after a backslash prints as
    // written, and one is read once: `&amp;mdash;` prints `&mdash;`.
    expect(splitWords("`&mdash;` x \\&amp; y &amp;mdash; <https://x.com/?a=1&amp;b=2>")).toEqual(["mdash", "x", "amp", "y", "mdash", "https://x.com/?a=1&amp;b=2"]);
    expect(characterCount("```\n&mdash;\n```")).toBe(7);
    // An autolink prints as its address; a reference to a marker the counts
    // use is U+FFFD.
    expect(characterCount("<https://x/&amp;>")).toBe(15);
    expect(splitWords("one &#xE000; two \uE000 three https://x.com")).toEqual(["one", "two", "three", "https://x.com"]);
    expect(characterCount("&mdash;&#x4E00;&nbsp;&#12354;&#xE000;")).toBe(4);
    // A line is a scene break as written: one made of references prints.
    expect(characterCount("&#45;&#45;&#45;\n---\n\\* \\* \\*")).toBe(3);
  });

  test("finds footnote definitions and markers in the prose, by line", () => {
    const prose = [
      "## Chapter Notes",
      "",
      "[^0]: A note before the prose.",
      "",
      "## Chapter Text",
      "",
      "He left.[^1] A marker alone [^2] is no footnote.",
      "",
      "[^1]: The note.",
      "> [^long note]: Quoted.",
      "<!-- [^3]: In a comment. -->",
      "```",
      "[^4]: In a fence.",
      "```",
      "`[^5]: In a code span.`",
      "[^]: Empty.",
      "",
      "    [^6]: Indented code.",
      "   [^7]: Indented three spaces.",
      "<div>",
      "[^8]: In an HTML block.",
      "",
      "Text",
      "<custom-tag>",
      "[^9]: A lone tag cannot interrupt a paragraph.",
      ""
    ].join("\n");
    // `[^long note]` holds a space, so it is no label, as for a marker.
    const lines = (body) => footnoteUses(body).definitions.map((definition) => definition.line);
    expect(lines(prose)).toEqual([8, 18, 24]);
    expect(lines(prose.replace(/\n/g, "\r\n"))).toEqual([8, 18, 24]);
    // Builds print indented code and an HTML block as text, so a marker in
    // either is one, with no definition.
    expect(footnoteUses(prose).markers).toEqual([{ label: "1", line: 6 }, { label: "2", line: 6 }, { label: "6", line: 17 }, { label: "8", line: 20 }]);
    expectLinearTime(footnoteUses, (n) => `## Chapter Text\n\n[^${"[^".repeat(n / 2)}`);
    expectLinearTime((text) => splitFootnotes(text), (n) => `[^a]: ${"[^a".repeat(n / 3)}`);
    expectLinearTime((text) => splitFootnotes(text), (n) => "[^a]: x\n    y\n".repeat(n / 16));
  }, 15000);

  // Sized so that a scan gone quadratic fails in seconds rather than
  // hanging the suite.
  test("link destinations, titles, paragraphs, and autolinks are read in linear time", () => {
    // Destinations that never close, each nested in the last.
    expectComparableTime(plainLinks, "[a](x".repeat(6400), "[a]xx".repeat(6400));
    // Destinations nested in each other that all close.
    expectLinearTime(plainLinks, (n) => `${"[a](".repeat(n / 8)}x${")".repeat(n / 8)}`);
    // Titles and <destinations> that never close.
    expectComparableTime(plainLinks, "[a](b \"".repeat(4000), "[a]xb \"".repeat(4000));
    expectComparableTime(plainLinks, "[a](<".repeat(6400), "[a]x<".repeat(6400));
    // Many lines of one quoted paragraph, and many paragraphs.
    expectLinearTime(plainLinks, (n) => "> [a\n".repeat(n / 5));
    expectLinearTime(plainLinks, (n) => "[a\n* * *\n".repeat(n / 9));
    // Autolinks and tries at one in word counts.
    expectLinearTime(wordCount, (n) => "<ab:x> `<a:` ".repeat(n / 13));
    // An email autolink's domain that never closes: a pattern repeating its
    // labels backtracked over each of them.
    expectLinearTime(plainLinks, (n) => `<a@${"b.".repeat(n / 2)}`, { length: 64000 });
  }, 15000);
});

describe("#119 word counts match what builds print", () => {
  test("code is counted, and builds print code spans literally", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "The sign read:\n\n```\nKEEP OUT OF THE ARCHIVE BY ORDER OF THE COUNCIL\n```\n\nShe typed `rm *everything* now` and left.");
    expect(computeWordCounts(root).total).toBe(20);
    const shunn = build(root, "shunn");
    expect(shunn).toContain("Approximately 20 words");
    expect(shunn).not.toContain("```");
    const html = build(root, "html");
    expect(html).toContain("She typed rm *everything* now and left.");
    expect(html).not.toContain("<em>everything");
  });

  test("single and double backtick code spans count alike", () => {
    expect(wordCount("Run ``ls -la`` now")).toBe(wordCount("Run `ls -la` now"));
    expect(wordCount("Plain `x y z` here")).toBe(5);
    // A code span closes only on a backtick run of its own length.
    expect(scanComments("Use `` a ` <!-- b `` here").text).toBe("Use `` a ` <!-- b `` here");
  });

  test("builds print double-backtick spans without their backticks", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "Use `` a ` *b* `` here, and `` unclosed ` ticks.");
    const html = build(root, "html");
    expect(html).toContain("Use a ` *b* here, and `` unclosed ` ticks.");
  });

  test("builds print a link as its text and leave out images, as the count does", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "She walked to [the mill](../locations/mill.md) at dawn. ![chart](map.png)");
    expect(computeWordCounts(root).total).toBe(7);
    const html = build(root, "html");
    expect(html).toContain("She walked to the mill at dawn.");
    expect(html).not.toContain("mill.md");
    expect(html).not.toContain("map.png");
  });
});

describe("#225 an outline without its divider", () => {
  test("a --- scene break in the prose is not taken for the divider", () => {
    const body = "\n# Chapter 1: One\n\n## Outline\n\n1. Opening beat\n2. Second beat\n\nThe bell was ringing.\n\n---\n\nLater that night.\n";
    const prose = chapterProse(body);
    expect(prose).toContain("The bell was ringing.");
    expect(prose).toContain("Later that night.");
  });

  test("a standalone fence after the outline starts prose before a heading or scene break", () => {
    for (const next of ["# Arrival", "---", "* * *"]) {
      const root = newProject();
      const prose = ["> ```text", "> Station log", "> ```", "", next, "She came home."].join("\n");
      const body = `## Outline\n- Arrival\n\n${prose}`;
      writeChapter(root, body);
      expect(chapterProse(body).trim()).toBe(prose);
      expect(outlineRunsIntoProse(body)).toBe(true);
      expect(computeWordCounts(root).total).toBe(next === "# Arrival" ? 6 : 5);
      expect(build(root, "html")).toContain("Station log");
    }
  });

  test("a multiline outline comment stays hidden before standalone code", () => {
    for (const quote of ["", "> "]) {
      for (const divider of ["", "---"]) {
        const root = newProject();
        const code = ["```text", "Station log", "```"].map((line) => quote + line);
        const prose = [...code, divider, "She came home."].join("\n");
        const body = `## Outline\n- Arrival <!--\nPrivate drafting note\n-->\n\n${prose}`;
        writeChapter(root, body);
        expect(chapterProse(body).trim()).toBe(prose);
        expect(body.slice(proseStart(body, maskMarkup(body))).trim()).toBe(prose);
        expect(computeWordCounts(root).total).toBe(5);
        const html = build(root, "html");
        expect(html).toContain("Station log");
        expect(html).not.toContain("Private drafting note");
        expect(html).not.toContain("--&gt;");
      }
    }
  });

  test("a two-line outline comment ends before visible prose and code", () => {
    for (const quote of ["", "> "]) {
      const code = ["```text", "Station log", "```"].map((line) => quote + line).join("\n");
      const prose = `Visible prose.\n\n${code}`;
      for (const closing of ["-->", "  note -->", "more\n  note -->", "```\n  note -->"]) {
        const body = `## Outline\n- Beat <!-- private\n${closing}${prose}`;
        expect(chapterProse(body)).toBe(prose);
        expect(body.slice(proseStart(body, maskMarkup(body)))).toBe(prose);
        const root = newProject();
        writeChapter(root, body);
        expect(computeWordCounts(root).total).toBe(4);
        expect(build(root, "html")).toContain("Visible prose.");
      }
    }
  });

  test("prose starts just after a comment spanning the chapter boundary", () => {
    for (const boundary of ["## Outline\n- Beat", "## Outline\n- Beat\n---", "## Chapter Text", "# Title"]) {
      const body = `${boundary} <!--\nPrivate note\n-->Visible prose.`.replaceAll("\n", "\r\n");
      expect(chapterProse(body)).toBe("Visible prose.");
    }
  });

  test("commented fences and indented list fences stay in the outline", () => {
    const outline = ["## Outline", "- Arrival", "", "<!--", "> ```", "> Draft", "> ```", "-->", "",
      "  > ```text", "  > Station log", "  > ```"].join("\r\n");
    expect(chapterProse(outline).trim()).toBe("");
    expect(chapterProse(outline + "\r\n\r\nShe came home.").trim()).toBe("She came home.");
    expect(outlineRunsIntoProse(outline + "\r\n---\r\nShe came home.")).toBe(false);
    const plain = "```text\r\nStation log\r\n```\r\n---\r\nShe came home.";
    expect(chapterProse(outline + "\r\n\r\n" + plain).trim()).toBe(plain);
  });

  test("the divider directly after the outline still hides the outline", () => {
    const body = "\n## Outline\n\n1. Opening beat\n   continued here\n2. Second beat\n\n---\n\nThe bell was ringing.\n\n---\n\nLater.\n";
    const prose = chapterProse(body);
    expect(prose).not.toContain("Opening beat");
    expect(prose).toContain("The bell was ringing.");
    expect(prose).toContain("Later.");
  });

  test("with no divider, the outline ends at its last list item, and the prose after it counts", () => {
    const body = "\n# Chapter 1: One\n\n## Outline\n\n- Opening beat\n- Second beat\n\nThe bell was ringing.\n\nLater.\n";
    const prose = chapterProse(body);
    expect(prose).not.toContain("Opening beat");
    expect(prose).not.toContain("Second beat");
    expect(prose).toContain("The bell was ringing.");
    expect(prose).toContain("Later.");
  });

  test("an outline with no divider and no prose after it leaves the chapter with no prose", () => {
    expect(chapterProse("\n# Chapter 1: One\n\n## Outline\n\n- Opening beat\n- Second beat\n").trim()).toBe("");
  });

  test("a line that runs on from a list item, with no blank line, stays in the outline", () => {
    const prose = chapterProse("\n## Outline\n\n- Beat\nThe beat runs on.\n\nThe bell was ringing.\n");
    expect(prose).not.toContain("The beat runs on.");
    expect(prose).toContain("The bell was ringing.");
  });

  test("prose right under an outline heading, with no blank line, is prose and not outline", () => {
    const body = "\n## Outline\n\n- Beat\n### Scene\nThe bell was ringing.\n";
    const prose = chapterProse(body);
    expect(prose).toContain("The bell was ringing.");
    expect(prose).not.toContain("- Beat");
    expect(prose).not.toContain("### Scene");
    expect(outlineRunsIntoProse(body)).toBe(true);
  });

  test("a level-one heading inside an outline is an outline heading, not the start of prose", () => {
    const prose = chapterProse("\n## Outline\n\n- Beat\n\n# Second Scene\n- Beat two\n\nThe bell was ringing.\n");
    expect(prose).toContain("The bell was ringing.");
    expect(prose).not.toContain("Beat two");
    expect(prose).not.toContain("Second Scene");
    expect(prose).not.toContain("- Beat");
  });

  test("an indented paragraph under a list item stays in the outline, but indented prose under a heading is prose", () => {
    const under = chapterProse("\n## Outline\n\n- Beat\n\n\tMore beat detail.\n\nThe bell was ringing.\n");
    expect(under).not.toContain("More beat detail.");
    expect(under).toContain("The bell was ringing.");

    const underHeading = chapterProse("\n## Outline\n\n### Scene\n\n\tIndented prose.\n");
    expect(underHeading).toContain("Indented prose.");
  });

  test("prose that opens with a comment after a blank line is prose, not an indented outline line", () => {
    const body = "\n## Outline\n\n- Beat\n\n<!-- note -->Actual prose.\n";
    expect(chapterProse(body)).toContain("Actual prose.");
    expect(chapterProse(body)).not.toContain("- Beat");
    expect(outlineRunsIntoProse(body)).toBe(true);
  });

  test("validate warns about an outline that runs into prose with no Chapter Text or divider", () => {
    expect(outlineRunsIntoProse("\n## Outline\n\n- Beat\n\nProse.\n")).toBe(true);
    expect(outlineRunsIntoProse("\n## Outline\n\n- Beat\n\n---\n\nProse.\n")).toBe(false);
    expect(outlineRunsIntoProse("\n## Outline\n\n- Beat\n\n## Chapter Text\n\nProse.\n")).toBe(false);
    expect(outlineRunsIntoProse("\n## Outline\n\n- Beat\n")).toBe(false);

    const root = newProject();
    writeChapter(root, "\n## Outline\n\n- Beat\n\nProse.\n");
    const warned = validateProject(root).warnings.filter((finding) => finding.code === "outline-without-chapter-text");
    expect(warned.map((finding) => finding.file)).toEqual(["chapters/chapter-01.md"]);
  });
});

describe("#226 headings inside comments and fences", () => {
  test("a ## Chapter Text inside a comment is ignored", () => {
    const root = newProject();
    writeChapter(root, "\n# Chapter 1: One\n\n<!-- Old outline, kept for reference:\n## Outline\n1. She leaves.\n---\n## Chapter Text\nOld draft words here.\n-->\n\n## Chapter Text\n\nNew prose.\n");
    expect(computeWordCounts(root).total).toBe(2);
    const exported = fs.readFileSync(exportManuscript(root, { out: "dist/book.md" }).outFile, "utf8");
    expect(exported).not.toContain("Old draft");
    expect(exported).toContain("# Chapter 1: One\n\nNew prose.\n");
    expect(messages(validateProject(root).warnings).join("\n")).not.toContain("never closes");
  });

  test("a ## Chapter Text inside a code fence is ignored", () => {
    const root = newProject();
    writeChapter(root, "\n# Chapter 1: One\n\n## Outline\n\nTemplate reminder:\n\n```\n## Chapter Text\nprose goes here\n```\n\n---\n\n## Chapter Text\n\nNew prose.\n");
    expect(computeWordCounts(root).total).toBe(2);
  });

  test("a comment above the chapter heading does not keep the heading", () => {
    const root = newProject();
    writeChapter(root, "<!-- TODO: tighten the opening -->\n# Chapter 1: Arrival\n\nShe came home.\n");
    expect(computeWordCounts(root).total).toBe(3);
    const exported = fs.readFileSync(exportManuscript(root, { out: "dist/book.md" }).outFile, "utf8");
    expect(exported.match(/# Chapter 1/g)).toHaveLength(1);
  });
});

describe("#227 a fence inside a comment", () => {
  test("the comment still closes and is left out of counts, checks, and builds", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "Kept text.\n\n<!-- Old version:\nOld words here.\n```\nletter text\n```\nMore old words.\n-->\n\nNew text.");
    expect(computeWordCounts(root).total).toBe(4);
    expect(messages(validateProject(root).warnings).join("\n")).not.toContain("never closes");
    const html = build(root, "html");
    expect(html).not.toContain("Old words");
    expect(html).not.toContain("&lt;!--");
  });

  test("a comment marker inside a fence stays literal", () => {
    const { text, unclosed } = scanComments("```\n<!-- literal\n```\nafter\n");
    expect(text).toContain("<!-- literal");
    expect(unclosed).toBe(false);
  });
});

describe("#228 heading variants", () => {
  test("## Chapter Text with extra spaces or closing hashes", () => {
    expect(chapterProse("\n##  Chapter Text\n\nShe ran.\n").trim()).toBe("She ran.");
    expect(chapterProse("\n## Chapter Text ##\n\nShe ran.\n").trim()).toBe("She ran.");
    expect(extractSection("## Setup  ##\n\nMara lives here.\n\n##  Climax\n\nEnd.", "Setup")).toBe("Mara lives here.");
  });

  test("a setext chapter heading is stripped", () => {
    const root = newProject();
    writeChapter(root, "\nChapter 1: Arrival\n==================\n\nShe came home.\n");
    expect(computeWordCounts(root).total).toBe(3);
  });
});

describe("sweep fixes", () => {
  test("comments in code spans stay, and an unclosed comment is flagged", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "Type `<!-- x -->` here.\n\nZeta <!-- unterminated");
    const html = fs.readFileSync(buildBook(root, { format: "html" }).outFile, "utf8");
    expect(html).toContain("Type &lt;!-- x --&gt; here.");
    expect(messages(validateProject(root).warnings)).toContain("chapters/chapter-01.md opens an HTML comment (<!--) that never closes, so the text after it shows in builds and word counts");
  });

  test("comment stripping respects code fences and stays linear", () => {
    const withFences = () => {
      const root = chapterProject();
      appendProse(root, "chapters/chapter-01.md", "```\n<!-- literal\n```\n\nKept paragraph here.\n\n```\nend -->\n```");
      return root;
    };
    const root = withFences();
    expect(computeWordCounts(root).total).toBe(5);
    expect(messages(validateProject(root).warnings).join("\n")).not.toContain("never closes");
    // Each run gets a fresh project, and `copies` of each unclosed opener.
    expectLinearGrowthFresh((copies) => {
      const project = withFences();
      const stop = startTimer();
      appendProse(project, "chapters/chapter-01.md", `${"[a](b ".repeat(copies)}${"<!--".repeat(copies)}`);
      computeWordCounts(project);
      return stop();
    }, 20000);
  });

  test("~~~ separators and unclosed fences never hide text from counts", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "First part has five words.\n\n~~~\n\nSecond part has five words.\n\n\\~\\~\\~\n\nThird part has five words.\n\n```\nUnclosed fence still counts.");
    expect(computeWordCounts(root).total).toBe(19);
    const html = fs.readFileSync(buildBook(root, { format: "html" }).outFile, "utf8");
    expect(html.match(/class="scene-break"/g)).toHaveLength(2);
    createEntity(root, { kind: "chapter", name: "Two", number: 2 });
    appendProse(root, "chapters/chapter-02.md", "Words outside.\n\n```\nclosed code here\n```");
    expect(computeWordCounts(root).chapters[1].wordCount).toBe(5);
  });

  // Gaps found by mutation testing.
  test("the character right after a comment survives", () => {
    const root = chapterProject();
    appendProse(root, "chapters/chapter-01.md", "The tide<!-- note -->came in slowly.");
    expect(computeWordCounts(root).total).toBe(4);
    expect(fs.readFileSync(buildBook(root, { format: "html" }).outFile, "utf8")).toContain("The tidecame in slowly.");
  });

  test("a code span on the last line keeps its comment", async () => {
    const { chapterProse } = await import("../src/markdown.js");
    expect(chapterProse("Type `<!-- x -->`")).toBe("Type `<!-- x -->`");
  });
});

test("a code fence in a block quote ends with its own quote", () => {
  const fenced = (text) => [...quotedFenceLines(text.split("\n"))];
  expect(fenced("> ```\n> > ```\n> # log\n> ```")).toEqual([[0, "```"], [1, "> ```"], [2, "# log"], [3, "```"]]);
  // A line in fewer quotes ends the quote, and the fence it left open.
  expect(fenced("> > ```\n> > log\n> Ines arrived.\n> ```\n> # log\n> ```")).toEqual([[3, "```"], [4, "# log"], [5, "```"]]);
});

test("quoted fences mask their contents at the opening depth only", () => {
  const code = "> ```html\r\n> > ```\r\n> <!-- keep -->\r\n> [^1]: sample\r\n> ```";
  expect(maskMarkup(code)).toBe(code.replace(/[^\r\n]/g, " "));
  expect(chapterProse(code)).toContain("<!-- keep -->");
  expect(chapterProse("> > ```html\n> <!-- remove -->\n> ```")).not.toContain("remove");
});

test("visible code before an ATX or setext heading starts the chapter", () => {
  for (const heading of ["# Arrival", "Arrival\n==="]) {
    const root = newProject();
    const body = `> \`\`\`text\n> Station log\n> \`\`\`\n\n${heading}\nShe came home.`;
    writeChapter(root, body);
    expect(chapterProse(body)).toBe(body);
    expect(computeWordCounts(root).total).toBe(6);
    expect(build(root, "html")).toContain("Station log");
    expect(chapterProse(`<!--\n> \`\`\`\n> hidden\n> \`\`\`\n-->\n${heading}\nShe came home.`)).toBe("She came home.");
  }
});

test("a commented quote marker cannot close the next quoted fence", () => {
  const body = "> <!--\n> ```\n> -->\n> ```\n> <!-- keep this -->\n> [^1]: sample\n> ```";
  expect(splitFootnotes(body).notes.size).toBe(0);
  expect(chapterProse(body)).toBe(">\n> ```\n> <!-- keep this -->\n> [^1]: sample\n> ```");
  const root = newProject();
  writeChapter(root, body);
  expect(computeWordCounts(root).total).toBe(4);
  expect(build(root, "html")).toContain("&lt;!-- keep this --&gt; [^1]: sample");
});
