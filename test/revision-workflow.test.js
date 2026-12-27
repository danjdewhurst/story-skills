import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { xmlText, zipEntries } from "../src/docx.js";
import { writeZip } from "../src/packaging.js";
import { samplePrefix } from "../src/markdown.js";
import { compareChapters, paragraphEdits } from "../src/compare.js";
import { buildBook, createStoryProject, exportManuscript, validateProject } from "../src/story.js";
import { memoryIo, reusableFixture, writeMarkdown } from "./helpers.js";

const schema = JSON.parse(fs.readFileSync(RESULT_SCHEMA_PATH, "utf8"));

const crossing = reusableFixture("story-skills-", (cwd) => {
  const { root } = createStoryProject({ cwd, title: "The Crossing" });
  writeMarkdown(path.join(root, "chapters/chapter-01.md"), "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nI ran.\n\nNobody followed me.\n");
  writeMarkdown(path.join(root, "chapters/chapter-02.md"), "title: Two\nnumber: 2\nstatus: draft", "## Chapter Text\n\nSilence fell.\n");
  return path.basename(root);
});

function draft() {
  const { copy, value } = crossing();
  const root = path.join(copy, value);
  const file = "chapters/chapter-01.md";
  const first = path.join(root, file);
  const second = path.join(root, "chapters/chapter-02.md");
  function run(...args) {
    const io = memoryIo(root);
    const code = runCli(args, io);
    return { code, out: io.output(), err: io.error() };
  }
  return { root, file, first, second, run };
}

const read = (file) => fs.readFileSync(file, "utf8");

test("chapter reviews track prose changes independently of the book and other passes", () => {
  const { root, first, run } = draft();
  const book = path.join(root, "story.md");
  const before = read(book);
  const original = read(first);
  const args = ["passes", "--chapter", "1", "--done", "line"];
  expect(run(...args, "--dry-run").code).toBe(0);
  expect(read(first)).toBe(original);
  expect(run(...args).code).toBe(0);
  expect(run("passes").out).toContain("chapter-01: line done");
  expect(validateProject(root).errors).toEqual([]);
  fs.appendFileSync(first, "\nI waited.\n");
  expect(run("passes").out).toContain("line stale");
  const report = JSON.parse(run("passes", "--chapter", "chapter-01", "--json").out);
  expect(validateAgainstSchema(report, schema)).toEqual([]);
  expect(report.data.done).toBe(0);
  expect(report.data.next).toBe("line");
  const previous = read(first).match(/reviewed-hash: (.*)/)[1];
  expect(run(...args).out).toContain("[x] line");
  expect(run("passes").out).toContain("chapter-01: line done");
  expect(read(first)).not.toContain(previous);
  expect(run("passes", "--chapter", "1", "--start", "line").out).toContain("[~] line");
  expect(read(first)).not.toContain("reviewed-hash");
  fs.writeFileSync(first, read(first).replace("status: in-progress", "status: done\n    reviewed-hash: invalid"));
  expect(validateProject(root).errors.some((error) => error.message.includes("reviewed-hash"))).toBe(true);
  const rejected = run(...args);
  expect(rejected.code).toBe(3);
  expect(rejected.err).toContain("Fix revision-passes in chapters/chapter-01.md");
  expect(read(book)).toBe(before);
  expect(run("passes", "--chapter", "9").code).toBe(2);
});

test("restore previews and recovers just the requested file with no deletions", () => {
  const { root, first, file, second, run } = draft();
  const original = read(first);
  expect(run("snapshot", "sent").code).toBe(0);
  fs.appendFileSync(first, "\nChanged.\n");
  fs.appendFileSync(second, "\nKeep this.\n");
  fs.writeFileSync(path.join(root, "notes.md"), "New notes.");
  const args = ["snapshot", "--restore", "sent", "--only"];
  const bad = run(...args, "../story.md");
  expect(bad.code).toBe(2);
  expect(bad.err).toContain("has no file ../story.md");
  expect(run("snapshot", "other", "--only", file).code).toBe(2);
  const preview = run(...args, file, "--dry-run");
  expect(preview.code).toBe(0);
  expect(preview.out).toContain(`Restoring ${file} from snapshot sent`);
  expect(preview.out).not.toContain("would delete");
  expect(read(first)).toContain("Changed.");
  const result = run(...args, file);
  expect(result.out).toContain(`Undo it: story snapshot --restore before-restore-sent-1 --only ${file}`);
  expect(read(path.join(root, ".snapshots", "before-restore-sent-1", file))).toContain("Changed.");
  expect(run(...args, "./" + file).out).toContain(`${file} already matches snapshot`);
  expect(run(...args, file, "--dry-run").out).toContain(`${file} already matches snapshot`);
  expect(read(first)).toBe(original);
  expect(read(second)).toContain("Keep this.");
  expect(read(path.join(root, "notes.md"))).toBe("New notes.");
});

