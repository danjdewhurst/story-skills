import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { shunnHtml } from "../src/packaging.js";
import { buildBook, computeWordCounts, exportManuscript, validateProject } from "../src/story.js";
import { makeTempDir, readArchiveText, writeMarkdown } from "./helpers.js";

const repoRoot = path.join(import.meta.dir, "..");

// A one-chapter book in `language` with `prose` as its chapter text. Builds
// and checks read only the files that exist, so the two files are enough.
function project(language, prose) {
  const root = path.join(makeTempDir(), "breaks");
  writeMarkdown(path.join(root, "story.md"), `title: Breaks\nschema-version: 2\nlanguage: ${language}`);
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft", `\n## Chapter Text\n\n${prose}`);
  return root;
}

function file(root, options) {
  return fs.readFileSync(buildBook(root, options).outFile, "utf8");
}

// Every build that turns prose into paragraphs, as text: each archive's
// entries, and the whole file for the rest. `skip` names those not to make.
function builds(root, skip = []) {
  const makers = {
    epub: () => readArchiveText(buildBook(root, { format: "epub" }).outFile),
    docx: () => readArchiveText(buildBook(root, { format: "docx" }).outFile),
    shunnDocx: () => readArchiveText(buildBook(root, { format: "docx", shunn: true }).outFile),
    shunn: () => file(root, { format: "shunn" }),
    html: () => file(root, { format: "html" }),
    print: () => file(root, { format: "print" }),
    narration: () => file(root, { format: "narration" }),
    ink: () => file(root, { format: "ink" })
  };
  return Object.fromEntries(Object.entries(makers).filter(([name]) => !skip.includes(name)).map(([name, make]) => [name, make()]));
}

// The Shunn PDF's HTML source, which `build --format shunn --pdf` renders.
function shunnPdfHtml(language, body) {
  return shunnHtml({ meta: { language }, chapters: [{ heading: "One", byline: "", body }] }, {
    title: "Breaks", author: "Ada", lead: "Ada", editors: "", labels: undefined, contact: [], words: 10, pack: undefined, shortForm: false
  });
}

const SONG = "The old song went:\n\n*Ember given, fire kept,\\\nEmber taken, mountain wept,  \nWhat the Vale has lent.*\n\n> Dear Mara,\n>\n> Come home.\\\n> Your father\n\nShe hummed it anyway.";

