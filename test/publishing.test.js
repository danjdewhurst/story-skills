import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { copyrightPage, normalizeIsbn, publishingMeta } from "../src/publishing.js";
import { buildBook, createEntity, createStoryProject, validateProject } from "../src/story.js";
import { makeTempDir, readArchiveEntries, readArchiveText, writeMarkdown, messages } from "./helpers.js";

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function project(fields = "") {
  const cwd = makeTempDir();
  const { root } = createStoryProject({ cwd, title: "Harbor Lights", force: false });
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Arrival\nnumber: 1\nstatus: final", "## Chapter Text\n\nThe lamps came on.\n");
  if (fields !== "") {
    const storyPath = path.join(root, "story.md");
    fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace("schema-version: 2\n", `schema-version: 2\n${fields}\n`), "utf8");
  }
  return root;
}

const FULL_METADATA = `authors:
  - Ada Writer
  - Ben Other
language: en-GB
isbn: 978-0-306-40615-7
publisher: Lamplight Press
publication-date: 2026-10-01
description: "A harbor town & its lights."
keywords:
  - lighthouse
subjects:
  - FIC022000
copyright: © 2026 Ada Writer
cover-alt: A lighthouse at dusk
ai-disclosure: No generative AI was used to write the text.`;

function reviewProject(fields = "") {
  const cwd = makeTempDir();
  const { root } = createStoryProject({ cwd, title: "Fixes", force: false });
  if (fields !== "") {
    const storyPath = path.join(root, "story.md");
    fs.writeFileSync(storyPath, fs.readFileSync(storyPath, "utf8").replace("schema-version: 2\n", `schema-version: 2\n${fields}\n`), "utf8");
  }
  writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nWords.\n");
  return { root, cwd };
}

