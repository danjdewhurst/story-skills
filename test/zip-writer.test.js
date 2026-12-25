import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deflateRaw } from "../src/deflate.js";
import { buildBook } from "../src/story.js";
import { makeTempDir, NODE_ON_PATH, readArchiveEntries, writeMarkdown } from "./helpers.js";

const repoRoot = path.resolve(import.meta.dir, "..");
const FALLBACK = path.join(repoRoot, "skills", "story-maintenance", "scripts", "story.js");
const source = (name) => JSON.stringify(pathToFileURL(path.join(repoRoot, "src", name)).href);
const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const UTF8_NAME_FLAG = 0x0800;
const STORED = 0;
const DEFLATED = 8;

// A build needs only story.md and a chapter. `cover` is the bytes of a
// cover.png, if the book has one, and `fields` more story.md lines.
function bookProject(cover = null, fields = "") {
  const root = path.join(makeTempDir(), "zip-story");
  writeMarkdown(path.join(root, "story.md"), `title: Zip Story\nschema-version: 2\n${cover ? "cover: cover.png\n" : ""}${fields}`);
  writeMarkdown(
    path.join(root, "chapters", "chapter-01.md"),
    "title: Arrival\nnumber: 1\nstatus: final\nauthor: Ben Other",
    // Repetitive prose so deflate has something to work with.
    `## Chapter Text\n\n${"The lamps came on along the harbor wall. ".repeat(60)}\n`
  );
  if (cover) {
    fs.writeFileSync(path.join(root, "cover.png"), cover);
  }
  return root;
}

// One book in both formats, read by the tests that only look at its entries.
let built;
function builtBook() {
  if (!built) {
    const root = bookProject();
    const epub = buildBook(root, { format: "epub" }).outFile;
    built = {
      epubBytes: fs.readFileSync(epub),
      epub: readArchiveEntries(epub),
      docx: readArchiveEntries(buildBook(root, { format: "docx" }).outFile)
    };
  }
  return built;
}

describe("zip writer", () => {
  test("every entry declares its name as UTF-8", () => {
    for (const entries of [builtBook().epub, builtBook().docx]) {
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) {
        expect(entry.flags & UTF8_NAME_FLAG).toBe(UTF8_NAME_FLAG);
      }
    }
  });

  test("the epub mimetype stays stored and first while the rest deflate", () => {
    const entries = builtBook().epub;

    expect(entries[0].name).toBe("mimetype");
    expect(entries[0].method).toBe(STORED);
    expect(entries[0].compressedSize).toBe(entries[0].size);
    for (const entry of entries.slice(1)) {
      expect(entry.method).toBe(DEFLATED);
      expect(entry.compressedSize).toBeLessThan(entry.size);
    }
  });

  test("the mimetype media type sits at the fixed OCF offset", () => {
    const buffer = builtBook().epubBytes;
    expect(buffer.toString("utf8", 30, 38)).toBe("mimetype");
    expect(buffer.toString("utf8", 38, 58)).toBe("application/epub+zip");
  });

  test("docx entries all deflate", () => {
    for (const entry of builtBook().docx) {
      expect(entry.method).toBe(DEFLATED);
    }
  });

  test("a cover image is stored without trying to deflate it, even when that would shrink it (#589)", () => {
    // Every cover type is compressed already, so a crafted cover cannot make
    // the build spend time deflating it.
    const padded = Buffer.concat([PNG_BYTES, Buffer.alloc(20000)]);
    const entries = readArchiveEntries(buildBook(bookProject(padded), { format: "epub" }).outFile);
    const cover = entries.find((entry) => entry.name === "OEBPS/images/cover.png");

    expect(deflateRaw(padded).length).toBeLessThan(padded.length);
    expect(cover.method).toBe(STORED);
    expect(cover.content.equals(padded)).toBe(true);
  });

  test("repeated builds stay byte-identical", () => {
    const root = bookProject(PNG_BYTES);
    for (const format of ["epub", "docx"]) {
      const first = buildBook(root, { format, out: `dist/first.${format}` });
      const second = buildBook(root, { format, out: `dist/second.${format}` });
      expect(fs.readFileSync(first.outFile).equals(fs.readFileSync(second.outFile))).toBe(true);
    }
  });

  // process.execPath is Bun under `bun test`, so Node is looked up on PATH.
  // One node process makes every build, and deflates the fallback, whose real
  // code fills more blocks and far more than one window. The fallback is a
  // bundle of the same source (check:fallback compares them).
  test.skipIf(!NODE_ON_PATH)("bun and node build the same bytes, title-page credits and a long deflate stream included (#589, #518)", () => {
    const root = bookProject(PNG_BYTES, "language: de\nauthors:\n  - Ada Writer\n  - Bo Two\neditor: Cara Editor");
    // Words that rarely repeat, so a chapter that is quick to build still
    // spans several deflate blocks.
    const words = "lamp harbor wall tide rope keeper gull salt light stair window bell night storm boat".split(" ");
    let seed = 7;
    const sentences = Array.from({ length: 3500 }, () => {
      seed = (seed * 48271) % 2147483647;
      return `${words[seed % words.length]} ${seed.toString(36)}.`;
    });
    writeMarkdown(path.join(root, "chapters", "chapter-02.md"), "title: Night\nnumber: 2\nstatus: final", `## Chapter Text\n\n${sentences.join(" ")}\n`);
    const jobs = [["epub", false], ["docx", false], ["docx", true]].map(([format, shunn]) => ({ format, shunn, name: `${shunn ? "shunn" : "book"}.${format}` }));
    const bun = jobs.map(({ format, shunn, name }) => {
      const bunFile = buildBook(root, { format, shunn, out: `dist/bun-${name}` }).outFile;
      const entries = readArchiveEntries(bunFile);
      const largest = entries.reduce((most, entry) => (entry.size > most.size ? entry : most));
      const stats = {};
      deflateRaw(largest.content, { stats });
      expect(stats.blocks.length).toBeGreaterThan(1);
      if (name === "book.docx") {
        const document = entries.find((entry) => entry.name === "word/document.xml").content.toString("utf8");
        expect(document.match(/w:val="(?:Credit|Byline)"/g)).toHaveLength(3);
        expect(document).toContain("Ada Writer und Bo Two");
      }
      return fs.readFileSync(bunFile);
    });
    const code = fs.readFileSync(FALLBACK).subarray(0, 700000);
    const stats = {};
    const deflated = createHash("sha256").update(deflateRaw(code, { stats })).digest("hex");
    expect(stats.blocks.length).toBeGreaterThan(5);
    // The module that makes the builds, not all of src/story.js, loads faster.
    const node = spawnSync("node", ["--input-type=module", "-e", `import { createHash } from "node:crypto";
import fs from "node:fs";
import { buildBook } from ${source("build.js")};
import { deflateRaw } from ${source("deflate.js")};
process.stdout.write(createHash("sha256").update(deflateRaw(fs.readFileSync(${JSON.stringify(FALLBACK)}).subarray(0, ${code.length}))).digest("hex"));
for (const { format, shunn, name } of ${JSON.stringify(jobs)}) buildBook(${JSON.stringify(root)}, { format, shunn, out: "dist/node-" + name });`], { encoding: "utf8" });
    expect({ status: node.status, stderr: node.stderr, deflated: node.stdout }).toEqual({ status: 0, stderr: "", deflated });
    for (const [index, { name }] of jobs.entries()) {
      expect({ name, same: fs.readFileSync(path.join(root, "dist", `node-${name}`)).equals(bun[index]) }).toEqual({ name, same: true });
    }
  });
});