test("#1187 diff numbers match the review copy across quotes and footnote definitions", () => {
  const { root, first, run } = draft();
  fs.writeFileSync(first, read(first).replace("I ran.", "I ran.\n\n> One.\n>\n> Two.\n\nA bell.[^1]\n\n[^1]: A note.\n    More."));
  expect(run("snapshot", "sent").code).toBe(0);
  fs.writeFileSync(first, read(first).replace("Two.", "Three.").replace("Nobody", "Someone"));
  const html = read(buildBook(root, { format: "html" }).outFile);
  const diff = run("compare", "--snapshot", "sent", "--diff").out;
  for (const [number, text] of [[3, "Three."], [5, "Someone followed me."]]) {
    expect(html).toContain(`>ch01-p${number}</a>${text}</p>`);
    expect(diff).toContain("+ p" + number + ": " + (number === 3 ? "> " : "") + text);
  }
});

test("#1187 footnote-only edits follow prose without taking a review label", () => {
  const { first, run } = draft();
  fs.writeFileSync(first, read(first).replace("I ran.", "I ran.[^a]\n\n[^a]: At dawn."));
  expect(run("snapshot", "sent").code).toBe(0);
  fs.writeFileSync(first, read(first).replace("At dawn.", "At dusk."));
  const args = ["compare", "--snapshot", "sent"];
  expect(run(...args).out).toContain("67% of paragraphs unchanged");
  const diff = run(...args, "--diff").out;
  expect(diff).toContain("- footnote [^a]: At dawn.");
  expect(diff).toContain("+ footnote [^a]: At dusk.");
  expect(diff).not.toContain("p3:");
  const json = JSON.parse(run(...args, "--diff", "--json").out);
  expect(validateAgainstSchema(json, schema)).toEqual([]);
  expect(json.data.chapters[0].edits).toEqual([{
    from: { paragraph: 3, text: "[^a]: At dawn." },
    to: { paragraph: 3, text: "[^a]: At dusk." }
  }]);
  fs.writeFileSync(first, read(first).replace("[^a]: At dusk.", "New prose."));
  expect(JSON.parse(run(...args, "--diff", "--json").out).data.chapters[0].edits).toEqual([
    { from: null, to: { paragraph: 2, text: "New prose." } },
    { from: { paragraph: 3, text: "[^a]: At dawn." }, to: null }
  ]);
});

test("compare numbers footnotes in numeric order and breaks ties by label", () => {
  const { first, run } = draft();
  const original = read(first).replace("I ran.", "I ran.[^10][^2][^02]");
  fs.writeFileSync(first, original + "\n[^10]: Ten.\n[^2]: Two.\n[^02]: Zero two.\n");
  expect(run("snapshot", "sent").code).toBe(0);
  fs.writeFileSync(first, original + "\n[^02]: Zero two.\n[^2]: Two.\n[^10]: Ten.\n");
  const args = ["compare", "--snapshot", "sent", "--diff"];
  expect(JSON.parse(run(...args, "--json").out).data.chapters[0].status).toBe("unchanged");
  fs.writeFileSync(first, read(first).replace("Two.", "Second."));
  expect(JSON.parse(run(...args, "--json").out).data.chapters[0].edits).toEqual([{
    from: { paragraph: 4, text: "[^2]: Two." },
    to: { paragraph: 4, text: "[^2]: Second." }
  }]);
});

