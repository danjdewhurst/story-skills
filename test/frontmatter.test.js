import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli.js";
import { parseFrontmatter, replaceFrontmatter, stringifyFrontmatter, withoutLeadingFrontmatter } from "../src/frontmatter.js";
import { createEntity, createStoryProject } from "../src/story.js";
import { expectLinearTime, makeTempDir, memoryIo, REPEATS_LINUX_CI } from "./helpers.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const examplesRoot = path.join(repoRoot, "examples");

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function newProject(title = "Bugs") {
  const cwd = makeTempDir();
  return createStoryProject({ cwd, title, force: false }).root;
}

function copyExample(name) {
  const target = path.join(makeTempDir(), name);
  fs.cpSync(path.join(examplesRoot, name), target, { recursive: true });
  return target;
}

describe("frontmatter utilities", () => {
  test("parses scalars, arrays, object arrays, numbers, floats, comments, and quoted text", () => {
    const parsed = parseFrontmatter(`---
# ignored
name: "Sera Voss"
age: 28
rating: 4.5
aliases:
  - "The Lost Heir"
relationships:
  - character: kael-voss
    type: sibling
empty: []
---
Body`);

    expect(parsed.data).toEqual({
      name: "Sera Voss",
      age: 28,
      rating: 4.5,
      aliases: ["The Lost Heir"],
      relationships: [{ character: "kael-voss", type: "sibling" }],
      empty: []
    });
    expect(parsed.body).toBe("Body");
    expect(parsed.raw).toContain("name:");
  });

  test("parses bare keys with no value as empty strings", () => {
    const parsed = parseFrontmatter(`---
introduced:
aliases: []
resolved:
---
Body`);

    expect(parsed.data).toEqual({ introduced: "", aliases: [], resolved: "" });
  });

  test("round-trips scalars containing quotes and numeric-looking strings", () => {
    const original = {
      title: 'He said "run" and left',
      note: "with: colon",
      year: "1984",
      count: 7
    };

    const parsed = parseFrontmatter(`${stringifyFrontmatter(original)}Body`);
    expect(parsed.data).toEqual(original);

    const again = parseFrontmatter(`${stringifyFrontmatter(parsed.data)}Body`);
    expect(again.data).toEqual(original);
  });

  test("strips quotes from hand-written values that are not valid JSON", () => {
    const parsed = parseFrontmatter(`---
bad: "a\\qb"
single: 'The Lost Heir'
---
Body`);

    expect(parsed.data).toEqual({ bad: "a\\qb", single: "The Lost Heir" });
  });

  test("stringifies and replaces frontmatter", () => {
    const yaml = stringifyFrontmatter({
      title: "The Last Ember",
      number: 1,
      tags: ["ember-bearer"],
      relationships: [{ character: "kael-voss", type: "sibling" }],
      empty: [],
      blank: null
    });

    expect(yaml).toContain("title: The Last Ember");
    expect(yaml).toContain("number: 1");
    expect(yaml).toContain("empty: []");
    expect(yaml).toContain("blank: ");

    const replaced = replaceFrontmatter("---\ntitle: Old\n---\nBody", { title: "New" });
    expect(replaced).toBe("---\ntitle: New\n---\nBody");
  });

  test("keeps comments and stays byte-stable across repeated rewrites", () => {
    const original = "---\n# keep me\ntitle: Old\n\nstatus: draft\n# tail\n---\n\nBody\n";
    const once = replaceFrontmatter(original, { title: "New", status: "draft" });
    const twice = replaceFrontmatter(once, { title: "New", status: "draft" });

    expect(once).toBe("---\n# keep me\ntitle: New\n\nstatus: draft\n# tail\n---\n\nBody\n");
    expect(twice).toBe(once);
  });

  test("rejects missing or unsupported frontmatter", () => {
    expect(() => parseFrontmatter("Body", "body.md")).toThrow("body.md is missing YAML frontmatter");
    expect(() => parseFrontmatter("---\n  nope\n---\n")).toThrow("Unsupported frontmatter line");
    expect(() => replaceFrontmatter("Body", { title: "Nope" })).toThrow("Cannot replace missing YAML frontmatter");
  });

  test("rejects duplicate top-level keys instead of overwriting", () => {
    expect(() => parseFrontmatter("---\ntitle: A\ntitle: B\n---\nBody")).toThrow(
      "Duplicate frontmatter key: title"
    );
    expect(() => parseFrontmatter("---\ntags:\n  - a\ntags:\n  - b\n---\nBody")).toThrow(
      "Duplicate frontmatter key: tags"
    );
    expect(() => parseFrontmatter("---\ntitle: A\ntitle:\n  - b\n---\nBody")).toThrow(
      "Duplicate frontmatter key: title"
    );
  });

  test("rejects duplicate keys inside list objects", () => {
    expect(() =>
      parseFrontmatter("---\nrelationships:\n  - character: a\n    character: b\n---\nBody")
    ).toThrow("Duplicate frontmatter key: character");
  });

  test("tolerates a UTF-8 BOM before the opening delimiter", () => {
    const parsed = parseFrontmatter("\uFEFF---\ntitle: BOM\n---\nBody");

    expect(parsed.data).toEqual({ title: "BOM" });
    expect(parsed.body).toBe("Body");
  });

  // #729: the lenient reader must strip a BOM the strict parser accepts.
  test("withoutLeadingFrontmatter strips a UTF-8 BOM before the block (#729)", () => {
    expect(withoutLeadingFrontmatter("\uFEFF---\nname: Sera Voss\n---\nBody")).toBe("Body");
    // A block that opens with a blank line is a scene break, BOM or not.
    expect(withoutLeadingFrontmatter("\uFEFF---\n\nA scene break\n---\nBody")).toBe("\uFEFF---\n\nA scene break\n---\nBody");
  });

  // #727: trailing spaces on a list item's first key line do not shift the
  // indent its other keys must line up with.
  test("reads a list item's other keys after a first key line with trailing spaces (#727)", () => {
    expect(parseFrontmatter("---\nrelationships:\n  - character: sera-voss   \n    type: sibling\n---\nBody").data)
      .toEqual({ relationships: [{ character: "sera-voss", type: "sibling" }] });
    expect(parseFrontmatter("---\nrelationships:\n  - character: sera-voss\t \n    type: sibling\n---\nBody").data)
      .toEqual({ relationships: [{ character: "sera-voss", type: "sibling" }] });
    expect(parseFrontmatter("---\r\nrelationships:\r\n  - character: sera-voss   \r\n    type: sibling\r\n---\r\nBody").data)
      .toEqual({ relationships: [{ character: "sera-voss", type: "sibling" }] });
  });

  test("rejects a value with no closing quote (#728, #958)", () => {
    const failure = (yaml) => {
      try {
        parseFrontmatter(`---\n${yaml}\n---\nBody`, "story.md");
      } catch (error) {
        return error.message;
      }
      return null;
    };

    expect(failure('title: "The Last Ember')).toBe('Unclosed quoted value (line 2). Add a closing " at the end of the value, such as title: "The Last Ember", or write a value over several lines as a block scalar, such as summary: | then the text on indented lines');
    expect(failure('relationships:\n  - "Sera Voss')).toContain("Unclosed quoted value (line 3)");
    expect(failure('title: "a\\"')).toContain("Unclosed quoted value (line 2)");
    expect(failure("title: 'The Last Ember")).toContain("Unclosed quoted value (line 2). Add a closing '");
    expect(failure("aliases:\n  - 'em")).toContain("Unclosed quoted value (line 3)");
    expect(failure("title: 'Tis the Season")).toContain(`title: "'Tis the Season"`);
    expect(failure("title: 'Tis Sera's Season")).toContain("Text after closing quote (line 2)");
    expect(failure("aliases:\n  - 'em an' all")).toContain("Text after closing quote (line 3)");
    expect(failure("title: 'Tis the Season # don't change")).toContain("Unclosed quoted value (line 2)");
    expect(failure("summary: 'First line\n  second'")).toContain("block scalar, such as summary: |");
    expect(failure("title: 'Ember''")).toContain("Unclosed quoted value (line 2)");
    expect(parseFrontmatter(`---\ntitle: "'Tis the Season"\n---\nBody`).data).toEqual({ title: "'Tis the Season" });
    expect(parseFrontmatter("---\ntitle: 'Ember''s #1' # draft\n---\nBody").data).toEqual({ title: "Ember's #1" });
    // A lone quote mark is an unclosed value too.
    expect(failure('title: "')).toContain("Unclosed quoted value (line 2)");
    // A comment after the closing quote is still a comment.
    expect(parseFrontmatter('---\ntitle: "Hello" # draft\n---\nBody').data).toEqual({ title: "Hello" });
    expect(parseFrontmatter('---\ntitle: "say \\"hi\\""\n---\nBody').data).toEqual({ title: 'say "hi"' });
  });

  test("reads a # inside a closed double-quoted value as text, not as an unclosed value (#728)", () => {
    const failure = (yaml) => {
      try {
        parseFrontmatter(`---\n${yaml}\n---\nBody`, "story.md");
      } catch (error) {
        return error.message;
      }
      return null;
    };

    expect(parseFrontmatter('---\ntitle: "Issue #5"\n---\nBody').data).toEqual({ title: "Issue #5" });
    expect(parseFrontmatter('---\ntitle: "Issue #5" # draft\n---\nBody').data).toEqual({ title: "Issue #5" });
    // Text after the closing quote is not a comment. Its value is read as it
    // was before, but the error must not blame a missing quote.
    expect(failure('title: "Issue #5" and more') ?? "").not.toContain("Unclosed quoted value");
  });

  test("names the block scalar form for a double-quoted value over several lines (#728)", () => {
    const failure = (yaml) => {
      try {
        parseFrontmatter(`---\n${yaml}\n---\nBody`, "story.md");
      } catch (error) {
        return error.message;
      }
      return null;
    };

    expect(failure('summary: "First line\n  second"')).toContain("Unclosed quoted value (line 2)");
    expect(failure('summary: "First line\n  second"')).toContain("or write a value over several lines as a block scalar, such as summary: |");
  });

  test("tolerates trailing spaces and tabs after frontmatter delimiters", () => {
    const parsed = parseFrontmatter("---   \ntitle: Spaced\n---\t \nBody");

    expect(parsed.data).toEqual({ title: "Spaced" });
    expect(parsed.body).toBe("Body");
  });

  test("parses literal true and false as booleans", () => {
    const parsed = parseFrontmatter("---\nsignificance-delayed: false\nsequel: true\n---\nBody");

    expect(parsed.data).toEqual({ "significance-delayed": false, sequel: true });
  });

  test("round-trips booleans through stringify", () => {
    const parsed = parseFrontmatter(stringifyFrontmatter({ "significance-delayed": false, sequel: true }));

    expect(parsed.data).toEqual({ "significance-delayed": false, sequel: true });
  });

  test("quotes strings that would parse as booleans, null, or numbers", () => {
    const yaml = stringifyFrontmatter({ a: "true", b: "false", c: "null", d: "1984", e: "-3.5", f: "plain" });
    expect(yaml).toContain('a: "true"');
    expect(yaml).toContain('b: "false"');
    expect(yaml).toContain('c: "null"');
    expect(yaml).toContain('d: "1984"');
    expect(yaml).toContain('e: "-3.5"');

    const parsed = parseFrontmatter(yaml + "Body");
    expect(parsed.data.a).toBe("true");
    expect(parsed.data.b).toBe("false");
    expect(parsed.data.c).toBe("null");
    expect(parsed.data.d).toBe("1984");
    expect(parsed.data.e).toBe("-3.5");
    expect(parsed.data.f).toBe("plain");
  });

  test("rejects empty mappings instead of crashing on entries[0]", () => {
    expect(() => stringifyFrontmatter({ tags: [{}] })).toThrow("Cannot stringify empty mapping in tags");
  });

  test("parses __proto__ keys as own data without polluting prototypes", () => {
    const parsed = parseFrontmatter("---\n__proto__: polluted\ntitle: x\n---\nBody");
    expect(Object.prototype.hasOwnProperty.call(parsed.data, "__proto__")).toBe(true);
    expect(parsed.data["__proto__"]).toBe("polluted");
    expect({}.polluted).toBeUndefined();

    const nested = parseFrontmatter("---\nrel:\n  - character: a\n    __proto__: x\n---\nBody");
    expect(nested.data.rel[0]["__proto__"]).toBe("x");
    expect({}.x).toBeUndefined();
  });

  test("replaceFrontmatter is idempotent and keeps body spacing exactly", () => {
    let markdown = "---\ntitle: X\ncount: 1\n---\n\n\n# X\n\nBody\n";
    for (let index = 0; index < 3; index += 1) {
      const { data } = parseFrontmatter(markdown);
      markdown = replaceFrontmatter(markdown, { ...data, count: data.count + 1 });
    }
    expect(markdown).toBe("---\ntitle: X\ncount: 4\n---\n\n\n# X\n\nBody\n");
    expect(replaceFrontmatter("---\ntitle: X\n---", { title: "Y" })).toBe("---\ntitle: Y\n---");
    expect(replaceFrontmatter("---\r\ntitle: X\r\n---\r\nBody", { title: "X", n: 2 })).toBe("---\r\ntitle: X\r\nn: 2\r\n---\r\nBody");
  });

  test("replaceFrontmatter keeps comments, unchanged formatting, and nested empty lists", () => {
    const markdown = [
      "---",
      "# TODO: pick POV",
      "version: 1.10",
      "title: 'Quoted Title'",
      "big: 12345678901234567890",
      "",
      "items:",
      "  - id: a",
      "    tags: []",
      "  - []",
      "  - id: b",
      "    weight: 2.50",
      "word-count: 10",
      "# trailing note",
      "---",
      "Body"
    ].join("\n");
    const { data } = parseFrontmatter(markdown);
    const next = replaceFrontmatter(markdown, {
      ...data,
      items: data.items.concat({ id: "c", tags: [] }),
      "word-count": 20
    });
    expect(next).toBe([
      "---",
      "# TODO: pick POV",
      "version: 1.10",
      "title: 'Quoted Title'",
      "big: 12345678901234567890",
      "",
      "items:",
      "  - id: a",
      "    tags: []",
      "  - []",
      "  - id: b",
      "    weight: 2.50",
      "  - id: c",
      "    tags: []",
      "word-count: 20",
      "# trailing note",
      "---",
      "Body"
    ].join("\n"));
    expect(parseFrontmatter(next).data.items[3]).toEqual({ id: "c", tags: [] });

    const removed = replaceFrontmatter(markdown, { ...data, items: [data.items[2]], version: undefined });
    expect(removed).toContain("items:\n  - id: b\n    weight: 2.50\n");
    expect(removed).toContain("version: \n");
    const { version, ...withoutVersion } = data;
    expect(replaceFrontmatter(markdown, withoutVersion)).not.toContain("version");
  });

  test("stringifies nested lists as flow lists and rejects deeper nesting", () => {
    const yaml = stringifyFrontmatter({ items: [{ id: "a", tags: [] }, []] });
    expect(yaml).toContain("    tags: []\n  - []\n");
    expect(parseFrontmatter(`${yaml}Body`).data.items).toEqual([{ id: "a", tags: [] }, []]);

    const nested = { items: [{ id: "a", tags: ["x", "a, b", "#1", "", "[draft]", 3, true] }, ["y"]] };
    const written = stringifyFrontmatter(nested);
    expect(written).toContain('    tags: [x, "a, b", "#1", "", "[draft]", 3, true]\n  - [y]\n');
    expect(parseFrontmatter(`${written}Body`).data).toEqual(nested);
    expect(() => stringifyFrontmatter({ items: [{ id: "a", tags: [["x"]] }] })).toThrow("inside a nested list");
  });

  test("parses flow lists, with quotes, trailing commas, and comments", () => {
    const parsed = parseFrontmatter(`---
characters: [sera-voss, kael-voss]
quoted: ["Sera, the heir", 'it''s', "# not a comment"] # a comment
spaced: [ a ,b, ]
empty: [ ]
numbers: [1, 2.5, true, ~]
todo: [TODO: author to supply]
---
Body`);

    expect(parsed.data).toEqual({
      characters: ["sera-voss", "kael-voss"],
      quoted: ["Sera, the heir", "it's", "# not a comment"],
      spaced: ["a", "b"],
      empty: [],
      numbers: [1, 2.5, true, ""],
      todo: "[TODO: author to supply]"
    });
  });

  test("parses list items at column 0 and blank or comment lines between items", () => {
    const parsed = parseFrontmatter(`---
themes:
- loyalty
- grief # strongest in act two
relationships:
-   character: kael-voss
    type: sibling

# the rival
-   character: mara
    type: rival
locations:

  - harbour

  # later
  - keep
title: The Bell
---
Body`);

    expect(parsed.data).toEqual({
      themes: ["loyalty", "grief"],
      relationships: [{ character: "kael-voss", type: "sibling" }, { character: "mara", type: "rival" }],
      locations: ["harbour", "keep"],
      title: "The Bell"
    });
  });

  test("parses literal and folded block scalars with chomping indicators", () => {
    const parsed = parseFrontmatter(`---
literal: |
  First line
    indented # kept

  Last line
folded: >
  One
  sentence.

  New paragraph.
strip: |-
  no newline
keep: >+
  kept

next: plain
items:
  - note: |
      inside an item
    type: x
  - >-
    folded item
blank: |

kept-blank: |+


folded-blank: >+

poem: >
  Lines

    kept as written
  then folded
  together
---
Body`);

    expect(parsed.data).toEqual({
      literal: "First line\n  indented # kept\n\nLast line\n",
      folded: "One sentence.\nNew paragraph.\n",
      strip: "no newline",
      keep: "kept\n\n",
      next: "plain",
      items: [{ note: "inside an item\n", type: "x" }, "folded item"],
      blank: "",
      "kept-blank": "\n\n",
      "folded-blank": "\n",
      poem: "Lines\n\n  kept as written\nthen folded together\n"
    });
  });

  test("reads null and ~ as empty values", () => {
    const parsed = parseFrontmatter("---\npov: ~\nlocation: null\nquoted: \"~\"\n---\nBody");

    expect(parsed.data).toEqual({ pov: "", location: "", quoted: "~" });
  });

  test("strips inline comments after whitespace but keeps other # characters", () => {
    const parsed = parseFrontmatter(`---
title: The Bell # draft title
number: 3 # renumber later
hashtag: Issue#4
key:#raw
double: "Ash # Ember" # note
single: 'Ash # Ember'
tags:
  - "#1" # first
  - C#
empty: # nothing yet
---
Body`);

    expect(parsed.data).toEqual({
      title: "The Bell",
      number: 3,
      hashtag: "Issue#4",
      key: "#raw",
      double: "Ash # Ember",
      single: "Ash # Ember",
      tags: ["#1", "C#"],
      empty: ""
    });
  });

  test("reads a list item URL as a string, not a mapping", () => {
    expect(parseFrontmatter("---\nsources:\n  - https://example.com/tides\n---\nBody").data.sources).toEqual(["https://example.com/tides"]);
  });

  test("rejects unsupported YAML with the line number and a corrected example", () => {
    const failure = (yaml) => {
      try {
        parseFrontmatter(`---\n${yaml}\n---\nBody`, "story.md");
      } catch (error) {
        return error.message;
      }
      return null;
    };

    expect(failure("title: A\nmeta:\n  author: me")).toBe("Unsupported frontmatter line: author: me (line 4). Nested fields are not supported. Write a list of key: value items, such as relationships: then   - character: sera-voss");
    expect(failure("title: A\n- stray")).toContain("Unsupported frontmatter line: - stray (line 3). Put list items under a key, such as characters: then - sera-voss");
    expect(failure("my title: A")).toContain("(line 2). Write each field as key: value");
    expect(failure("summary: one\n  two")).toContain("(line 3). Write a value that runs over several lines as a block scalar");
    expect(failure("tags:\n  - a\n    - b")).toContain("(line 4). Lists inside lists are not supported");
    expect(failure("rel:\n  - character: a\n     type: b")).toContain("(line 4). Line up every key of a list item under its first key");
    expect(failure("tags: [a, [b]]")).toContain("(line 2). Lists inside lists are not supported");
    expect(failure("tags: [a, b")).toContain("(line 2). Close the list with ]");
    expect(failure("note: [sic] text")).toContain("quote a value that starts with [");
    expect(failure("tags: [a,, b]")).toContain("Remove the empty entry");
    expect(failure("tags: [a: b]")).toContain("Flow mappings are not supported");
    expect(failure("type: {family|guild}")).toContain("(line 2). Flow mappings are not supported. Quote the value");
    expect(failure("epigraph: > quoted")).toContain('Quote a value that starts with >, such as epigraph: "> text"');
    expect(failure("note: *bold*")).toContain('Anchors, aliases, and tags are not supported. Quote the value, such as note: "*bold*"');
    expect(failure("summary: |\n    deep\n  shallow")).toContain("(line 4). Indent every line of a block scalar");
    expect(failure("tags: [ok, *shared]")).toContain('(line 2). Anchors, aliases, and tags are not supported. Quote the entry, such as tags: ["*shared"]');
    expect(failure("tags: [&a foo]")).toContain("Anchors, aliases, and tags are not supported");
    expect(failure("tags: [!tag x]")).toContain("Anchors, aliases, and tags are not supported");
    expect(failure("tags: [alpha, beta # comment]")).toContain("(line 2). Close the list with ]");
    expect(failure("tags: [\"a, b]")).toContain("(line 2). Close each quoted entry");
    expect(failure("tags: [\"a\"  x, b]")).toContain("(line 2). Separate list entries with commas");
    expect(failure("tags:\n  - - a")).toContain("(line 3). Lists inside lists are not supported");
    expect(failure("tags:\n  - one\n    two")).toContain("(line 4). Write a value that runs over several lines as a block scalar, such as   - |");
    expect(failure("title: A\ntitle: B")).toBe("Duplicate frontmatter key: title (line 3). Remove or rename one of the two entries");
  });

  test("rewrites keep new syntax verbatim and write changed values deterministically", () => {
    const markdown = [
      "---",
      "title: The Bell # draft",
      "pov: ~",
      "summary: >",
      "  Folded",
      "  text.",
      "",
      "characters: [sera-voss, kael-voss]",
      "themes:",
      "- loyalty",
      "- grief",
      "relationships:",
      "- character: kael-voss",
      "  type: sibling",
      "status: draft",
      "---",
      "Body"
    ].join("\n");
    const { data } = parseFrontmatter(markdown);
    expect(replaceFrontmatter(markdown, data)).toBe(markdown);

    const next = replaceFrontmatter(markdown, {
      ...data,
      characters: [...data.characters, "mara"],
      themes: [...data.themes, "home"],
      relationships: [{ ...data.relationships[0], type: "rival" }],
      status: "revised"
    });
    expect(next).toBe([
      "---",
      "title: The Bell # draft",
      "pov: ~",
      "summary: >",
      "  Folded",
      "  text.",
      "",
      "characters: [sera-voss, kael-voss, mara]",
      "themes:",
      "- loyalty",
      "- grief",
      "- home",
      "relationships:",
      "- character: kael-voss",
      "  type: rival",
      "status: revised",
      "---",
      "Body"
    ].join("\n"));
    expect(replaceFrontmatter(next, parseFrontmatter(next).data)).toBe(next);

    const summary = replaceFrontmatter(markdown, { ...data, summary: "Line one\nLine two" });
    expect(summary).toContain('summary: "Line one\\nLine two"\n\ncharacters:');
    expect(parseFrontmatter(summary).data.summary).toBe("Line one\nLine two");
  });

  test("keeps blank and comment lines inside a list when items change", () => {
    const markdown = [
      "---",
      "characters:",
      "  # the leads",
      "  - sera-voss",
      "",
      "  # the brother",
      "  - kael-voss",
      "relationships:",
      "  - character: kael-voss",
      "    # why they fight",
      "    type: sibling",
      "    note: |",
      "      Old",
      "      grudge",
      "",
      "  # the rival",
      "  - character: mara",
      "    type: rival",
      "---",
      "Body"
    ].join("\n");
    const { data } = parseFrontmatter(markdown);
    const renamed = (id) => (id === "kael-voss" ? "kael-storm" : id);
    const next = replaceFrontmatter(markdown, {
      characters: data.characters.map(renamed),
      relationships: data.relationships.map((entry) => ({ ...entry, character: renamed(entry.character) }))
    });

    expect(next).toBe([
      "---",
      "characters:",
      "  # the leads",
      "  - sera-voss",
      "",
      "  # the brother",
      "  - kael-storm",
      "relationships:",
      "  - character: kael-storm",
      "    # why they fight",
      "    type: sibling",
      "    note: |",
      "      Old",
      "      grudge",
      "",
      "  # the rival",
      "  - character: mara",
      "    type: rival",
      "---",
      "Body"
    ].join("\n"));
    expect(replaceFrontmatter(next, parseFrontmatter(next).data)).toBe(next);

    const dropped = replaceFrontmatter(markdown, { ...data, characters: ["kael-voss"] });
    expect(dropped).toContain("characters:\n  # the leads\n\n  # the brother\n  - kael-voss\nrelationships:");
  });

  test("reordered edits keep the comments of the matching mapping (#959)", () => {
    const markdown = "---\nchanges:\n  - from: one # first\n    field: status\n  - from: two # second\n    value: old\n---\n";
    const changes = [{ from: "two", value: "new" }, { from: "one", field: "name" }];
    expect(replaceFrontmatter(markdown, { changes })).toBe(
      "---\nchanges:\n  - from: two # second\n    value: new\n  - from: one # first\n    field: name\n---\n");
  });

  test("removing a hash between keys keeps both notes in order with CRLF (#959)", () => {
    const markdown = "---\r\nrevision-passes:\r\n  - pass: structure\r\n    # before hash\r\n    reviewed-hash: abc\r\n\r\n    # before status\r\n    status: done\r\n---\r\n";
    const { data } = parseFrontmatter(markdown);
    delete data["revision-passes"][0]["reviewed-hash"];
    expect(replaceFrontmatter(markdown, data)).toBe(markdown.replace("    reviewed-hash: abc\r\n", ""));
  });

  test("adding and removing a reviewed hash preserves block scalar values (#959)", () => {
    for (const [style, following] of [
      ["|+", "\n  - pass: line"],
      [">+", "\n    reviewed-hash: abc"],
      ["|", "    reviewed-hash: abc\n      # keep this comment\n    status: done"]
    ]) {
      const markdown = `---\npasses:\n  - pass: structure\n    note: ${style}\n      hi\n${following}\n---\nBody`;
      const { data } = parseFrontmatter(markdown);
      const pass = data.passes[0];
      if (pass["reviewed-hash"]) delete pass["reviewed-hash"];
      else pass["reviewed-hash"] = "abc";
      const next = replaceFrontmatter(markdown, data);
      expect(parseFrontmatter(next).data).toEqual(data);
      if (style === "|") expect(next).toContain("      # keep this comment\n    status: done");
    }
  });

  test("a new first key cannot move comments or blanks into the previous pass (#959)", () => {
    for (const [style, gap] of [["|", "      # keep this"], ["|+", ""]]) {
      const markdown = `---\npasses:\n  - pass: draft\n    note: ${style}\n      hi\n  - reviewed-hash: abc\n${gap}\n    pass: structure\n    status: done\n---\n`;
      const { data } = parseFrontmatter(markdown);
      delete data.passes[1]["reviewed-hash"];
      const next = replaceFrontmatter(markdown, data);
      expect(parseFrontmatter(next).data).toEqual(data);
      expect(next).toContain(`  - pass: structure\n${gap}\n    status: done`);
    }
  });

  test("appending a hash keeps numeric keys in place and preserves ordinary blocks (#959)", () => {
    const markdown = "---\npasses:\n  - pass: draft\n    note: |\n      hi\n  - pass: structure\n      # keep this\n    1998: x\n    note: |\n      text\n---\n";
    const { data } = parseFrontmatter(markdown);
    data.passes[1]["reviewed-hash"] = "abc";
    expect(replaceFrontmatter(markdown, data)).toBe(markdown.replace("text\n", "text\n    reviewed-hash: abc\n"));
  });

  test("moves the dash when the first key changes and keeps multiline values (#959)", () => {
    const markdown = "---\nrel:\n  -   id: old\n      # note\n      text: |\n        Hello\n      code: 0451\n---\nBody";
    const rel = [{ text: "Hello\n", code: 451, added: true }];
    const next = replaceFrontmatter(markdown, { rel });
    expect(next).toBe("---\nrel:\n  -   text: \"Hello\\n\"\n      # note\n      code: 0451\n      added: true\n---\nBody");
    expect(parseFrontmatter(next).data.rel).toEqual(rel);
  });

  test("aligns new key lines with the original indentation of a list item", () => {
    const markdown = "---\nrel:\n-   character: a\n    type: b\n---\nBody";
    const next = replaceFrontmatter(markdown, { rel: [{ character: "a", type: "c" }] });

    expect(next).toBe("---\nrel:\n-   character: a\n    type: c\n---\nBody");
    expect(parseFrontmatter(next).data.rel).toEqual([{ character: "a", type: "c" }]);
  });
  test("writes line separators, DEL, C1 controls, and a byte order mark as escapes that read back", () => {
    const data = {
      name: "Sera\u2028Voss",
      note: "one\u2029two",
      next: "a\u0085b",
      del: "x\u007fy",
      c1: "\u0080\u009f",
      bom: "\ufeffmark",
      nonchar: "\ufffe\uffff",
      cr: "a\rb",
      tags: ["Sera\u2028Voss", "plain"],
      items: [{ id: "a", tags: ["b\u2029c", "d"] }]
    };
    const yaml = stringifyFrontmatter(data);
    expect(yaml).toContain('name: "Sera\\u2028Voss"\n');
    expect(yaml).toContain('note: "one\\u2029two"\n');
    expect(yaml).toContain('next: "a\\u0085b"\n');
    expect(yaml).toContain('del: "x\\u007fy"\n');
    expect(yaml).toContain('c1: "\\u0080\\u009f"\n');
    expect(yaml).toContain('bom: "\\ufeffmark"\n');
    expect(yaml).toContain('nonchar: "\\ufffe\\uffff"\n');
    expect(yaml).toContain('cr: "a\\rb"\n');
    expect(yaml).toContain('  - "Sera\\u2028Voss"\n');
    expect(yaml).toContain('    tags: ["b\\u2029c", d]\n');
    expect(yaml).not.toMatch(/[\r\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/);
    expect(parseFrontmatter(`${yaml}Body`).data).toEqual(data);

    const replaced = replaceFrontmatter("---\nname: Sera\n---\nBody", { name: "Sera\u2028Voss" });
    expect(replaced).toBe('---\nname: "Sera\\u2028Voss"\n---\nBody');
    expect(parseFrontmatter(replaced).data.name).toBe("Sera\u2028Voss");
  });

  test("reads U+2028 and U+2029 in a hand-written value as text and rejects a lone carriage return", () => {
    const parsed = parseFrontmatter("---\nname: Sera\u2028Voss # lead\ntags:\n  - one\u2029two\nrel:\n  - character: a\u2028b\n    type: c\u2029d\n---\nBody");
    expect(parsed.data).toEqual({ name: "Sera\u2028Voss", tags: ["one\u2029two"], rel: [{ character: "a\u2028b", type: "c\u2029d" }] });

    for (const yaml of ["name: Sera\rVoss", "# a\rcomment", "tags:\n  - a\rb", "summary: |\n  a\rb"]) {
      expect(() => parseFrontmatter(`---\n${yaml}\n---\nBody`, "story.md")).toThrow("Unsupported line break: a carriage return with no line feed after it (line ");
    }
    for (const markdown of ["---\nname: B\r\r\n---\nBody", "---\r\ntitle: A\r\nname: B\r\r\n---\r\nBody"]) {
      expect(() => parseFrontmatter(markdown)).toThrow("Unsupported line break");
      expect(() => replaceFrontmatter(markdown, { name: "C" })).toThrow("Unsupported line break");
    }
    expect(parseFrontmatter("---\nname: B\r\n---\nBody").data).toEqual({ name: "B" });
    expect(() => parseFrontmatter("---\r\ntitle: A\r\nname: B\rC\r\n---\r\nBody")).toThrow('a carriage return with no line feed after it (line 3). Remove it, or write it as \\r inside a double-quoted value, such as note: "a\\rb"');
  });

  test("reads the YAML 1.2 core spellings of true and false as booleans", () => {
    const parsed = parseFrontmatter("---\na: True\nb: TRUE\nc: False\nd: FALSE\ne: tRUE\nf: yes\ng: Off\nlist: [True, FALSE]\nitems:\n  - True\n  - id: x\n    flag: False\n---\nBody");

    expect(parsed.data).toEqual({ a: true, b: true, c: false, d: false, e: "tRUE", f: "yes", g: "Off", list: [true, false], items: [true, { id: "x", flag: false }] });
    expect(stringifyFrontmatter({ a: "True", b: "FALSE", c: "tRUE" })).toBe('---\na: "True"\nb: "FALSE"\nc: "tRUE"\n---\n\n');
  });

  test("writes numbers in plain decimal so they read back as numbers, and keeps 1e21 as written", () => {
    const numbers = { big: 1e21, bigger: -1.2345e25, small: 1.5e-7, tiny: -5e-324, max: Number.MAX_VALUE, list: [1e21], items: [{ n: 2e-7, tags: [3e22] }] };
    const yaml = stringifyFrontmatter(numbers);
    expect(yaml).toContain("big: 1000000000000000000000\n");
    expect(yaml).toContain("bigger: -12345000000000000000000000\n");
    expect(yaml).toContain("small: 0.00000015\n");
    expect(yaml).toContain("  - n: 0.0000002\n    tags: [30000000000000000000000]\n");
    expect(yaml).not.toContain("e+");
    expect(parseFrontmatter(`${yaml}Body`).data).toEqual(numbers);

    const markdown = "---\nfloat: 1e21\nhuge: 1000000000000000000000\ntags: [1e21, 1.10, 'Sera', old]\nlist:\n  - 1e21\n  - old\nword-count: 5\n---\nBody";
    const { data } = parseFrontmatter(markdown);
    expect(data).toEqual({ float: "1e21", huge: 1e21, tags: ["1e21", 1.1, "Sera", "old"], list: ["1e21", "old"], "word-count": 5 });
    const renamed = (item) => (item === "old" ? "new" : item);
    expect(replaceFrontmatter(markdown, { ...data, tags: data.tags.map(renamed), list: data.list.map(renamed), "word-count": 6 }))
      .toBe("---\nfloat: 1e21\nhuge: 1000000000000000000000\ntags: [1e21, 1.10, 'Sera', new]\nlist:\n  - 1e21\n  - new\nword-count: 6\n---\nBody");
    expect(replaceFrontmatter(markdown, { ...data, huge: data.huge + 1e6 })).toContain("huge: 1000000000000001000000\n");
  });

  test("keeps trailing comments and flow lists when values change", () => {
    const markdown = [
      "---",
      "characters: [sera-voss, kael-voss]  # cast",
      "word-count: 5 # stale",
      "pov: \"kael-voss\"\t# narrator",
      "themes: # core",
      "  - loyalty",
      "allies:",
      "  - kael-voss # brother",
      "  - mara",
      "relationships:",
      "  - character: kael-voss # sibling",
      "    type: sibling # since birth",
      "summary: > # short",
      "  Old text.",
      "places: []",
      "---",
      "Body"
    ].join("\n");
    const { data } = parseFrontmatter(markdown);
    const renamed = (id) => (id === "kael-voss" ? "kael-storm" : id);
    const next = replaceFrontmatter(markdown, {
      ...data,
      characters: data.characters.map(renamed),
      "word-count": 7,
      pov: renamed(data.pov),
      themes: [...data.themes, "grief"],
      allies: data.allies.map(renamed),
      relationships: data.relationships.map((entry) => ({ character: renamed(entry.character), type: "rival" })),
      summary: "New text.",
      places: ["harbour"]
    });

    expect(next).toBe([
      "---",
      "characters: [sera-voss, kael-storm]  # cast",
      "word-count: 7 # stale",
      "pov: kael-storm\t# narrator",
      "themes: # core",
      "  - loyalty",
      "  - grief",
      "allies:",
      "  - kael-storm # brother",
      "  - mara",
      "relationships:",
      "  - character: kael-storm # sibling",
      "    type: rival # since birth",
      "summary: New text. # short",
      "places:",
      "  - harbour",
      "---",
      "Body"
    ].join("\n"));
    expect(replaceFrontmatter(next, parseFrontmatter(next).data)).toBe(next);

    const flow = "---\ntags: ['Sera', 1.10, \"a, b\"] # mixed\n---\nBody";
    expect(replaceFrontmatter(flow, { tags: ["Sera", 1.1, "a, b", "new"] })).toBe("---\ntags: ['Sera', 1.10, \"a, b\", new] # mixed\n---\nBody");
    expect(replaceFrontmatter(flow, { tags: [] })).toBe("---\ntags: [] # mixed\n---\nBody");
    expect(replaceFrontmatter(flow, { tags: ["Sera", { id: "x" }] })).toBe("---\ntags: # mixed\n  - Sera\n  - id: x\n---\nBody");
    expect(replaceFrontmatter("---\r\nn: 1 # one\r\n---\r\nBody", { n: 2 })).toBe("---\r\nn: 2 # one\r\n---\r\nBody");
  });
  test("reads a line separator, no-break space, or byte order mark before # or at a value's edge as text", () => {
    const parsed = parseFrontmatter("---\na: Sera\u2028# x\nb: Sera\u00a0# x\nc: \u00a0Sera\u3000\nd: \ufeffSera\u2029\ne: Ash\t# draft\ntags: [a\u00a0, \u3000b] # note\nitems:\n  - x\u00a0# y\n---\nBody");

    expect(parsed.data).toEqual({ a: "Sera\u2028# x", b: "Sera\u00a0# x", c: "\u00a0Sera\u3000", d: "\ufeffSera\u2029", e: "Ash", tags: ["a\u00a0", "\u3000b"], items: ["x\u00a0# y"] });
    const next = replaceFrontmatter("---\na: Sera\u2028# x\ne: Ash\t# draft\n---\nBody", { a: "Kael", e: "Ember" });
    expect(next).toBe("---\na: Kael\ne: Ember\t# draft\n---\nBody");
    expect(stringifyFrontmatter({ a: "Sera\u00a0", b: "\u3000Sera" })).toBe('---\na: "Sera\u00a0"\nb: "\u3000Sera"\n---\n\n');
  });

  // Front matter with n spaces in two values, and n / 6 tags.
  const longFrontmatter = (n) => `---\ngenre: a${" ".repeat(n)}b #c\nnote: "a"${" ".repeat(n)}x #c\ntags: [${Array.from({ length: n / 6 }, (_, index) => `t${index}`).join(", ")}]\n---\nBody`;
  const rewrite = (markdown) => {
    const { data } = parseFrontmatter(markdown);
    return { data, next: replaceFrontmatter(markdown, { ...data, genre: "x", tags: [...data.tags].reverse() }) };
  };

  test("splits a comment off a long run of spaces in linear time", () => {
    const spaces = " ".repeat(150000);
    const { data, next } = rewrite(longFrontmatter(150000));
    expect(data.genre).toBe(`a${spaces}b`);
    expect(data.note).toBe(`"a"${spaces}x`);
    expect(next).toContain("genre: x #c\n");
    expect(next).toContain("tags: [t24999, t24998, ");
    expectLinearTime((markdown) => rewrite(markdown), longFrontmatter, { length: 150000 });
  });

  test("quotes a flow list's first entry when it starts with the word TODO", () => {
    const markdown = "---\ncharacters: [sera-voss, kael-voss]  # cast\n---\nBody";
    const renamed = replaceFrontmatter(markdown, { characters: ["todo-mbeki", "kael-voss"] });
    expect(renamed).toBe('---\ncharacters: ["todo-mbeki", kael-voss]  # cast\n---\nBody');
    expect(parseFrontmatter(renamed).data.characters).toEqual(["todo-mbeki", "kael-voss"]);
    expect(replaceFrontmatter("---\ntags: [a, todo]\n---\nBody", { tags: ["todo", "a"] })).toBe('---\ntags: ["todo", a]\n---\nBody');

    const nested = { items: [["Todo Mbeki", "TODO"], { id: "a", tags: ["todo", "todo"] }] };
    const yaml = stringifyFrontmatter(nested);
    expect(yaml).toContain('  - ["Todo Mbeki", TODO]\n');
    expect(yaml).toContain('    tags: ["todo", todo]\n');
    expect(parseFrontmatter(`${yaml}Body`).data).toEqual(nested);
    expect(parseFrontmatter("---\nnote: [TODO: author to supply]\n---\nBody").data.note).toBe("[TODO: author to supply]");
  });

  test("keeps a list item's comments by key, and rewrites CRLF list items with CRLF", () => {
    const markdown = "---\nrel:\n  - id: foo # the id\n    type: sibling # kin\n  - kael-voss # brother\n  - id: bar # other\n---\nBody";
    // Reordered keys keep their own comments; a mapping that replaces a
    // scalar, or a scalar that replaces a mapping, keeps none.
    const next = replaceFrontmatter(markdown, { rel: [{ type: "rival", id: "foo2" }, { name: "y" }, "z"] });
    expect(next).toBe("---\nrel:\n  - type: rival # kin\n    id: foo2 # the id\n  - name: y\n  - z\n---\nBody");
    expect(replaceFrontmatter(markdown, { rel: ["a", "b", "c"] })).toBe("---\nrel:\n  - a\n  - b # brother\n  - c\n---\nBody");

    const crlf = "---\r\nrel:\r\n  - character: kael-voss # sibling\r\n    type: sibling\r\n    note: kept\r\ntags:\r\n  - a # first\r\n  - b\r\n---\r\nBody";
    expect(replaceFrontmatter(crlf, { rel: [{ character: "kael-storm", type: "sibling", note: "kept" }], tags: ["c", "b"] }))
      .toBe("---\r\nrel:\r\n  - character: kael-storm # sibling\r\n    type: sibling\r\n    note: kept\r\ntags:\r\n  - c # first\r\n  - b\r\n---\r\nBody");
  });

  test("keeps flow lists in list items and comments on empty keys", () => {
    const item = "---\nitems:\n  - ['A', 1.10] # pair\n---\nBody";
    expect(replaceFrontmatter(item, { items: [["A", 1.1, "B"]] })).toBe("---\nitems:\n  - ['A', 1.10, B] # pair\n---\nBody");

    const keyed = "---\nitems:\n  - id: a\n    tags: ['A', 1.10] # pair\n---\nBody";
    expect(replaceFrontmatter(keyed, { items: [{ id: "a", tags: ["A", 1.1, "B"] }] })).toBe("---\nitems:\n  - id: a\n    tags: ['A', 1.10, B] # pair\n---\nBody");

    expect(replaceFrontmatter("---\nnote: # todo\n---\nBody", { note: "Filled in" })).toBe("---\nnote: Filled in # todo\n---\nBody");
  });
});

// mulberry32: a small seeded generator, so a failure can be replayed.
function generator(seed) {
  let state = seed | 0;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { random, pick: (list) => list[Math.floor(random() * list.length)] };
}

// The package has no YAML dependency to compare with, so this checks the
// writer against the parser instead: every generated value the CLI writes
// must read back as itself, and a rewrite must keep the comments, flow lists,
// and unchanged text of the document it edits. A fixed seed runs in
// `bun run test`; STORY_PROPERTY_RUNS and STORY_PROPERTY_SEED (or `random`,
// which prints the seed) search further.
describe("frontmatter round trip property", () => {
  const RUNS = Number(process.env.STORY_PROPERTY_RUNS ?? 400);
  const SEED = process.env.STORY_PROPERTY_SEED === "random"
    ? Math.floor(Math.random() * 2 ** 31)
    : Number(process.env.STORY_PROPERTY_SEED ?? 20261006);

  // Pieces of text that have tripped the writer or the parser: YAML
  // indicators, quotes, comment and flow markers, line breaks and line
  // separators, control characters, other scripts, and words YAML reads as
  // booleans, nulls, numbers, or dates.
  const PIECES = ["a", "Sera", "voss", " ", "  ", "\t", ":", ": ", "#", " #", "\"", "'", "''", "\\", ",", "[", "]", "{", "}", "-", "- ", "|", ">", "&", "*", "!", "%", "@", "`", "~", "?", "\n", "\r", "\r\n", "\u2028", "\u2029", "\u0085", "\u007f", "\u0080", "\u009f", "\u00a0", "\ufeff", "\u0000", "\u001b", "é", "東京", "🔥", "true", "True", "FALSE", "null", "Null", "yes", "off", "0", "007", "1.10", "1e21", "-3.5", ".inf", "0x1F", "2026-09-24", "[TODO", "todo", "TODO", "Todo Mbeki", "---", "\ufffe", "\uffff", "\u3000"];
  const NUMBERS = [0, 1, -7, 3.5, 0.1, 12345678901234567890, Number.MAX_SAFE_INTEGER, 1e21, -1.2345e25, 1.5e-7, 5e-324, Number.MAX_VALUE];
  const KEYS = ["title", "name", "tags", "word-count", "a_b", "x1", "7", "TRUE", "pov", "characters", "summary", "z"];

  const text = (rng) => Array.from({ length: Math.floor(rng.random() * 5) }, () => rng.pick(PIECES)).join("");
  const number = (rng) => {
    const roll = rng.random();
    // `|| 0` turns -0, which reads back as 0, into 0.
    const value = roll < 0.4 ? rng.pick(NUMBERS) : (rng.random() - 0.5) * 10 ** (Math.floor(rng.random() * 60) - 30);
    return (roll > 0.7 ? Math.round(value) : value) || 0;
  };
  const scalar = (rng) => {
    const roll = rng.random();
    return roll < 0.6 ? text(rng) : roll < 0.85 ? number(rng) : rng.random() < 0.5;
  };
  const scalars = (rng, max) => Array.from({ length: Math.floor(rng.random() * (max + 1)) }, () => scalar(rng));
  const mapping = (rng) => {
    const keys = [...new Set(Array.from({ length: 1 + Math.floor(rng.random() * 3) }, () => rng.pick(KEYS)))];
    return Object.fromEntries(keys.map((key) => [key, rng.random() < 0.8 ? scalar(rng) : scalars(rng, 3)]));
  };
  const value = (rng) => {
    const roll = rng.random();
    if (roll < 0.55) {
      return scalar(rng);
    }
    if (roll < 0.8) {
      return scalars(rng, 4);
    }
    return Array.from({ length: 1 + Math.floor(rng.random() * 3) }, () => {
      const kind = rng.random();
      return kind < 0.4 ? scalar(rng) : kind < 0.8 ? mapping(rng) : scalars(rng, 3);
    });
  };
  const document = (rng) => Object.fromEntries([...new Set(Array.from({ length: 1 + Math.floor(rng.random() * 6) }, () => rng.pick(KEYS)))].map((key) => [key, value(rng)]));

  // A changed copy: entries kept, replaced, removed, or with one list item
  // renamed, added, or dropped, and sometimes a new entry.
  const edit = (rng, data) => {
    const next = {};
    for (const [key, current] of Object.entries(data)) {
      const roll = rng.random();
      if (roll < 0.45) {
        next[key] = current;
      } else if (roll < 0.6) {
        next[key] = value(rng);
      } else if (roll < 0.7) {
        continue;
      } else if (Array.isArray(current) && current.length > 0) {
        const items = [...current];
        const at = Math.floor(rng.random() * items.length);
        const change = rng.random();
        if (change < 0.5) {
          items[at] = scalar(rng);
        } else if (change < 0.75) {
          items.push(scalar(rng));
        } else {
          items.splice(at, 1);
        }
        next[key] = items;
      } else {
        next[key] = scalar(rng);
      }
    }
    if (rng.random() < 0.3) {
      next[rng.pick(KEYS)] = value(rng);
    }
    return next;
  };

  const isScalarList = (entry) => Array.isArray(entry) && entry.every((item) => item === null || typeof item !== "object");
  // Raw characters the writer must never put in a file.
  const RAW = /[\r\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/;
  // The text the writer gives one flow list entry.
  const written = (item) => stringifyFrontmatter({ x: [[item]] }).split("\n")[2].slice("  - [".length, -1);
  // A value as a person might type it, in a style the writer never uses
  // (single quotes, True and FALSE), so the test can tell text kept from the
  // source from text written again.
  const hand = (item) => {
    if (typeof item === "string" && !/[\u0000-\u001f]/.test(item) && !RAW.test(item)) {
      return `'${item.replace(/'/g, "''")}'`;
    }
    return typeof item === "boolean" ? (item ? "True" : "FALSE") : written(item);
  };
  const handFlow = (items, gap) => (items.length === 0 ? "[ ]" : `[${gap}${items.map(hand).join(`${gap},${gap}`)}${gap}]`);

  // A hand-written document: each entry a scalar, a flow list with spaces
  // inside its brackets, or a block list, with extra spaces after the colon
  // or dash, and sometimes a comment on its first line.
  const handDocument = (rng, data) => {
    const blocks = {};
    const flow = new Set();
    const pads = {};
    for (const [key, entry] of Object.entries(data)) {
      const pad = rng.pick([" ", "   "]);
      pads[key] = pad;
      let lines;
      if (!Array.isArray(entry)) {
        lines = [`${key}:${pad}${hand(entry)}`];
      } else if (isScalarList(entry) && (entry.length === 0 || rng.random() < 0.5)) {
        lines = [`${key}:${pad}${handFlow(entry, rng.pick(["", " ", "  "]))}`];
        // An empty [] that gains items becomes a block list.
        if (entry.length > 0) {
          flow.add(key);
        }
      } else {
        lines = [`${key}:`];
        for (const item of entry) {
          if (Array.isArray(item)) {
            lines.push(`  - [${item.map(hand).join(", ")}]`);
          } else if (isPlainObject(item)) {
            Object.entries(item).forEach(([childKey, value], index) => {
              lines.push(`${index === 0 ? "  - " : "    "}${childKey}: ${Array.isArray(value) ? `[${value.map(hand).join(", ")}]` : hand(value)}`);
            });
          } else {
            lines.push(`  -${pad}${hand(item)}`);
          }
        }
      }
      blocks[key] = lines;
    }
    return { blocks, flow, pads };
  };
  const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

  test.skipIf(REPEATS_LINUX_CI)(`stringified values read back as themselves (seed ${SEED}, ${RUNS} runs)`, () => {
    if (process.env.STORY_PROPERTY_SEED === "random") {
      console.log(`frontmatter property seed: ${SEED}`);
    }
    const rng = generator(SEED);
    for (let run = 0; run < RUNS; run += 1) {
      const data = document(rng);
      const yaml = stringifyFrontmatter(data);
      try {
        expect(yaml).not.toMatch(RAW);
        expect(parseFrontmatter(`${yaml}Body`).data).toEqual(data);
      } catch (error) {
        throw new Error(`run ${run} (seed ${SEED}) wrote ${JSON.stringify(yaml)}: ${error.message}`);
      }
    }
  });

  test.skipIf(REPEATS_LINUX_CI)(`rewrites read back as the new values and keep comments, flow lists, and unchanged text (seed ${SEED}, ${RUNS} runs)`, () => {
    const rng = generator(SEED + 1);
    for (let run = 0; run < RUNS; run += 1) {
      const original = document(rng);
      const { blocks, flow, pads } = handDocument(rng, original);
      const commented = new Set();
      for (const [key, lines] of Object.entries(blocks)) {
        if (rng.random() < 0.5) {
          lines[0] += `  # c-${key}`;
          commented.add(key);
        }
      }
      const markdown = `---\n${Object.values(blocks).map((lines) => lines.join("\n")).join("\n")}\n---\nBody`;
      const data = edit(rng, original);
      try {
        expect(parseFrontmatter(markdown).data).toEqual(original);
        const next = replaceFrontmatter(markdown, data);
        expect(next).not.toMatch(RAW);
        expect(parseFrontmatter(next).data).toEqual(data);
        expect(replaceFrontmatter(next, data)).toBe(next);
        const nextLines = next.split("\n");
        for (const key of Object.keys(data)) {
          if (!Object.hasOwn(original, key)) {
            continue;
          }
          const keyLine = nextLines.find((line) => line.startsWith(`${key}:`));
          if (Bun.deepEquals(original[key], data[key], true)) {
            expect(next).toContain(`\n${blocks[key].join("\n")}\n`);
          }
          // A comment stays on its entry's first line.
          if (commented.has(key)) {
            expect(keyLine).toEndWith(`  # c-${key}`);
          }
          if (!Array.isArray(data[key]) || !Array.isArray(original[key])) {
            continue;
          }
          const kept = data[key].filter((item) => !isPlainObject(item) && !Array.isArray(item)
            && original[key].some((entry) => Bun.deepEquals(entry, item, true)) && hand(item) !== written(item));
          if (flow.has(key) && isScalarList(data[key]) && data[key].length > 0) {
            // A flow list stays one, and an entry still in it keeps its text.
            expect(keyLine.slice(key.length + 1).trimStart()).toStartWith("[");
            for (const item of kept) {
              expect(keyLine).toContain(hand(item));
            }
          } else if (!flow.has(key)) {
            // An item still in a block list keeps its line.
            for (const item of kept) {
              expect(nextLines).toContain(`  -${pads[key]}${hand(item)}`);
            }
          }
        }
      } catch (error) {
        throw new Error(`run ${run} (seed ${SEED}) rewrote ${JSON.stringify(markdown)} with ${JSON.stringify(data)}: ${error.message}`);
      }
    }
  });
});

describe("#89 frontmatter writer quotes YAML indicator values", () => {
  test("values another YAML parser would misread are quoted", () => {
    const values = ["*Star", "[Redacted]", "| Pipe", "No", "yes", "off", "~", "- 1920s", "&anchor", "!tag", "%x", "@at", "`tick", "{x}", ">fold", "?q", ",c", "0x1F", "1e3", "1_000", ".5", "+5", ".inf", "12.", "tab\there"];
    for (const value of values) {
      const text = stringifyFrontmatter({ name: value });
      expect(text).toBe(`---\nname: ${JSON.stringify(value)}\n---\n\n`);
      expect(parseFrontmatter(text).data.name).toBe(value);
    }
  });

  test("ordinary values and dates stay bare", () => {
    for (const value of ["Mara Quill", "chapter-01", "2026-09-01", "The End", "x-1", "Y", "a*b"]) {
      expect(stringifyFrontmatter({ name: value })).toBe(`---\nname: ${value}\n---\n\n`);
    }
  });

  test("story add writes a quoted name", () => {
    const root = newProject();
    createEntity(root, { kind: "character", name: "[Redacted]" });
    expect(fs.readFileSync(path.join(root, "characters", "redacted.md"), "utf8")).toContain('name: "[Redacted]"\n');
  });
});

describe("#90 closing frontmatter delimiter", () => {
  test("only a line holding exactly --- closes the block", () => {
    expect(() => parseFrontmatter("---\ntitle: x\n----\nBody\n", "a.md")).toThrow("a.md has unclosed YAML frontmatter");
    expect(() => parseFrontmatter("---\ntitle: x\n--- # end\nBody\n", "a.md")).toThrow("a.md has unclosed YAML frontmatter");
    expect(() => parseFrontmatter("---\ntitle: x\n", "a.md")).toThrow("a.md has unclosed YAML frontmatter");
    expect(() => parseFrontmatter("# Just a body\n", "a.md")).toThrow("a.md is missing YAML frontmatter");
    expect(parseFrontmatter("---\ntitle: x\n---   \nBody\n").body).toBe("Body\n");
    expect(parseFrontmatter("---\ntitle: x\n---").body).toBe("");
    expect(parseFrontmatter("---\r\ntitle: x\r\n---\r\nBody\r\n").body).toBe("Body\r\n");
  });

  test("an empty frontmatter block parses, and replaceFrontmatter can fill it", () => {
    expect(parseFrontmatter("---\n---\nBody\n")).toEqual({ data: {}, body: "Body\n", raw: "" });
    expect(replaceFrontmatter("---\n---\nBody\n", {})).toBe("---\n---\nBody\n");
    expect(replaceFrontmatter("---\n---\nBody\n", { title: "X" })).toBe("---\ntitle: X\n---\nBody\n");
  });
});

describe("#91 frontmatter rewrites keep each line's ending", () => {
  test("untouched lines keep CRLF or LF in a mixed file", () => {
    const original = "---\ntitle: One\r\nnumber: 1\r\nstatus: draft\nword-count: 1\r\n---\nBody\n";
    const { data } = parseFrontmatter(original);
    expect(replaceFrontmatter(original, { ...data, "word-count": 5 }))
      .toBe("---\ntitle: One\r\nnumber: 1\r\nstatus: draft\nword-count: 5\r\n---\nBody\n");
    expect(replaceFrontmatter(original, { ...data, status: "revised" }))
      .toBe("---\ntitle: One\r\nnumber: 1\r\nstatus: revised\nword-count: 1\r\n---\nBody\n");
  });

  test("consistent CRLF files stay CRLF when keys are added or lists change", () => {
    const original = "---\r\ntitle: One\r\ntags:\r\n  - a\r\n---\r\nBody\r\n";
    const { data } = parseFrontmatter(original);
    expect(replaceFrontmatter(original, { ...data, tags: ["a", "b"], extra: "x" }))
      .toBe("---\r\ntitle: One\r\ntags:\r\n  - a\r\n  - b\r\nextra: x\r\n---\r\nBody\r\n");
    const moved = replaceFrontmatter(original, { tags: ["a"], title: "One" });
    expect(moved.replace(/\r\n/g, "")).not.toContain("\n");
  });

  test("wordcount --write changes only the word-count line", () => {
    const root = copyExample("the-last-ember");
    const file = path.join(root, "chapters", "chapter-01.md");
    const lines = fs.readFileSync(file, "utf8").split("\n");
    const mixed = lines.map((line, index) => (index >= 1 && index <= 4 ? `${line}\r` : line)).join("\n").replace(/^word-count: \d+$/m, "word-count: 1");
    fs.writeFileSync(file, mixed, "utf8");
    expect(invoke(root, ["wordcount", "--write", "."]).code).toBe(0);
    const after = fs.readFileSync(file, "utf8");
    expect(after.split("\n").slice(1, 5)).toEqual(mixed.split("\n").slice(1, 5));
    expect(after.replace(/^word-count: \d+$/m, "word-count: 1")).toBe(mixed);
  });
});

describe("plain values that need YAML quotes (#961)", () => {
  test("warns without rejecting the chapter or changing its title", () => {
    const root = newProject();
    createEntity(root, { kind: "chapter", name: "One", number: 1 });
    const file = path.join(root, "chapters", "chapter-01.md");
    const source = fs.readFileSync(file, "utf8").replace(/^title:.*/m, "title: Dawn: Part One # note");
    fs.writeFileSync(file, source);
    expect(parseFrontmatter(source).data.title).toBe("Dawn: Part One");
    const result = invoke(root, ["validate", "."]);
    expect(result.code).toBe(0);
    expect(result.err).toContain('chapters/chapter-01.md (line 2) has text that other YAML readers may reject or misread. Quote the value as "Dawn: Part One" [unquoted-value]');
    for (const title of ['"Dawn: Part One"', "'Dawn: Part One'", "https://example.com", "-one", "?what"]) {
      fs.writeFileSync(file, source.replace("Dawn: Part One", title));
      const checked = invoke(root, ["validate", "."]);
      expect(checked.code).toBe(0);
      expect(checked.err).not.toContain("[unquoted-value]");
    }
  });

  test("warns about YAML indicators in plain flow entries and preserves hashes in words", () => {
    const root = newProject();
    const file = path.join(root, "story.md");
    const source = fs.readFileSync(file, "utf8");
    const entries = '[#draft, "#quoted", C#, |pipe, >fold, ?what, "?quoted", -, -]';
    fs.writeFileSync(file, source.replace(/^---/, `---\nnotes: ${entries} # comment\nmore: [- ]`));
    const result = invoke(root, ["validate", "."]);
    expect(result.code).toBe(0);
    expect(result.err.match(/\[unquoted-value\]/g)).toHaveLength(5);
    expect(result.err).toMatch(/story\.md \(line 3\).*Quote the value as "-"/);
    for (const value of ["#draft", "|pipe", ">fold", "?what"]) {
      expect(result.err).toContain(`Quote the value as "${value}"`);
    }
  });

  test("checks list entries but skips quoted text, comments, placeholders and block scalars", () => {
    const root = newProject();
    const file = path.join(root, "story.md");
    const values = ["- one", "? two", "@three", "%four", "`five", "six:", "seven:\teight"];
    const fields = [
      ...values.map((value, i) => `note${i}: ${value}`),
      'more: [@nine, "ten: ok"] # comment: ok',
      "notes:", "  - text: Eleven: Dawn", "placeholder: [TODO: author to supply]",
      "summary: |", "  Dawn: Part One"
    ];
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^---/m, ["---", ...fields].join("\n")));
    const result = invoke(root, ["validate", "."]);
    expect(result.code).toBe(0);
    expect(result.err.match(/\[unquoted-value\]/g)).toHaveLength(values.length + 2);
    for (const value of [...values, "@nine", "Eleven: Dawn"]) {
      expect(result.err).toContain(`Quote the value as ${JSON.stringify(value)}`);
    }
  });
});
