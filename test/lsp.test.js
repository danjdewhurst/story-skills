import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runCli } from "../src/cli.js";
import { readFileBytes, readUnsavedDocument, withOpenDocuments } from "../src/files.js";
import { findingLocator, findingMessage, withoutLineNumbers } from "../src/finding-locations.js";
import { CHECK_DELAY_MS, ERROR_CODES, createLanguageServer, projectRootOf, projectsIn, uriPath } from "../src/language-server.js";
import { frontmatterEnd, idAt, itemField, keyAt, lineKey, lineRange, linkTargetAt, listItemAt, minimalEdit, range, textLines, tokenColumns } from "../src/lsp-text.js";
import { encodeMessage, messageReader } from "../src/lsp-transport.js";
import { reindexProject } from "../src/story.js";
import { NODE_ON_PATH, SYMLINKS_SUPPORTED, makeTempDir, memoryIo } from "./helpers.js";

const EXAMPLE = path.join(import.meta.dir, "..", "examples", "the-unraveled-thread");
const SEVERITY_ERROR = 1;
const SEVERITY_WARNING = 2;
const LOG_ERROR = 1;
const COMPLETION_REFERENCE = 18;
const SMALL_READ_LIMIT = 4;
const PROJECT_CAP = 50;

// The files of the-unraveled-thread the tests name. The server scans the
// whole project for each request, so the book is kept small.
const PROJECT_FILES = [
  "story.md", "characters/_index.md", "characters/edran-vale.md", "characters/jonas-reed.md", "characters/nessa-thorn.md",
  "chapters/_index.md", "chapters/chapter-01.md", "chapters/chapter-02.md", "chapters/chapter-03.md", "chapters/chapter-04.md",
  "scenes/chapter-01-scene-01.md", "scenes/chapter-02-scene-01.md", "scenes/chapter-03-scene-01.md", "plot/timeline.md", "plot/arcs/the-ledger-trail.md",
  "worldbuilding/locations/the-mill-row.md", "worldbuilding/artifacts/vales-compass.md", "continuity/state.md"
];

// A copy of the-unraveled-thread to edit: Jonas learns of the ledger page
// in chapter 1, and changes whereabouts in chapter 2, so hover has state to show.
function storyProject(parent = makeTempDir("story-lsp-")) {
  const root = path.join(parent, "the-unraveled-thread");
  for (const file of PROJECT_FILES) {
    fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
    fs.copyFileSync(path.join(EXAMPLE, file), path.join(root, file));
  }
  edit(root, "continuity/state.md", (text) => text.replace("learned-in: chapter-05", "learned-in: chapter-01"));
  edit(root, "characters/jonas-reed.md", (text) => text.replace('arc: ""\n', 'arc: ""\nprogressions:\n  - from: chapter-02\n    field: whereabouts\n    value: "The *millpond* bank"\n'));
  return root;
}

// One such copy for every test that changes no file: the server only reads.
let shared = null;
afterAll(() => {
  if (shared !== null) {
    fs.rmSync(path.dirname(shared), { recursive: true, force: true });
  }
});
function readOnlyProject() {
  shared ??= storyProject(fs.mkdtempSync(path.join(os.tmpdir(), "story-lsp-shared-")));
  return shared;
}

function edit(root, file, change) {
  const target = path.join(root, file);
  fs.writeFileSync(target, change(fs.readFileSync(target, "utf8")));
}

// `text` with an LSP edit applied.
function applyEdit(text, { range: { start, end }, newText }) {
  const offset = ({ line, character }) => text.split("\n").slice(0, line).reduce((sum, lineText) => sum + lineText.length + 1, 0) + character;
  return text.slice(0, offset(start)) + newText + text.slice(offset(end));
}

function read(root, file) {
  return fs.readFileSync(path.join(root, file), "utf8");
}

function uri(root, file) {
  return pathToFileURL(path.join(root, file)).href;
}

// The position of the `occurrence`th `needle` in `text`, `offset` characters in.
function at(text, needle, offset = 0, occurrence = 0) {
  let index = -1;
  for (let count = 0; count <= occurrence; count += 1) {
    index = text.indexOf(needle, index + 1);
  }
  expect(index).toBeGreaterThan(-1);
  const before = text.slice(0, index + offset).split("\n");
  return { line: before.length - 1, character: before[before.length - 1].length };
}

// A server driven in memory: `request` returns the reply, `notify` sends a
// notification, and `sent` holds every message the server wrote.
function startServer({ capabilities = {}, folders = [], ...options } = {}) {
  const sent = [];
  const exits = [];
  const timers = [];
  const cancelled = [];
  const server = createLanguageServer({
    send: (message) => sent.push(message),
    exit: (code) => exits.push(code),
    schedule: (run, delay) => {
      timers.push({ run, delay });
      return timers.length;
    },
    cancel: (timer) => cancelled.push(timer),
    ...options
  });
  let id = 0;
  const client = {
    sent,
    exits,
    timers,
    cancelled,
    server,
    request(method, params) {
      id += 1;
      server.handle({ jsonrpc: "2.0", id, method, params });
      return sent.find((message) => message.id === id && message.method === undefined);
    },
    result(method, params) {
      const reply = client.request(method, params);
      expect(reply.error).toBeUndefined();
      return reply.result;
    },
    notify(method, params) {
      server.handle({ jsonrpc: "2.0", method, params });
    },
    open(root, file, text = read(root, file)) {
      client.notify("textDocument/didOpen", { textDocument: { uri: uri(root, file), languageId: "markdown", version: 1, text } });
      return text;
    },
    diagnostics(root, file) {
      const target = uri(root, file);
      return sent.filter((message) => message.method === "textDocument/publishDiagnostics" && message.params.uri === target).at(-1)?.params.diagnostics;
    }
  };
  client.result("initialize", { capabilities, workspaceFolders: folders.map((folder) => ({ uri: pathToFileURL(folder).href, name: path.basename(folder) })) });
  client.notify("initialized", {});
  return client;
}

const FULL_EDITS = { workspace: { workspaceEdit: { documentChanges: true, resourceOperations: ["create", "rename", "delete"] } } };

describe("lsp text positions", () => {
  test("frontmatterEnd finds the closing fence, after a byte order mark too", () => {
    expect(frontmatterEnd(textLines("\uFEFF---\na: 1\n---\nbody"))).toBe(2);
    expect(frontmatterEnd(textLines("---\nsummary: |\n  ---\n  After\n--- \t"))).toBe(4);
    expect(frontmatterEnd(textLines("# No frontmatter"))).toBe(-1);
    expect(frontmatterEnd(textLines("---\na: 1"))).toBe(-1);
  });

  test("keyAt names the key a value belongs to", () => {
    const lines = textLines("---\npov: sera\ncharacters:\n  - sera\n  - character: kael\n    type: sibling\n---");
    expect(keyAt(lines, 1, 6)).toBe("pov");
    expect(keyAt(lines, 1, 1)).toBeNull();
    expect(keyAt(lines, 3, 5)).toBe("characters");
    expect(keyAt(lines, 4, 18)).toBe("character");
    expect(keyAt(lines, 6, 1)).toBeNull();
    const quoted = textLines('---\ncharacters: ["#tag", "sera"] # ignored  \n---');
    expect(keyAt(quoted, 1, 22)).toBe("characters");
    expect(keyAt(quoted, 1, 30)).toBeNull();
    const nested = textLines("---\nchanges:\n  - notes: | # example\n      owner: sera\n    owner: kael\n---");
    expect(keyAt(nested, 3, 14)).toBeNull();
    expect(keyAt(nested, 4, 12)).toBe("owner");
    expect(keyAt(textLines("---\n  - orphan\n---"), 1, 5)).toBeNull();
  });

  test("idAt reads a kebab-case id, and nothing else", () => {
    expect(idAt("pov: sera-voss", 7)).toEqual({ text: "sera-voss", start: 5, end: 14 });
    expect(idAt("[Sera](../characters/sera-voss.md)", 25)).toEqual({ text: "sera-voss", start: 21, end: 30 });
    expect(idAt("第一幕はchapter-09で始まる", 8)).toEqual({ text: "chapter-09", start: 4, end: 14 });
    expect(idAt("chapter-09\u0301", 4)).toBeNull();
    expect(idAt("𐐷chapter-09", 5)).toBeNull();
    expect(idAt("Sera Voss", 2)).toBeNull();
    expect(idAt("", 0)).toBeNull();
  });

  test("tokenColumns finds a token only where it stands alone", () => {
    expect(tokenColumns("sera, sera-voss, sera", "sera")).toEqual([0, 17]);
    expect(tokenColumns("ésera 漢sera에서 sera\u0301", "sera")).toEqual([7]);
    expect(tokenColumns("𐐷sera sera𐐷", "sera")).toEqual([]);
    expect(tokenColumns("nothing here", "sera")).toEqual([]);
  });

  test("lineKey, lineRange, and range", () => {
    expect(lineKey("  - character: sera")).toBe("character");
    expect(lineKey("plain text")).toBeNull();
    expect(lineRange(["a", "  indented"], 5)).toEqual(range(1, 2, 1, 10));
    expect(lineRange(["first"], -3)).toEqual(range(0, 0, 0, 5));
  });
});