test("compare keeps duplicate definitions in source order while builds use only the first", () => {
  const { root, first, run } = draft();
  const original = read(first).replace("I ran.", "I ran.[^2][^10]");
  fs.writeFileSync(first, original + "\n[^2]: Dawn.\n[^10]: Ten.\n[^2]: Noon.\n[^2]: Dusk.\n");
  expect(run("snapshot", "sent").code).toBe(0);
  fs.writeFileSync(first, original + "\n[^10]: Ten.\n[^2]: Dawn.\n[^2]: Noon.\n[^2]: Midnight.\n");
  const html = read(buildBook(root, { format: "html" }).outFile);
  expect(html).toContain("Dawn.");
  expect(html).not.toContain("Midnight.");
  const args = ["compare", "--snapshot", "sent", "--diff", "--json"];
  expect(JSON.parse(run(...args).out).data.chapters[0].edits).toEqual([{
    from: { paragraph: 5, text: "[^2]: Dusk." },
    to: { paragraph: 5, text: "[^2]: Midnight." }
  }]);
});

test("moving footnote definitions leaves their comparison order stable", () => {
  const { first, run } = draft();
  const original = read(first).replace("I ran.", "I ran.[^b][^a]");
  fs.writeFileSync(first, original + "\n[^b]: Second.\n[^a]: First.\n");
  expect(run("snapshot", "sent").code).toBe(0);
  fs.writeFileSync(first, original + "\n[^a]: First.\n[^b]: Second.\n");
  const args = ["compare", "--snapshot", "sent", "--diff", "--json"];
  expect(JSON.parse(run(...args).out).data.chapters[0].status).toBe("unchanged");
  fs.writeFileSync(first, read(first).replace("First.", "Revised."));
  expect(JSON.parse(run(...args).out).data.chapters[0].edits).toEqual([{
    from: { paragraph: 3, text: "[^a]: First." },
    to: { paragraph: 3, text: "[^a]: Revised." }
  }]);
});

test("verse line breaks invalidate a chapter review even when the words stay the same", () => {
  const { first, run } = draft();
  fs.writeFileSync(first, read(first).replace("status: draft", "status: draft\nverse: true"));
  expect(run("passes", "--chapter", "1", "--done", "line").code).toBe(0);
  fs.writeFileSync(first, read(first).replace("I ran.", "I\nran."));
  expect(run("passes").out).toContain("line stale");
});

test("paragraph edits keep repeated lines aligned and show both sides of a replacement", () => {
  const { first, second, run } = draft();
  expect(run("snapshot", "sent").code).toBe(0);
  fs.writeFileSync(first, read(first).replace("I ran.", "I hid.") + "\nI waited.\n");
  fs.unlinkSync(second);
  const args = ["compare", "--snapshot", "sent", "--diff"];
  const report = run(...args);
  expect(report.out).toContain("- p1: I ran.");
  expect(report.out).toContain("+ p1: I hid.");
  expect(report.out).toContain("+ p3: I waited.");
  expect(report.out).toContain("- p1: Silence fell.");
  expect(report.out).not.toContain("Nobody followed me.");
  const json = JSON.parse(run(...args, "--json").out);
  expect(validateAgainstSchema(json, schema)).toEqual([]);
  expect(json.data.chapters[1].edits[0].to).toBeNull();
  expect(run(...args, "--anchor", "ch01-p1").code).toBe(2);
  expect(paragraphEdits(["a", "b", "a"], ["a", "a"])).toEqual([{ from: { paragraph: 2, text: "b" }, to: null }]);
});

test("multiline titles stay on one heading line in exports and manuscript builds", () => {
  const { root, first } = draft();
  const story = path.join(root, "story.md");
  fs.writeFileSync(story, read(story).replace(/^title: .*/m, 'title: "Tide\\nA Novel"'));
  fs.writeFileSync(first, read(first).replace("title: One", "title: |-\n  The Bell\n  or, The Sea"));
  writeMarkdown(path.join(root, "matter", "preface.md"), 'title: "Before\\r\\nDawn"\nplacement: front\nheading: true', "\nA note.\n");
  for (const markdown of [read(exportManuscript(root).outFile), read(buildBook(root).outFile)]) {
    expect(markdown).toStartWith("# Tide A Novel\n");
    expect(markdown).toContain("# Before Dawn\n\nA note.");
    expect(markdown).toContain("# Chapter 1: The Bell or, The Sea\n\nI ran.");
  }
  const shunn = read(buildBook(root, { format: "shunn" }).outFile);
  expect(shunn).toStartWith("Tide A Novel\n");
  expect(shunn).toContain("# Chapter 1: The Bell or, The Sea\n");
  expect(read(buildBook(root, { format: "metadata" }).outFile)).toStartWith("# Tide A Novel: Retailer Metadata\n");
});

