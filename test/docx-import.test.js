import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { runCli } from "../src/cli.js";
import { docxMarkdown, MAX_DOCX_PART_BYTES } from "../src/docx.js";
import { scanComments } from "../src/markdown.js";
import { wordParagraphs, writeZip } from "../src/packaging.js";
import { declaredZip, expectLinearGrowth, makeTempDir, memoryIo, REPEATS_LINUX_CI, treeSnapshot, writeMarkdown } from "./helpers.js";

const repoRoot = path.join(import.meta.dir, "..");
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

// Styles as a localised Word writes them: the ids are not English, and the
// names are what mark a heading, a quote, or an emphasis style.
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}>
<w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/><w:basedOn w:val="Standard"/><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Standard"/><w:rPr><w:b/><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ChapterHead"><w:name w:val="Chapter Head"/><w:basedOn w:val="Standard"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Zitat"><w:name w:val="Quote"/><w:basedOn w:val="Standard"/></w:style>
<w:style w:type="character" w:styleId="Hervorhebung"><w:name w:val="Emphasis"/><w:rPr><w:i/></w:rPr></w:style>
</w:styles>`;

function documentXml(body) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`;
}

function paragraph(runs, properties = "") {
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ""}${runs}</w:p>`;
}

function run(text, properties = "") {
  return `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
}

function symbol(font, char) {
  return `<w:sym w:font="${font}" w:char="${char}"/>`;
}

function docxEntries(body, { styles = STYLES, entries = [] } = {}) {
  return [
    { name: "[Content_Types].xml", content: "<Types/>" },
    { name: "word/document.xml", content: documentXml(body) },
    ...(styles === null ? [] : [{ name: "word/styles.xml", content: styles }]),
    ...entries
  ];
}

function docxFile(file, body, options) {
  writeZip(file, docxEntries(body, options));
}

// The same parts in memory, for tests that never read a file. All are
// deflated: rawZip below makes stored and misdeclared entries.
function docxBytes(body, options) {
  return declaredZip(docxEntries(body, options).map(({ name, content }) => ({ name, content: Buffer.from(content) })));
}

function chapterText(file) {
  const text = fs.readFileSync(file, "utf8");
  return text.slice(text.indexOf("## Chapter Text") + "## Chapter Text".length).trim();
}

function chapterTitle(file) {
  return fs.readFileSync(file, "utf8").match(/^title: (.*)$/m)[1];
}

function chapterFiles(root) {
  return fs.readdirSync(path.join(root, "chapters")).filter((name) => /^chapter-\d+\.md$/.test(name)).sort().map((name) => path.join(root, "chapters", name));
}

function importCli(cwd, ...argv) {
  const io = memoryIo(cwd);
  const code = runCli(["import", ...argv], io);
  return { code, out: io.output(), err: io.error() };
}