describe("scene-break lines in builds (#551)", () => {
  test("quoted fences keep literal code and lose their language and markers (#1200)", () => {
    const prose = "She read the screen.\n\n> ```text\n> STATION LOG\n>\n> All *quiet*.\n> ```\n\n> ```text\n> One line\n> ```";
    const root = project("en", prose);
    const plain = project("en", prose.replace(/^> ?/gm, ""));
    for (const book of [root, plain]) {
      expect(computeWordCounts(book).total).toBe(10);
    }
    const output = builds(root, ["ink", "narration"]);
    for (const text of Object.values(output)) {
      expect(text).toContain("STATION LOG");
      expect(text).toContain("All *quiet*.");
      expect(text).toContain("One line");
      expect(text).not.toContain("```");
      expect(text).not.toContain("text One line");
    }
    expect(output.shunn).toContain("> STATION LOG\n\n> All *quiet*.\n\n> One line");
    expect(output.epub).toContain("<blockquote><p>STATION LOG</p><p>All *quiet*.</p><p>One line</p></blockquote>");
    expect(output.docx).toContain('<w:pStyle w:val="Quote"/>');
  });

  test("comments and footnote definitions in quoted fences print and count as code", () => {
    const code = "```html\n<!-- keep this -->\n```\n\n```text\n[^1]: sample\n```";
    for (const body of [code, code.replace(/^(.+)/gm, "> $1")]) {
      const root = project("en", body);
      expect(computeWordCounts(root).total).toBe(4);
      const output = builds(root, ["ink", "narration"]);
      for (const [format, text] of Object.entries(output)) {
        expect(text).toContain(format === "shunn" ? "<!-- keep this -->" : "&lt;!-- keep this --&gt;");
        expect(text).toContain("[^1]: sample");
        expect(text).not.toContain("```");
      }
    }
  });

  // The same scenes with and without blank lines around each break.
  const spaced = "He left.\n\n* * *\n\nShe came.\n\n---\n\nThen night.\n\n#\n\nMorning.\n";
  const tight = "He left.\n* * *\nShe came.\n---\nThen night.\n#\nMorning.\n";

  test("a scene-break line ends the paragraph with no blank line around it, in every format", () => {
    const expected = builds(project("en", spaced));
    const output = builds(project("en", tight));
    for (const [format, text] of Object.entries(output)) {
      expect({ format, same: text === expected[format] }).toEqual({ format, same: true });
    }
    expect(output.epub).toContain("<p>He left.</p><p>* * *</p><p>She came.</p><p>* * *</p><p>Then night.</p><p>* * *</p><p>Morning.</p>");
    expect(output.docx.match(/<w:pStyle w:val="SceneBreak"\/>/g)).toHaveLength(3);
    expect(output.shunn).toMatch(/He left\.\n\n(#|\* \* \*)\n\nShe came\./);
    // The review copy labels the four paragraphs, as it does the spaced text.
    expect(output.html).toContain('<p id="ch01-p4">');
    expect(output.html).not.toContain('<p id="ch01-p5">');
    expect(output.narration).toContain("He left.\n\n[pause]\n\nShe came.\n\n[pause]\n\nThen night.\n\n[pause]\n\nMorning.");
    expect(output.ink).toContain("He left.\n\n\\* * *\n\nShe came.\n\n\\---\n\nThen night.\n\n\\#\n\nMorning.");
    expect(shunnPdfHtml("en", tight)).toBe(shunnPdfHtml("en", spaced));
  });

  test("a scene-break line inside a quote ends the quoted paragraph", () => {
    // The narration script and ink keep a quote's `>` markers as written.
    const skip = ["narration", "ink"];
    const expected = builds(project("en", "> A letter.\n>\n> ***\n>\n> Signed.\n"), skip);
    const output = builds(project("en", "> A letter.\n> ***\n> Signed.\n"), skip);
    for (const [format, text] of Object.entries(output)) {
      expect({ format, same: text === expected[format] }).toEqual({ format, same: true });
    }
    expect(output.epub).toContain("<blockquote><p>A letter.</p></blockquote><p>* * *</p><blockquote><p>Signed.</p></blockquote>");
  });

  test("a break line in a code fence is code, and the paragraph stays whole", () => {
    const prose = "Before.\n\n```\nINCOMING TRANSMISSION\n----------\nOrigin: unknown\n```\n\nAfter.\n";
    const output = { ...builds(project("en", prose)), shunnPdf: shunnPdfHtml("en", prose) };
    for (const [format, text] of Object.entries(output)) {
      const line = format === "narration" ? "INCOMING TRANSMISSION\n----------\nOrigin: unknown" : "INCOMING TRANSMISSION ---------- Origin: unknown";
      expect({ format, whole: text.includes(line) }).toEqual({ format, whole: true });
    }
    expect(output.epub).toContain("<p>Before.</p><p>INCOMING TRANSMISSION ---------- Origin: unknown</p><p>After.</p>");
    expect(output.narration).toContain("```\nINCOMING TRANSMISSION\n----------\nOrigin: unknown\n```");
    expect(output.ink).toContain("``` INCOMING TRANSMISSION ---------- Origin: unknown ```");
  });

  test("code lines that start with # or > print as written, not as a heading or a quote", () => {
    const prose = "Before.\n\n```\n# Station log\n> lamp out 02:10\n```\n\n```\n> relit\n```\n\nAfter.\n";
    const output = { ...builds(project("en", prose)), shunnPdf: shunnPdfHtml("en", prose) };
    expect(output.epub).toContain("<p>Before.</p><p># Station log &gt; lamp out 02:10</p><p>&gt; relit</p><p>After.</p>");
    expect(output.html).toMatch(/<p id="ch01-p2">.*# Station log &gt; lamp out 02:10<\/p>\n<p id="ch01-p3">.*&gt; relit<\/p>\n<p id="ch01-p4">.*After\.<\/p>/);
    expect(output.shunnPdf).toContain("# Station log &gt; lamp out 02:10");
    for (const format of ["docx", "shunnDocx", "print"]) {
      expect({ format, text: output[format] }).toEqual({ format, text: expect.stringContaining("# Station log &gt; lamp out 02:10") });
    }
    for (const format of ["epub", "html", "print", "shunnPdf"]) {
      expect({ format, quoted: output[format].includes("<blockquote>") }).toEqual({ format, quoted: false });
    }
    for (const format of ["docx", "shunnDocx"]) {
      const styles = ["Station log", "relit"].map((words) => {
        const paragraph = output[format].split("<w:p>").find((part) => part.includes(words));
        expect(paragraph).toContain("</w:p>");
        return /<w:pStyle w:val="([^"]*)"/.exec(paragraph)?.[1] ?? "";
      });
      expect({ format, marked: styles.filter((style) => /heading|quote/i.test(style)) }).toEqual({ format, marked: [] });
    }
    // Escaped, so a markdown reader shows the text and no chapter heading.
    expect(output.shunn).toContain("Before.\n\n\\# Station log > lamp out 02:10\n\n\\> relit\n\nAfter.");
    expect(output.narration).toContain("```\n# Station log\n> lamp out 02:10\n```");
  });

  test("a heading in a block quote loses its # marks, as one outside a quote does", () => {
    const prose = "Before.\n\n> ## NOTICE ##\n> Keep off the rocks.\n>\n>> # By order\n\nAfter.\n";
    const output = { ...builds(project("en", prose)), shunnPdf: shunnPdfHtml("en", prose) };
    expect(output.epub).toContain("<p>Before.</p><blockquote><p>NOTICE Keep off the rocks.</p><p>By order</p></blockquote><p>After.</p>");
    expect(output.html).toMatch(/<p id="ch01-p2">.*NOTICE Keep off the rocks\.<\/p>\n<p id="ch01-p3">.*By order<\/p>/);
    expect(output.shunn).toContain("> NOTICE Keep off the rocks.\n\n> By order\n");
    expect(output.narration).toContain("> NOTICE\n> Keep off the rocks.\n>\n>> By order");
    for (const format of ["docx", "shunnDocx", "print", "shunnPdf"]) {
      expect({ format, text: output[format] }).toEqual({ format, text: expect.stringContaining("NOTICE Keep off the rocks.") });
      expect({ format, hashes: output[format].includes("## NOTICE") }).toEqual({ format, hashes: false });
    }
  });

  test("a # line in a code fence inside a block quote prints as written", () => {
    const prose = "Before.\n\n> ```\n> # Station log\n> > lamp out 02:10\n> 03:10 lamp out\n> ```\n> # Signed\n\nPlain.\n> ```\n> # Not code\n\nAfter.\n";
    const output = { ...builds(project("en", prose)), shunnPdf: shunnPdfHtml("en", prose) };
    for (const [format, text] of Object.entries(output)) {
      const has = (words) => text.replaceAll("\\", "").includes(words);
      expect({ format, log: has("# Station log") && /(?:>|&gt;) lamp out 02:10/.test(text), signed: has("# Signed"), open: has("# Not code") })
        .toEqual({ format, log: true, signed: format === "ink", open: format === "ink" });
    }
  });

  test("a break line indented by four columns or more stays in its paragraph, as in CommonMark", () => {
    const output = builds(project("en", "One\n    ---\ntwo.\n\nThree\n\t***\nfour.\n"), ["docx", "shunnDocx", "shunn", "html", "print"]);
    expect(output.epub).toContain("<p>One --- two.</p><p>Three *** four.</p>");
    expect(output.narration).not.toContain("[pause]");
    expect(output.ink).toContain("One --- two.\n\nThree *** four.");
  });

  test("the markdown build, story export, and Twee keep the prose as written", () => {
    const root = project("en", tight);
    expect(file(root, { format: "markdown" })).toContain("He left.\n* * *\nShe came.\n---\nThen night.\n");
    expect(fs.readFileSync(exportManuscript(root, { out: "dist/book.md" }).outFile, "utf8")).toContain("He left.\n* * *\nShe came.\n---\nThen night.\n");
    expect(file(root, { format: "twee" })).toContain("He left.\n* * *\nShe came.\n---\nThen night.\n");
  });

  test("validate warns about a --- right under a line of text, which markdown viewers read as a heading underline", () => {
    const warnings = (prose) => validateProject(project("en", prose)).warnings.filter((warning) => warning.code === "ambiguous-scene-break");
    expect(warnings(tight).map((warning) => [warning.message, warning.file])).toEqual([[
      "chapters/chapter-01.md has a --- scene break right under a line of text (line 12): builds print a scene break, but markdown viewers read it as a heading underline, so put a blank line above it",
      "chapters/chapter-01.md"
    ]]);
    expect(warnings("One.\n---\nTwo.\n---\nThree.\n")[0].message).toBe(
      "chapters/chapter-01.md has 2 --- scene breaks right under a line of text (lines 10, 12): builds print scene breaks, but markdown viewers read them as heading underlines, so put a blank line above each"
    );
    expect(warnings(spaced)).toEqual([]);
  });
});

describe("soft-wrapped Chinese and Japanese lines in builds (#599)", () => {
  test("kirimi-eki-no-wasuremono wrapped after each sentence builds as it does unwrapped", () => {
    const example = path.join(repoRoot, "examples", "kirimi-eki-no-wasuremono");
    const read = (name) => fs.readFileSync(path.join(example, name), "utf8");
    const [head, prose] = read("chapters/chapter-01.md").split("## Chapter Text");
    // One chapter is enough prose, and builds faster than the whole book.
    const book = (chapterProse) => {
      const root = path.join(makeTempDir(), "kirimi-eki-no-wasuremono");
      fs.mkdirSync(path.join(root, "chapters"), { recursive: true });
      fs.writeFileSync(path.join(root, "story.md"), read("story.md"));
      fs.writeFileSync(path.join(root, "chapters", "chapter-01.md"), `${head}## Chapter Text${chapterProse}`);
      return root;
    };
    // A break after each 。 that does not end its line or close a quote.
    let wraps = 0;
    const broken = prose.replace(/。(?=[^」\n])/g, () => {
      wraps += 1;
      return "。\n";
    });
    expect(wraps).toBeGreaterThan(10);
    const expected = builds(book(prose));
    const output = builds(book(broken));
    for (const format of ["epub", "docx", "shunnDocx", "shunn", "html", "print", "ink"]) {
      expect({ format, same: output[format] === expected[format] }).toEqual({ format, same: true });
    }
    // The narration script keeps the lines as written, as the markdown
    // export does.
    expect(output.narration).not.toBe(expected.narration);
  });

  test("a line break between Chinese or Japanese characters is dropped, and a space kept beside other text, in every format", () => {
    const prose = [
      "一行目の文。",
      "二行目の文。",
      "",
      "東京で",
      "Alice に会った。",
      "She said hi.",
      "「こんにちは」と",
      "言った。",
      "",
      "他说：",
      "\u201c你好。\u201d",
      "然后走了。",
      "",
      "The lamp",
      "is dark.",
      ""
    ].join("\n");
    const output = { ...builds(project("ja", prose), ["narration"]), shunnPdf: shunnPdfHtml("ja", prose) };
    for (const [format, text] of Object.entries(output)) {
      expect({
        format,
        japanese: text.includes("一行目の文。二行目の文。"),
        mixed: text.includes("東京で Alice に会った。 She said hi. 「こんにちは」と言った。"),
        chinese: text.includes("他说：\u201c你好。\u201d然后走了。"),
        latin: text.includes("The lamp is dark.")
      }).toEqual({ format, japanese: true, mixed: true, chinese: true, latin: true });
    }
  });

  test("a line that ends or starts with emphasis or code keeps its space, so the markup stays apart", () => {
    const prose = "**強調**\n**次**\n\n*彼は*\n*言った*\n\n他说`东京`\n`大阪`很远\n";
    const output = { ...builds(project("ja", prose), ["narration"]), shunnPdf: shunnPdfHtml("ja", prose) };
    expect(output.epub).toContain("<p><strong>強調</strong> <strong>次</strong></p><p><em>彼は</em> <em>言った</em></p><p>他说东京 大阪很远</p>");
    expect(output.html).toContain("<strong>強調</strong> <strong>次</strong>");
    expect(output.shunn).toContain("**強調** **次**\n\n*彼は* *言った*\n\n他说`东京` `大阪`很远");
    expect(output.ink).toContain("\\**強調** **次**\n\n\\*彼は* *言った*\n\n他说`东京` `大阪`很远");
    for (const [format, text] of Object.entries(output)) {
      expect({ format, merged: /強調\*\*\*\*次|彼は\*\*言った|东京``大阪/.test(text) }).toEqual({ format, merged: false });
    }
  });

  test("a heading's text keeps a space before the line under it", () => {
    const output = { ...builds(project("ja", "### 第二部\n本文が始まる。\n")), shunnPdf: shunnPdfHtml("ja", "### 第二部\n本文が始まる。\n") };
    expect(output.narration).toContain("第二部\n本文が始まる。");
    expect(output.ink).toContain("\\#\\#\\# 第二部 本文が始まる。");
    delete output.narration;
    for (const [format, text] of Object.entries(output)) {
      expect({ format, spaced: text.includes("第二部 本文が始まる。") }).toEqual({ format, spaced: true });
    }
  });

  test("a hard line break between Chinese or Japanese lines stays a break", () => {
    const epub = readArchiveText(buildBook(project("ja", "一行目。\\\n二行目。  \n三行目。\n"), { format: "epub" }).outFile);
    expect(epub).toContain("<p>一行目。<br/>二行目。<br/>三行目。</p>");
  });
});

describe("hard breaks and blockquotes (#245)", () => {
  test("a quoted line directly after a plain line starts its own paragraph", () => {
    const root = project("en", "She read the note.\n> Come home.");
    const html = file(root, { format: "html" });
    expect(html).toMatch(/<p id="ch01-p1">.*She read the note\.<\/p>\n<blockquote>\n<p id="ch01-p2">.*Come home\.<\/p>\n<\/blockquote>/);
  });

  test("every paragraph build keeps hard breaks and sets quotes as blockquotes", () => {
    const root = project("en", SONG);

    const html = file(root, { format: "html" });
    expect(html).toContain("<em>Ember given, fire kept,<br>Ember taken, mountain wept,<br>What the Vale has lent.</em>");
    expect(html).toMatch(/<blockquote>\n<p id="ch01-p3">.*Dear Mara,<\/p>\n<p id="ch01-p4">.*Come home\.<br>Your father<\/p>\n<\/blockquote>\n<p id="ch01-p5">/);

    const print = file(root, { format: "print" });
    expect(print).toContain("<blockquote>\n<p>Dear Mara,</p>\n<p>Come home.<br>Your father</p>\n</blockquote>");

    const epub = readArchiveText(buildBook(root, { format: "epub" }).outFile);
    expect(epub).toContain("<em>Ember given, fire kept,<br/>Ember taken, mountain wept,<br/>What the Vale has lent.</em>");
    expect(epub).toContain("<blockquote><p>Dear Mara,</p><p>Come home.<br/>Your father</p></blockquote><p>She hummed it anyway.</p>");

    const docx = readArchiveText(buildBook(root, { format: "docx" }).outFile);
    expect(docx).toContain(`fire kept,</w:t><w:br/><w:t xml:space="preserve">Ember taken`);
    expect(docx).toContain(`<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t xml:space="preserve">Dear Mara,</w:t></w:r></w:p>`);
    expect(docx).toContain(`w:styleId="Quote"`);

    const shunnDocx = readArchiveText(buildBook(root, { format: "docx", shunn: true, out: "dist/s.docx" }).outFile);
    expect(shunnDocx).toContain(`<w:ind w:left="720" w:right="720" w:firstLine="0"/>`);
    expect(shunnDocx).toContain(`Come home.</w:t><w:br/><w:t xml:space="preserve">Your father`);

    const shunn = file(root, { format: "shunn" });
    expect(shunn).toContain("*Ember given, fire kept,\\\nEmber taken, mountain wept,\\\nWhat the Vale has lent.*");
    expect(shunn).toContain("> Dear Mara,\n\n> Come home.\\\n> Your father\n\nShe hummed it anyway.");
  });

  test("a soft line break still joins, and a trailing backslash ends no line", () => {
    const root = project("en", "One line\nand the next.\\");
    const html = file(root, { format: "html" });
    expect(html).toContain("One line and the next.\\</p>");
  });
});

describe("sweep fixes", () => {
  test("builds read escaped and # scene breaks, hard breaks, and escapes", () => {
    const root = project("en", "Mara didn\\'t look.\n\n\\* \\* \\*\n\nShe said, \"It's nothing.\"\\\nThe gate was open.\n\n#\n\nEnd.");
    expect(computeWordCounts(root).total).toBe(12);
    const html = file(root, { format: "html" });
    expect(html.match(/class="scene-break"/g)).toHaveLength(2);
    expect(html).toContain("nothing.&quot;<br>The gate");
    const narration = file(root, { format: "narration" });
    expect(narration.match(/\[pause\]/g)).toHaveLength(2);
  });
});

describe("line ends and inline markup in builds", () => {
  const html = (prose) => file(project("en", prose), { format: "html" });

  test("emphasis beside supplementary symbols uses the whole character (#966)", () => {
    expect(html("**Wow!**😀 and 😀_really_ 😀")).toContain("<strong>Wow!</strong>😀 and 😀<em>really</em> 😀");
  });

  test("only spaces after a closing comment make a break (#967)", () => {
    const prose = "Late.  <!-- one --> <!-- two -->\nAlone.  <!-- three -->\nHere. <!-- four --> \nNow.<!-- five -->  \nEnd.";
    expect(html(prose)).toContain("Late. Alone. Here. Now.<br>End.");
    expect(html("Path\\  <!-- draft -->\ncontinues.")).toContain("Path\\ continues.");
  });

  test("a backslash escapes a comment opener unless itself escaped (#970)", () => {
    const root = project("en", "Type \\<!-- this --> here.\n\nPath\\\\<!-- hidden --> home.\n\nOpen \\<!--");
    const text = file(root, { format: "html" });
    expect(text).toContain("Type &lt;!-- this --&gt; here.");
    expect(text).toContain("Path\\ home.");
    expect(text).toContain("Open &lt;!--");
    expect(validateProject(root).warnings.filter(({ code }) => code === "unclosed-comment")).toEqual([]);
  });

  test("only an odd run of backslashes breaks a line (#971)", () => {
    expect(html("Path\\\\\ncontinues\\\\\\\nhere.")).toContain("Path\\ continues\\<br>here.");
  });

  test("a final verse break disappears at stanza boundaries and chapter end (#972)", () => {
    const root = project("en", "Tide\\\nout\\\n\nGulls\\\nreturn\\");
    writeMarkdown(path.join(root, "story.md"), "title: Breaks\nschema-version: 2\nlanguage: en\nform: poetry-collection");
    const text = file(root, { format: "html" });
    expect(text).toContain("Tide<br>out</p>");
    expect(text).toContain("Gulls<br>return</p>");
    expect(file(root, { format: "ink" })).toContain("Tide\nout\n\nGulls\nreturn\n");
  });

  test("two spaces break both opening and continuation lines in a note (#981)", () => {
    expect(html("Verse.[^1]\n\n[^1]: Roses  \nViolets  \nBlue.")).toContain("Roses<br>Violets<br>Blue.");
  });

  test("trailing tabs do not create hard breaks in footnotes", () => {
    expect(html("Verse.[^1]\n\n[^1]: First\t\nNext\t\nLast.")).toContain("First Next Last.");
  });

  test("narration keeps literal backslashes at paragraph ends", () => {
    const root = project("en", "Path\\\n\nNext.\\\nStill here.\\\n   \nEnd.");
    expect(file(root, { format: "narration" })).toContain("Path\\\n\nNext.\nStill here.\\\n\nEnd.");
  });

  test("a fenced command keeps its continuation backslash (#1034)", () => {
    const root = project("en", "```\nmake \\\n  all\n```");
    expect(file(root, { format: "html" })).toContain("make \\<br>all");
    expect(file(root, { format: "narration" })).toContain("make \\\n  all");
    expect(readArchiveText(buildBook(root, { format: "docx" }).outFile)).toContain("make \\</w:t><w:br/>");
  });
});