describe("lsp list items, links, and edits", () => {
  const lines = textLines([
    "---",
    "title: x",
    "progressions:",
    "  - from: chapter-02",
    "    field: arc",
    '    value: "the-arc"',
    "  - from: chapter-03",
    "characters:",
    "  - sera",
    "nested:",
    "  inner: x",
    "---"
  ].join("\n"));
  const end = frontmatterEnd(lines);

  test("listItemAt finds the item a line is in, and the list it is under", () => {
    const item = listItemAt(lines, 4, end);
    expect(item).toEqual({ listKey: "progressions", lines: [3, 4, 5] });
    expect(listItemAt(lines, 6, end)).toEqual({ listKey: "progressions", lines: [6] });
    expect(listItemAt(lines, 8, end)).toEqual({ listKey: "characters", lines: [8] });
    expect(listItemAt(lines, 10, end)).toBeNull();
    expect(listItemAt(lines, 1, end)).toBeNull();
    expect(listItemAt(textLines("---\n- loose\n---"), 1, 2)).toEqual({ listKey: null, lines: [1] });
    expect(itemField(lines, item, "value")).toBe("the-arc");
    expect(itemField(lines, item, "missing")).toBeNull();
  });

  test("linkTargetAt reads inline links and link definitions", () => {
    const line = "See [a](../x/sera.md) and [b](z.md)";
    const document = { lines: [line, "[sera]: ../characters/sera.md", "[other", "book]:", "  <../Other book/sera.md> \"Sera\"", "[Day 1]: sera walks home."] };
    expect(linkTargetAt(document, 0, line.indexOf("sera"))).toBe("../x/sera.md");
    expect(linkTargetAt(document, 0, line.indexOf("z.md"))).toBe("z.md");
    expect(linkTargetAt(document, 0, 1)).toBeNull();
    expect(linkTargetAt(document, 1, 12)).toBe("../characters/sera.md");
    expect(linkTargetAt(document, 4, 2)).toBe("<../Other book/sera.md>");
    expect(linkTargetAt(document, 4, 28)).toBeNull();
    expect(linkTargetAt(document, 5, 11)).toBeNull();
  });

  test("linkTargetAt reads a link whatever its text holds, and across line breaks", () => {
    const lines = ["[the [old] lord](a.md) [the \\] lord](b.md)", "[a long", "name](c.md) [d](", "  ../d.md", ") and [e](", "[f](f.md)"];
    const document = { lines };
    const targetAt = (line, text) => linkTargetAt(document, line, lines[line].indexOf(text));
    expect(targetAt(0, "a.md")).toBe("a.md");
    expect(targetAt(0, "b.md")).toBe("b.md");
    expect(targetAt(0, "old")).toBeNull();
    expect(targetAt(2, "c.md")).toBe("c.md");
    expect(targetAt(3, "d.md")).toBe("\n  ../d.md\n");
    expect(targetAt(4, "and")).toBeNull();
    expect(targetAt(5, "f.md")).toBe("f.md");
  });

  test("linkTargetAt keeps a link inside its frontmatter line", () => {
    const document = { lines: ["---", "title: The end](", "note: See [a](a.md)", "pov: sera", "---", "(Later.) [b](b.md)"] };
    expect(linkTargetAt(document, 2, 16)).toBe("a.md");
    expect(linkTargetAt(document, 3, 6)).toBeNull();
    expect(linkTargetAt(document, 5, 2)).toBeNull();
    expect(linkTargetAt(document, 5, 14)).toBe("b.md");
    // Nor when the frontmatter is not closed yet.
    const typing = { lines: ["---", "title: The end](", "note: See [a](a.md)", "pov: sera (later)"] };
    expect(linkTargetAt(typing, 2, 16)).toBe("a.md");
    expect(linkTargetAt(typing, 3, 6)).toBeNull();
  });

  test("minimalEdit changes only what differs, splitting no pair or line end", () => {
    const cases = [["abc", "abXc"], ["a\r\nb", "a\rc"], ["\uD83D\uDE00a", "\uD83D\uDE01a"], ["\uD83D\uDE00", "\uD83E\uDE00"], ["a\r\n", "b\n"], ["same", "same"]];
    for (const [before, after] of cases) {
      expect(applyEdit(before, minimalEdit(before, after))).toBe(after);
    }
    expect(minimalEdit("abc", "abXc")).toEqual({ range: range(0, 2, 0, 2), newText: "X" });
    expect(minimalEdit("a\r\nb", "a\rc").range.start).toEqual({ line: 0, character: 1 });
    expect(minimalEdit("\uD83D\uDE00a", "\uD83D\uDE01a").range).toEqual(range(0, 0, 0, 2));
    expect(minimalEdit("\uD83D\uDE00", "\uD83E\uDE00").range).toEqual(range(0, 0, 0, 2));
    expect(minimalEdit("a\r\n", "b\n")).toEqual({ range: range(0, 0, 1, 0), newText: "b\n" });
  });
});

describe("finding locations", () => {
  const text = [
    "---",
    "pov: jonas-reed",
    "characters:",
    "  - jonas-reed",
    "knowledge-state:",
    "  - character: jonas-reed",
    "    knows: the page",
    "    learned-in: chapter-05",
    "  - character: nessa-thorn",
    "    status: active",
    "status: draft",
    "---",
    "",
    "See [Edran](../characters/edran-vale.md) at chapter-09."
  ].join("\n");
  const locate = findingLocator(() => text);
  const at = (message, code = "x") => locate("chapters/a.md", { code, message: `chapters/a.md ${message}`, file: "chapters/a.md", chapter: null });

  test("reads each file once per check, including missing files, and sees edits on the next check", () => {
    const reads = [];
    const files = new Map([["a.md", "one\ntwo"]]);
    const reader = (file) => {
      reads.push(file);
      return files.get(file) ?? null;
    };
    const first = findingLocator(reader);
    const finding = { code: "unreadable-file", file: "a.md", message: "a.md has an error (line 2). Use key: value." };
    expect(first("a.md", finding)).toEqual(range(1, 0, 1, 3));
    expect(first("b.md", finding)).toBeNull();
    expect(first("b.md", finding)).toBeNull();
    expect(first("a.md", finding)).toEqual(range(1, 0, 1, 3));
    expect(reads).toEqual(["a.md", "b.md"]);
    files.set("a.md", "one\nchanged");
    expect(findingLocator(reader)("a.md", finding)).toEqual(range(1, 0, 1, 7));
  });

  test("a parse error points at the line it names", () => {
    expect(at("has invalid frontmatter (line 3). Use key: value.", "unreadable-file")).toEqual(range(2, 0, 2, 11));
  });

  test("only a real source line is removed from the fingerprint", () => {
    const file = "chapters/rough (line 12).md";
    const message = `${file}: is missing YAML frontmatter`;
    expect(withoutLineNumbers({ file, message, code: "unreadable-file" })).toBe(message);
    const image = `${file} image chart (line 9).png`;
    expect(withoutLineNumbers({ file, message: `${image} (lines 3, 7)`, code: "invalid-image" })).toBe(`${image} (line)`);
  });

  test("a finding that lists several lines points at the first one", () => {
    expect(at("has a missing footnote (lines 3, 12)", "missing-footnote")).toEqual(range(2, 0, 2, 11));
    expect(at("has an image (lines 4, 7, 8, and 6 more)", "invalid-image")).toEqual(range(3, 2, 3, 14));
  });

  test("an id points where it is written, frontmatter before body", () => {
    expect(at("lists jonas-reed, who died")).toEqual(range(1, 5, 1, 15));
    expect(at("links to edran-vale")).toEqual(range(13, 26, 13, 36));
    expect(at("links to edran-vale.")).toEqual(range(13, 26, 13, 36));
  });

  test("a plain word counts only as a key", () => {
    expect(at("has no status")).toEqual(range(9, 4, 9, 10));
    expect(at("knows nothing of the page")).toEqual(range(6, 4, 6, 9));
  });

  test("a field path points inside its list item", () => {
    expect(at("knowledge-state[0] references missing chapter chapter-05")).toEqual(range(7, 16, 7, 26));
    expect(at("characters[0] lists jonas-reed")).toEqual(range(3, 4, 3, 14));
    expect(at("knowledge-state[1] status active conflicts")).toEqual(range(9, 4, 9, 10));
    expect(at("knowledge-state[0] lists jonas-reed")).toEqual(range(5, 15, 5, 25));
    expect(at("knowledge-state[1] says nothing findable")).toEqual(range(8, 2, 8, 26));
    expect(at("knowledge-state[7] is out of range")).toEqual(range(0, 0, 0, 3));
    expect(at("missing-key[0] then pov")).toEqual(range(1, 0, 1, 3));
  });

  test("a margin comment between items does not end the list (#1132)", () => {
    const lines = [
      "---", "character-state:", "  - character: ann", "knowledge-state:",
      "  - character: ann", "# Act two", "  - character: ghost", "---"
    ];
    const find = findingLocator(() => lines.join("\n"));
    const message = "a.md knowledge-state[1] references missing character ghost";
    expect(find("a.md", { file: "a.md", code: "state-missing-character", message })).toEqual(range(6, 4, 6, 13));
  });

  test("missing destinations point to the to value in the named list (#1073)", () => {
    const lines = [
      "---", "name: nowhere", "routes:", "  - to: 'nowhere'", "    hours: 3",
      "distances:", "  - distance: 3", "    to: nowhere", "---"
    ];
    const find = findingLocator(() => lines.join("\n"));
    const atDestination = (kind) => find("a.md", {
      file: "a.md", code: "missing-reference", message: `a.md ${kind} references missing location nowhere`
    });
    expect(atDestination("route")).toEqual(range(3, 9, 3, 16));
    expect(atDestination("distance")).toEqual(range(7, 8, 7, 15));
  });

  test("missing ids point to values in lists and to whole chapter or scene tokens in prose", () => {
    const lines = [
      "---", "title: kai", "pov: kai # home", "characters: [kai-lin, 'kai']", "locations:", "  - kai", "---",
      "pre-chapter-10 and [another book](../other/chapter-10.md). See chapter-10-scene-01.",
      "See chapter-10."
    ];
    const find = findingLocator(() => lines.join("\n"));
    const atId = (target) => find("a.md", { file: "a.md", code: "missing-reference", message: `a.md references missing ${target}` });
    expect(atId("character kai")).toEqual(range(3, 23, 3, 26));
    expect(atId("character kai; did you mean mai?")).toEqual(range(3, 23, 3, 26));
    expect(atId("POV character kai")).toEqual(range(2, 5, 2, 8));
    expect(atId("location kai")).toEqual(range(5, 4, 5, 7));
    expect(atId("chapter chapter-10")).toEqual(range(8, 4, 8, 14));
    const column = lines[7].indexOf("chapter-10-scene-01");
    expect(atId("scene chapter-10-scene-01")).toEqual(range(7, column, 7, column + 19));
  });

  test("a finding about a character in a cast or relationship points at their entry", () => {
    const lines = [
      "---", "title: Bob", "status: draft", "state-changes:", "  - character: bob", "pov: cy", "characters:", "  - sam", "  - bob",
      "mentions: [cy]", "relationships:", "  - character: ada", "    type: ally", "---"
    ];
    const find = findingLocator(() => lines.join("\n"));
    const atMessage = (code, message) => find("a.md", { file: "a.md", code, message: `a.md ${message}` });
    expect(atMessage("cut-character-in-cast", "lists bob, who has status: cut; drop them from pov and characters")).toEqual(range(8, 4, 8, 7));
    expect(atMessage("deceased-in-cast", "lists cy, who died before the story (deceased with no died-in); move appearances to mentions")).toEqual(range(5, 5, 5, 7));
    expect(atMessage("posthumous-appearance", "lists sam, who died in chapter-02; move posthumous appearances to mentions")).toEqual(range(7, 4, 7, 7));
    expect(atMessage("progression-deceased-in-cast", "lists cy, whose progressions make them deceased from chapter-02; move appearances after the death to mentions")).toEqual(range(5, 5, 5, 7));
    expect(atMessage("cut-character-relationship", "has a relationship with ada, but ada has status: cut; drop the relationship on both sides")).toEqual(range(11, 15, 11, 18));
  });

  test("a reference destination on the next line cannot take a bare id's underline", () => {
    const lines = ["---", "type: timeline", "---", "[first]:", "  ../../book/chapters/chapter-09.md", "", "第一幕はchapter-09で始まる"];
    const locate = findingLocator(() => lines.join("\r\n"));
    const file = "plot/timeline.md";
    const missing = { code: "missing-reference", file, message: `${file} references missing chapter chapter-09` };
    expect(locate(file, missing)).toEqual(range(6, 4, 6, 14));
  });

  test("an example inside a block scalar cannot take a missing reference's underline", () => {
    const lines = [
      "---", "summary: |", "  characters: [kai]", "  ---", "  pov: kai",
      'characters: ["#kai", "kai"] # kai', "pov:kai", "locations:", "  - |-", "    kai",
      "owner: >-", "  kai", "relationships:", "  - type: ally", "    character: 'mei'", "---"
    ];
    const find = findingLocator(() => lines.join("\r\n"));
    const atId = (target) => find("a.md", { file: "a.md", code: "missing-reference", message: `a.md references missing ${target}` });
    const column = lines[5].indexOf('"kai"') + 1;
    expect(atId("character kai")).toEqual(range(5, column, 5, column + 3));
    expect(atId("POV character kai")).toEqual(range(6, 4, 6, 7));
    expect(atId("location kai")).toEqual(range(9, 4, 9, 7));
    expect(atId("owner kai")).toEqual(range(11, 2, 11, 5));
    expect(atId("character mei")).toEqual(range(14, 16, 14, 19));
  });

  test("a stale cast error never points at the suggested ID after a correction", () => {
    const find = findingLocator(() => "---\ncharacters: [sera-voss]\n---\n");
    expect(find("a.md", { file: "a.md", code: "missing-reference", message: "a.md references missing character seravoss; did you mean sera-voss?" }))
      .toEqual(range(0, 0, 0, 3));
  });

  test("a parse error since the check still gives the editor a range", () => {
    const find = findingLocator(() => "---\ncharacters: [kai\n---\n");
    expect(find("a.md", { file: "a.md", code: "missing-reference", message: "a.md references missing character kai" }))
      .toEqual(range(0, 0, 0, 3));
  });

  test("a backslash link points at the whole target", () => {
    const linked = "---\ntitle: x\n---\n\nSee [Sera](..\\characters\\sera-voss.md).";
    const finding = { code: "link-backslash", message: "chapters/a.md links to ..\\characters\\sera-voss.md with a backslash; write ../characters/sera-voss.md so the link works on every system", file: "chapters/a.md", chapter: null };
    expect(findingLocator(() => linked)(finding.file, finding)).toEqual(range(4, 11, 4, 37));
  });

  test("a long message that a project wrote is read in linear time", () => {
    expect(at(`lists ${"./".repeat(100000)}`)).toEqual(range(0, 0, 0, 3));
    expect(at(`lists ${"-a".repeat(100000)}`)).toEqual(range(0, 0, 0, 3));
  });

  test("a command hint names no place, and an unplaceable finding is the first line", () => {
    expect(at("is stale: run story reindex")).toEqual(range(0, 0, 0, 3));
    expect(at("is out of date: run story status --json")).toEqual(range(0, 0, 0, 3));
    expect(at("has 12 problems")).toEqual(range(0, 0, 0, 3));
  });

  test("findingMessage drops the file label the editor already shows", () => {
    expect(findingMessage({ message: "story.md: Unclosed frontmatter", file: "story.md" })).toBe("Unclosed frontmatter");
    expect(findingMessage({ message: "chapters/a.md lists x", file: "chapters/a.md" })).toBe("lists x");
    expect(findingMessage({ message: "chapters/a.md", file: "chapters/a.md" })).toBe("chapters/a.md");
    expect(findingMessage({ message: "Project problem", file: null })).toBe("Project problem");
    expect(findingMessage({ message: "Other wording", file: "chapters/a.md" })).toBe("Other wording");
  });
});