describe("docxMarkdown", () => {
  test("keeps a final dash line as a scene break", () => {
    const { text } = docxMarkdown(docxBytes(paragraph(run("Yours, Ann") + "<w:r><w:br/></w:r>" + run("---"))));
    expect(wordParagraphs(text).at(-1)).toEqual({ sceneBreak: true });
  });

  test("character styles toggle paragraph emphasis unless the run sets it directly (#1010)", () => {
    for (const [property, mark] of [["i", "*"], ["b", "**"]]) {
      const styles = `<w:styles ${W}>
        <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:rPr><w:${property}/></w:rPr></w:style>
        <w:style w:type="character" w:styleId="Accent"><w:rPr><w:${property}/></w:rPr></w:style>
      </w:styles>`;
      const accent = '<w:rStyle w:val="Accent"/>';
      const body = paragraph(run("It was ") + run("never", accent) + run(" mine.", accent + `<w:${property}/>`), '<w:pStyle w:val="Quote"/>');
      expect(docxMarkdown(docxBytes(body, { styles })).text).toBe(`> ${mark}It was${mark} never ${mark}mine.${mark}\n`);
    }
  });

  test("leaves out hidden styles and symbols unless the run overrides them (#1002)", () => {
    const styles = `<w:styles ${W}>
      <w:style w:type="paragraph" w:styleId="Private"><w:rPr><w:vanish/></w:rPr></w:style>
      <w:style w:type="character" w:styleId="Note"><w:rPr><w:vanish/></w:rPr></w:style>
    </w:styles>`;
    const note = '<w:rStyle w:val="Note"/>';
    const body = paragraph(run("Seen.") + run(" secret", note) + run(" hidden", "<w:specVanish/>"))
      + paragraph(run("Private.") + run("Visible.", '<w:vanish w:val="0"/>'), '<w:pStyle w:val="Private"/>')
      + paragraph(`<w:r><w:rPr>${note}</w:rPr>${symbol("Wingdings", "F0AB")}</w:r>`);
    expect(docxMarkdown(docxBytes(body, { styles }))).toEqual({ text: "Seen.\n\nVisible.\n", notes: [] });
  });

  test("warns only for effective Word numbering, including inherited numbering (#1001)", () => {
    const dir = makeTempDir();
    const off = '<w:numPr><w:numId w:val="0"/></w:numPr>';
    const styles = `<w:styles ${W}>
      <w:style w:type="paragraph" w:styleId="Base"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Heading"><w:name w:val="heading 1"/><w:basedOn w:val="Base"/></w:style>
    </w:styles>`;
    const heading = '<w:pStyle w:val="Heading"/>';
    for (const [properties, code] of [[heading, 4], [off, 0], [heading + off, 0]]) {
      docxFile(path.join(dir, "draft.docx"), paragraph(run("The Arrival"), properties) + paragraph(run("Text.")), { styles });
      const result = importCli(dir, "draft.docx", "--title", "Book", "--dir", `book-${properties.length}`, "--fail-on-loss");
      expect(result.code).toBe(code);
      expect(result.err.includes("list numbering")).toBe(code === 4);
    }
  });

  test("reports a non-rule shape beside a Word rule", () => {
    const body = paragraph('<w:r><w:pict><v:rect o:hr="t"/><v:rect o:hr="f"/></w:pict></w:r>');
    const result = docxMarkdown(docxBytes(body));
    expect(result.text).toBe("***\n");
    expect(result.notes.map((note) => note.code)).toEqual(["images"]);
  });

  test("keeps a horizontal rule without treating ordinary pictures as rules (#1004)", () => {
    const mixed = paragraph('<w:r><w:pict><v:rect o:hr="t"/><v:shape><v:imagedata r:id="rId1"/></v:shape></w:pict></w:r>');
    const result = docxMarkdown(docxBytes(mixed));
    expect(result.text).toBe("***\n");
    expect(result.notes.map((note) => note.code)).toEqual(["images"]);
    const rule = paragraph('<w:r><w:pict><v:rect o:hr="t"><v:stroke/></v:rect></w:pict></w:r>');
    expect(docxMarkdown(docxBytes(rule))).toEqual({ text: "***\n", notes: [] });
    const picture = (hr, props) => paragraph(`<w:r><w:pict><v:rect o:hr="${hr}"/></w:pict></w:r>`, props);
    const body = paragraph(run("One.")) + picture("t") + paragraph(run("Two."));
    expect(docxMarkdown(docxBytes(body))).toEqual({ text: "One.\n\n***\n\nTwo.\n", notes: [] });
    expect(docxMarkdown(docxBytes(picture("t", '<w:outlineLvl w:val="0"/>'))).text).toBe("***\n");
    expect(docxMarkdown(docxBytes(picture("f"))).notes.map((note) => note.code)).toEqual(["images"]);
  });

  test("keeps the title after a line break in a numbered heading (#1006)", () => {
    const dir = makeTempDir();
    const br = "<w:r><w:br/></w:r>";
    const cases = [
      ["Chapter Twenty", "One Night in Rome"],
      ["Chapter Twenty:", "One Night in Rome"],
      ["Chapter Twenty", "One Night", "in Rome"]
    ];
    for (const [index, lines] of cases.entries()) {
      const heading = paragraph(lines.map((line) => run(line)).join(br), '<w:outlineLvl w:val="0"/>');
      const book = `book-${index}`;
      docxFile(path.join(dir, "rome.docx"), heading + paragraph(run("He waited.")));
      expect(importCli(dir, "rome.docx", "--title", "Rome", "--dir", book).code).toBe(0);
      expect(chapterTitle(chapterFiles(path.join(dir, book))[0])).toBe("One Night in Rome");
    }
  });

  test("imports typed hyphens unchanged (#1000)", () => {
    const dir = makeTempDir();
    docxFile(path.join(dir, "draft.docx"), paragraph(run("Wait--here---now.")));
    expect(importCli(dir, "draft.docx", "--title", "Draft", "--dir", "book").code).toBe(0);
    expect(chapterText(path.join(dir, "book", "chapters", "chapter-01.md"))).toBe("Wait--here---now.");
  });

  test("keeps internal Word breaks but trims repeated breaks at both ends", () => {
    const br = "<w:r><w:br/></w:r>";
    for (const count of [2, 3]) {
      const edge = br.repeat(count);
      const body = paragraph(edge + run("First") + br + run("Next") + edge);
      expect(docxMarkdown(docxBytes(body)).text).toBe("First\\\nNext\n");
    }
  });

  test("long no-break space runs take linear time", () => {
    const make = (size) => docxBytes(paragraph(run("A" + "\u00a0".repeat(size) + "B", "<w:i/>")));
    expectLinearGrowth((bytes) => docxMarkdown(bytes).text.length, make, 10000);
  });

  test("Word equations trigger the loss guard before creating a project", () => {
    const dir = makeTempDir();
    const body = paragraph(run("He wrote ") + "<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>" + run(" today."));
    docxFile(path.join(dir, "draft.docx"), body);
    const result = importCli(dir, "draft.docx", "--title", "Math", "--dir", "math", "--fail-on-loss");
    expect(result.code).toBe(4);
    expect(result.err).toContain("equations");
    expect(fs.existsSync(path.join(dir, "math"))).toBe(false);
  });

  test("writes headings, emphasis, quotes, breaks, and scene breaks as markdown", () => {
    const body = [
      paragraph(run("The Salt Road"), '<w:pStyle w:val="Titel"/>'),
      paragraph(run("Chapter 1: Low Tide"), '<w:pStyle w:val="berschrift1"/>'),
      paragraph(`<w:r><w:tab/><w:t>She said </w:t></w:r>${run("never ", "<w:i/>")}${run("again", '<w:rStyle w:val="Hervorhebung"/>')}${run(", and meant ")}${run("it", "<w:b/>")}${run(".")}`),
      paragraph(run("Plain", '<w:rStyle w:val="Hervorhebung"/><w:i w:val="0"/>')),
      paragraph(""),
      paragraph(run("* * *")),
      paragraph(run("#"), '<w:jc w:val="center"/>'),
      paragraph(`<w:r><w:t>Roses are red,</w:t><w:br/><w:t>salt is white.</w:t></w:r>`),
      paragraph(run("An ember given is a fire kept."), '<w:pStyle w:val="Zitat"/>'),
      paragraph(`${run("Before the break.")}<w:r><w:br w:type="page"/></w:r>${run("After it.")}`),
      paragraph(run("Chapter 2"), '<w:pStyle w:val="ChapterHead"/>'),
      paragraph(run("Part Two"), '<w:outlineLvl w:val="0"/>'),
      paragraph(run("Fish &amp; chips &#x2014; <none> &#8220;quoted&#8221;".replace("<none>", "&lt;b&gt;"))),
      paragraph(run("# not a heading")),
      paragraph(run("1. not a list")),
      paragraph(run("- not a list either")),
      paragraph(run("> not a quote")),
      paragraph(run("===")),
      paragraph(run("snake_case and *stars* and [brackets] and a back\\slash")),
      paragraph(`<w:r><w:t>co­op</w:t><w:noBreakHyphen/><w:t>era</w:t></w:r>`)
    ].join("");
    const { text, notes } = docxMarkdown(docxBytes(body));
    expect(notes).toEqual([]);
    expect(text).toBe([
      "# The Salt Road",
      "# Chapter 1: Low Tide",
      "She said *never again*, and meant **it**.",
      "Plain",
      "* * *",
      "***",
      "Roses are red,\\\nsalt is white.",
      "> An ember given is a fire kept.",
      "Before the break.",
      "After it.",
      "## Chapter 2",
      "# Part Two",
      "Fish & chips — \\<b> “quoted”",
      "\\# not a heading",
      "1\\. not a list",
      "\\- not a list either",
      "\\> not a quote",
      "\\===",
      "snake\\_case and \\*stars\\* and \\[brackets\\] and a back\\\\slash",
      "coop‑era"
    ].join("\n\n") + "\n");
  });

  test("keeps spaces outside emphasis markers and gives each line of an emphasised run its own", () => {
    const body = paragraph(`${run("A")}${run(" bold ", "<w:b/><w:i/>")}${run("word.")}`)
      + paragraph(`<w:r><w:rPr><w:i/></w:rPr><w:t>one</w:t><w:br/><w:t>two</w:t></w:r>`);
    expect(docxMarkdown(docxBytes(body)).text).toBe("A ***bold*** word.\n\n*one*\\\n*two*\n");
  });

  test("escapes literal character references but leaves ordinary ampersands alone (#969)", () => {
    const body = paragraph(run("&amp;mdash; &amp;#8212; &amp;#x2014; Q&amp;A"));
    expect(docxMarkdown(docxBytes(body)).text).toBe("\\&mdash; \\&#8212; \\&#x2014; Q&A\n");
  });

  test("keeps punctuation beside a word outside emphasis when needed (#964)", () => {
    const body = paragraph(run("No—", "<w:i/>") + run("but"))
      + paragraph(run("She waited") + run("—no, she hoped", "<w:i/>") + run("."))
      + paragraph(run("Stop.", "<w:b/>") + run("Now"))
      + paragraph(run("Wait!", "<w:i/>") + run(" Next."));
    expect(docxMarkdown(docxBytes(body)).text).toBe("*No*—but\n\nShe waited—*no, she hoped*.\n\n**Stop**.Now\n\n*Wait!* Next.\n");
  });

  test("reads tracked changes as accepted and names what it leaves out", () => {
    const body = [
      paragraph(`${run("Kept ")}<w:ins w:id="1"><w:r><w:t>added</w:t></w:r></w:ins><w:del w:id="2"><w:r><w:delText>removed</w:delText></w:r></w:del>${run(".")}`),
      paragraph(`<w:commentRangeStart w:id="0"/>${run("Commented")}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>`),
      paragraph(`${run("Noted")}<w:r><w:footnoteReference w:id="1"/></w:r>`),
      paragraph(`${run("Pictured")}<w:r><w:drawing><wp:inline><a:t>alt</a:t></wp:inline></w:drawing></w:r>`),
      paragraph(`<w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent>${paragraph(run("Boxed"))}</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${paragraph(run("Boxed again"))}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>${run("Around the box")}`),
      `<w:tbl><w:tr><w:tc>${paragraph(run("Cell"))}</w:tc></w:tr></w:tbl>`,
      paragraph(`${run("Reformatted", "<w:i/><w:rPrChange><w:rPr><w:b/></w:rPr></w:rPrChange>")}`),
      paragraph(`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run("7")}<w:r><w:fldChar w:fldCharType="end"/></w:r>`)
    ].join("");
    const { text, notes } = docxMarkdown(docxBytes(body));
    expect(text).toBe(["Kept added.", "Commented", "Noted", "Pictured", "Around the box", "Cell", "*Reformatted*", "7"].join("\n\n") + "\n");
    expect(notes.map((note) => note.code).sort()).toEqual(["comments", "footnotes", "images", "tables", "text-boxes", "tracked-changes"]);
  });

  test("reads a styles part with white space between its tags", () => {
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}>
  <w:style w:type="paragraph" w:styleId="H1">
    <w:name w:val="heading 1"/>
    <w:rPr>
      <w:b/>
    </w:rPr>
  </w:style>
</w:styles>`;
    expect(docxMarkdown(docxBytes(paragraph(run("Chapter One"), '<w:pStyle w:val="H1"/>'), { styles })).text).toBe("# Chapter One\n");
  });

  test("reads a document with no styles part", () => {
    expect(docxMarkdown(docxBytes(paragraph(run("Only text.")), { styles: null })).text).toBe("Only text.\n");
  });

  test("refuses files that are not a readable Word document", () => {
    expect(() => docxMarkdown(Buffer.from("not a zip at all, just some text"))).toThrow("it is not a readable zip file");
    expect(() => docxMarkdown(declaredZip([{ name: "word/styles.xml", content: Buffer.from(STYLES) }]))).toThrow("it has no word/document.xml");
    expect(() => docxMarkdown(docxBytes(`<!DOCTYPE w [<!ENTITY a "aaaa">]>${paragraph(run("&a;"))}`))).toThrow("document type declaration");
  });

  test("refuses an encrypted, damaged, oversized, or unknown-method entry", () => {
    const good = docxBytes(paragraph(run("Text.")));
    const central = good.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    const document = (() => {
      // The central entry for word/document.xml.
      let position = good.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      while (good.toString("utf8", position + 46, position + 46 + good.readUInt16LE(position + 28)) !== "word/document.xml") {
        position += 46 + good.readUInt16LE(position + 28) + good.readUInt16LE(position + 30) + good.readUInt16LE(position + 32);
      }
      return position;
    })();
    expect(central).toBeGreaterThan(0);
    const changed = (edit) => {
      const copy = Buffer.from(good);
      edit(copy);
      return copy;
    };
    expect(() => docxMarkdown(changed((bytes) => bytes.writeUInt16LE(1, document + 8)))).toThrow("password-protected");
    expect(() => docxMarkdown(changed((bytes) => bytes.writeUInt32LE(bytes.readUInt32LE(document + 16) ^ 1, document + 16)))).toThrow("is damaged");
    expect(() => docxMarkdown(changed((bytes) => bytes.writeUInt32LE(MAX_DOCX_PART_BYTES + 1, document + 24)))).toThrow("byte limit");
    expect(() => docxMarkdown(changed((bytes) => bytes.writeUInt16LE(12, document + 10)))).toThrow("compression method 12");
  });

  test("stops a part that inflates past its declared size", () => {
    // A small deflate stream of zeros that claims to inflate to 10 bytes.
    const zip = declaredZip([{ name: "word/document.xml", content: Buffer.alloc(64 * 1024), size: 10 }]);
    expect(() => docxMarkdown(zip)).toThrow("is damaged");
  });
});

// A zip written by hand, so a test can break one field: each entry is
// stored (method 0) unless it gives its own method and data.
function rawZip(entries, { count, directorySize, directoryOffset, centralSignature = 0x02014b50 } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const content = Buffer.from(entry.content ?? "");
    const data = entry.data ?? content;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(entry.localSignature ?? 0x04034b50, 0);
    local.writeUInt16LE(entry.method ?? 0, 8);
    local.writeUInt32LE(zlib.crc32(content), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(centralSignature, 0);
    central.writeUInt16LE(entry.method ?? 0, 10);
    central.writeUInt32LE(zlib.crc32(content), 16);
    central.writeUInt32LE(entry.compressedSize ?? data.length, 20);
    central.writeUInt32LE(entry.size ?? content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count ?? entries.length, 8);
  end.writeUInt16LE(count ?? entries.length, 10);
  end.writeUInt32LE(directorySize ?? directory.length, 12);
  end.writeUInt32LE(directoryOffset ?? offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

describe("docxMarkdown on hand-made zips", () => {
  const document = (body) => ({ name: "word/document.xml", content: documentXml(body) });

  const root = (target, mode = "Internal") => ({
    name: "_rels/.rels",
    content: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}" TargetMode="${mode}"/></Relationships>`
  });

  test("reads a renamed main part and resolves its styles relative to that part", () => {
    const main = { name: "text/draft.xml", content: documentXml(paragraph(run("Hello."), '<w:pStyle w:val="Zitat"/>')) };
    const rels = { name: "text/_rels/draft.xml.rels", content: '<r:Relationships xmlns:r="http://schemas.openxmlformats.org/package/2006/relationships"><r:Relationship Id="s" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/styles" Target="../format/quotes.xml"/></r:Relationships>' };
    const styles = { name: "format/quotes.xml", content: STYLES };
    expect(docxMarkdown(rawZip([root("text/draft.xml"), main, rels, styles])).text).toBe("> Hello.\n");
  });

  test("keeps a conventional document when its package relationships are stale or unreadable", () => {
    const main = document(paragraph(run("Original.")));
    for (const rel of [root("missing.xml"), root("../old.xml"), { name: "_rels/.rels", content: "<Relationships" },
      { ...root("old.xml"), size: MAX_DOCX_PART_BYTES + 1 }]) {
      expect(docxMarkdown(rawZip([rel, main])).text).toBe("Original.\n");
    }
    const actual = { name: "draft.xml", content: documentXml(paragraph(run("Selected."))) };
    expect(docxMarkdown(rawZip([root("draft.xml"), main, actual])).text).toBe("Selected.\n");
  });

  test("selects the document by its Word namespace even when the root prefix differs", () => {
    for (const [tag, declaration] of [
      ["document", 'xmlns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'],
      ["ms:document", 'xmlns:ms="http://purl.oclc.org/ooxml/wordprocessingml/main"']
    ]) {
      const main = { name: "draft.xml", content: `<${tag} ${declaration} ${W}><w:body>${paragraph(run("Selected."))}</w:body></${tag}>` };
      const parts = [root(main.name), main];
      expect(docxMarkdown(rawZip(parts)).text).toBe("Selected.\n");
      expect(docxMarkdown(rawZip([...parts, document(paragraph(run("Old.")))])).text).toBe("Selected.\n");
    }
  });

  test("folder import keeps prose in renamed Word parts with default or alternate namespaces", () => {
    const dir = makeTempDir();
    const source = path.join(dir, "drafts");
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "03-end.md"), "# Chapter 3\n\nEnd.\n");
    for (const [number, prefix, uri] of [
      [1, "", "http://schemas.openxmlformats.org/wordprocessingml/2006/main"],
      [2, "ms:", "http://purl.oclc.org/ooxml/wordprocessingml/main"]
    ]) {
      const declaration = prefix ? "xmlns:ms" : "xmlns";
      const main = `<x:document ${declaration}="${uri}" xmlns:a="${uri}" xmlns:w="urn:foreign">
        <x:body><x:p><x:r><x:t>Chapter ${number}</x:t></x:r></x:p>
        <x:p><x:pPr><x:pStyle a:val="Zitat" w:val="Standard"/></x:pPr>
        <x:r><x:t>Kept ${number}.</x:t><w:t>Foreign.</w:t></x:r></x:p></x:body></x:document>`.replaceAll("x:", prefix);
      writeZip(path.join(source, `0${number}.docx`), [
        root("draft.xml"), { name: "draft.xml", content: main },
        { name: "word/styles.xml", content: STYLES.replaceAll("w:", "fmt:").replace("xmlns:w=", "xmlns:fmt=") }
      ]);
    }
    expect(importCli(dir, "drafts", "--title", "Book", "--dir", "book").code).toBe(0);
    expect(chapterFiles(path.join(dir, "book")).map(chapterText)).toEqual(["> Kept 1.", "> Kept 2.", "End."]);
  });

  test("restores namespace bindings after nested and empty elements", () => {
    const body = `<w:p><w:r><w:t>One</w:t><w:t xmlns:w="urn:other">lost</w:t>
      <w:br xmlns:w="urn:other"/><w:t> two</w:t></w:r></w:p>`;
    expect(docxMarkdown(docxBytes(body)).text).toBe("One two\n");
  });

  test("never imports comment paragraphs as the main document", () => {
    const comments = { name: "word/comments.xml", content: `<w:comments ${W}><w:comment w:id="1">${paragraph(run("Feedback."))}</w:comment></w:comments>` };
    const rel = root(comments.name);
    expect(docxMarkdown(rawZip([rel, comments, document(paragraph(run("Original.")))])).text).toBe("Original.\n");
    expect(() => docxMarkdown(rawZip([rel, comments]))).toThrow("no word/document.xml");
    expect(() => docxMarkdown(rawZip([{ ...comments, name: "word/document.xml" }]))).toThrow("no word/document.xml");
  });

  test("rejects a main part with no root element", () => {
    expect(() => docxMarkdown(rawZip([{ name: "word/document.xml", content: "<?xml version='1.0'?> <!-- empty -->" }]))).toThrow("no word/document.xml");
  });

  test("reports a damaged selected document even when the conventional part exists", () => {
    const main = document(paragraph(run("Original.")));
    const selected = { name: "draft.xml", content: "<w:document><w:body>" };
    expect(() => docxMarkdown(rawZip([root(selected.name), main, selected]))).toThrow("its XML is damaged");
    expect(() => docxMarkdown(rawZip([root(selected.name), main, { ...selected, size: MAX_DOCX_PART_BYTES + 1 }]))).toThrow("byte limit");
  });

  test("only reads internal main parts within the package and checks relationship XML", () => {
    const main = { name: "draft.xml", content: documentXml(paragraph(run("Hello."))) };
    for (const rel of [root("draft.xml", "External"), root("../draft.xml"), root("//draft.xml"), root("https://draft.xml"), root("missing.xml")]) {
      expect(() => docxMarkdown(rawZip([rel, main]))).toThrow("no word/document.xml");
    }
    expect(() => docxMarkdown(rawZip([{ ...root("draft.xml"), size: MAX_DOCX_PART_BYTES + 1 }, main]))).toThrow("byte limit");
    expect(() => docxMarkdown(rawZip([{ name: "_rels/.rels", content: "<!DOCTYPE Relationships><Relationships/>" }, main]))).toThrow("document type");
  });

  test("reads a stored entry, a byte-order mark, CDATA, and text after the last tag", () => {
    const xml = `\ufeff<w:document ${W}><w:body><w:p><w:r><w:t><![CDATA[Fish & <chips>]]></w:t></w:r></w:p><!-- a comment --><?pi?></w:body></w:document>trailing`;
    expect(docxMarkdown(rawZip([{ name: "word/document.xml", content: xml }])).text).toBe("Fish & \\<chips>\n");
  });

  test("refuses a part cut short or with tags that do not match", () => {
    const before = `<w:document ${W}><w:body><w:p><w:r><w:t>Before</w:t></w:r></w:p>`;
    for (const xml of [`${before}<!-- never closed`, `${before}</w:body>`, `${before}</w:r></w:body></w:document>`]) {
      expect(() => docxMarkdown(rawZip([{ name: "word/document.xml", content: xml }]))).toThrow("its XML is damaged");
    }
  });

  test("refuses a part that is not valid UTF-8", () => {
    const xml = Buffer.concat([Buffer.from(`<w:document ${W}><w:body><w:p><w:r><w:t>caf`), Buffer.from([0xe9]), Buffer.from("</w:t></w:r></w:p></w:body></w:document>")]);
    expect(() => docxMarkdown(rawZip([{ name: "word/document.xml", content: xml }]))).toThrow("word/document.xml is not valid UTF-8 text");
  });

  test("reads symbols from the Symbol and Wingdings fonts as plain characters", () => {
    const text = (...symbols) => docxMarkdown(docxBytes(paragraph(`${run("It was 20")}<w:r>${symbols.map(([font, char]) => symbol(font, char)).join("")}</w:r>${run("C.")}`)));
    expect(text(["Symbol", "F0B0"])).toEqual({ text: "It was 20°C.\n", notes: [] });
    // Word writes F0xx; the bare code in the font is allowed too.
    expect(text(["symbol", "61"], ["Symbol", "F05A"], ["Symbol", "F07E"], ["Symbol", "F0A0"], ["Symbol", "F0BC"], ["Symbol", "F0BF"], ["Symbol", "F0E5"], ["Symbol", "F0F2"], ["Symbol", "F020"]).text).toBe("It was 20αΖ∼€…↵∑∫ C.\n");
    expect(text(["Wingdings", "F04A"], ["Wingdings", "F069"], ["Wingdings", "F080"], ["Wingdings", "F08A"], ["Wingdings", "F095"], ["Wingdings", "F09D"], ["Wingdings", "F0AB"], ["Wingdings", "F0E0"], ["Wingdings", "F0E8"], ["Wingdings", "f0fc"]).text).toBe("It was 20☺♓⓪⑩❿🙟★→➔✔C.\n");
    // A code past the symbol fonts is Unicode in any font.
    expect(text(["Calibri", "2014"])).toEqual({ text: "It was 20—C.\n", notes: [] });
  });

  test("a paragraph of only ornaments is a scene break, with or without a character for them", () => {
    const only = (runs, properties) => docxMarkdown(docxBytes([paragraph(run("She shut the gate.")), paragraph(runs, properties), paragraph(run("Morning."))].join(""))).text;
    const broken = "She shut the gate.\n\n***\n\nMorning.\n";
    expect(only(`<w:r>${symbol("Wingdings", "F09B")}</w:r>`, '<w:jc w:val="center"/>')).toBe(broken);
    expect(only(`<w:r>${symbol("Wingdings", "F0AB")}<w:tab/>${symbol("Wingdings 2", "F0F5")}</w:r>${run(" ")}<w:r>${symbol("Webdings", "F021")}</w:r>`)).toBe(broken);
    expect(only(`<w:r>${symbol("Webdings", "F021")}</w:r>`)).toBe(broken);
    // Text beside an ornament, a letter or number, and a blank are none.
    expect(only(`<w:r>${symbol("Wingdings", "F0AB")}<w:t> Star</w:t></w:r>`)).toBe("She shut the gate.\n\n★ Star\n\nMorning.\n");
    expect(only(`<w:r>${symbol("Symbol", "F061")}</w:r>`)).toBe("She shut the gate.\n\nα\n\nMorning.\n");
    expect(only(`<w:r>${symbol("Symbol", "F020")}${symbol("Calibri", "2003")}</w:r>`)).toBe("She shut the gate.\n\nMorning.\n");
    expect(only(`<w:r><w:noBreakHyphen/>${symbol("Wingdings", "F0AB")}</w:r>`)).toBe("She shut the gate.\n\n‑★\n\nMorning.\n");
    expect(only(`<w:r><w:rPr><w:vanish/></w:rPr>${symbol("Wingdings", "F0AB")}</w:r>`)).toBe("She shut the gate.\n\nMorning.\n");
  });

  test("keeps a paragraph of signs that are no ornaments, and the signs in a table", () => {
    const only = (font, char) => docxMarkdown(docxBytes([paragraph(run("They texted back:")), paragraph(`<w:r>${symbol(font, char)}</w:r>`), paragraph(run("Morning."))].join(""))).text;
    for (const [font, char, sign] of [["Wingdings", "F04A", "☺"], ["Symbol", "F0BC", "…"], ["Symbol", "F0AE", "→"], ["Symbol", "F03F", "?"], ["Symbol", "F021", "!"], ["Wingdings", "F0FC", "✔"], ["Segoe UI Symbol", "2665", "♥"]]) {
      expect(only(font, char)).toBe(`They texted back:\n\n${sign}\n\nMorning.\n`);
    }
    expect(docxMarkdown(docxBytes(paragraph(`<w:r>${["F0A5", "F03D", "F0A5"].map((char) => symbol("Symbol", char)).join("")}</w:r>`))).text).toBe("∞=∞\n");
    for (const [font, char] of [["Wingdings", "F06E"], ["Symbol", "F0B7"], ["Symbol", "F0E0"], ["Segoe UI Symbol", "2767"], ["Segoe UI Symbol", "2042"], ["Segoe UI Symbol", "204E"]]) {
      expect(only(font, char)).toBe("They texted back:\n\n***\n\nMorning.\n");
    }
    const cell = (runs) => `<w:tc>${paragraph(runs)}</w:tc>`;
    const table = `<w:tbl><w:tr>${cell(run("Milk"))}${cell(`<w:r>${symbol("Wingdings", "F0FC")}</w:r>`)}${cell(`<w:r>${symbol("Wingdings", "F06E")}</w:r>`)}${cell(`<w:r>${symbol("Webdings", "F061")}</w:r>`)}</w:tr></w:tbl>`;
    const after = `<w:r>${symbol("Wingdings", "F06E")}</w:r>`;
    expect(docxMarkdown(docxBytes([paragraph(run("Before.")), table, paragraph(after), paragraph(run("After."))].join(""))).text).toBe("Before.\n\nMilk\n\n✔\n\n■\n\n***\n\nAfter.\n");
    // Also when the paragraph's own break is deleted, with none after it.
    const last = `<w:tbl><w:tr><w:tc>${paragraph(after, '<w:rPr><w:del w:id="1"/></w:rPr>')}</w:tc></w:tr></w:tbl>`;
    expect(docxMarkdown(docxBytes([paragraph(run("Before.")), last].join(""))).text).toBe("Before.\n\n■\n");
  });

  test("names each symbol it has no character for in one note", () => {
    const { text, notes } = docxMarkdown(docxBytes(paragraph(`${run("Call")}<w:r>${symbol("Webdings", "F0C9")}${symbol("Webdings", "F0C9")}${symbol("Symbol", "F0BD")}<w:sym/>${symbol("Calibri", "zz")}${symbol("Calibri", "D800")}</w:r>${run(" now.")}`)));
    expect(text).toBe("Call now.\n");
    expect(notes).toEqual([{ code: "symbols", message: "it has symbols with no plain character the import knows, which it leaves out: Webdings F0C9, Symbol F0BD, no font no code, Calibri zz, Calibri D800" }]);
    const many = Array.from({ length: 12 }, (_, index) => symbol(`${"Dingbats".repeat(9)}`, `F0${(index + 33).toString(16)}`)).join("");
    const [note] = docxMarkdown(docxBytes(paragraph(`${run("Many")}<w:r>${many}</w:r>`))).notes;
    expect(note.message).toEndWith(`, ${"Dingbats".repeat(5)} F02a, and 2 more`);
  });

  test("a deleted mark before an empty paragraph preserves the next paragraph (#998)", () => {
    const first = paragraph(run("He left."), "<w:rPr><w:del/></w:rPr>");
    for (const blank of ["<w:p/>", "<w:p></w:p>"]) {
      const body = first + blank + paragraph(run("Morning came."));
      expect(docxMarkdown(docxBytes(body)).text).toBe("He left.\n\nMorning came.\n");
    }
  });

  test("keeps each paragraph's emphasis when joining a drop cap", () => {
    const styles = STYLES.replace("</w:styles>", '<w:style w:type="paragraph" w:styleId="Italic"><w:rPr><w:i/></w:rPr></w:style></w:styles>');
    const italic = '<w:pStyle w:val="Italic"/>';
    const cap = '<w:framePr w:dropCap="drop"/>';
    const joined = (first, rest) => docxMarkdown(docxBytes(
      paragraph(run("T"), first + cap) + paragraph(run("he storm."), rest), { styles }
    )).text;
    expect([joined(italic, ""), joined("", italic)]).toEqual(["*T*he storm.\n", "T*he storm.*\n"]);
  });

  test("joins drop caps but leaves ordinary frames separate (#999)", () => {
    for (const kind of ["drop", "margin", "none"]) {
      const body = paragraph(run("T"), `<w:framePr w:dropCap="${kind}"/>`) + paragraph(run("he storm."));
      expect(docxMarkdown(docxBytes(body)).text).toBe(kind === "none" ? "T\n\nhe storm.\n" : "The storm.\n");
    }
  });

  test("a deleted paragraph mark leaves the surviving paragraph style in effect", () => {
    const deleted = '<w:pStyle w:val="berschrift1"/><w:rPr><w:del w:id="1"/></w:rPr>';
    const body = paragraph(run("The "), deleted) + paragraph(run("storm."));
    expect(docxMarkdown(docxBytes(body)).text).toBe("The storm.\n");
  });

  test("notes a deleted paragraph mark as a tracked change", () => {
    const zip = rawZip([document(paragraph(run("Text."), '<w:rPr><w:del w:id="1"/></w:rPr>'))]);
    expect(docxMarkdown(zip).notes.map((note) => note.code)).toEqual(["tracked-changes"]);
  });

  test("refuses damaged XML", () => {
    expect(() => docxMarkdown(rawZip([{ name: "word/document.xml", content: "<w:document><w:body>< broken</w:body></w:document>" }]))).toThrow("its XML is damaged");
  });

  test("refuses each kind of damaged zip", () => {
    const good = document(paragraph(run("Text.")));
    const cases = [
      [rawZip([good], { count: 0xffff }), "ZIP64"],
      [rawZip([good], { count: 10001 }), "entry limit"],
      [rawZip([good], { directorySize: 1000 }), "zip directory is damaged"],
      [rawZip([good], { centralSignature: 0x01020304 }), "zip directory is damaged"],
      [rawZip([{ ...good, size: 0xffffffff }]), "ZIP64"],
      [rawZip([{ ...good, localSignature: 0x01020304 }]), "is damaged"],
      [rawZip([{ ...good, compressedSize: 100000 }]), "cut short"],
      [rawZip([{ ...good, method: 8, data: Buffer.from([0xff, 0xff, 0xff, 0xff]) }]), "cannot be inflated"]
    ];
    for (const [zip, message] of cases) {
      expect(() => docxMarkdown(zip)).toThrow(message);
    }
  });
});