test("sample builds preserve chapter numbers and stop at a paragraph within the word limit", () => {
  const { root, run } = draft();
  const full = buildBook(root);
  const sample = buildBook(root, { from: "2" });
  expect(sample.outFile).toContain(".sample.");
  expect(read(sample.outFile)).toContain("Chapter 2");
  expect(read(sample.outFile)).not.toContain("I ran.");
  expect(read(full.outFile)).toContain("I ran.");
  expect(run("build", "--max-words", "4").code).toBe(0);
  expect(read(sample.outFile)).toContain("I ran.");
  expect(read(sample.outFile)).not.toContain("Nobody followed me.");
  for (const format of ["epub", "docx", "print", "shunn"]) {
    expect(buildBook(root, { format, chapter: "chapter-02" }).chapters).toBe(1);
  }
  expect(buildBook(root, { maxWords: "5" }).chapters).toBe(1);
  expect(buildBook(root, { maxWords: "6" }).chapters).toBe(1);
  expect(buildBook(root, { maxWords: "7" }).chapters).toBe(2);
  writeMarkdown(path.join(root, "chapters", "chapter-03.md"), "title: Three\nnumber: 3\nstatus: draft", "## Chapter Text\n");
  expect(buildBook(root).warnings.some((warning) => warning.code === "empty-chapter")).toBe(true);
  expect(buildBook(root, { to: "2" }).warnings.some((warning) => warning.code === "empty-chapter")).toBe(false);
  expect(run("build", "--max-words", "1").code).toBe(2);
  expect(run("build", "--max-words", "0").code).toBe(2);
  expect(run("build", "--format", "post", "--max-words", "10").code).toBe(2);
});

test("reviews ignore bookkeeping, but retitling a chapter invalidates its completed passes", () => {
  const { first, run } = draft();
  const args = ["passes", "--chapter", "1"];
  expect(run(...args, "--init").code).toBe(0);
  for (const pass of ["line", "proof"]) expect(run(...args, "--done", pass).code).toBe(0);
  expect(run("wordcount", "--write").code).toBe(0);
  const saved = read(first).replace("status: draft", "status: final");
  fs.writeFileSync(first, saved);
  expect(run("passes").out).toContain("line done");
  fs.writeFileSync(first, saved.replace("title: One", "title: Arrival"));
  expect(run(...args).out).toContain("[!] line (stale)");
  expect(run("passes").out).toContain("proof stale");
  expect(run(...args, "--done", "line").code).toBe(0);
  expect(run("passes").out).toContain("line done");
  expect(run("passes").out).toContain("proof stale");
  fs.writeFileSync(first, read(first).replace(/    reviewed-hash: .*\n/g, ""));
  expect(run("passes").out).toContain("proof done");
});

test("restore recreates a deleted chapter, but defers reindex if another chapter is broken", () => {
  const { root, file, first, second, run } = draft();
  expect(run("snapshot", "sent").code).toBe(0);
  const args = ["snapshot", "--restore", "sent", "--only", file.replace("/", "\\")];
  fs.unlinkSync(first);
  const result = run(...args);
  expect(result.out).toContain("remove the recovered file");
  expect(read(first)).toContain("I ran.");
  expect(read(path.join(root, "chapters", "_index.md"))).toContain("chapter-01");
  fs.appendFileSync(first, "New.\n");
  fs.writeFileSync(second, "---\ntitle: [broken\n---\n");
  const partial = run(...args);
  expect(partial.out).toContain("Registries not rebuilt");
  expect(partial.out).toContain("chapter-02.md");
  expect(read(first)).not.toContain("New.");
});

test("repeated dialogue aligns around deletions, insertions and moved chapters", () => {
  expect(paragraphEdits(["start", "one", "two", "three", "end"], ["start", "three", "one", "two", "end"])).toEqual([
    { from: null, to: { paragraph: 2, text: "three" } },
    { from: { paragraph: 4, text: "three" }, to: null }
  ]);
  const old = ["No.", "She left.", "No.", "He stayed."];
  const current = old.slice(1);
  expect(paragraphEdits(old, current)).toEqual([{ from: { paragraph: 1, text: "No." }, to: null }]);
  expect(paragraphEdits(current, old)).toEqual([{ from: null, to: { paragraph: 1, text: "No." } }]);
  const moved = compareChapters([{ id: "chapter-01", paragraphs: old, words: 6 }],
    [{ id: "chapter-02", paragraphs: current, words: 5 }], true);
  expect(moved.chapters[0].movedFrom).toBe("chapter-01");
  expect(moved.chapters[0].edits).toHaveLength(1);
});