describe("lsp transport", () => {
  test("reads messages however the input is split", () => {
    const received = [];
    const problems = [];
    const read = messageReader((message) => received.push(message), (problem) => problems.push(problem));
    const bytes = Buffer.concat([encodeMessage({ id: 1, text: "Séra" }), encodeMessage({ id: 2 })]);
    for (let index = 0; index < bytes.length; index += 7) {
      read(bytes.subarray(index, index + 7));
    }
    expect(received).toEqual([{ id: 1, text: "Séra" }, { id: 2 }]);
    expect(problems).toEqual([]);
  });

  test("reads a header with more than one field", () => {
    const received = [];
    const read = messageReader((message) => received.push(message), () => {});
    const body = Buffer.from(JSON.stringify({ id: 1 }), "utf8");
    read(Buffer.concat([Buffer.from(`Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${body.length}\r\n\r\n`, "ascii"), body]));
    expect(received).toEqual([{ id: 1 }]);
  });

  test("skips a header with no length and a body that is not JSON", () => {
    const received = [];
    const problems = [];
    const read = messageReader((message) => received.push(message), (problem) => problems.push(problem));
    read(Buffer.from("X-Other: 1\r\n\r\nContent-Length: 3\r\n\r\n{x}", "ascii"));
    read(encodeMessage({ ok: true }));
    expect(received).toEqual([{ ok: true }]);
    expect(problems[0]).toBe('Skipped a message header with no Content-Length: "X-Other: 1"');
    expect(problems[1]).toStartWith("Skipped a message that is not JSON: ");
  });
});

describe("open documents", () => {
  test("stand in for the file on disk, within the read limit", () => {
    const file = path.join(makeTempDir(), "a.md");
    fs.writeFileSync(file, "disk");
    expect(withOpenDocuments(new Map([[file, "open"]]), () => readFileBytes(file).toString())).toBe("open");
    expect(readFileBytes(file).toString()).toBe("disk");
    expect(() => withOpenDocuments(new Map([[file, "open"]]), () => readUnsavedDocument(file, path.dirname(file)))).toThrow("Expected a new editor document");
    expect(() => withOpenDocuments(new Map([[file, "longer than four"]]), () => readFileBytes(file, SMALL_READ_LIMIT))).toThrow("Refusing to read oversized file: 16 bytes exceeds the 4 byte limit");
  });
});

describe("project discovery", () => {
  test("uriPath reads file uris only", () => {
    expect(uriPath(pathToFileURL("/tmp/a.md").href)).toBe(path.resolve("/tmp/a.md"));
    expect(uriPath("untitled:Untitled-1")).toBeNull();
    expect(uriPath(undefined)).toBeNull();
  });

  test.if(process.platform === "win32")("uriPath spells the drive letter as Node does", () => {
    expect(uriPath("file:///c%3A/story/a.md")).toBe("C:\\story\\a.md");
  });

  test("projectRootOf finds the nearest story.md", () => {
    const root = readOnlyProject();
    expect(projectRootOf(path.join(root, "chapters", "chapter-01.md"))).toBe(root);
    expect(projectRootOf(path.join(path.dirname(root), "loose.md"))).toBeNull();
  });

  test("projectsIn finds the enclosing project, or the projects below", () => {
    const root = storyProject();
    expect(projectsIn(path.join(root, "chapters"))).toEqual([root]);
    const workspace = makeTempDir("story-lsp-workspace-");
    for (const folder of ["books/one", "books/two", ".hidden/three", "node_modules/four", "a/b/c/d/too-deep"]) {
      fs.mkdirSync(path.join(workspace, folder), { recursive: true });
      fs.writeFileSync(path.join(workspace, folder, "story.md"), "---\ntitle: x\n---\n");
    }
    fs.writeFileSync(path.join(workspace, "notes.md"), "");
    expect(projectsIn(workspace)).toEqual([path.join(workspace, "books", "one"), path.join(workspace, "books", "two")]);
    expect(projectsIn(path.join(workspace, "missing"))).toEqual([]);
  });

  test("projectsIn stops at its cap", () => {
    const workspace = makeTempDir("story-lsp-many-");
    for (let index = 0; index <= PROJECT_CAP; index += 1) {
      const folder = path.join(workspace, `book-${String(index).padStart(2, "0")}`);
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, "story.md"), "");
    }
    expect(projectsIn(workspace)).toHaveLength(PROJECT_CAP);
  });
});

