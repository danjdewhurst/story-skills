import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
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
  const result = invoke(root, argv);
  expect({ code: result.code, err: result.err }).toEqual({ code: 0, err: result.err });
}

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

  test("a parse error whose line moved is not new, and a second one is", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "characters/nessa-thorn.md", "---\n", "---\nbroken line\n");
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
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toStartWith("Checks passed: 0 errors, 0 warnings");
    // The error is in this book's checks, and only the other book changed.
    const other = path.join(path.dirname(root), "the-fall-of-the-citadel", "story.md");
    fs.writeFileSync(other, fs.readFileSync(other, "utf8").replace(/^precedes:\n(?: +- .*\n)+/m, ""));
    const plain = findings(invoke(root, ["check"]).err);
    expect(plain.length).toBeGreaterThan(0);
    expect(findings(invoke(root, ["check", "--since", "HEAD"]).err)).toEqual(plain);
  });

  test("a linked book outside the repository is read as it is now", () => {
    const parent = makeTempDir();
    for (const name of ["the-last-ember", "the-fall-of-the-citadel"]) {
      fs.cpSync(path.join(examples, name), path.join(parent, name), { recursive: true });
    }
    const root = path.join(parent, "the-last-ember");
    git(root, "init", "-q");
    commit(root);
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toStartWith("Checks passed: 0 errors, 0 warnings");
  });

  test("a linked book that is not in the ref is read as it is now", () => {
    const root = committed("the-last-ember");
    fs.cpSync(path.join(examples, "the-fall-of-the-citadel"), path.join(path.dirname(root), "the-fall-of-the-citadel"), { recursive: true });
    expect(invoke(root, ["check", "--since", "HEAD"]).err).toStartWith("Checks passed: 0 errors, 0 warnings");
  });

  test("a deleted image is new, and one that was always missing is not", () => {
    const root = committed("the-unraveled-thread");
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60)]);
    fs.writeFileSync(path.join(root, "map.png"), png);
    fs.writeFileSync(path.join(root, "notes.txt"), "not read");
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\n![Map](../map.png)\n\n![Lost](../lost.png)\n");
    ok(root, ["wordcount", "--write"]);
    commit(root);
    expect(invoke(root, ["check", "--since", "HEAD"]).code).toBe(0);
    fs.rmSync(path.join(root, "map.png"));
    const { err } = invoke(root, ["check", "--since", "HEAD"]);
    expect(err).toContain("map.png");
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
    expect(invoke(root, ["check", "--since", "nope"])).toMatchObject({ code: 2, err: "Unknown git ref: nope\n" });
    expect(invoke(root, ["check", "--since", " "])).toMatchObject({ code: 2, err: "check --since needs a git branch, tag, or commit\n" });
    expect(invoke(root, ["check", "--since=--output=x"]).code).toBe(2);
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
  });

  test("story.md cli-defaults cannot set it", () => {
    const root = committed("the-unraveled-thread");
    edit(root, "story.md", "---\n", "---\ncli-defaults:\n  - command: check\n    since: HEAD\n");
    const { code, err } = invoke(root, ["check"]);
    expect(code).not.toBe(0);
    expect(err).toContain("since");
    expect(err).not.toContain("earlier findings not shown");
  });
});