test("word limits preserve used notes and complete blocks without dangling scene breaks", () => {
  expect(samplePrefix("# Part One[^p]\n\nThe bell rang.\n\nNobody came.\n\n[^p]: Part note.", 5))
    .toBe("# Part One[^p]\n\nThe bell rang.\n\n[^p]: Part note.");
  expect(samplePrefix("He left.[^1]\n\n* * *\n\nShe stayed.[^2]\n\n[^1]: A note.\n[^2]: Omit.", 2))
    .toBe("He left.[^1]\n\n[^1]: A note.");
  expect(samplePrefix("Start.\n\n```\none\n\ntwo three\n```\n\nEnd.", 2)).toBe("Start.");
  expect(samplePrefix("Start.\n\n<pre>\none\n\ntwo three\n</pre>\n\nEnd.", 2)).toBe("Start.");
  const { root, second } = draft();
  fs.writeFileSync(second, read(second).replace("Silence fell.", ""));
  expect(buildBook(root, { maxWords: "20" }).chapters).toBe(1);
});

test("apply refuses sample DOCX files even after a rename, with or without a base", () => {
  const { root, first, run } = draft();
  const original = read(first);
  expect(run("snapshot", "sent").code).toBe(0);
  for (const shunn of [true, false]) {
    const doc = buildBook(root, { format: "docx", shunn, from: "1", maxWords: "2" });
    const returned = path.join(root, "returned.docx");
    fs.copyFileSync(doc.outFile, returned);
    const bytes = fs.readFileSync(returned);
    const entries = zipEntries(bytes);
    const xml = xmlText(bytes, entries.get("word/document.xml"));
    expect(xml).toContain("I ran.");
    expect(xml).toContain("[End of manuscript sample]");
    expect(xml).not.toContain("Nobody followed me.");
    expect(xml).not.toContain("Silence fell.");
    expect(xmlText(bytes, entries.get("docProps/custom.xml"))).toContain("StorySkillsSample");
    for (const extra of [[], ["--snapshot", "sent"], ["--snapshot", "sent", "--dry-run"]]) {
      const result = run("apply", returned, ...extra);
      expect(result.code).toBe(2);
      expect(result.err).toContain("manuscript sample");
      expect(read(first)).toBe(original);
    }
    // A converter may preserve only the document text and split a line across runs.
    const converted = path.join(root, "converted.docx");
    writeZip(converted, [{ name: "word/document.xml", content: xml.replace("End of manuscript", "End of </w:t></w:r><w:r><w:t>manuscript") }]);
    const refused = run("apply", converted, "--snapshot", "sent");
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("manuscript sample");
    expect(read(first)).toBe(original);
  }
});

test("a full document with other custom properties still accepts edits", () => {
  const { root, run } = draft();
  const doc = buildBook(root, { format: "docx" });
  const bytes = fs.readFileSync(doc.outFile);
  const entries = [...zipEntries(bytes).values()].map((entry) => ({ name: entry.name, content: xmlText(bytes, entry) }));
  entries.push({ name: "docProps/custom.xml", content: '<Properties><property name="Title">StorySkillsSample</property></Properties>' });
  const returned = path.join(root, "full.docx");
  writeZip(returned, entries);
  expect(run("apply", returned, "--dry-run").code).toBe(0);
  entries.at(-1).content = "<Properties><property></Properties>";
  const damaged = path.join(root, "damaged.docx");
  writeZip(damaged, entries);
  expect(run("apply", damaged, "--dry-run").err).toContain("cannot check docProps/custom.xml");
});

test("a failed single-file restore offers no undo when it changed nothing", () => {
  const { file, first, run } = draft();
  expect(run("snapshot", "sent").code).toBe(0);
  fs.unlinkSync(first);
  fs.mkdirSync(first);
  const result = run("snapshot", "--restore", "sent", "--only", file);
  expect(result.code).toBe(4);
  expect(result.err).toContain("No file was restored");
  expect(result.err).not.toContain("story snapshot --restore");
});