describe("publishing metadata", () => {
  test("Shunn keeps real contact lines and validation reports placeholders", () => {
    const root = project('contact:\n  - writer@example.org\n  - "[TODO: author to supply]"');
    expect(validateProject(root).warnings).toContainEqual(expect.objectContaining({ code: "todo-placeholder", message: expect.stringContaining("contact") }));
    const shunn = fs.readFileSync(buildBook(root, { format: "shunn" }).outFile, "utf8");
    expect(shunn).toContain("writer@example.org");
    expect(shunn).not.toContain("[TODO");
  });

  for (const entries of [["[TODO: address]", "writer@example.org"], ["writer@example.org", "[TODO: address]"]]) {
    test(`Shunn checks each line of a contact block starting with ${entries[0]}`, () => {
      const root = project(`contact:\n  - |-\n    ${entries.join("\n    ")}`);
      const { errors, warnings } = validateProject(root);
      expect(errors).toEqual([]);
      expect(warnings).toContainEqual(expect.objectContaining({ code: "todo-placeholder", message: expect.stringContaining("contact") }));
      const shunn = fs.readFileSync(buildBook(root, { format: "shunn" }).outFile, "utf8");
      expect(shunn).toContain("writer@example.org");
      expect(shunn).not.toContain("[TODO");
    });
  }

  test("a contact block leaves no blank paragraph or wrapped TODO text in Word", () => {
    const document = (contact) => {
      const root = project(contact);
      const { outFile } = buildBook(root, { format: "docx", shunn: true });
      return readArchiveEntries(outFile).find((entry) => entry.name === "word/document.xml").content.toString("utf8");
    };
    expect(document("contact:\n  - |\n    [TODO: address]\n  - |\n    writer@example.org\n\n    [TODO: author [office] to\n    supply address]")).toBe(document("contact: [writer@example.org]"));
    expect(document("contact:\n  - |\n    [TODO: ask [office [west]] to\n    supply address]\n    writer@example.org")).toBe(document("contact: [writer@example.org]"));
    expect(document("contact:\n  - |\n    [TODO: unfinished\n    writer@example.org")).toBe(document("contact: [writer@example.org]"));
  });

  test("normalizeIsbn accepts valid ISBN-13 and ISBN-10 and rejects bad checksums", () => {
    expect(normalizeIsbn("978-0-306-40615-7")).toBe("9780306406157");
    expect(normalizeIsbn("0-306-40615-2")).toBe("0306406152");
    expect(normalizeIsbn("0-8044-2957-x")).toBe("080442957X");
    expect(normalizeIsbn("978-0-306-40615-8")).toBe("");
    expect(normalizeIsbn("0-306-40615-3")).toBe("");
    expect(normalizeIsbn("12345")).toBe("");
    expect(normalizeIsbn(undefined)).toBe("");
  });

  test("publishingMeta defaults the language and falls back to author", () => {
    expect(publishingMeta({ author: "Solo" })).toMatchObject({ authors: ["Solo"], language: "en", isbn: "", keywords: [] });
    expect(publishingMeta({ authors: ["A", "", 3], author: "Solo" }).authors).toEqual(["A"]);
    expect(copyrightPage(publishingMeta({ copyright: "© Me" }))).toBe("© Me\n\nAll rights reserved.");
  });

  test("validate accepts full metadata and reports malformed fields", () => {
    expect(messages(validateProject(project(FULL_METADATA)).errors)).toEqual([]);

    const root = project(`language: english!
isbn: 978-0-306-40615-8
publication-date: 2026-13-01
subjects:
  - fiction
keywords:
  - a
  - b
  - c
  - d
  - e
  - f
  - g
  - h
publisher:
  - Two
authors: Solo
author: Solo`);
    const result = validateProject(root);
    expect(messages(result.errors)).toEqual(expect.arrayContaining([
      "story.md language english! must be a BCP 47 tag such as en, en-GB, or fr",
      "story.md isbn 978-0-306-40615-8 is not a valid ISBN-13 or ISBN-10 (check the digits and checksum)",
      "story.md publication-date date must be a real YYYY-MM-DD calendar day, got 2026-13-01",
      "story.md subject fiction must be a BISAC code such as FIC022000",
      "story.md frontmatter field publisher must be text",
      "story.md frontmatter field authors must be a list of text"
    ]));
    expect(messages(result.warnings)).toEqual(expect.arrayContaining([
      "story.md lists 8 keywords; most retailers accept 7",
      "story.md sets both author and authors; builds use authors"
    ]));
  });

  test("epub carries the metadata, accessibility, language, landmarks, and a generated copyright page", () => {
    const root = project(`${FULL_METADATA}\ncover: cover.png`);
    fs.writeFileSync(path.join(root, "cover.png"), PNG_BYTES);
    const text = readArchiveText(buildBook(root, { format: "epub" }).outFile);

    expect(text).toContain('<dc:identifier id="book-id">urn:isbn:9780306406157</dc:identifier>');
    expect(text).toContain("<dc:creator>Ada Writer</dc:creator><dc:creator>Ben Other</dc:creator>");
    expect(text).toContain("<dc:language>en-GB</dc:language>");
    expect(text).toContain("<dc:publisher>Lamplight Press</dc:publisher><dc:date>2026-10-01</dc:date><dc:description>A harbor town &amp; its lights.</dc:description><dc:subject>FIC022000</dc:subject><dc:rights>© 2026 Ada Writer</dc:rights>");
    expect(text).toContain('<meta property="schema:accessModeSufficient">textual</meta>');
    expect(text).toContain('<meta property="schema:accessibilityFeature">alternativeText</meta>');
    expect(text).toContain('<meta property="schema:accessibilityHazard">none</meta>');
    expect(text).toContain('xml:lang="en-GB" lang="en-GB"');
    expect(text).toContain('<img src="images/cover.png" alt="A lighthouse at dusk"/>');
    expect(text).toContain('<nav epub:type="landmarks" hidden="hidden"><ol><li><a epub:type="bodymatter" href="chapter-01.xhtml">Start of Content</a></li></ol></nav>');
    expect(text).toContain('<body epub:type="bodymatter chapter"><h1>Chapter 1: Arrival</h1>');
    expect(text).toContain('<body epub:type="frontmatter copyright-page"><p>© 2026 Ada Writer</p><p>All rights reserved.</p><p>Published by Lamplight Press</p><p>ISBN 9780306406157</p><p>No generative AI was used to write the text.</p></body>');
    expect(text).toContain('<spine><itemref idref="cover"/><itemref idref="front-copyright"/><itemref idref="chapter-01"/></spine>');
  });

  test("an existing copyright matter page wins, and plain books keep the story id and English", () => {
    const root = project("copyright: © 2026 Ada Writer");
    createEntity(root, { kind: "matter", name: "Copyright", order: "1" });
    fs.appendFileSync(path.join(root, "matter", "copyright.md"), "\nHand-written copyright page.\n");
    const markdown = fs.readFileSync(buildBook(root).outFile, "utf8");
    expect(markdown).toContain("Hand-written copyright page.");
    expect(markdown).not.toContain("All rights reserved.");

    const plain = readArchiveText(buildBook(project(), { format: "epub" }).outFile);
    expect(plain).toContain('<dc:identifier id="book-id">harbor-lights</dc:identifier>');
    expect(plain).toContain("<dc:language>en</dc:language>");
    expect(plain).not.toContain("alternativeText");
    expect(plain).not.toContain("copyright");
  });
});

