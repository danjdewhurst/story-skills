import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { lookUp, whereAllowed } from "../src/preview.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { git, makeTempDir, memoryIo, treeSnapshot } from "./helpers.js";

const schema = JSON.parse(fs.readFileSync(RESULT_SCHEMA_PATH, "utf8"));
const examples = path.join(import.meta.dir, "..", "examples");

function invoke(root, argv, env) {
  const io = memoryIo(root);
  if (env) {
    io.env = env;
  }
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

function commit(repo) {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "draft");
}

// Example books committed side by side in one repository.
function committed(...names) {
  const repo = makeTempDir();
  git(repo, "init", "-q");
  for (const name of names) {
    fs.cpSync(path.join(examples, name), path.join(repo, name), { recursive: true });
  }
  commit(repo);
  return path.join(repo, names[0]);
}

function edit(root, file, from, to) {
  const target = path.join(root, file);
  const text = fs.readFileSync(target, "utf8");
  expect(text).toContain(from);
  fs.writeFileSync(target, text.replace(from, to), "utf8");
}

function findings(text) {
  return text.split("\n").filter((line) => /^(error|warning|dismissed): /.test(line));
}

function ok(root, argv) {
  const { code, err } = invoke(root, argv);
  expect(code, err).toBe(0);
}

const CLEAN = "Checks passed: 0 errors, 0 warnings, 0 dismissed\nNew since git ref HEAD: 0 earlier findings not shown, 0 cleared\n";