describe("language server diagnostics", () => {
  const related = { textDocument: { publishDiagnostics: { relatedInformation: true } } };

  test("links a posthumous appearance to the death field as edited", () => {
    const root = readOnlyProject();
    const client = startServer({ capabilities: related });
    const file = "characters/edran-vale.md";
    const text = read(root, file).replace("died-in:", "\ndied-in:");
    client.open(root, file, text);
    const death = client.diagnostics(root, "chapters/chapter-04.md").find((item) => item.code === "posthumous-appearance");
    expect(death.relatedInformation).toEqual([{
      location: { uri: uri(root, file), range: range(at(text, "died-in:").line, 0) },
      message: "Character death recorded here."
    }]);
    expect(client.diagnostics(root, "chapters/chapter-03.md")[0]).not.toHaveProperty("relatedInformation");
  });

  test("links travel to the earlier time before and after the scene is saved", () => {
    const root = storyProject();
    const client = startServer({ capabilities: related });
    const earlier = "scenes/chapter-04-scene-02.md";
    const arrival = "scenes/chapter-04-scene-03.md";
    const start = '---\nchapter: chapter-04\nscene: 2\ndate: 2024-05-01\ntime: "10:00"\n---\n';
    fs.writeFileSync(path.join(root, arrival), '---\nchapter: chapter-04\nscene: 3\ndate: 2024-05-01\ntime: "11:00"\ntravel-hours: 4\n---\n');
    client.open(root, earlier, start);
    const travel = () => client.diagnostics(root, arrival).find((item) => item.code === "travel-too-fast");
    const expected = [{
      location: { uri: uri(root, earlier), range: range(4, 0) },
      message: "Earlier time used to calculate the travel interval."
    }];
    expect(travel().relatedInformation).toEqual(expected);
    fs.writeFileSync(path.join(root, earlier), start);
    client.sent.length = 0;
    client.notify("textDocument/didSave", { textDocument: { uri: uri(root, earlier) } });
    client.timers.at(-1).run();
    expect(travel().relatedInformation).toEqual(expected);
  });

  test("checks each workspace project when the editor starts", () => {
    const root = readOnlyProject();
    const client = startServer({ folders: [path.dirname(root)] });
    const chapter = client.diagnostics(root, "chapters/chapter-04.md");
    const text = read(root, "chapters/chapter-04.md");
    expect(chapter).toContainEqual({
      range: { start: at(text, "edran-vale"), end: at(text, "edran-vale", "edran-vale".length) },
      severity: SEVERITY_ERROR,
      code: "posthumous-appearance",
      source: "story",
      message: "lists edran-vale, who died in chapter-02; move posthumous appearances to mentions"
    });
    expect(client.diagnostics(root, "chapters/chapter-03.md").map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([["pov-not-in-cast", SEVERITY_WARNING]]);
  });

  test("reports a story.md check's findings on the file it matched (#891)", () => {
    const root = storyProject();
    edit(root, "story.md", (text) => text.replace("\n---\n", "\nchecks:\n  - id: nessa-pov\n    kind: chapter\n    where: [pov=nessa-thorn]\n    level: warning\n    message: is told by Nessa\n---\n"));
    const client = startServer({ folders: [root] });
    const custom = client.diagnostics(root, "chapters/chapter-03.md").filter((diagnostic) => diagnostic.code === "custom-nessa-pov");
    expect(custom.map((diagnostic) => [diagnostic.severity, diagnostic.message])).toEqual([[SEVERITY_WARNING, "is told by Nessa"]]);
  });

  test("groups bursts of opens, saves and closes independently per project", () => {
    const root = readOnlyProject();
    const client = startServer();
    const file = "chapters/chapter-03.md";
    const files = [file, "chapters/chapter-01.md", "chapters/chapter-02.md"];
    const publications = () => client.sent.filter((message) => message.method === "textDocument/publishDiagnostics" && message.params.uri === uri(root, file));
    client.open(root, file);
    expect(publications()).toHaveLength(1);
    for (const chapter of files.slice(1)) {
      client.open(root, chapter);
    }
    for (const event of ["didSave", "didClose"]) {
      for (const chapter of files) {
        client.notify(`textDocument/${event}`, { textDocument: { uri: uri(root, chapter) } });
        if (event === "didSave") {
          client.notify("workspace/didChangeWatchedFiles", { changes: [{ uri: uri(root, chapter), type: 2 }] });
        }
      }
    }
    const other = storyProject();
    client.open(other, file);
    expect(client.diagnostics(other, file)).toHaveLength(1);
    expect(publications()).toHaveLength(2);
    expect(client.diagnostics(root, file)).toEqual([]);
    client.timers.forEach(({ run }, index) => {
      if (!client.cancelled.includes(index + 1)) {
        run();
      }
    });
    expect(publications()).toHaveLength(2);
    client.open(root, file);
    expect(publications()).toHaveLength(3);
  });

  test("checks unsaved text, at once on open and after a pause while typing", () => {
    const root = readOnlyProject();
    const client = startServer({ folders: [root] });
    const file = "chapters/chapter-03.md";
    const text = client.open(root, file);
    expect(client.diagnostics(root, file)).toHaveLength(1);
    const fixed = text.replace("characters:\n", "characters:\n  - nessa-thorn\n");
    const change = (newText, version) => client.notify("textDocument/didChange", { textDocument: { uri: uri(root, file), version }, contentChanges: [{ text: newText }] });
    change(fixed, 2);
    change(fixed, 3);
    expect(client.timers.map((timer) => timer.delay)).toEqual([CHECK_DELAY_MS, CHECK_DELAY_MS, CHECK_DELAY_MS]);
    expect(client.cancelled).toEqual([1, 2]);
    expect(client.diagnostics(root, file)).toHaveLength(1);
    client.timers.at(-1).run();
    expect(client.diagnostics(root, file)).toEqual([]);
    client.notify("textDocument/didChange", { textDocument: { uri: uri(root, file), version: 4 }, contentChanges: [] });
    client.notify("textDocument/didChange", { textDocument: { uri: uri(root, "chapters/unopened.md"), version: 1 }, contentChanges: [{ text: "" }] });
    expect(client.timers).toHaveLength(3);
    client.notify("textDocument/didClose", { textDocument: { uri: uri(root, file) } });
    expect(client.diagnostics(root, file)).toHaveLength(1);
  });

  test("checks again on save and on file changes, and clears a project that is gone", () => {
    const root = storyProject();
    const client = startServer({ folders: [root] });
    const file = "chapters/chapter-03.md";
    edit(root, file, (text) => text.replace("characters:\n", "characters:\n  - nessa-thorn\n"));
    client.notify("textDocument/didSave", { textDocument: { uri: uri(root, file) } });
    expect(client.diagnostics(root, file)).toEqual([]);
    edit(root, file, (text) => text.replace("  - nessa-thorn\n", ""));
    client.notify("workspace/didChangeWatchedFiles", { changes: [{ uri: uri(root, file), type: 2 }, { uri: "untitled:x", type: 1 }, { uri: pathToFileURL("/outside-any-story/a.md").href, type: 1 }] });
    client.timers.at(-1).run();
    expect(client.diagnostics(root, file)).toHaveLength(1);
    client.open(root, file);
    client.notify("textDocument/didClose", { textDocument: { uri: uri(root, file) } });
    fs.rmSync(path.join(root, "story.md"));
    client.notify("workspace/didChangeWatchedFiles", { changes: [{ uri: uri(root, "story.md"), type: 3 }] });
    expect(client.diagnostics(root, file)).toEqual([]);
    expect(client.cancelled).toContain(client.timers.length);
    expect(client.diagnostics(root, "chapters/chapter-04.md")).toEqual([]);
  });

  test("follows workspace folders as they are added and removed", () => {
    const root = readOnlyProject();
    const client = startServer();
    const file = "chapters/chapter-03.md";
    expect(client.diagnostics(root, file)).toBeUndefined();
    const folder = { uri: pathToFileURL(path.dirname(root)).href, name: "books" };
    client.notify("workspace/didChangeWorkspaceFolders", { event: { added: [folder, { uri: "untitled:x" }], removed: [] } });
    expect(client.diagnostics(root, file)).toHaveLength(1);
    client.notify("workspace/didChangeWorkspaceFolders", { event: { added: [], removed: [{ uri: "untitled:x" }, folder] } });
    expect(client.diagnostics(root, file)).toEqual([]);
  });

  test("keeps a book created around an existing workspace folder until that folder is removed", () => {
    const root = storyProject();
    const story = read(root, "story.md");
    fs.unlinkSync(path.join(root, "story.md"));
    const chapters = path.join(root, "chapters");
    const client = startServer({ folders: [chapters] });
    const file = "chapters/chapter-03.md";
    expect(client.diagnostics(root, file)).toBeUndefined();

    fs.writeFileSync(path.join(root, "story.md"), story);
    client.notify("workspace/didChangeWatchedFiles", { changes: [{ uri: uri(root, file), type: 2 }] });
    expect(client.diagnostics(root, file)).toHaveLength(1);
    client.open(root, file);
    client.notify("textDocument/didClose", { textDocument: { uri: uri(root, file) } });
    expect(client.cancelled).not.toContain(client.timers.length);
    client.timers.at(-1).run();
    expect(client.diagnostics(root, file)).toHaveLength(1);

    const folder = { uri: pathToFileURL(chapters).href, name: "chapters" };
    client.notify("workspace/didChangeWorkspaceFolders", { event: { added: [], removed: [folder] } });
    expect(client.diagnostics(root, file)).toEqual([]);
  });

  test("an unsaved series link through an alias survives a new file preview", () => {
    const parent = makeTempDir();
    const book = storyProject(parent);
    const root = path.join(parent, "current");
    fs.symlinkSync(book, root, "junction");
    fs.mkdirSync(path.join(parent, "earlier"));
    fs.writeFileSync(path.join(parent, "earlier/story.md"), "---\ntitle: Earlier\nseries: thread\n---\n");
    const client = startServer({ folders: [root] });
    const saved = read(root, "story.md");
    client.open(root, "story.md", saved.replace("genre: mystery", "genre: mystery\nseries: thread\nfollows: [../earlier]"));
    client.open(root, "characters/mara.md", "---\nname: Mara\n---\n");
    client.timers.at(-1).run();
    const codes = client.diagnostics(root, "story.md").map((entry) => entry.code);
    expect(codes).not.toContain("series-link-not-project");
    expect(codes).toContain("series-missing-backlink");
    expect(read(root, "story.md")).toBe(saved);
  });

  test("checks a new file before it is saved", () => {
    const root = readOnlyProject();
    const client = startServer({ folders: [root] });
    const file = "characters/mara-quill.md";
    const text = client.open(root, file, "---\nname: Mara Quill\nrole: supporting\nstatus: alive\nlocations:\n  - nowhere-at-all\n---\n\n# Mara Quill\n");
    const missing = client.diagnostics(root, file).find((diagnostic) => diagnostic.message.includes("nowhere-at-all"));
    expect(missing.range.start).toEqual(at(text, "nowhere-at-all"));
    expect(client.diagnostics(root, "characters/_index.md").map((diagnostic) => diagnostic.code)).toContain("stale-registry");
    expect(fs.existsSync(path.join(root, file))).toBe(false);
  });

  test("a new file keeps the parser's line when the repair hint also quotes a line number", () => {
    const root = readOnlyProject();
    const client = startServer({ folders: [root] });
    const file = "characters/mara-quill.md";
    const text = client.open(root, file, "---\nname: Mara Quill\nrole: supporting\nstatus: &alive (line 2)\n---\n");
    const error = client.diagnostics(root, file).find((diagnostic) => diagnostic.code === "unreadable-file");
    expect(error.range.start).toEqual(at(text, "status:"));
    expect(fs.existsSync(path.join(root, file))).toBe(false);
  });

  test.if(SYMLINKS_SUPPORTED)("never writes an unsaved file through a symlink out of the project", () => {
    const root = storyProject();
    const outside = makeTempDir("story-lsp-outside-");
    fs.symlinkSync(outside, path.join(root, "drafts"), "dir");
    const client = startServer({ folders: [root] });
    client.open(root, "drafts/new.md", "---\ntitle: Draft\n---\n\nUnsaved text.\n");
    expect(fs.readdirSync(outside)).toEqual([]);
    const logged = client.sent.filter((message) => message.method === "window/logMessage").map((message) => message.params.message);
    expect(logged.some((message) => message.startsWith(`story lsp: Left out ${path.join(root, "drafts", "new.md")}, which is not saved yet: `))).toBe(true);
    expect(client.diagnostics(root, "chapters/chapter-03.md")).toHaveLength(1);
  });

  test("keeps a removed folder's project that another folder or an open document holds", () => {
    const root = readOnlyProject();
    const chapters = path.join(root, "chapters");
    const folder = (dir) => ({ uri: pathToFileURL(dir).href, name: path.basename(dir) });
    const changeFolders = (client, added, removed) => client.notify("workspace/didChangeWorkspaceFolders", { event: { added: added.map(folder), removed: removed.map(folder) } });
    const file = "chapters/chapter-03.md";
    const client = startServer({ folders: [path.dirname(root), root] });
    changeFolders(client, [], [path.dirname(root)]);
    expect(client.diagnostics(root, file)).toHaveLength(1);
    changeFolders(client, [chapters], []);
    const published = client.sent.length;
    changeFolders(client, [], [root]);
    expect(client.sent.slice(published)).toEqual([]);
    expect(client.diagnostics(root, file)).toHaveLength(1);
    client.open(root, "chapters/chapter-01.md");
    changeFolders(client, [], [chapters]);
    expect(client.diagnostics(root, file)).toHaveLength(1);

    client.notify("textDocument/didClose", { textDocument: { uri: uri(root, "chapters/chapter-01.md") } });
    expect(client.diagnostics(root, file)).toEqual([]);
    expect(client.cancelled).toContain(client.timers.length);

    client.notify("workspace/didChangeWatchedFiles", { changes: [{ uri: uri(root, file), type: 2 }] });
    expect(client.diagnostics(root, file)).toEqual([]);

    const inside = startServer({ folders: [chapters] });
    expect(inside.diagnostics(root, file)).toHaveLength(1);
    changeFolders(inside, [], [chapters, path.join(root, "never-added")]);
    expect(inside.diagnostics(root, file)).toEqual([]);
  });

  test("applies story.md severity settings, and reports invalid ones", () => {
    const root = storyProject();
    edit(root, "story.md", (text) => text.replace("form: novel\n", "form: novel\nseverity:\n  - warning: pov-not-in-cast\n    level: error\n"));
    const client = startServer({ folders: [root] });
    expect(client.diagnostics(root, "chapters/chapter-03.md")[0].severity).toBe(SEVERITY_ERROR);
    edit(root, "story.md", (text) => text.replace("level: error", "level: loud"));
    client.notify("textDocument/didSave", { textDocument: { uri: uri(root, "story.md") } });
    expect(client.diagnostics(root, "chapters/chapter-03.md")[0].severity).toBe(SEVERITY_WARNING);
    expect(client.diagnostics(root, "story.md").some((diagnostic) => diagnostic.severity === SEVERITY_ERROR)).toBe(true);
  });

  test.skipIf(!SYMLINKS_SUPPORTED)("reports a project it cannot check on story.md", () => {
    const root = storyProject();
    const elsewhere = path.join(makeTempDir(), "characters");
    fs.renameSync(path.join(root, "characters"), elsewhere);
    fs.symlinkSync(elsewhere, path.join(root, "characters"), "dir");
    const client = startServer({ folders: [root] });
    const [diagnostic] = client.diagnostics(root, "story.md");
    expect(diagnostic.range).toEqual(range(0, 0));
    expect(diagnostic.message).toContain("symlink");
  });
});

describe("language server navigation", () => {
  test("goes to the file of the entity an id names", () => {
    const root = readOnlyProject();
    const client = startServer();
    const text = read(root, "chapters/chapter-02.md");
    expect(client.result("textDocument/definition", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "jonas-reed", 2) })).toEqual([{ uri: uri(root, "characters/jonas-reed.md"), range: range(0, 0) }]);
    expect(client.result("textDocument/definition", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "draft", 1) })).toBeNull();
    expect(client.result("textDocument/definition", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "Edran Vale", 1) })).toBeNull();
    expect(client.result("textDocument/definition", { textDocument: { uri: "untitled:x" }, position: { line: 0, character: 0 } })).toBeNull();
    expect(client.result("textDocument/definition", { textDocument: { uri: uri(root, "chapters/missing.md") }, position: { line: 0, character: 0 } })).toBeNull();
  });

  test("finds the fields and links that name an entity", () => {
    const root = storyProject();
    const client = startServer();
    edit(root, "chapters/chapter-01.md", (text) => `${text}\nSee [Edran](../characters/edran-vale.md); edran-vale in prose is not a reference.\n`);
    const text = read(root, "chapters/chapter-02.md");
    const params = { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "edran-vale", 1) };
    const found = client.result("textDocument/references", params);
    const chapterOne = found.filter((location) => location.uri === uri(root, "chapters/chapter-01.md"));
    expect(chapterOne.length).toBeGreaterThan(0);
    const chapterOneText = read(root, "chapters/chapter-01.md");
    expect(chapterOne.at(-1).range.start).toEqual(at(chapterOneText, "edran-vale.md"));
    expect(found).toContainEqual({ uri: uri(root, "chapters/chapter-02.md"), range: { start: at(text, "edran-vale"), end: at(text, "edran-vale", "edran-vale".length) } });
    expect(found.some((location) => location.uri === uri(root, "characters/edran-vale.md"))).toBe(false);
    const withDeclaration = client.result("textDocument/references", { ...params, context: { includeDeclaration: true } });
    expect(withDeclaration[0]).toEqual({ uri: uri(root, "characters/edran-vale.md"), range: range(0, 0) });
    expect(client.result("textDocument/references", { ...params, position: { line: 0, character: 0 } })).toBeNull();
  });

  test("hover shows a character's age at a dated chapter", () => {
    const root = storyProject();
    edit(root, "characters/jonas-reed.md", (text) => text.replace("\nname:", "\nborn: 1990\nname:"));
    edit(root, "chapters/chapter-02.md", (text) => text.replace("\nnumber: 2\n", "\nnumber: 2\ndate: 2026-03-01\n"));
    const client = startServer();
    const chapterTwo = read(root, "chapters/chapter-02.md");
    const hover = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(chapterTwo, "jonas-reed", 1) });
    expect(hover.contents.value).toContain("At chapter-02:\n- Age: 35 or 36\n");
    const chapterOne = read(root, "chapters/chapter-01.md");
    const undated = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-01.md") }, position: at(chapterOne, "jonas-reed", 1) });
    expect(undated.contents.value).not.toContain("Age");
    // In a dated scene, the age is on the scene's own date, as story context takes it.
    edit(root, "scenes/chapter-01-scene-01.md", (text) => text.replace("\nscene: 1\n", "\nscene: 1\ndate: 1995-01-01\n"));
    const scene = read(root, "scenes/chapter-01-scene-01.md");
    const sceneHover = client.result("textDocument/hover", { textDocument: { uri: uri(root, "scenes/chapter-01-scene-01.md") }, position: at(scene, "jonas-reed", 1) });
    expect(sceneHover.contents.value).toContain("- Age: 4 or 5\n");
  });

  test("hover shows the entity, and its state at the document's chapter", () => {
    const root = readOnlyProject();
    const client = startServer();
    const chapterTwo = read(root, "chapters/chapter-02.md");
    const hover = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(chapterTwo, "jonas-reed", 1) });
    expect(hover.range).toEqual({ start: at(chapterTwo, "jonas-reed"), end: at(chapterTwo, "jonas-reed", "jonas-reed".length) });
    expect(hover.contents.kind).toBe("markdown");
    expect(hover.contents.value).toStartWith("**Jonas Reed** · character · `characters/jonas-reed.md`\n\nStatus: alive\n\nAt chapter-02:\n");
    expect(hover.contents.value).toContain("- Knows: which ledger page names the firestarter");
    expect(hover.contents.value).toContain("- whereabouts: The \\*millpond\\* bank (from chapter-02)");

    const scene = read(root, "scenes/chapter-01-scene-01.md");
    const sceneHover = client.result("textDocument/hover", { textDocument: { uri: uri(root, "scenes/chapter-01-scene-01.md") }, position: at(scene, "jonas-reed", 1) });
    expect(sceneHover.contents.value).toContain("At chapter-01:");
    expect(sceneHover.contents.value).not.toContain("whereabouts");

    const arcs = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(chapterTwo, "the-ledger-trail", 1) });
    expect(arcs.contents.value).not.toContain("At chapter-02");

    const state = read(root, "continuity/state.md");
    const stateHover = client.result("textDocument/hover", { textDocument: { uri: uri(root, "continuity/state.md") }, position: at(state, "jonas-reed", 1) });
    expect(stateHover.contents.value).not.toContain("At ");
    expect(client.result("textDocument/hover", { textDocument: { uri: uri(root, "continuity/state.md") }, position: { line: 0, character: 0 } })).toBeNull();
  });

  test("hover escapes markdown in a progression's field", () => {
    const root = storyProject();
    edit(root, "characters/jonas-reed.md", (text) => text.replace("progressions:\n", "progressions:\n  - from: chapter-02\n    field: \"x ![t](https://example.com/p.png)\"\n    value: y\n"));
    const client = startServer();
    const text = read(root, "chapters/chapter-02.md");
    const hover = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "jonas-reed", 1) });
    expect(hover.contents.value).toContain("- x \\!\\[t\\]\\(https://example.com/p.png\\): y (from chapter-02)");
  });

  test("hover leaves out state the project cannot work out", () => {
    const root = storyProject();
    edit(root, "characters/edran-vale.md", (text) => text.replace(/^status: .*$/m, 'status: ""'));
    const client = startServer();
    const text = read(root, "chapters/chapter-02.md");
    const edran = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "edran-vale", 1) });
    expect(edran.contents.value).toBe("**Edran Vale** · character · `characters/edran-vale.md`");
    client.open(root, "chapters/chapter-01.md", "---\ntitle: [unclosed\n---\n");
    const jonas = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "jonas-reed", 1) });
    expect(jonas.contents.value).toBe("**Jonas Reed** · character · `characters/jonas-reed.md`\n\nStatus: alive");
  });

  test("reads an id in a list item by the list it is in", () => {
    const root = storyProject();
    edit(root, "characters/jonas-reed.md", (text) => text.replace("progressions:\n", "progressions:\n  - from: chapter-03\n    field: status\n    value: missing\n  - from: chapter-03\n    field: arc\n    value: the-ledger-trail\n"));
    const client = startServer();
    const jonasFile = "characters/jonas-reed.md";
    const jonas = read(root, jonasFile);
    const jonasDocument = { textDocument: { uri: uri(root, jonasFile) } };
    expect(client.result("textDocument/definition", { ...jonasDocument, position: at(jonas, "value: the-ledger-trail", 10) })).toEqual([{ uri: uri(root, "plot/arcs/the-ledger-trail.md"), range: range(0, 0) }]);
    expect(client.result("textDocument/completion", { ...jonasDocument, position: at(jonas, "from: chapter-03", 10) }).map((item) => item.label)).toEqual(["chapter-01", "chapter-02", "chapter-03", "chapter-04"]);
    expect(client.result("textDocument/completion", { ...jonasDocument, position: at(jonas, "value: missing", 10) })).toEqual([]);

    const chapterThree = read(root, "chapters/chapter-03.md");
    const hover = client.result("textDocument/hover", { textDocument: { uri: uri(root, "chapters/chapter-03.md") }, position: at(chapterThree, "jonas-reed", 1) });
    expect(hover.contents.value).toContain("Status: missing\n");
    expect(hover.contents.value).toContain("- status: missing (from chapter-03)");

    const found = client.result("textDocument/references", { textDocument: { uri: uri(root, "chapters/chapter-03.md") }, position: at(chapterThree, "the-ledger-trail", 1) });
    expect(found).toContainEqual({ uri: uri(root, jonasFile), range: { start: at(jonas, "the-ledger-trail"), end: at(jonas, "the-ledger-trail", "the-ledger-trail".length) } });

    const millFile = "worldbuilding/locations/the-mill-row.md";
    edit(root, millFile, (text) => text.replace("tags: []\n", "tags: []\nroutes:\n  - to: the-\nto: the-\n"));
    const mill = read(root, millFile);
    expect(client.result("textDocument/completion", { textDocument: { uri: uri(root, millFile) }, position: at(mill, "  - to: the-", 12) }).map((item) => item.label)).toEqual(["the-mill-row"]);
    expect(client.result("textDocument/completion", { textDocument: { uri: uri(root, millFile) }, position: at(mill, "\nto: the-", 9) })).toEqual([]);

    const chapterTwoFile = "chapters/chapter-02.md";
    edit(root, chapterTwoFile, (text) => text.replace("status: draft\n", "status: draft\nchoices:\n  - text: Run\n    to: chapter-03\n"));
    const chapterTwo = read(root, chapterTwoFile);
    expect(client.result("textDocument/definition", { textDocument: { uri: uri(root, chapterTwoFile) }, position: at(chapterTwo, "to: chapter-03", 6) })).toEqual([{ uri: uri(root, "chapters/chapter-03.md"), range: range(0, 0) }]);
  });

  test("resolves and renames an entity before its first save", () => {
    const root = readOnlyProject();
    const client = startServer({ capabilities: FULL_EDITS });
    const character = "characters/ilse-varrow.md";
    client.open(root, character, "---\nname: Ilse Varrow\nrole: supporting\nstatus: alive\n---\n");
    const file = "chapters/chapter-02.md";
    const text = client.open(root, file, read(root, file).replace("edran-vale", "ilse-varrow"));
    const here = { textDocument: { uri: uri(root, file) }, position: at(text, "ilse-varrow", 2) };
    expect(client.result("textDocument/definition", here)?.[0].uri).toBe(uri(root, character));
    expect(client.result("textDocument/hover", here).contents.value).toContain("Ilse Varrow");
    expect(client.result("textDocument/references", { ...here, context: { includeDeclaration: true } }).map((entry) => entry.uri)).toEqual([uri(root, character), uri(root, file)]);
    expect(client.result("textDocument/completion", here).map((item) => item.label)).toContain("ilse-varrow");
    const { documentChanges } = client.result("textDocument/rename", { ...here, newName: "ilse-moor" });
    expect(documentChanges.find((change) => change.kind === "create").uri).toBe(uri(root, "characters/ilse-moor.md"));
    expect(applyEdit(text, documentChanges.find((change) => change.textDocument?.uri === here.textDocument.uri).edits[0])).toContain("  - ilse-moor");
    expect(fs.existsSync(path.join(root, character))).toBe(false);
  });

  test("a new file leaves hover status and progressions intact", () => {
    const root = readOnlyProject();
    const client = startServer();
    const file = "chapters/chapter-02.md";
    const here = { textDocument: { uri: uri(root, file) }, position: at(read(root, file), "jonas-reed") };
    const before = client.result("textDocument/hover", here);
    client.open(root, "characters/new.md", "---\nname: New\n---\n");
    const scratch = spyOn(fs, "mkdtempSync");
    try {
      expect(client.result("textDocument/hover", here)).toEqual(before);
      expect(scratch).not.toHaveBeenCalled();
    } finally {
      scratch.mockRestore();
    }
  });

  test("discovers new entities in a missing folder but skips broken symlinks", () => {
    const root = storyProject();
    const client = startServer();
    const term = "glossary/terms/old-mill.md";
    const source = "chapters/chapter-02.md";
    const text = client.open(root, source, read(root, source) + "\nold-mill\n");
    const here = { textDocument: { uri: uri(root, source) }, position: at(text, "old-mill") };
    client.open(root, term, "---\nterm: Old Mill\n---\n");
    expect(client.result("textDocument/definition", here)[0].uri).toBe(uri(root, term));
    expect(fs.existsSync(path.join(root, "glossary"))).toBe(false);
    if (SYMLINKS_SUPPORTED) {
      fs.mkdirSync(path.dirname(path.join(root, term)), { recursive: true });
      fs.symlinkSync("missing.md", path.join(root, term));
      expect(client.result("textDocument/definition", here)).toBeNull();
    }
  });

  test("story pov is narrative text even when it matches a character id", () => {
    const root = readOnlyProject();
    const client = startServer();
    const text = client.open(root, "story.md", read(root, "story.md").replace("third-person-limited", "jonas-reed"));
    const here = { textDocument: { uri: uri(root, "story.md") }, position: at(text, "pov: jonas-reed", 5) };
    expect(client.result("textDocument/completion", here)).toEqual([]);
    expect(client.result("textDocument/prepareRename", here)).toBeNull();
    const file = "chapters/chapter-02.md";
    expect(client.result("textDocument/prepareRename", { textDocument: { uri: uri(root, file) }, position: at(read(root, file), "pov: jonas-reed", 5) }).placeholder).toBe("jonas-reed");
  });

  test("comments and block scalar text do not supply references or completions", () => {
    const root = readOnlyProject();
    const client = startServer();
    const file = "chapters/chapter-02.md";
    const text = client.open(root, file, read(root, file).replace("  - edran-vale", "  - nessa-thorn # was edran-vale\nnotes: |\n  owner: edran-vale\nsummary: >-\n  character: edran-vale"));
    const textDocument = { uri: uri(root, file) };
    const here = (needle) => ({ textDocument, position: at(text, needle, needle.indexOf("edran")) });
    const refs = client.result("textDocument/references", { ...here("was edran-vale"), context: { includeDeclaration: false } });
    expect(refs.filter((entry) => entry.uri === textDocument.uri)).toEqual([]);
    for (const needle of ["was edran-vale", "owner: edran-vale", "character: edran-vale"]) {
      expect(client.result("textDocument/prepareRename", here(needle))).toBeNull();
      expect(client.result("textDocument/completion", here(needle))).toEqual([]);
    }
    expect(client.result("textDocument/prepareRename", { textDocument, position: at(text, "nessa-thorn") }).placeholder).toBe("nessa-thorn");
  });

  test("completion waits for a space after a list dash", () => {
    const root = readOnlyProject();
    const client = startServer();
    const file = "chapters/chapter-02.md";
    const text = client.open(root, file, read(root, file).replace("  - edran-vale", "  -\n  - "));
    const complete = (offset) => client.result("textDocument/completion", { textDocument: { uri: uri(root, file) }, position: at(text, "  -\n  - ", offset) });
    expect(complete(3)).toEqual([]);
    expect(complete(8)[0].label).toBe("edran-vale");
  });

  test("only scene state changes offer artifact ids for target", () => {
    const root = readOnlyProject();
    const client = startServer();
    const scene = "scenes/chapter-01-scene-01.md";
    const fields = "target: vales-compass\nplans:\n  - target: vales-compass\nstate-changes:\n  - target: vales-compass";
    const text = client.open(root, scene, read(root, scene).replace("state-changes: []", fields));
    const textDocument = { uri: uri(root, scene) };
    const complete = (index) => client.result("textDocument/completion", { textDocument, position: at(text, "vales-compass", 4, index) });
    expect(complete(0)).toEqual([]);
    expect(complete(1)).toEqual([]);
    expect(complete(2).map((item) => item.label)).toEqual(["vales-compass"]);
    const found = client.result("textDocument/references", { textDocument, position: at(text, "vales-compass", 3, 2) });
    expect(found.filter((entry) => entry.uri === textDocument.uri).map((entry) => entry.range.start)).toEqual([at(text, "vales-compass", 0, 2)]);
    const index = "scenes/_index.md";
    const registry = client.open(root, index, `---\n${fields}\n---\n`);
    expect(client.result("textDocument/completion", { textDocument: { uri: uri(root, index) }, position: at(registry, "vales-compass", 4, 2) })).toEqual([]);
  });

  test("counts a link only when it resolves to the entity's file", () => {
    const root = storyProject();
    fs.mkdirSync(path.join(root, "notes"));
    fs.writeFileSync(path.join(root, "notes", "edran-vale.md"), "# Notes on Edran\n");
    edit(root, "chapters/chapter-01.md", (text) => `${text}\n[Notes](../notes/edran-vale.md), [Edran][e], [web](https://example.com/edran-vale.md)\n\n[e]: ../characters/edran-vale.md\n`);
    const client = startServer();
    const chapterOneFile = "chapters/chapter-01.md";
    const chapterOne = read(root, chapterOneFile);
    const chapterOneDocument = { textDocument: { uri: uri(root, chapterOneFile) } };
    const chapterTwo = read(root, "chapters/chapter-02.md");
    const found = client.result("textDocument/references", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(chapterTwo, "edran-vale", 1) })
      .filter((location) => location.uri === uri(root, chapterOneFile)).map((location) => location.range.start);
    expect(found).toContainEqual(at(chapterOne, "characters/edran-vale.md", "characters/".length));
    expect(found).not.toContainEqual(at(chapterOne, "notes/edran-vale.md", "notes/".length));
    expect(found).not.toContainEqual(at(chapterOne, "example.com/edran-vale.md", "example.com/".length));
    expect(client.result("textDocument/definition", { ...chapterOneDocument, position: at(chapterOne, "notes/edran-vale.md", 7) })).toBeNull();
    expect(client.result("textDocument/definition", { ...chapterOneDocument, position: at(chapterOne, "[e]: ../characters/edran-vale.md", 20) })).toEqual([{ uri: uri(root, "characters/edran-vale.md"), range: range(0, 0) }]);
    expect(client.result("textDocument/prepareRename", { ...chapterOneDocument, position: at(chapterOne, "[e]: ../characters/edran-vale.md", 20) }).placeholder).toBe("edran-vale");
    expect(client.result("textDocument/prepareRename", { ...chapterOneDocument, position: at(chapterOne, "example.com/edran-vale.md", 14) })).toBeNull();
  });

  test("finds and renames a link whose text holds brackets or a line break", () => {
    const root = storyProject();
    const client = startServer({ capabilities: FULL_EDITS });
    const file = "chapters/chapter-01.md";
    const links = [
      "[the [old] lord](../characters/edran-vale.md)", "[the \\] lord](../characters/edran-vale.md)",
      "[a lord of", "the coast](../characters/edran-vale.md)", "[the lord](", "../characters/edran-vale.md)"
    ].join("\n");
    edit(root, file, (text) => `${text}\n${links}\n`);
    const text = read(root, file);
    const textDocument = { uri: uri(root, file) };
    const starts = [0, 1, 2, 3].map((index) => at(text, "characters/edran-vale.md", "characters/".length, index));
    const found = client.result("textDocument/references", { textDocument, position: starts[0] })
      .filter((location) => location.uri === textDocument.uri).map((location) => location.range.start);
    for (const position of starts) {
      expect(found).toContainEqual(position);
      expect(client.result("textDocument/prepareRename", { textDocument, position })?.placeholder).toBe("edran-vale");
    }
    expect(client.result("textDocument/definition", { textDocument, position: starts[2] })).toEqual([{ uri: uri(root, "characters/edran-vale.md"), range: range(0, 0) }]);
    const { documentChanges } = client.result("textDocument/rename", { textDocument, position: starts[0], newName: "Edran Moss" });
    const chapterEdit = documentChanges.find((change) => change.textDocument?.uri === textDocument.uri);
    expect(applyEdit(text, chapterEdit.edits[0])).toContain(links.replaceAll("edran-vale", "edran-moss"));
  });

  test("navigation distinguishes a wrapped local definition from the previous book's file", () => {
    const root = readOnlyProject();
    const client = startServer();
    const file = "plot/timeline.md";
    const textDocument = { uri: uri(root, file) };
    const text = client.open(root, file, [
      "---", "type: timeline", "---", "[other", "book]:", "  ../../prequel/chapters/chapter-01.md", "",
      "[local]:", "  ../chapters/chapter-01.md", "", "第一幕はchapter-01で始まる"
    ].join("\r\n"));
    const definition = (i) => client.result("textDocument/definition", { textDocument, position: at(text, "chapter-01", 4, i) });
    expect(definition(0)).toBeNull();
    expect(definition(1)).toEqual([{ uri: uri(root, "chapters/chapter-01.md"), range: range(0, 0) }]);
    expect(definition(2)).toEqual(definition(1));
    const found = client.result("textDocument/references", { textDocument, position: at(text, "chapter-01", 4, 1) });
    expect(found.filter((entry) => entry.uri === textDocument.uri).map((entry) => entry.range.start)).toEqual([at(text, "chapter-01", 0, 1)]);
  });

  test("completes ids of the kinds a field takes", () => {
    const root = readOnlyProject();
    const client = startServer();
    const text = read(root, "chapters/chapter-02.md");
    const position = at(text, "jonas-reed", 3);
    const items = client.result("textDocument/completion", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position });
    expect(items.map((item) => item.label)).toEqual(["edran-vale", "jonas-reed", "nessa-thorn"]);
    expect(items[1]).toEqual({ label: "jonas-reed", kind: COMPLETION_REFERENCE, detail: "character: Jonas Reed", textEdit: { range: { start: at(text, "jonas-reed"), end: position }, newText: "jonas-reed" } });
    expect(client.result("textDocument/completion", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "draft", 2) })).toEqual([]);
    expect(client.result("textDocument/completion", { textDocument: { uri: "untitled:x" }, position: { line: 0, character: 0 } })).toEqual([]);
    expect(client.result("textDocument/completion", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: { line: 99, character: 0 } })).toEqual([]);
  });
});

