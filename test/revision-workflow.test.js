import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { paragraphEdits } from "../src/compare.js";
import { buildBook, createStoryProject, validateProject } from "../src/story.js";
import { makeTempDir, memoryIo, writeMarkdown } from "./helpers.js";

function draft() {
  const { root } = createStoryProject({ cwd: makeTempDir(), title: "The Crossing" });
  const file = "chapters/chapter-01.md";
  const first = path.join(root, file);
  const second = path.join(root, "chapters/chapter-02.md");
  writeMarkdown(first, "title: One\nnumber: 1\nstatus: draft", "## Chapter Text\n\nI ran.\n\nNobody followed me.\n");
  writeMarkdown(second, "title: Two\nnumber: 2\nstatus: draft", "## Chapter Text\n\nSilence fell.\n");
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
  expect(report.data.done).toBe(0);
  expect(report.data.next).toBe("line");
  expect(run(...args).out).toContain("line done");
  expect(run("passes", "--chapter", "1", "--start", "line").out).toContain("line in-progress");
  expect(read(first)).not.toContain("reviewed-hash");
  fs.writeFileSync(first, read(first).replace("status: in-progress", "status: done\n    reviewed-hash: invalid"));
  expect(validateProject(root).errors.some((error) => error.message.includes("reviewed-hash"))).toBe(true);
  expect(run(...args).code).not.toBe(0);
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
  expect(run(...args, "../story.md").code).toBe(2);
  expect(run("snapshot", "other", "--only", file).code).toBe(2);
  expect(run(...args, file, "--dry-run").code).toBe(0);
  expect(read(first)).toContain("Changed.");
  const result = run(...args, file);
  expect(result.out).toContain("before-restore-sent");
  expect(read(first)).toBe(original);
  expect(read(second)).toContain("Keep this.");
  expect(read(path.join(root, "notes.md"))).toBe("New notes.");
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
  expect(JSON.parse(run(...args, "--json").out).data.chapters[1].edits[0].to).toBeNull();
  expect(run(...args, "--anchor", "ch01-p1").code).toBe(2);
  expect(paragraphEdits(["a", "b", "a"], ["a", "a"])).toEqual([{ from: { paragraph: 2, text: "b" }, to: null }]);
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
  expect(buildBook(root, { to: "2" }).warnings.some((warning) => warning.code === "empty-chapter")).toBe(false);
  expect(run("build", "--max-words", "1").code).toBe(2);
  expect(run("build", "--max-words", "0").code).toBe(2);
  expect(run("build", "--format", "post", "--max-words", "10").code).toBe(2);
});