describe("story import of a .docx", () => {
  test("a literal character reference survives a Word chapter heading (#969)", () => {
    const dir = makeTempDir();
    docxFile(path.join(dir, "draft.docx"), paragraph(run("Chapter 1: The &amp;mdash; Key")) + paragraph(run("Next.")));
    expect(importCli(dir, "draft.docx", "--title", "Letters", "--dir", "book").code).toBe(0);
    const [chapter] = chapterFiles(path.join(dir, "book"));
    expect(fs.readFileSync(chapter, "utf8")).toContain("The &mdash; Key");
  });

  test("builds imported emphasis and literal references, with no backslash before a final scene break (#965)", () => {
    const dir = makeTempDir();
    const br = "<w:r><w:br/></w:r>";
    const lines = [run("* * *"), run("~~~"), run("---"), br + run("* * *"), run("---") + br + run("* * *")]
      .map((tail) => paragraph(run("Yours, Ann") + br + tail));
    docxFile(path.join(dir, "draft.docx"), paragraph(run("Chapter 1: One"))
      + paragraph(run("No—", "<w:i/>") + run("but &amp;mdash;"))
      + paragraph(run("Row, row</w:t><w:br/><w:t>\u00a0\u00a0gently down", "<w:i/>"))
      + lines.join("") + paragraph(run("Next.")));
    expect(importCli(dir, "draft.docx", "--title", "Letters", "--dir", "book").code).toBe(0);
    expect(runCli(["build", "book", "--format", "html", "--out", "dist/a.html"], memoryIo(dir))).toBe(0);
    const html = fs.readFileSync(path.join(dir, "book/dist/a.html"), "utf8");
    expect(html).toContain("<em>No</em>—but &amp;mdash;");
    expect(html).toContain("<em>Row, row</em><br>\u00a0\u00a0<em>gently down</em>");
    expect(html.match(/Yours, Ann<\/p>/g)).toHaveLength(5);
    expect(html.match(/<hr class="scene-break"/g)).toHaveLength(6);
  });

  test("built DOCX files, Shunn's too, import back to the same chapters", () => {
    const dir = makeTempDir();
    const drafts = path.join(dir, "drafts");
    fs.mkdirSync(drafts);
    const example = (name) => path.join(repoRoot, "examples", name);
    const build = (name, out, ...options) => expect(runCli(["build", example(name), "--format", "docx", ...options, "--out", path.join(drafts, out)], memoryIo(dir))).toBe(0);
    build("the-left-luggage-office", "1.docx");
    build("the-gull-rock-light", "2.docx");
    build("the-left-luggage-office", "3.docx", "--shunn");
    expect(importCli(dir, "drafts", "--title", "Round Trip", "--dir", "book").code).toBe(0);
    const expected = ["the-left-luggage-office", "the-gull-rock-light"].flatMap((name) => chapterFiles(example(name)).map((file) => (
      { name, file: path.basename(file), text: scanComments(chapterText(file)).text.replace(/\s+/g, " ").trim() })));
    const imported = chapterFiles(path.join(dir, "book"));
    // The import splits the Shunn document back into the four chapters, too.
    expect(imported).toHaveLength(expected.length + 4);
    expected.forEach((chapter, index) => expect({ ...chapter, text: chapterText(imported[index]).replace(/\s+/g, " ") }).toEqual(chapter));
    expect(imported.slice(-4).map(chapterTitle)).toEqual(["Opening", "Ticket 4471", "The Other Half", "Closing Time"].map((title, index) => (index === 0 ? title : expect.any(String))));
  });

  test("splits on a Prologue paragraph and on a bare chapter line with its title on the next line, and reports what it left out", () => {
    const dir = makeTempDir();
    docxFile(path.join(dir, "draft.docx"), paragraph(run("Prologue", "<w:b/>")) + paragraph(`${run("Before it all.")}<w:r><w:footnoteReference w:id="1"/></w:r>`) + paragraph(`<w:r><w:t>Chapter 1</w:t><w:br/><w:t>The Arrival</w:t></w:r>`) + paragraph(run("She came by train.")) + paragraph(run("Epilogue: After")) + paragraph(run("Later.")));
    const json = importCli(dir, "draft.docx", "--title", "Split", "--dir", "split", "--json");
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out).diagnostics).toEqual([expect.objectContaining({ code: "docx-content-left-out", severity: "warning", file: null, source: path.join(dir, "draft.docx") })]);
    const chapters = chapterFiles(path.join(dir, "split"));
    // A section heading keeps its whole text as its title, as in any manuscript.
    expect(chapters.map(chapterTitle)).toEqual(["Prologue", "The Arrival", '"Epilogue: After"']);
    expect(chapterText(chapters[1])).toBe("She came by train.");
  });

  test("--fail-on-loss refuses a whole folder before --force snapshots or replaces chapters", () => {
    const dir = makeTempDir();
    const source = path.join(dir, "drafts");
    fs.mkdirSync(source);
    const args = ["drafts", "--title", "Notes", "--dir", "notes", "--fail-on-loss"];
    const root = path.join(dir, "notes");
    writeMarkdown(path.join(root, "story.md"), "title: Notes");
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Chapter 1\nnumber: 1\nstatus: draft", "\n## Chapter Text\n\nThe tide rose.\n");
    const before = treeSnapshot(root);
    fs.writeFileSync(path.join(source, "01.md"), "The tide fell.");
    docxFile(path.join(source, "02.docx"), paragraph(`${run("Text")}<w:r><w:footnoteReference w:id="1"/></w:r>`));
    for (const extra of [[], ["--dry-run"]]) {
      const result = importCli(dir, ...args, "--force", "--json", ...extra);
      expect(result.code).toBe(4);
      expect(JSON.parse(result.out)).toMatchObject({
        ok: false, writes: [], data: null,
        diagnostics: [{ code: "write-refused" }, { code: "docx-content-left-out", source: path.join(source, "02.docx") }]
      });
      expect(treeSnapshot(root)).toEqual(before);
    }
  });

  test("a folder imports its Word documents with its markdown, skipping Word lock files and naming a document that lost content", () => {
    const dir = makeTempDir();
    const source = path.join(dir, "drafts");
    fs.mkdirSync(source);
    docxFile(path.join(source, "01-arrival.docx"), paragraph(run("Chapter 1: Arrival"), '<w:pStyle w:val="berschrift1"/>') + paragraph(`${run("She came by the night train.")}<w:r><w:footnoteReference w:id="1"/></w:r>`));
    fs.writeFileSync(path.join(source, "02-departure.md"), "# Chapter 2: Departure\n\nShe left by the morning one.\n");
    fs.writeFileSync(path.join(source, "~$01-arrival.docx"), "lock");
    // Pictures may take a document past the size limit for a text file.
    fs.writeFileSync(path.join(source, "03-pictures.docx"), rawZip([
      { name: "word/document.xml", content: documentXml(paragraph(run("Chapter 3")) + paragraph(run("A picture follows."))) },
      { name: "word/media/image1.png", data: Buffer.alloc(5 * 1024 * 1024) }
    ]));
    const result = importCli(dir, "drafts", "--title", "Trains", "--dir", "trains");
    expect(result.code).toBe(0);
    expect(result.err).toContain("warning: 01-arrival.docx: it has footnotes or endnotes, which the import leaves out [docx-content-left-out]");
    expect(chapterFiles(path.join(dir, "trains")).map(chapterText)).toEqual(["She came by the night train.", "She left by the morning one.", "A picture follows."]);
  });

  test("a .docx that is not a Word document is a usage error that names the file", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "draft.docx"), "plain text saved with the wrong extension");
    const result = importCli(dir, "draft.docx", "--title", "Wrong", "--dir", "wrong");
    expect(result.code).toBe(2);
    expect(result.err).toContain(`Cannot import ${path.join(dir, "draft.docx")}: it is not a readable zip file`);
    expect(fs.existsSync(path.join(dir, "wrong"))).toBe(false);
  });

  test("a zip under another extension is still refused as text", () => {
    const dir = makeTempDir();
    docxFile(path.join(dir, "draft.txt"), paragraph(run("Text.")));
    const result = importCli(dir, "draft.txt", "--title", "Zip", "--dir", "zip");
    expect(result.code).toBe(2);
    expect(result.err).toContain("story import reads a Word document, an OpenDocument text, or an EPUB only from a file whose name ends in .docx, .odt, or .epub");
  });
});