describe("language server edits", () => {
  test("renames an entity's name, and its id and file with it, in the uri the editor gave and the version of its latest change", () => {
    const root = readOnlyProject();
    const client = startServer({ capabilities: FULL_EDITS });
    const text = read(root, "chapters/chapter-02.md");
    const spelled = uri(root, "chapters/chapter-02.md").replace(/chapter-02\.md$/, "chapter%2D02.md");
    client.notify("textDocument/didOpen", { textDocument: { uri: spelled, languageId: "markdown", version: 3, text } });
    client.notify("textDocument/didChange", { textDocument: { uri: spelled, version: 7 }, contentChanges: [{ text }] });
    const params = { textDocument: { uri: spelled }, position: at(text, "edran-vale", 1) };
    expect(client.result("textDocument/prepareRename", params)).toEqual({ range: { start: at(text, "edran-vale"), end: at(text, "edran-vale", "edran-vale".length) }, placeholder: "edran-vale" });
    const { documentChanges } = client.result("textDocument/rename", { ...params, newName: "Edran Vane" });
    expect(documentChanges).toContainEqual({ kind: "delete", uri: uri(root, "characters/edran-vale.md"), options: { ignoreIfNotExists: true } });
    expect(documentChanges).toContainEqual({ kind: "create", uri: uri(root, "characters/edran-vane.md"), options: { ignoreIfExists: true } });
    const chapterEdit = documentChanges.find((change) => change.textDocument?.uri === spelled);
    expect(chapterEdit.textDocument.version).toBe(7);
    expect(applyEdit(text, chapterEdit.edits[0])).toBe(text.replace("  - edran-vale\n", "  - edran-vane\n"));
    const unopened = documentChanges.find((change) => change.textDocument?.uri === uri(root, "chapters/chapter-04.md"));
    expect(unopened.textDocument.version).toBeNull();
    const created = documentChanges.find((change) => change.textDocument?.uri === uri(root, "characters/edran-vane.md"));
    expect(created.edits[0]).toEqual({ range: range(0, 0), newText: expect.stringContaining("name: Edran Vane\n") });
    expect(fs.existsSync(path.join(root, "characters/edran-vale.md"))).toBe(true);
  });

  test("refuses a rename it cannot make", () => {
    const root = storyProject();
    fs.writeFileSync(path.join(root, "worldbuilding/artifacts/jonas-reed.md"), "---\nname: Jonas Reed's Ledger\ntype: document\nstatus: active\n---\n\n# Ledger\n");
    const client = startServer();
    const text = read(root, "chapters/chapter-02.md");
    const failure = (position, method = "textDocument/rename") => client.request(method, { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position, newName: "x" }).error;
    expect(failure(at(text, "draft", 1))).toEqual({ code: ERROR_CODES.requestFailed, message: "Rename works on the id of a story entity in a frontmatter field or a link to its file" });
    expect(client.result("textDocument/prepareRename", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "draft", 1) })).toBeNull();
    const state = read(root, "continuity/state.md");
    const prose = { textDocument: { uri: uri(root, "continuity/state.md") }, position: at(state, "| jonas-reed", 3) };
    expect(client.result("textDocument/prepareRename", prose)).toBeNull();
    expect(client.result("textDocument/hover", prose).contents.value).toContain("**Jonas Reed's Ledger**");
    edit(root, "chapters/chapter-01.md", (chapter) => chapter.replace("status:", "mentions:\n  - jonas-reed\nstatus:"));
    const mentions = read(root, "chapters/chapter-01.md");
    expect(client.request("textDocument/rename", { textDocument: { uri: uri(root, "chapters/chapter-01.md") }, position: at(mentions, "mentions:\n  - jonas-reed", 16), newName: "x" }).error.message).toBe("jonas-reed is the id of more than one entity (character, artifact): rename it from a field that takes one kind, or with story rename");
    const scene = read(root, "scenes/chapter-02-scene-01.md");
    expect(client.request("textDocument/rename", { textDocument: { uri: uri(root, "scenes/chapter-02-scene-01.md") }, position: at(scene, "chapter-02", 1), newName: "x" }).error.message).toBe("A chapter id follows its number: renumber it with story move");
    const linked = `${text}\nSee [the scene](../scenes/chapter-02-scene-01.md).\n`;
    fs.writeFileSync(path.join(root, "chapters/chapter-02.md"), linked);
    expect(client.request("textDocument/rename", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(linked, "chapter-02-scene-01", 1), newName: "x" }).error.message).toBe("A scene id follows its number: renumber it with story move");
    expect(client.request("textDocument/rename", { textDocument: { uri: "untitled:x" }, position: { line: 0, character: 0 }, newName: "x" }).error.code).toBe(ERROR_CODES.requestFailed);
  });

  test("a rename that moves files needs an editor that can", () => {
    const root = readOnlyProject();
    const client = startServer();
    const text = read(root, "chapters/chapter-02.md");
    expect(client.request("textDocument/rename", { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(text, "edran-vale", 1), newName: "Edran Vane" }).error.message).toBe("This change needs to delete and create files, which this editor cannot do in an edit: run the story command in a terminal instead");
  });

  test.each(["direct", "aliased"])("offers quick fixes for stale word counts and registries through the %s path", (kind) => {
    const book = storyProject();
    const root = kind === "direct" ? book : path.join(makeTempDir(), "book-alias");
    if (kind === "aliased") fs.symlinkSync(book, root, "junction");
    // This editor cannot create the registries the small book leaves out.
    reindexProject(root);
    fs.writeFileSync(path.join(root, "characters/mara-quill.md"), "---\nname: Mara Quill\nrole: supporting\nstatus: alive\n---\n\n# Mara Quill\n");
    const client = startServer({ folders: [root] });
    const chapter = "chapters/chapter-02.md";
    const text = client.open(root, chapter, read(root, chapter).replace("said nothing", "said nothing at all, not one word,"));
    const wordCount = client.diagnostics(root, chapter).find((diagnostic) => diagnostic.code === "stale-word-count");
    expect(wordCount).toBeDefined();
    const registry = client.diagnostics(root, "characters/_index.md").find((diagnostic) => diagnostic.code === "stale-registry");
    expect(registry).toBeDefined();

    const [fix] = client.result("textDocument/codeAction", { textDocument: { uri: uri(root, chapter) }, range: wordCount.range, context: { diagnostics: [wordCount, { ...wordCount, source: "other" }] } });
    expect(fix.title).toBe("Update word counts (story wordcount --write)");
    expect(fix.kind).toBe("quickfix");
    expect(fix.diagnostics).toEqual([wordCount]);
    const edited = applyEdit(text, fix.edit.changes[uri(root, chapter)][0]);
    expect(text).toContain("word-count: 31\n");
    expect(edited).toBe(text.replace("word-count: 31\n", "word-count: 36\n"));

    const [rebuild] = client.result("textDocument/codeAction", { textDocument: { uri: uri(root, "characters/_index.md") }, range: registry.range, context: { diagnostics: [registry] } });
    expect(applyEdit(read(root, "characters/_index.md"), rebuild.edit.changes[uri(root, "characters/_index.md")][0])).toContain("mara-quill");
    expect(client.result("textDocument/codeAction", { textDocument: { uri: uri(root, chapter) }, range: range(0, 0) })).toEqual([]);
    expect(client.result("textDocument/codeAction", { textDocument: { uri: "untitled:x" }, range: range(0, 0), context: { diagnostics: [registry] } })).toEqual([]);
  });

  test("shows a fix the editor cannot apply as disabled, and still answers", () => {
    // Both fixes make the registries the small book leaves out.
    const root = readOnlyProject();
    const client = startServer({ capabilities: { textDocument: { codeAction: { disabledSupport: true } } } });
    const chapter = "chapters/chapter-02.md";
    const diagnostic = (code) => ({ range: range(0, 0), severity: SEVERITY_WARNING, code, source: "story", message: code });
    const actions = client.result("textDocument/codeAction", { textDocument: { uri: uri(root, chapter) }, range: range(0, 0), context: { diagnostics: [diagnostic("stale-registry"), diagnostic("stale-word-count")] } });
    const reason = "This change needs to create files, which this editor cannot do in an edit: run the story command in a terminal instead";
    expect(actions.map((action) => [action.title, action.disabled?.reason])).toEqual([
      ["Rebuild registries (story reindex)", reason],
      ["Update word counts (story wordcount --write)", reason]
    ]);
    expect(actions.every((action) => action.edit === undefined)).toBe(true);

    const plain = startServer();
    expect(plain.result("textDocument/codeAction", { textDocument: { uri: uri(root, chapter) }, range: range(0, 0), context: { diagnostics: [diagnostic("stale-registry")] } })).toEqual([]);
    expect(plain.sent.filter((message) => message.method === "window/logMessage").map((message) => message.params.message)).toContain(`story lsp: Rebuild registries (story reindex): ${reason}`);
  });

  test("edits and references take in a file the editor has not saved yet, and a kebab-case new name is the new id", () => {
    const root = readOnlyProject();
    const client = startServer({ capabilities: FULL_EDITS, folders: [root] });
    const file = "chapters/chapter-05.md";
    const text = client.open(root, file, read(root, "chapters/chapter-04.md").replace("number: 4", "number: 5").replace("The Lock Gate", "Unsaved"));
    const registry = client.diagnostics(root, "chapters/_index.md").find((diagnostic) => diagnostic.code === "stale-registry");
    expect(registry).toBeDefined();
    const [rebuild] = client.result("textDocument/codeAction", { textDocument: { uri: uri(root, "chapters/_index.md") }, range: registry.range, context: { diagnostics: [registry] } });
    const indexEdit = rebuild.edit.documentChanges.find((change) => change.textDocument?.uri === uri(root, "chapters/_index.md"));
    expect(applyEdit(read(root, "chapters/_index.md"), indexEdit.edits[0])).toContain("chapter-05");
    expect(rebuild.edit.documentChanges.some((change) => (change.uri ?? change.textDocument.uri) === uri(root, file))).toBe(false);

    const chapterTwo = read(root, "chapters/chapter-02.md");
    const position = { textDocument: { uri: uri(root, "chapters/chapter-02.md") }, position: at(chapterTwo, "edran-vale", 1) };
    expect(text).toContain("  - edran-vale\n");
    expect(client.result("textDocument/references", { ...position, context: { includeDeclaration: false } }).map((location) => location.uri)).toContain(uri(root, file));
    const { documentChanges } = client.result("textDocument/rename", { ...position, newName: "edran-the-elder" });
    // A kebab-case new name is the new id, and the name stays.
    const created = documentChanges.find((change) => change.textDocument?.uri === uri(root, "characters/edran-the-elder.md"));
    expect(created.edits[0].newText).toContain("name: Edran Vale\n");
    const unsavedEdit = documentChanges.find((change) => change.textDocument?.uri === uri(root, file));
    expect(unsavedEdit.textDocument.version).toBe(1);
    expect(applyEdit(text, unsavedEdit.edits[0])).toBe(text.replace("  - edran-vale\n", "  - edran-the-elder\n"));
  });

  test("leaves the edit for the editor to resolve when it can", () => {
    const root = readOnlyProject();
    const client = startServer({ capabilities: { ...FULL_EDITS, textDocument: { codeAction: { resolveSupport: { properties: ["edit"] } } } } });
    const chapter = "chapters/chapter-02.md";
    client.open(root, chapter, read(root, chapter).replace("said nothing", "said nothing at all"));
    const diagnostic = { range: range(0, 0), severity: SEVERITY_WARNING, code: "stale-word-count", source: "story", message: "stale" };
    const [action] = client.result("textDocument/codeAction", { textDocument: { uri: uri(root, chapter) }, range: range(0, 0), context: { diagnostics: [diagnostic] } });
    expect(action.edit).toBeUndefined();
    expect(action.data).toEqual({ root, code: "stale-word-count" });
    const resolved = client.result("codeAction/resolve", action);
    expect(resolved.edit.documentChanges.map((change) => change.textDocument)).toContainEqual({ uri: uri(root, chapter), version: 1 });
    expect(client.request("codeAction/resolve", { ...action, data: { root, code: "toString" } }).error.message).toBe("Not a story quick fix");
    expect(client.request("codeAction/resolve", { title: "x" }).error.message).toBe("Not a story quick fix");
  });
});