describe("story check --since", () => {
  test("leaves out the findings the ref had, passes, and writes nothing", () => {
    const root = committed("the-unraveled-thread");
    expect(invoke(root, ["check"]).code).toBe(1);
    const before = treeSnapshot(root);
    const { code, out, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(err).toBe("Checks passed: 0 errors, 0 warnings, 0 dismissed\nNew since git ref HEAD: 7 earlier findings not shown, 0 cleared\n");
    expect(out).toBe("");
    expect(code).toBe(0);
    expect(treeSnapshot(root)).toEqual(before);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  test("reports an uncommitted new error, fails, and counts what was cleared", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "chapters/chapter-01.md", "  - edran-vale\n", "  - edran-vael\n");
    edit(root, "continuity/promises/the-broken-compass.md", "payoff: chapter-02", "payoff: chapter-04");
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(1);
    expect(err).toContain("New since git ref HEAD: 6 earlier findings not shown, 1 cleared\n");
    expect(findings(err)[0]).toBe("error: chapters/chapter-01.md references missing character edran-vael; did you mean edran-vale?");
    expect(err).not.toContain("died in chapter-02");
  });

  test("--strict fails on a new warning only", () => {
    const root = committed("the-unraveled-thread");
    expect(invoke(root, ["check", "--strict", "--since", "HEAD"]).code).toBe(0);
    ok(root, ["add", "chapter", "Five"]);
    expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
    const { code, err } = invoke(root, ["check", "--strict", "--since", "HEAD"]);
    expect(code).toBe(1);
    expect(findings(err)).toEqual(["error: chapters/chapter-05.md has no machine-readable scene records [no-scene-records]"]);
  });

  test("--json reports the new diagnostics, the ref, and the counts", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "chapters/chapter-01.md", "  - edran-vale\n", "  - edran-vael\n");
    const { code, out, err } = invoke(root, ["check", "--since", "HEAD", "--json"]);
    expect(err).toBe("");
    expect(code).toBe(1);
    const envelope = JSON.parse(out);
    expect(validateAgainstSchema(envelope, schema)).toEqual([]);
    expect(envelope.data.since).toEqual({ ref: "HEAD", earlier: { errors: 4, warnings: 3 }, cleared: { errors: 0, warnings: 0 } });
    expect(envelope.data.errors).toBe(1);
    expect(envelope.diagnostics).toHaveLength(envelope.data.errors + envelope.data.warnings);
    // The checks still summarize the whole project.
    expect(envelope.data.checks.continuity.errors).toBeGreaterThanOrEqual(4);
    expect(JSON.parse(invoke(root, ["check", "--json"]).out).data).not.toHaveProperty("since");
  });

  test("the GitHub and GitLab reports list only new findings", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "chapters/chapter-01.md", "  - edran-vale\n", "  - edran-vael\n");
    const summary = path.join(makeTempDir(), "summary.md");
    const github = invoke(root, ["check", "--since", "HEAD", "--format", "github"], { GITHUB_STEP_SUMMARY: summary });
    expect(github.out.match(/^::error /gm)).toHaveLength(1);
    expect(fs.readFileSync(summary, "utf8")).toStartWith("## New story findings since ` HEAD `\n");
    const gitlab = JSON.parse(invoke(root, ["check", "--since", "HEAD", "--format", "gitlab"], {}).out);
    expect(gitlab.filter((entry) => entry.severity === "major")).toHaveLength(1);
  });

  test("a renumbered chapter keeps its earlier findings", () => {
    const root = committed("the-unraveled-thread");
    ok(root, ["move", "chapter", "chapter-04", "--number", "5"]);
    ok(root, ["move", "chapter", "chapter-03", "--number", "4"]);
    const renumbered = invoke(root, ["check"]).err;
    expect(renumbered).toContain("chapters/chapter-05.md lists edran-vale, who died in chapter-02");
    // The missing chapter-05 of the state file now exists, so that one cleared.
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(0);
    expect(err).toContain("6 earlier findings not shown, 1 cleared\n");
    expect(findings(err)).toEqual(["warning: Chapter numbering skips from 2 to 4 [chapter-numbering-gap]"]);
  });

  test("an error that moves to another chapter is new", () => {
    const root = committed("the-unraveled-thread");
    fs.copyFileSync(path.join(root, "chapters/chapter-04.md"), path.join(root, "chapters/chapter-06.md"));
    edit(root, "chapters/chapter-06.md", "number: 4", "number: 6");
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(1);
    expect(err).toContain("died in chapter-02");
  });

  test("a count that grows with the book does not make a finding new", () => {
    const root = committed("the-unraveled-thread");
    ok(root, ["add", "chapter", "Five", "--status", "draft"]);
    fs.appendFileSync(path.join(root, "chapters/chapter-05.md"), "\nRain fell on the mill.\n");
    ok(root, ["wordcount", "--write"]);
    expect(invoke(root, ["check"]).err).toContain("the-sealed-letter.md was planted in chapter-01, 4 chapters ago");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).not.toContain("the-sealed-letter");
  });

  test("a finished length that was already outside the form's range is not new", () => {
    const root = committed("the-unraveled-thread");
    const file = path.join(root, "story.md");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8")
      .replace(/^(?:status|form|target-words): .*\n/gm, "")
      .replace("---\n", "---\nstatus: complete\nform: novel\ntarget-words: 50000\n"));
    commit(root);
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\nShe walked on.\n");
    ok(root, ["wordcount", "--write"]);
    expect(invoke(root, ["check"]).err).toMatch(/Manuscript length \d+ is outside the usual novel range/);
    expect(invoke(root, ["check", "--since", "HEAD", "--strict"]).err).toContain("Checks passed: 0 errors, 0 warnings, 0 dismissed\n");
    // The target is the author's own number, so another one is a new finding.
    edit(root, "story.md", "target-words: 50000", "target-words: 900");
    commit(root);
    edit(root, "story.md", "target-words: 900", "target-words: 800");
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual([
      "warning: story.md target-words 800 is outside the usual novel range of 40000-200000 words [form-length-range]"
    ]);
  });

  test("a parse error whose line moved is not new, and a second one is", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "characters/nessa-thorn.md", "---\n", "---\nsessions[0] broken\n");
    commit(root);
    edit(root, "characters/nessa-thorn.md", "---\n", "---\n# a comment\n");
    expect(invoke(root, ["check"]).err).toContain("(line 3)");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toStartWith("Checks passed: 0 errors");
    edit(root, "characters/jonas-reed.md", "---\n", "---\nbroken line\n");
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(1);
    expect(err).toContain("error: characters/jonas-reed.md");
    expect(err).not.toContain("error: characters/nessa-thorn.md");
  });

  test("each version is read with its own exemptions, and a changed level is not new", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: pov-not-in-cast\n    level: off\n");
    commit(root);
    expect(invoke(root, ["check", "--since", "HEAD"]).err).not.toContain("dismissed:");
    edit(root, "story.md", "level: off", "level: error");
    // Dismissed at the ref and reported now, so it is new.
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual([expect.stringContaining("[pov-not-in-cast]")]);
    // Reported at the first commit as a warning, so the new level is not.
    expect(invoke(root, ["check", "--since", "HEAD~1"]).code).toBe(0);
    edit(root, "story.md", "level: error", "level: off");
    expect(findings(invoke(root, ["check", "--since", "HEAD~1"]).err)).toEqual([]);
  });

  test("a wrong story.md setting at the ref does not stop the check", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: no-such-code\n    level: error\n");
    commit(root);
    edit(root, "story.md", "severity:\n  - warning: no-such-code\n    level: error\n", "");
    expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
  });

  test("a linked book in the same repository is read at the ref too", () => {
    const root = committed("the-last-ember", "the-fall-of-the-citadel");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toBe(CLEAN);
    // The error is in this book's checks, and only the other book changed.
    const other = path.join(path.dirname(root), "the-fall-of-the-citadel", "story.md");
    fs.writeFileSync(other, fs.readFileSync(other, "utf8").replace(/^precedes:\n(?: +- .*\n)+/m, ""));
    const plain = findings(invoke(root, ["check"]).err);
    expect(plain.length).toBeGreaterThan(0);
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual(plain);
  });

  test("deleting a linked book is new, and so is a book the change adds", () => {
    const root = committed("the-last-ember", "the-fall-of-the-citadel");
    const other = path.join(path.dirname(root), "the-fall-of-the-citadel");
    fs.rmSync(other, { recursive: true });
    const plain = findings(invoke(root, ["check"]).err);
    expect(plain.length).toBeGreaterThan(0);
    const deleted = invoke(root, ["check", "--since", "HEAD"]);
    expect(findings(deleted.err)).toEqual(plain);
    expect(deleted.code).toBe(1);
    commit(path.dirname(root));
    // The missing book was reported at the ref and is there now.
    fs.cpSync(path.join(examples, "the-fall-of-the-citadel"), other, { recursive: true });
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toContain(`0 earlier findings not shown, ${plain.length} cleared`);
  });

  test("a linked book in another repository is read as it is now", () => {
    const parent = makeTempDir();
    for (const name of ["the-last-ember", "the-fall-of-the-citadel"]) {
      fs.cpSync(path.join(examples, name), path.join(parent, name), { recursive: true });
    }
    const root = path.join(parent, "the-last-ember");
    git(root, "init", "-q");
    commit(root);
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toBe(CLEAN);
    // The folder that holds both may be a repository of its own, and the
    // other book's may be one git cannot open.
    git(parent, "init", "-q");
    git(path.join(parent, "the-fall-of-the-citadel"), "init", "-q");
    commit(path.join(parent, "the-fall-of-the-citadel"));
    fs.rmSync(path.join(root, ".git"), { recursive: true });
    git(parent, "add", "the-last-ember");
    git(parent, "commit", "-q", "-m", "one book");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toBe(CLEAN);
    const nested = path.join(parent, "the-fall-of-the-citadel", ".git");
    fs.rmSync(nested, { recursive: true });
    fs.writeFileSync(nested, "gitdir: nowhere\n");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toBe(CLEAN);
  });

  test("a collection's stories are read at the ref, or as they are now when git does not hold them", () => {
    const repo = makeTempDir();
    const story = (name, extra = "") => {
      fs.mkdirSync(path.join(repo, name));
      fs.writeFileSync(path.join(repo, name, "story.md"), `---\ntitle: ${name}\n${extra}---\n`);
    };
    story("tales", "stories:\n  - ../low-tide\n  - ../high-tide\n  - 7\n");
    story("low-tide");
    story("high-tide");
    git(repo, "init", "-q");
    commit(repo);
    const root = path.join(repo, "tales");
    const at = () => invoke(root, ["check", "--since", "HEAD"]).err;
    const before = at();
    expect(before).toContain("Checks passed: 0 errors");
    expect(before).toContain(", 0 cleared");
    fs.rmSync(path.join(repo, "low-tide"), { recursive: true });
    expect(findings(at())).toEqual([expect.stringContaining("../low-tide is not a story project")]);
    // Each project in its own repository.
    git(root, "init", "-q");
    commit(root);
    expect(at()).toContain("Checks passed: 0 errors");
    expect(at()).toContain(", 0 cleared");
  });

  test("a style sample is looked for in the version at the ref", () => {
    const root = committed("the-unraveled-thread");
    const outside = path.join(makeTempDir(), "outside");
    const sheet = path.join(root, "style-sheet.md");
    const text = fs.existsSync(sheet) ? fs.readFileSync(sheet, "utf8") : "---\n---\n";
    fs.writeFileSync(sheet, text.replace("---\n", `---\nsamples:\n  - ../essay.md\n  - ${path.relative(root, outside).split(path.sep).join("/")}/essay.md\n`));
    fs.writeFileSync(path.join(root, "..", "essay.md"), "An essay.\n");
    commit(path.dirname(root));
    const count = (err) => err.split("\n").filter((line) => line.includes("names no file or folder")).length;
    expect(fs.existsSync(outside)).toBe(false);
    expect(count(invoke(root, ["check"]).err)).toBe(1);
    expect(count(invoke(root, ["check", "--since", "HEAD"]).err)).toBe(0);
    fs.rmSync(path.join(root, "..", "essay.md"));
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual([expect.stringContaining("samples entry ../essay.md names no file")]);
  });

  test("a deleted image is new, and one that was always missing is not", () => {
    const root = committed("the-unraveled-thread");
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60)]);
    fs.writeFileSync(path.join(root, "map.png"), png);
    // No scan reads a hidden folder, but a chapter may name an image there.
    fs.mkdirSync(path.join(root, ".art"));
    fs.writeFileSync(path.join(root, ".art", "seal.png"), png);
    fs.writeFileSync(path.join(root, "notes.txt"), "not read");
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\n![Map](../map.png)\n\n![Lost](../lost.png)\n\n![Seal](../.art/seal.png)\n");
    ok(root, ["wordcount", "--write"]);
    commit(root);
    expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
    fs.rmSync(path.join(root, "map.png"));
    fs.rmSync(path.join(root, ".art", "seal.png"));
    const { err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(err).toContain("map.png");
    expect(err).toContain("seal.png");
    expect(err).not.toContain("lost.png");
  });

  test("reads large files in batches and leaves out the folders a scan skips", () => {
    const root = committed("the-unraveled-thread");
    for (const name of ["a.png", "b.png", "c.png"]) {
      fs.writeFileSync(path.join(root, name), "");
      fs.truncateSync(path.join(root, name), 12 * 1024 * 1024);
    }
    fs.mkdirSync(path.join(root, ".snapshots", "old"), { recursive: true });
    fs.writeFileSync(path.join(root, ".snapshots", "old", "story.md"), "not a story");
    commit(root);
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toStartWith("Checks passed: 0 errors, 0 warnings");
  });

  test("list entries that shift pair one to one, so one more of the same is new", () => {
    const root = committed("the-unraveled-thread");
    const entry = (chapter) => `  - character: jonas-reed\n    knows: The page is gone\n    learned-in: ${chapter}\n`;
    const missing = entry("chapter-05");
    edit(root, "continuity/state.md", "knowledge-state:\n", `knowledge-state:\n${missing}${missing}`);
    commit(root);
    const good = entry("chapter-01") + entry("chapter-02") + entry("chapter-03");
    edit(root, "continuity/state.md", "knowledge-state:\n", `knowledge-state:\n${good}`);
    expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
    edit(root, "continuity/state.md", "knowledge-state:\n", `knowledge-state:\n${missing}`);
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(1);
    expect(findings(err).filter((line) => line.startsWith("error:"))).toHaveLength(1);
  });

  test.skipIf(process.platform === "win32")("a symlinked file at the ref is not new, and nothing is written through it", () => {
    const root = committed("the-unraveled-thread");
    const outside = path.join(makeTempDir(), "outside.md");
    fs.writeFileSync(outside, "untouched");
    fs.symlinkSync(outside, path.join(root, "characters", "linked.md"));
    commit(root);
    expect(invoke(root, ["check"]).err).toContain("characters/linked.md is a symlink");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).not.toContain("linked.md");
    expect(fs.readFileSync(outside, "utf8")).toBe("untouched");
  });

  test("a planned chapter that is renumbered pairs by its title", () => {
    const root = committed("the-unraveled-thread");
    ok(root, ["add", "chapter", "The Reckoning"]);
    commit(root);
    ok(root, ["move", "chapter", "chapter-05", "--number", "6"]);
    expect(invoke(root, ["check"]).err).toContain("chapters/chapter-06.md has no machine-readable scene records");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).not.toContain("no-scene-records");
  });

  test("says why a ref cannot be compared with", () => {
    const root = committed("the-unraveled-thread");
    expect(invoke(root, ["check", "--since", "^HEAD"])).toMatchObject({ code: 2, err: "Unknown git ref: ^HEAD\n" });
    expect(invoke(root, ["check", "--since", "nope"])).toMatchObject({ code: 2, err: "Unknown git ref: nope\n" });
    expect(invoke(root, ["check", "--since", " "])).toMatchObject({ code: 2, err: "check --since needs a git branch, tag, or commit\n" });
    expect(invoke(root, ["check", "--since=--output=x"])).toMatchObject({ code: 2, err: "Unsupported git ref: --output=x\n" });
    git(root, "rm", "-q", "--cached", "story.md");
    git(root, "commit", "-q", "-m", "no story");
    const missing = invoke(root, ["check", "--since", "HEAD"]);
    expect(missing.code).toBe(3);
    expect(missing.err).toContain("No story project (story.md) at git ref HEAD");
    const plain = path.join(makeTempDir(), "book");
    fs.cpSync(path.join(examples, "the-unraveled-thread"), plain, { recursive: true });
    expect(invoke(plain, ["check", "--since", "HEAD"])).toMatchObject({ code: 3, err: "check --since needs the project inside a git repository\n" });
  });

  test("a clone that lacks a file at the ref is refused", () => {
    const root = committed("the-unraveled-thread");
    const hash = git(root, "rev-parse", "HEAD:./chapters/chapter-01.md").trim();
    const objects = path.resolve(root, git(root, "rev-parse", "--git-path", "objects").trim());
    fs.rmSync(path.join(objects, hash.slice(0, 2), hash.slice(2)), { force: true });
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(3);
    expect(err).toContain("this clone does not hold them");
    // A folder's own object.
    const tree = git(root, "rev-parse", "HEAD:./characters").trim();
    fs.rmSync(path.join(objects, tree.slice(0, 2), tree.slice(2)), { force: true });
    expect(invoke(root, ["check", "--since", "HEAD"])).toMatchObject({ code: 3, err: expect.stringContaining("this clone does not hold them") });
  });

  test("story.md cli-defaults cannot set it", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "story.md", "---\n", "---\ncli-defaults:\n  - command: check\n    since: HEAD\n");
    const { code, err } = invoke(root, ["check"]);
    expect(code).not.toBe(0);
    expect(err).toContain("since");
    expect(err).not.toContain("earlier findings not shown");
  });

  test("a number that is part of what a finding names makes it new", () => {
    const root = committed("the-unraveled-thread");
    const chapter = "chapters/chapter-01.md";
    fs.appendFileSync(path.join(root, chapter), "\nA note.[^3] ![Map](../1.png)\n");
    ok(root, ["wordcount", "--write"]);
    commit(root);
    edit(root, chapter, "[^3]", "[^4]");
    edit(root, chapter, "1.png", "2.png");
    const { err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(findings(err)).toEqual([expect.stringContaining("2.png"), expect.stringContaining("[^4]")]);
    expect(err).toContain("2 cleared");
  });

  test("a list entry is known by what it holds", () => {
    const root = committed("the-unraveled-thread");
    const state = "continuity/state.md";
    const entry = (status) => `  - artifact: vales-compass\n    status: ${status}\n`;
    edit(root, state, "object-state:\n", `object-state:\n${entry("bogus")}`);
    commit(root);
    edit(root, state, "object-state:\n", `object-state:\n${entry("destroyed")}`);
    expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
    edit(root, state, entry("destroyed"), entry("wrong"));
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err).filter((line) => line.startsWith("error:"))).toEqual([expect.stringContaining("object-state[0]")]);
  });

  test("one more marker or scene break in a file is new, and one fewer is not", () => {
    const root = committed("the-unraveled-thread");
    const chapter = path.join(root, "chapters/chapter-01.md");
    const sound = fs.readFileSync(chapter, "utf8");
    const write = (count) => {
      fs.writeFileSync(chapter, `${sound}\n${"[TODO: more]\n\nA line\n---\n\n".repeat(count)}`);
      ok(root, ["wordcount", "--write"]);
    };
    write(2);
    commit(root);
    write(1);
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual([]);
    write(3);
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual([expect.stringContaining("3 [TODO markers"), expect.stringContaining("3 --- scene breaks")]);
  });

  test("a word count, state chapter, or numbering gap that was already wrong is not new", () => {
    const root = committed("the-unraveled-thread");
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\nMore.\n");
    ok(root, ["move", "chapter", "chapter-04", "--number", "6"]);
    commit(root);
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\nAnd more.\n");
    ok(root, ["move", "chapter", "chapter-06", "--number", "8"]);
    ok(root, ["move", "chapter", "chapter-03", "--number", "4"]);
    expect(invoke(root, ["check"]).err).toContain("but contains");
    // Chapters 2 and 3 were side by side, so only that gap is new.
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual(["warning: Chapter numbering skips from 2 to 4 [chapter-numbering-gap]"]);
  });

  test("a scene that moves keeps its earlier findings", () => {
    const root = committed("the-unraveled-thread");
    const add = (chapter, title) => ok(root, ["add", "scene", title, "--chapter", chapter]);
    add("chapter-01", "At the Mill");
    add("chapter-02", "At the Ford");
    const scene = fs.readdirSync(path.join(root, "scenes")).find((name) => name.startsWith("chapter") && fs.readFileSync(path.join(root, "scenes", name), "utf8").includes("At the Mill"));
    const file = path.join(root, "scenes", scene);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('location: ""', "location: nonsense"));
    commit(root);
    const plain = findings(invoke(root, ["check"]).err).filter((line) => line.includes(scene));
    expect(plain.join("\n")).toContain("missing location nonsense");
    fs.renameSync(file, path.join(root, "scenes", "chapter-03-scene-07.md"));
    const text = fs.readFileSync(path.join(root, "scenes", "chapter-03-scene-07.md"), "utf8");
    fs.writeFileSync(path.join(root, "scenes", "chapter-03-scene-07.md"), text.replace("chapter: chapter-01", "chapter: chapter-03"));
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err).filter((line) => line.includes("missing location nonsense"))).toEqual([]);
  });

  test("a finding does not pair with one of a deleted chapter", () => {
    const root = committed("the-unraveled-thread");
    // The last chapter lists a dead character; a new one in its place does too.
    fs.writeFileSync(path.join(root, "chapters/chapter-04.md"), fs.readFileSync(path.join(root, "chapters/chapter-04.md"), "utf8").replace("edran-vale", "nobody-here"));
    commit(root);
    fs.copyFileSync(path.join(root, "chapters/chapter-04.md"), path.join(root, "chapters/chapter-05.md"));
    edit(root, "chapters/chapter-05.md", "number: 4", "number: 5");
    fs.writeFileSync(path.join(root, "chapters/chapter-04.md"), "---\ntitle: Another\nnumber: 4\nstatus: draft\ncharacters:\n  - nobody-here\n---\n\n## Chapter Text\n\nOther prose entirely.\n");
    const { err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(err).toContain("chapters/chapter-04.md references missing character nobody-here");
    expect(err).not.toContain("chapters/chapter-05.md references missing character nobody-here");
    fs.rmSync(path.join(root, "chapters/chapter-05.md"));
    fs.rmSync(path.join(root, "chapters/chapter-04.md"));
    expect(invoke(root, ["check", "--since", "HEAD"]).err).not.toContain("nobody-here");
  });

  test("a finding dismissed since the ref is not counted as cleared", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: pov-not-in-cast\n    level: off\n");
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toContain("6 earlier findings not shown, 0 cleared\n");
  });

  test("an image in Git LFS counts as sound at the ref", () => {
    const root = committed("the-unraveled-thread");
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${"0".repeat(64)}\nsize 9\n`;
    fs.writeFileSync(path.join(root, "map.png"), pointer);
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\n![Map](../map.png)\n");
    ok(root, ["wordcount", "--write"]);
    commit(root);
    // Without LFS the working tree holds the pointer too.
    expect(findings(invoke(root, ["check"]).err).join("\n")).toContain("map.png");
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual([]);
    fs.writeFileSync(path.join(root, "map.png"), "not an image");
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual([expect.stringContaining("map.png")]);
  });

  test("a project that could not be scanned at the ref says so", () => {
    const root = committed("the-unraveled-thread");
    const notes = path.join(root, "characters", "notes");
    fs.mkdirSync(notes);
    for (let index = 0; index <= 5000; index += 1) {
      fs.writeFileSync(path.join(notes, `n${index}.md`), "");
    }
    commit(root);
    fs.rmSync(notes, { recursive: true });
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(3);
    expect(err).toStartWith("At git ref HEAD: Too many markdown files");
  });

  test("refuses a repository over the limit, and copes with a file over the read limit", () => {
    const root = committed("the-unraveled-thread");
    const big = path.join(root, "characters", "big.md");
    fs.writeFileSync(big, "x".repeat(6 * 1024 * 1024));
    commit(root);
    fs.appendFileSync(big, "y");
    expect(invoke(root, ["check"]).err).toContain("bytes exceeds the");
    expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
    // One blob under many names is counted once for each.
    fs.writeFileSync(big, "x".repeat(5 * 1024 * 1024));
    const hash = git(root, "hash-object", "-w", big).trim();
    for (let index = 0; index < 60; index += 1) {
      git(root, "update-index", "--add", "--cacheinfo", `100644,${hash},notes/${index}.md`);
    }
    git(root, "commit", "-q", "-m", "notes");
    const { code, err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(code).toBe(3);
    expect(err).toContain("over the limit of 20000 files or 256 MB");
  });

  test("a hook's GIT_DIR does not change which project is read", () => {
    const root = committed("the-unraveled-thread");
    process.env.GIT_DIR = path.join(path.dirname(root), ".git");
    try {
      expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
    } finally {
      delete process.env.GIT_DIR;
    }
  });

  test.skipIf(process.platform === "win32")("a symlink at the ref cannot lead a copy out of the scratch folder", () => {
    const root = committed("the-unraveled-thread");
    const outside = makeTempDir();
    // At the ref the linked book's folder is a symlink; now it is a real
    // folder that holds a repository, which is copied as it is.
    fs.symlinkSync(outside, path.join(root, "ext"));
    fs.symlinkSync("../".repeat(30), path.join(root, "up"));
    fs.symlinkSync("x".repeat(1000), path.join(root, "dangling"));
    edit(root, "story.md", "---\n", "---\nfollows: ./ext/book\n");
    commit(root);
    fs.rmSync(path.join(root, "ext"));
    const book = path.join(root, "ext", "book");
    fs.cpSync(path.join(examples, "the-last-ember"), book, { recursive: true });
    git(book, "init", "-q");
    commit(book);
    const before = treeSnapshot(outside);
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toContain("New since git ref HEAD:");
    expect(treeSnapshot(outside)).toEqual(before);
  });

  test.skipIf(process.platform === "win32")("a project named through a symlink is compared too", () => {
    const root = committed("the-last-ember", "the-fall-of-the-citadel");
    const links = makeTempDir();
    fs.symlinkSync(path.dirname(root), path.join(links, "repo"));
    expect(invoke(path.join(links, "repo", "the-last-ember"), ["check", "--since", "HEAD"]).err).toBe(CLEAN);
    fs.symlinkSync(root, path.join(links, "book"));
    const { code, err } = invoke(path.join(links, "book"), ["check", "--since", "HEAD"]);
    expect({ code, err }).toMatchObject({ err: expect.stringContaining("New since git ref HEAD:") });
  });

  test("only a file this system cannot hold is left out of the version", () => {
    const failing = (code) => () => {
      throw Object.assign(new Error(code), { code });
    };
    expect(() => whereAllowed(failing("ENAMETOOLONG"))).not.toThrow();
    expect(() => whereAllowed(failing("ENOSPC"))).toThrow("ENOSPC");
  });

  const posix = test.skipIf(process.platform === "win32");
  const since = (root) => invoke(root, ["check", "--since", "HEAD"]);

  posix("a project named through a symlink in its own repository is compared too", () => {
    const root = committed("the-unraveled-thread");
    const alias = path.join(path.dirname(root), "current");
    fs.symlinkSync("the-unraveled-thread", alias);
    commit(path.dirname(root));
    expect(since(alias)).toMatchObject({ code: 0, err: expect.stringContaining("7 earlier findings not shown, 0 cleared") });
  });

  test("a link that leads below a file is an ordinary finding at the ref", () => {
    const root = committed("the-last-ember", "the-fall-of-the-citadel");
    const story = path.join(root, "story.md");
    const sound = fs.readFileSync(story, "utf8");
    fs.writeFileSync(story, sound.replaceAll("../the-fall-of-the-citadel", "../the-fall-of-the-citadel/story.md"));
    expect(fs.readFileSync(story, "utf8")).not.toBe(sound);
    commit(path.dirname(root));
    expect(since(root).err).toContain(", 0 cleared");
    fs.writeFileSync(story, sound);
    expect(since(root).code).toBe(0);
  });

  test("a style sample that is not markdown is found at the ref", () => {
    const root = committed("the-unraveled-thread");
    const repo = path.dirname(root);
    fs.writeFileSync(path.join(root, "style-sheet.md"), "---\ntype: style-sheet\nsamples:\n  - \" ../essay.txt \"\n  - ../essays\n  - ../vendor/book/note.txt\n---\n");
    fs.writeFileSync(path.join(repo, "essay.txt"), "An essay.\n");
    fs.mkdirSync(path.join(repo, "essays"));
    fs.writeFileSync(path.join(repo, "essays", "one.txt"), "One.\n");
    commit(repo);
    // Another repository inside this one is read as it is now.
    const book = path.join(repo, "vendor", "book");
    fs.mkdirSync(book, { recursive: true });
    fs.writeFileSync(path.join(book, "note.txt"), "A note.\n");
    git(book, "init", "-q");
    commit(book);
    expect(since(root).err).toContain("7 earlier findings not shown, 0 cleared");
    fs.rmSync(path.join(repo, "essay.txt"));
    fs.rmSync(path.join(repo, "essays"), { recursive: true });
    expect(findings(since(root).err)).toEqual([expect.stringContaining("../essay.txt names no file"), expect.stringContaining("../essays names no file")]);
  });

  test("a finding that names its chapter by number follows it when it moves", () => {
    const root = committed("the-unraveled-thread");
    const chapter = path.join(root, "chapters/chapter-04.md");
    fs.writeFileSync(chapter, fs.readFileSync(chapter, "utf8").replace(/^(date|time):.*\n/gm, "").replace("---\n", "---\ndate: not a date\ntime: not a time\n"));
    commit(root);
    expect(invoke(root, ["check"]).err).toContain("Chapter 4 has malformed");
    ok(root, ["move", "chapter", "chapter-04", "--number", "5"]);
    expect(invoke(root, ["check"]).err).toContain("Chapter 5 has malformed");
    expect(since(root).err).not.toContain("has malformed");
  });

  test("a chapter that no longer parses keeps the other findings that name it", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "chapters/chapter-04.md", "---\n", "---\nbroken line\n");
    const { err } = since(root);
    expect(err).toContain("error: chapters/chapter-04.md: Unsupported frontmatter line");
    edit(root, "chapters/chapter-04.md", "broken line\n", "");
    edit(root, "chapters/chapter-02.md", "---\n", "---\nbroken line\n");
    const second = findings(since(root).err);
    expect(second.filter((line) => line.includes("who-burned-the-mill.md resolves in"))).toEqual([]);
    expect(second.filter((line) => line.includes("the-broken-compass.md pays off"))).toEqual([]);
  });

  test("a different entry at the same place in a list is new", () => {
    const root = committed("the-unraveled-thread");
    const state = "continuity/state.md";
    const entry = (character) => `  - character: ${character}\n    learned-in: chapter-01\n`;
    edit(root, state, "knowledge-state:\n", `knowledge-state:\n${entry("jonas-reed")}`);
    commit(root);
    const errors = () => findings(since(root).err).filter((line) => line.includes("knowledge-state[0]"));
    expect(invoke(root, ["check"]).err).toContain("knowledge-state[0]");
    edit(root, state, entry("jonas-reed"), `${entry("jonas-reed")}    note: changed\n`);
    expect(errors()).toEqual([]);
    // The order of the keys does not matter, nor one no check knows.
    edit(root, state, `${entry("jonas-reed")}    note: changed\n`, "  - learned-in: chapter-01\n    accent: soft\n    character: jonas-reed\n");
    expect(errors()).toEqual([]);
    edit(root, state, "  - learned-in: chapter-01\n    accent: soft\n    character: jonas-reed\n", entry("nessa-thorn"));
    expect(errors().length).toBeGreaterThan(0);
  });

  test("one more use of a missing footnote is new", () => {
    const root = committed("the-unraveled-thread");
    const chapter = path.join(root, "chapters/chapter-01.md");
    const note = "\nA note.[^3]\n";
    fs.appendFileSync(chapter, note);
    ok(root, ["wordcount", "--write"]);
    commit(root);
    expect(findings(since(root).err)).toEqual([]);
    fs.appendFileSync(chapter, note);
    ok(root, ["wordcount", "--write"]);
    expect(findings(since(root).err)).toEqual([expect.stringContaining("[^3]")]);
  });

  posix("a book reached through a symlink at the ref is read there", () => {
    const outside = makeTempDir();
    fs.cpSync(path.join(examples, "the-fall-of-the-citadel"), path.join(outside, "the-fall-of-the-citadel"), { recursive: true });
    const root = committed("the-last-ember");
    const link = path.join(path.dirname(root), "the-fall-of-the-citadel");
    fs.symlinkSync(path.join(outside, "the-fall-of-the-citadel"), link);
    fs.symlinkSync("loop", path.join(path.dirname(root), "loop"));
    fs.symlinkSync("loop", path.join(path.dirname(root), "to-loop"));
    commit(path.dirname(root));
    const before = findings(invoke(root, ["check"]).err);
    expect(since(root).err).toMatch(new RegExp(`: ${before.length} earlier findings? not shown, 0 cleared`));
    fs.rmSync(link);
    const missing = findings(since(root).err);
    expect(missing.join("\n")).toContain("../the-fall-of-the-citadel is not a story project");
    // A link that loops leads nowhere.
    edit(root, "story.md", "../the-fall-of-the-citadel", "../to-loop");
    commit(path.dirname(root));
    expect(since(root).err).toContain(", 0 cleared");
  });

  test("a linked file in a hidden folder beside the project is looked for at the ref", () => {
    const root = committed("the-unraveled-thread");
    const notes = path.join(path.dirname(root), ".notes");
    fs.mkdirSync(notes);
    fs.writeFileSync(path.join(notes, "facts.md"), "Facts.\n");
    fs.appendFileSync(path.join(root, "plot", "timeline.md"), "\n[Facts](../../.notes/facts.md)\n");
    commit(path.dirname(root));
    expect(findings(since(root).err)).toEqual([]);
    fs.rmSync(notes, { recursive: true });
    expect(findings(since(root).err)).toEqual([expect.stringContaining("facts.md")]);
  });

  test.skipIf(process.platform === "win32" || process.getuid() === 0)("an image that cannot be read now is reported", () => {
    const root = committed("the-unraveled-thread");
    const image = path.join(root, "map.png");
    fs.writeFileSync(image, "version https://git-lfs.github.com/spec/v1\n");
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\n![Map](../map.png)\n");
    ok(root, ["wordcount", "--write"]);
    commit(root);
    fs.chmodSync(image, 0);
    expect(findings(since(root).err)).toEqual([expect.stringContaining("map.png")]);
  });

  posix("no folder is made through a symlink of a linked book", () => {
    const root = committed("the-unraveled-thread");
    const outside = makeTempDir();
    const book = path.join(root, "ext", "book");
    fs.mkdirSync(path.join(book, "ext", "new"), { recursive: true });
    fs.symlinkSync("nowhere", path.join(book, "ext", "new", "link"));
    edit(root, "story.md", "---\n", "---\nfollows: ./ext/book\n");
    commit(root);
    fs.rmSync(book, { recursive: true });
    fs.cpSync(path.join(examples, "the-last-ember"), book, { recursive: true });
    fs.symlinkSync(outside, path.join(book, "ext"));
    git(book, "init", "-q");
    commit(book);
    expect(since(root).err).toContain("New since git ref HEAD:");
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  posix("a linked book is reached through the symlinks the ref had, in their order", () => {
    const root = committed("the-last-ember", "the-fall-of-the-citadel");
    const repo = path.dirname(root);
    // .links/deep leads to ../far/away, so deep/../../back is repo/back.
    fs.mkdirSync(path.join(root, ".links"));
    fs.mkdirSync(path.join(repo, "far", "away"), { recursive: true });
    fs.writeFileSync(path.join(repo, "far", "away", "note.md"), "A note.\n");
    fs.symlinkSync("the-fall-of-the-citadel", path.join(repo, "back"));
    fs.symlinkSync("../../far/away", path.join(root, ".links", "deep"));
    fs.symlinkSync("deep/../../back", path.join(root, ".links", "citadel"));
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replaceAll("../the-fall-of-the-citadel", "./.links/citadel"));
    commit(repo);
    expect(invoke(root, ["check"]).err).not.toContain("is not a story project");
    expect(since(root).err).toContain(", 0 cleared");
    fs.rmSync(path.join(repo, "the-fall-of-the-citadel"), { recursive: true });
    expect(findings(since(root).err).join("\n")).toContain(".links/citadel is not a story project");
  });

  posix("a chain of symlinks too long to follow is broken at the ref too", () => {
    const root = committed("the-last-ember", "the-fall-of-the-citadel");
    const repo = path.dirname(root);
    for (let index = 0; index < 60; index += 1) {
      fs.symlinkSync(index === 59 ? "the-fall-of-the-citadel" : `a${index + 1}`, path.join(repo, `a${index}`));
    }
    const story = path.join(root, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replaceAll("../the-fall-of-the-citadel", "../a0"));
    commit(repo);
    expect(invoke(root, ["check"]).err).toContain("../a0 is not a story project");
    expect(since(root)).toMatchObject({ code: 0, err: expect.stringContaining(", 0 cleared") });
  });

  test("a relative GIT_DIR and GIT_WORK_TREE are read from the folder the command runs in", () => {
    const root = committed("the-unraveled-thread");
    const repo = path.dirname(root);
    process.env.GIT_DIR = path.relative(process.cwd(), path.join(repo, ".git"));
    process.env.GIT_WORK_TREE = path.relative(process.cwd(), repo);
    try {
      expect(since(root).code).toBe(0);
    } finally {
      delete process.env.GIT_DIR;
      delete process.env.GIT_WORK_TREE;
    }
  });

  test("a repository that GIT_DIR names on purpose is used", () => {
    const root = committed("the-unraveled-thread");
    const other = committed("the-unraveled-thread");
    git(path.dirname(other), "branch", "elsewhere");
    process.env.GIT_DIR = path.join(path.dirname(other), ".git");
    process.env.GIT_WORK_TREE = path.dirname(root);
    try {
      expect(invoke(root, ["check", "--since", "elsewhere"]).code).toBe(0);
      expect(invoke(root, ["compare", "--ref", "elsewhere"]).code).toBe(0);
    } finally {
      delete process.env.GIT_DIR;
      delete process.env.GIT_WORK_TREE;
    }
    expect(invoke(root, ["check", "--since", "elsewhere"]).code).toBe(2);
    // GIT_DIR alone takes the project folder for the top of the tree.
    git(other, "init", "-q");
    commit(other);
    git(other, "branch", "alone");
    process.env.GIT_DIR = path.join(other, ".git");
    try {
      expect(invoke(root, ["check", "--since", "alone"]).code).toBe(0);
      process.env.GIT_DIR = path.join(other, "missing");
      expect(invoke(root, ["check", "--since", "alone"]).code).toBe(3);
    } finally {
      delete process.env.GIT_DIR;
    }
  });

  test("a repository that only GIT_DIR names is used", () => {
    const root = committed("the-unraveled-thread");
    const repo = path.dirname(root);
    const separate = path.join(makeTempDir(), "separate.git");
    fs.renameSync(path.join(repo, ".git"), separate);
    Object.assign(process.env, { GIT_DIR: separate, GIT_WORK_TREE: repo });
    try {
      expect(since(root).code).toBe(0);
    } finally {
      delete process.env.GIT_DIR;
      delete process.env.GIT_WORK_TREE;
    }
  });

  test("nothing is at a path that cannot be looked up", () => {
    expect(lookUp(path.join(examples, "x".repeat(5000)))).toBeNull();
  });
});