describe("docxMarkdown after review", () => {
  const chapterLine = (text) => (/^Chapter \d+$/.test(text) ? { bare: true } : /^Chapter \d+: /.test(text) ? { bare: false } : null);
  const markdown = (body, options) => docxMarkdown(docxBytes(body, options), { chapterLine });

  test("turns a chapter line in a plain paragraph, bold or not, into a heading", () => {
    const body = paragraph(run("Chapter 1: Ticket", "<w:b/>"), '<w:jc w:val="center"/>')
      + paragraph(run("Chapter 2"))
      + paragraph(`<w:r><w:t>Chapter 3</w:t><w:br/><w:t>The Arrival</w:t></w:r>`)
      + paragraph(`<w:r><w:t>Chapter 4: Late</w:t><w:br/><w:t>Too late</w:t></w:r>`)
      + paragraph(run("Chapter 5 was the worst.", "<w:b/>"));
    expect(markdown(body).text).toBe(["# Chapter 1: Ticket", "# Chapter 2", "# Chapter 3: The Arrival", "Chapter 4: Late\\\nToo late", "**Chapter 5 was the worst.**"].join("\n\n") + "\n");
  });

  test("leaves out a table of contents, a placeholder, hidden text, and ruby readings", () => {
    const tocStyles = STYLES.replace("</w:styles>", '<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="berschrift1"/><w:pPr><w:outlineLvl w:val="9"/></w:pPr></w:style></w:styles>');
    const body = [
      `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>${paragraph(run("Contents"), '<w:pStyle w:val="TOCHeading"/>')}${paragraph(run("Chapter 1: Arrival 1"))}</w:sdtContent></w:sdt>`,
      paragraph(run("Contents"), '<w:pStyle w:val="TOCHeading"/>'),
      paragraph(`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \o "1-3" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run("Chapter 1: Arrival")}<w:r><w:tab/></w:r>${run("1")}`),
      paragraph(`${run("Chapter 2: Departure")}<w:r><w:tab/></w:r>${run("9")}<w:r><w:fldChar w:fldCharType="end"/></w:r>`),
      paragraph(`<w:fldSimple w:instr=" INDEX "><w:r><w:t>Index entry</w:t></w:r></w:fldSimple>${run("Kept")}`),
      paragraph(`<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>${run("Click here to enter text.")}</w:sdtContent></w:sdt>${run("Visible")}${run(" secret", "<w:vanish/>")}`),
      paragraph(`<w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>かんじ</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>漢字</w:t></w:r></w:rubyBase></w:ruby></w:r>${run("を読む")}`),
      paragraph(run("Body text"), '<w:pStyle w:val="berschrift1"/><w:outlineLvl w:val="9"/>')
    ].join("");
    const { text, notes } = markdown(body, { styles: tocStyles });
    // The TOC Heading and the demoted paragraph keep their style's bold and
    // italic, as body text in that style would.
    expect(text).toBe(["***Contents***", "Kept", "Visible", "漢字を読む", "***Body text***"].join("\n\n") + "\n");
    expect(notes.map((note) => note.code)).toEqual(["ruby"]);
  });

  test("notes list numbering, and insert-only and moved tracked changes", () => {
    const body = paragraph(run("First item"), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')
      + paragraph(`<w:ins w:id="1"><w:r><w:t>Inserted</w:t></w:r></w:ins>`)
      + paragraph(`<w:moveFrom w:id="2"><w:r><w:t>Moved away</w:t></w:r></w:moveFrom>`)
      + paragraph(`<w:moveTo w:id="3"><w:r><w:t>Moved here</w:t></w:r></w:moveTo>`);
    const { text, notes } = markdown(body);
    expect(text).toBe(["First item", "Inserted", "Moved here"].join("\n\n") + "\n");
    expect(notes.map((note) => note.code).sort()).toEqual(["numbering", "tracked-changes"]);
  });

  test("reads a Word emoji once and reports an invalid extended symbol", () => {
    const body = paragraph('<w:r><w:t>Hi</w:t><mc:AlternateContent><mc:Choice Requires="w16se"><w16se:symEx w16se:char="1F60A"/></mc:Choice><mc:Fallback><w:t>😊</w:t></mc:Fallback></mc:AlternateContent></w:r>');
    expect(docxMarkdown(docxBytes(body)).text.trim()).toBe("Hi😊");
    const sparkle = paragraph('<w:r><w16se:symEx w16se:char="2728"/></w:r>');
    expect(docxMarkdown(docxBytes(sparkle)).text.trim()).toBe("✨");
    expect(docxMarkdown(docxBytes(body.replace("1F60A", "110000"))).notes.map((note) => note.code)).toContain("symbols");
  });

  test("keeps only the chosen copy of alternate content", () => {
    const body = paragraph(`<mc:AlternateContent><mc:Choice Requires="w14">${run("Chosen")}</mc:Choice><mc:Fallback>${run("Fallback")}</mc:Fallback></mc:AlternateContent>`);
    expect(markdown(body).text).toBe("Chosen\n");
  });

  test("cleans the document's text so it cannot add markdown lines", () => {
    const body = paragraph(run("First.&#13;# Chapter 2&#10;---&#0;end\u0007"))
      + paragraph(run("A &constructor; &toString; B"))
      + paragraph(run("She wrote &lt;!-- not a comment --&gt; and `code`."));
    expect(markdown(body).text).toBe(["First. # Chapter 2 ---end", "A &constructor; &toString; B", "She wrote \\<\\!-- not a comment --> and \\`code\\`."].join("\n\n") + "\n");
  });

  test("keeps a no-break space at the edge of an emphasised run outside its markers", () => {
    const body = paragraph(`${run("Quoi")}${run(" ?", "")}${run("Oui ", "<w:i/>")}${run("»")}`);
    expect(markdown(body).text).toBe("Quoi ?*Oui* »\n");
  });

  test("refuses two zip entries with one name", () => {
    const zip = rawZip([{ name: "word/document.xml", content: documentXml(paragraph(run("One"))) }, { name: "word/document.xml", content: documentXml(paragraph(run("Two"))) }]);
    expect(() => docxMarkdown(zip)).toThrow("two zip entries named word/document.xml");
  });

  // Bytes in memory that no system reads differently, and slow to deflate.
  test.skipIf(REPEATS_LINUX_CI)("stops a part that inflates past the part limit", () => {
    const content = Buffer.alloc(MAX_DOCX_PART_BYTES + 1024);
    const zip = rawZip([{ name: "word/document.xml", content: Buffer.alloc(0), method: 8, data: zlib.deflateRawSync(content, { level: 1 }), size: 10 }]);
    expect(() => docxMarkdown(zip)).toThrow("inflates past");
  });

  test("resolves a long chain of styles in linear time", () => {
    const make = (size) => {
      const chain = Array.from({ length: size }, (_, index) => `<w:style w:type="paragraph" w:styleId="s${index}"><w:name w:val="Style ${index}"/>${index + 1 < size ? `<w:basedOn w:val="s${index + 1}"/>` : ""}</w:style>`).join("");
      const body = Array.from({ length: size }, () => paragraph(run("Text"), '<w:pStyle w:val="s0"/>')).join("");
      return docxBytes(body, { styles: `<w:styles ${W}>${chain}</w:styles>` });
    };
    expectLinearGrowth((bytes) => docxMarkdown(bytes).text.length, make, 1500);
  });
});

describe("story import of a .docx after review", () => {
  test("refuses a .docx over the file limit", () => {
    const dir = makeTempDir();
    const big = path.join(dir, "big.docx");
    fs.writeFileSync(big, "");
    fs.truncateSync(big, 64 * 1024 * 1024 + 1);
    const refused = importCli(dir, "big.docx", "--title", "Big", "--dir", "big");
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("exceeds the 67108864 byte limit");
  });

  test("refuses a document whose text is over the text file limit as markdown", () => {
    const dir = makeTempDir();
    // Three bytes a character, so the fewest characters pass the limit.
    fs.writeFileSync(path.join(dir, "long.docx"), rawZip([{ name: "word/document.xml", content: documentXml(paragraph(run("漢".repeat(1750000)))) }]));
    const result = importCli(dir, "long.docx", "--title", "Long", "--dir", "long");
    expect(result.code).toBe(2);
    expect(result.err).toContain("over the 5242880 byte limit; split it into several documents");
  });
});

describe("docxMarkdown after the bot review", () => {
  test("reads a paragraph with no style in the default paragraph style", () => {
    const styles = `<w:styles ${W}><w:style w:type="character" w:default="1" w:styleId="Char"><w:name w:val="Default Paragraph Font"/></w:style><w:style w:type="paragraph" w:default="1" w:styleId="Verse"><w:name w:val="Normal"/><w:rPr><w:i/></w:rPr></w:style></w:styles>`;
    expect(docxMarkdown(docxBytes(paragraph(run("Sung")) + paragraph(run("Said", '<w:i w:val="0"/>')), { styles })).text).toBe("*Sung*\n\nSaid\n");
  });

  test("joins a paragraph whose mark is a tracked deletion to the next", () => {
    const body = paragraph(run("The first half"), '<w:rPr><w:del w:id="1" w:author="Ed"/></w:rPr>') + paragraph(run(" and the second.")) + paragraph(run("Last, joined to nothing"), '<w:rPr><w:del w:id="2" w:author="Ed"/></w:rPr>');
    const { text, notes } = docxMarkdown(docxBytes(body));
    expect(text).toBe("The first half and the second.\n\nLast, joined to nothing\n");
    expect(notes.map((note) => note.code)).toEqual(["tracked-changes"]);
  });

  test("keeps backslashed markers as prose, not a scene break", () => {
    expect(docxMarkdown(docxBytes(paragraph(run("\\* \\* \\*")))).text).toBe("\\\\\\* \\\\\\* \\\\\\*\n");
  });
});