describe("language server protocol", () => {
  test("initializes from rootUri, or from nothing", () => {
    const root = readOnlyProject();
    const sent = [];
    const server = createLanguageServer({ send: (message) => sent.push(message), exit() {} });
    server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {}, rootUri: pathToFileURL(root).href } });
    expect(sent[0].result.capabilities.renameProvider).toEqual({ prepareProvider: true });
    expect(sent[0].result.serverInfo.name).toBe("story");
    server.handle({ jsonrpc: "2.0", method: "initialized" });
    expect(sent.some((message) => message.method === "textDocument/publishDiagnostics")).toBe(true);
    const bare = createLanguageServer({ send: (message) => sent.push(message), exit() {} });
    bare.handle({ jsonrpc: "2.0", id: 2, method: "initialize" });
    bare.handle({ jsonrpc: "2.0", id: 3, method: "initialize", params: { workspaceFolders: [{ uri: "untitled:x" }] } });
    expect(sent.filter((message) => message.id === 2 || message.id === 3).every((message) => message.result.capabilities !== undefined)).toBe(true);
  });

  test("watches markdown files when the editor lets it register", () => {
    const client = startServer({ capabilities: { workspace: { didChangeWatchedFiles: { dynamicRegistration: true } } } });
    const registration = client.sent.find((message) => message.method === "client/registerCapability");
    expect(registration.id).toBe("story-register-1");
    expect(registration.params.registrations[0].registerOptions).toEqual({ watchers: [{ globPattern: "**/*.md" }] });
    const before = client.sent.length;
    client.server.handle({ jsonrpc: "2.0", id: "story-register-1", result: null });
    expect(client.sent).toHaveLength(before);
  });

  test("answers unknown methods and failed handlers with errors, and logs failed notifications", () => {
    const client = startServer();
    expect(client.request("textDocument/formatting", {}).error).toEqual({ code: ERROR_CODES.methodNotFound, message: "story lsp does not handle textDocument/formatting" });
    expect(client.request("textDocument/hover", {}).error.code).toBe(ERROR_CODES.requestFailed);
    client.notify("textDocument/didChange", {});
    expect(client.sent.at(-1)).toEqual({ jsonrpc: "2.0", method: "window/logMessage", params: { type: LOG_ERROR, message: expect.stringMatching(/^story lsp: textDocument\/didChange failed: /) } });
    const before = client.sent.length;
    client.notify("$/cancelRequest", { id: 1 });
    client.notify("textDocument/didOpen", { textDocument: { uri: "untitled:x", text: "" } });
    client.notify("textDocument/didSave", { textDocument: { uri: "untitled:x" } });
    expect(client.sent).toHaveLength(before);
  });

  test("shuts down, then exits 0; exits 1 without a shutdown", () => {
    const root = readOnlyProject();
    const client = startServer({ folders: [root] });
    const file = "chapters/chapter-03.md";
    const text = client.open(root, file);
    client.notify("textDocument/didChange", { textDocument: { uri: uri(root, file), version: 2 }, contentChanges: [{ text: `${text} ` }] });
    expect(client.result("shutdown")).toBeNull();
    expect(client.cancelled).toContain(client.timers.length);
    expect(client.request("textDocument/hover", {}).error).toEqual({ code: ERROR_CODES.invalidRequest, message: "story lsp is shutting down" });
    const before = client.sent.length;
    client.notify("textDocument/didSave", { textDocument: { uri: uri(root, file) } });
    expect(client.sent).toHaveLength(before);
    client.notify("exit");
    expect(client.exits).toEqual([0]);
    const abrupt = startServer();
    abrupt.notify("exit");
    expect(abrupt.exits).toEqual([1]);
  });
});