describe("review fixes", () => {
  test("an empty copyright scaffold does not suppress the generated copyright page", () => {
    const { root } = reviewProject("copyright: © 2026 Ada");
    createEntity(root, { kind: "matter", name: "Copyright" });
    const markdown = fs.readFileSync(buildBook(root).outFile, "utf8");
    expect(markdown).toContain("© 2026 Ada\n\nAll rights reserved.");
  });

  test("a copyright page found by title is treated as the copyright page everywhere", () => {
    const { root } = reviewProject("copyright: © 2026 Ada");
    createEntity(root, { kind: "matter", name: "Legal", order: "1" });
    const legal = path.join(root, "matter", "legal.md");
    fs.writeFileSync(legal, fs.readFileSync(legal, "utf8").replace("title: Legal", "title: Copyright Notice") + "\nAll mine.\n");
    expect(fs.readFileSync(buildBook(root, { format: "narration" }).outFile, "utf8")).not.toContain("Copyright Notice");
    expect(readArchiveText(buildBook(root, { format: "epub" }).outFile)).toContain('<body epub:type="frontmatter copyright-page"><h1>Copyright Notice</h1>');
    const print = fs.readFileSync(buildBook(root, { format: "print" }).outFile, "utf8");
    expect(print.indexOf('id="front-legal"')).toBeLessThan(print.indexOf('class="toc"'));
  });

  test("an EAN-13 that is not an ISBN is rejected", () => {
    const { root } = reviewProject("isbn: \"4006381333931\"");
    expect(messages(validateProject(root).errors)).toContain("story.md isbn 4006381333931 is not a valid ISBN-13 or ISBN-10 (check the digits and checksum)");
  });
});

describe("publishing skill checklist rows", () => {
  test("the checklist rows the skill quotes are rows the metadata sheet prints", () => {
    const root = project();
    writeMarkdown(path.join(root, "chapters", "chapter-01.md"), "title: Arrival\nnumber: 1\nstatus: final", "The lamps [TODO: fix] came on.\n");
    writeMarkdown(path.join(root, "matter", "epigraph.md"), "title: Epigraph\nplacement: front\npermission: pending", "[TODO: author to supply]\n");
    const sheet = fs.readFileSync(buildBook(root, { format: "metadata" }).outFile, "utf8");
    const skill = fs.readFileSync(path.join(import.meta.dir, "..", "skills", "publishing", "SKILL.md"), "utf8");
    for (const row of ["Permissions cleared for quoted matter", "No `[TODO` markers in chapter prose", "No `[TODO` markers on matter pages"]) {
      expect(sheet, row).toContain(row);
      expect(skill, row).toContain(row);
    }
  });
});

describe("publishing skill copyright page template", () => {
  test("each ISBN, credit, and website prints on its own line", () => {
    const reference = fs.readFileSync(path.join(import.meta.dir, "..", "skills", "publishing", "references", "copyright-page.md"), "utf8");
    const template = /```markdown\n([\s\S]*?)```/.exec(reference.replaceAll("\r\n", "\n"))[1];
    const filled = template
      .replace("{ebook ISBN}", "9781234567897")
      .replace("{paperback ISBN}", "9780306406157")
      .replace("{Publisher or imprint}", "Ember Lane Press")
      .replace("{Publisher website}", "www.emberlane.example")
      .replace("Cover design by {name}", "Cover design by Ann Ray")
      .replace("Edited by {name}", "Edited by Bo Lee");
    const root = project();
    fs.mkdirSync(path.join(root, "matter"), { recursive: true });
    fs.writeFileSync(path.join(root, "matter", "copyright.md"), filled, "utf8");
    const print = fs.readFileSync(buildBook(root, { format: "print" }).outFile, "utf8");
    expect(print).toContain("<p>ISBN 9781234567897 (ebook)<br>ISBN 9780306406157 (paperback)</p>");
    expect(print).toContain("<p>Published by Ember Lane Press<br>www.emberlane.example</p>");
    expect(print).toContain("<p>Cover design by Ann Ray<br>Edited by Bo Lee</p>");
  });
});