describe("story lsp", () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const frames = (output) => {
    const messages = [];
    messageReader((message) => messages.push(message), () => {})(Buffer.from(output, "utf8"));
    return messages;
  };

  test("speaks the protocol on stdin and stdout until exit", async () => {
    const io = memoryIo(makeTempDir());
    const exits = [];
    io.exit = (code) => exits.push(code);
    expect(runCli(["lsp", "--stdio"], io)).toBe(0);
    io.stdin.write(encodeMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } }));
    io.stdin.write("Content-Length: 1\r\n\r\n{");
    io.stdin.write(encodeMessage({ jsonrpc: "2.0", id: 2, method: "shutdown" }));
    io.stdin.write(encodeMessage({ jsonrpc: "2.0", method: "exit" }));
    await settle();
    const messages = frames(io.output());
    expect(messages[0].result.serverInfo.name).toBe("story");
    expect(messages[1].params.message).toStartWith("story lsp: Skipped a message that is not JSON");
    expect(messages[2]).toEqual({ jsonrpc: "2.0", id: 2, result: null });
    expect(exits).toEqual([0]);
    expect(io.error()).toBe("");
  });

  test("exits 1 when the editor closes stdin without a shutdown", async () => {
    const io = memoryIo(makeTempDir());
    const exits = [];
    io.exit = (code) => exits.push(code);
    runCli(["lsp"], io);
    io.stdin.end();
    await settle();
    expect(exits).toEqual([1]);
  });

  test.if(NODE_ON_PATH)("runs under Node from the bundled fallback", () => {
    const input = Buffer.concat([
      encodeMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } }),
      encodeMessage({ jsonrpc: "2.0", id: 2, method: "shutdown" }),
      encodeMessage({ jsonrpc: "2.0", method: "exit" })
    ]);
    const script = path.join(import.meta.dir, "..", "skills", "story-maintenance", "scripts", "story.js");
    const run = spawnSync("node", [script, "lsp", "--stdio"], { input, cwd: makeTempDir(), encoding: "utf8", timeout: 20000 });
    expect(run.status).toBe(0);
    const messages = frames(run.stdout);
    expect(messages[0].result.serverInfo.name).toBe("story");
    expect(messages[1]).toEqual({ jsonrpc: "2.0", id: 2, result: null });
  });

  test("takes no --path", () => {
    const io = memoryIo(makeTempDir());
    expect(runCli(["lsp", "--path", "."], io)).not.toBe(0);
    expect(io.error()).toContain("lsp takes no --path");
  });
});
