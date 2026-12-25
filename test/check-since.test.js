import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { lookUp, whereAllowed } from "../src/preview.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { CHMOD_IGNORED, REPEATS_LINUX_CI, git, gitEnv, makeTempDir, memoryIo, reusableFixture, treeSnapshot } from "./helpers.js";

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

// Example books committed side by side in one repository. The template holds
// one pack and no hooks, so a copy is few files.
function repository(...names) {
  const fixture = reusableFixture("story-since-", (repo) => {
    git(repo, "init", "-q", "--template=");
    for (const name of names) {
      fs.cpSync(path.join(examples, name), path.join(repo, name), { recursive: true });
    }
    commit(repo);
    git(repo, "repack", "-adq");
  });
  return () => path.join(fixture().copy, names[0]);
}

const thread = repository("the-unraveled-thread");
const series = repository("the-last-ember", "the-fall-of-the-citadel");

// Records files in the index that the working tree does not hold.
function stage(repo, hash, names) {
  execFileSync("git", ["update-index", "--index-info"], { cwd: repo, env: gitEnv(), input: names.map((name) => `100644 ${hash}\t${name}\n`).join("") });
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

const since = (root, ...options) => invoke(root, ["check", "--since", "HEAD", ...options]);

const CLEAN = "Checks passed: 0 errors, 0 warnings, 0 dismissed\nNew since git ref HEAD: 0 earlier findings not shown, 0 cleared\n";

describe("story check --since", () => {
  const posix = test.skipIf(process.platform === "win32");

  test("leaves out the findings the ref had, passes, and writes nothing, even in a hook that sets GIT_DIR", () => {
    const root = thread();
    expect(invoke(root, ["check"]).code).toBe(1);
    const before = treeSnapshot(root);
    process.env.GIT_DIR = path.join(path.dirname(root), ".git");
    let result;
    try {
      result = since(root);
    } finally {
      delete process.env.GIT_DIR;
    }
    const { code, out, err } = result;
    expect(err).toBe("Checks passed: 0 errors, 0 warnings, 0 dismissed\nNew since git ref HEAD: 7 earlier findings not shown, 0 cleared\n");
    expect(out).toBe("");
    expect(code).toBe(0);
    expect(treeSnapshot(root)).toEqual(before);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  test("--strict fails on a new warning only", () => {
    const root = thread();
    ok(root, ["add", "chapter", "Five"]);
    const { code, err } = since(root, "--strict");
    expect(code).toBe(1);
    expect(findings(err)).toEqual(["error: chapters/chapter-05.md has no machine-readable scene records [no-scene-records]"]);
  });

  test("each format reports a new uncommitted error alone, fails, and counts what was cleared", () => {
    const root = thread();
    edit(root, "chapters/chapter-01.md", "  - edran-vale\n", "  - edran-vael\n");
    edit(root, "continuity/promises/the-broken-compass.md", "payoff: chapter-02", "payoff: chapter-04");
    const { code, out, err } = since(root, "--json");
    expect(err).toBe("");
    expect(code).toBe(1);
    const envelope = JSON.parse(out);
    expect(validateAgainstSchema(envelope, schema)).toEqual([]);
    expect(envelope.data.since).toEqual({ ref: "HEAD", earlier: { errors: 3, warnings: 3 }, cleared: { errors: 1, warnings: 0 } });
    expect(envelope.data.errors).toBe(1);
    expect(envelope.diagnostics).toHaveLength(envelope.data.errors + envelope.data.warnings);
    expect(envelope.diagnostics[0]).toMatchObject({ severity: "error", message: "chapters/chapter-01.md references missing character edran-vael; did you mean edran-vale?" });
    // The checks still summarize the whole project.
    expect(envelope.data.checks.continuity.errors).toBeGreaterThanOrEqual(3);
    expect(JSON.parse(invoke(root, ["check", "--json"]).out).data).not.toHaveProperty("since");

    const summary = path.join(makeTempDir(), "summary.md");
    const github = invoke(root, ["check", "--since", "HEAD", "--format", "github"], { GITHUB_STEP_SUMMARY: summary });
    expect(github.code).toBe(1);
    expect(github.err).toContain("New since git ref HEAD: 6 earlier findings not shown, 1 cleared\n");
    expect(github.out.match(/^::error /gm)).toHaveLength(1);
    expect(fs.readFileSync(summary, "utf8")).toStartWith("## New story findings since ` HEAD `\n");
    const gitlab = JSON.parse(invoke(root, ["check", "--since", "HEAD", "--format", "gitlab"], {}).out);
    expect(gitlab.filter((entry) => entry.severity === "major")).toHaveLength(1);
  });

  // Each part of the project holds an earlier finding that must stay hidden,
  // one that must show, or both, so the list of new findings names what broke.
  test("shows only what is new in files that already had findings", () => {
    const root = thread();
    const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
    const write = (file, text) => fs.writeFileSync(path.join(root, file), text);
    const story = "story.md";
    const state = "continuity/state.md";
    const chapter = (number) => `chapters/chapter-0${number}.md`;
    const sound = [1, 2, 3, 4].map((number) => read(chapter(number)));
    const append = (number, text) => write(chapter(number), `${sound[number - 1]}\n${text}`);
    const unfinished = (count) => "[TODO: more]\n\nA line\n---\n\n".repeat(count);
    const note = "\nA note.[^5]\n";
    const thing = (status) => `  - artifact: vales-compass\n    status: ${status}\n`;
    const known = (chapter) => `  - character: jonas-reed\n    knows: The page is gone\n    learned-in: ${chapter}\n`;
    const unknown = (character) => `  - character: ${character}\n    learned-in: chapter-01\n`;
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${"0".repeat(64)}\nsize 9\n`;
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60)]);
    const stateText = read(state);
    const writeState = (things, knowledge) => write(state, stateText
      .replace("object-state:\n", `object-state:\n${things.join("")}`)
      .replace("knowledge-state:\n", `knowledge-state:\n${knowledge.join("")}`));

    // At the ref. No word count is updated, so each changed one is stale.
    edit(root, story, "status: drafting\n", "status: complete\ntarget-words: 900\n");
    edit(root, story, "---\n", "---\nseverity:\n  - warning: pov-not-in-cast\n    level: off\n");
    append(1, "A note.[^3] ![Map](../1.png)\n");
    append(2, unfinished(2));
    append(3, unfinished(2) + note);
    append(4, "![Map](../map.png)\n\n![Lost](../lost.png)\n\n![Seal](../.art/seal.png)\n\n![Pointer](../pointer.png)\n\n![Changed](../changed.png)\n");
    write("map.png", png);
    // No scan reads a hidden folder, but a chapter may name an image there.
    fs.mkdirSync(path.join(root, ".art"));
    write(".art/seal.png", png);
    write("pointer.png", pointer);
    write("changed.png", pointer);
    writeState([thing("bogus"), thing("bogus")], [unknown("jonas-reed"), unknown("jonas-reed"), known("chapter-05"), known("chapter-05")]);
    commit(root);

    // Now.
    edit(root, story, "target-words: 900", "target-words: 800");
    append(1, "A note.[^4] ![Map](../2.png)\n\nAnd more.\n");
    append(2, unfinished(1));
    append(3, unfinished(3) + note + note);
    write(chapter(6), sound[3].replace("number: 4", "number: 6"));
    fs.rmSync(path.join(root, "map.png"));
    fs.rmSync(path.join(root, ".art", "seal.png"));
    // Without LFS the working tree holds the pointer too.
    write("changed.png", "not an image");
    writeState([thing("destroyed"), thing("wrong")], [
      // The order of the keys does not matter, nor one no check knows.
      "  - learned-in: chapter-01\n    note: changed\n    accent: soft\n    character: jonas-reed\n",
      unknown("nessa-thorn"),
      ...["chapter-01", "chapter-02", "chapter-03", "chapter-05", "chapter-05", "chapter-05"].map(known)
    ]);

    const all = findings(invoke(root, ["check"]).err).join("\n");
    for (const earlier of [
      "Manuscript length 157 is outside the usual novel range",
      "chapters/chapter-01.md declares 34 words but contains",
      "chapters/chapter-02.md has 1 [TODO marker",
      "chapters/chapter-02.md has a --- scene break",
      "image ../lost.png does not exist",
      "image ../pointer.png does not hold a PNG image",
      "the-sealed-letter.md was planted in chapter-01, 4 chapters ago",
      "knowledge-state[0] is missing knows",
      "knowledge-state[6] references missing chapter chapter-05",
      "dismissed: chapters/chapter-03.md POV character nessa-thorn"
    ]) {
      expect(all).toContain(earlier);
    }
    const { code, err } = since(root);
    expect(code).toBe(1);
    expect(findings(err)).toEqual([
      "object-state[1] status must be one of",
      // The same finding, about another chapter.
      "chapters/chapter-06.md lists edran-vale, who died in chapter-02",
      "knowledge-state[1] is missing knows",
      "knowledge-state[7] references missing chapter chapter-05",
      // The target is the author's own number, unlike the length.
      "story.md target-words 800 is outside the usual novel range",
      "chapters/_index.md does not list chapters/chapter-06.md",
      "chapters/chapter-01.md image ../2.png",
      "chapters/chapter-01.md has footnote marker [^4]",
      "chapters/chapter-03.md has 3 [TODO markers",
      "chapters/chapter-03.md has 3 --- scene breaks",
      "chapters/chapter-03.md has footnote marker [^5]",
      "image ../map.png does not exist",
      "image ../.art/seal.png does not exist",
      "image ../changed.png does not hold a PNG image",
      "chapters/chapter-06.md has no machine-readable scene records",
      "Chapter numbering skips from 4 to 6",
      "the-constables-silence.md was planted in chapter-02, 3 chapters ago",
      "current-chapter 4 is behind the latest chapter 6",
      "knowledge-state[1] has nessa-thorn learn something in chapter-01"
    ].map((text) => expect.stringContaining(text)));
  });

  test("a file that no longer parses hides neither its new error nor earlier findings", () => {
    const root = thread();
    edit(root, "characters/nessa-thorn.md", "---\n", "---\nsessions[0] broken\n");
    // A wrong setting at the ref does not stop the check.
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: no-such-code\n    level: error\n");
    commit(root);
    edit(root, "story.md", "severity:\n  - warning: no-such-code\n    level: error\n", "");
    edit(root, "characters/nessa-thorn.md", "---\n", "---\n# a comment\n");
    expect(invoke(root, ["check"]).err).toContain("(line 3)");
    edit(root, "characters/jonas-reed.md", "---\n", "---\nbroken line\n");
    // Earlier findings of other files name these chapters.
    edit(root, "chapters/chapter-02.md", "---\n", "---\nbroken line\n");
    edit(root, "chapters/chapter-04.md", "---\n", "---\nbroken line\n");
    const { code, err } = since(root);
    expect(code).toBe(1);
    const listed = findings(err);
    for (const file of ["characters/jonas-reed.md", "chapters/chapter-02.md", "chapters/chapter-04.md"]) {
      expect(listed).toContainEqual(expect.stringContaining(`error: ${file}: Unsupported frontmatter line`));
    }
    expect(err).not.toContain("error: characters/nessa-thorn.md");
    expect(listed.filter((line) => /who-burned-the-mill\.md resolves in|the-broken-compass\.md pays off/.test(line))).toEqual([]);
  });

  test("each version is read with its own exemptions, and a changed level is not new", () => {
    const root = thread();
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: pov-not-in-cast\n    level: off\n");
    commit(root);
    edit(root, "story.md", "level: off", "level: error");
    // Dismissed at the ref and reported now, so it is new.
    expect(findings(since(root).err)).toEqual([expect.stringContaining("[pov-not-in-cast]")]);
    // Reported at the first commit as a warning, so the new level is not.
    expect(invoke(root, ["check", "--since", "HEAD~1"]).code).toBe(0);
    edit(root, "story.md", "level: error", "level: off");
    // --strict has nothing new to fail on.
    const dismissed = invoke(root, ["check", "--since", "HEAD~1", "--strict"]);
    expect(findings(dismissed.err)).toEqual([]);
    expect(dismissed.err).toContain("6 earlier findings not shown, 0 cleared\n");
    expect(dismissed.code).toBe(0);
  });

  test("a linked book in the same repository is read at the ref too", () => {
    const root = series();
    // The error is in this book's checks, and only the other book changed.
    const other = path.join(path.dirname(root), "the-fall-of-the-citadel");
    edit(other, "story.md", "precedes:\n  - ../the-last-ember\n", "");
    const plain = findings(invoke(root, ["check"]).err);
    expect(plain.length).toBeGreaterThan(0);
    const changed = since(root).err;
    expect(findings(changed)).toEqual(plain);
    expect(changed).toContain("New since git ref HEAD: 0 earlier findings not shown, 0 cleared\n");
  });

  test("deleting a linked book is new, and so is a book the change adds", () => {
    const root = series();
    const other = path.join(path.dirname(root), "the-fall-of-the-citadel");
    fs.rmSync(other, { recursive: true });
    const plain = findings(invoke(root, ["check"]).err);
    expect(plain.length).toBeGreaterThan(0);
    const deleted = since(root);
    expect(findings(deleted.err)).toEqual(plain);
    expect(deleted.code).toBe(1);
    commit(path.dirname(root));
    // The missing book was reported at the ref and is there now.
    fs.cpSync(path.join(examples, "the-fall-of-the-citadel"), other, { recursive: true });
    expect(since(root).err).toContain(`0 earlier findings not shown, ${plain.length} cleared`);
  });

  test("a linked book in another repository is read as it is now", () => {
    const root = series();
    const parent = path.dirname(root);
    const aside = path.join(makeTempDir(), "parent.git");
    fs.renameSync(path.join(parent, ".git"), aside);
    git(root, "init", "-q", "--template=");
    commit(root);
    expect(since(root).err).toBe(CLEAN);
    // The folder that holds both may be a repository of its own, and the
    // other book's may be one git cannot open.
    fs.rmSync(path.join(root, ".git"), { recursive: true });
    fs.renameSync(aside, path.join(parent, ".git"));
    git(parent, "rm", "-rq", "--cached", "the-fall-of-the-citadel");
    git(parent, "commit", "-q", "-m", "one book");
    const nested = path.join(parent, "the-fall-of-the-citadel", ".git");
    git(path.dirname(nested), "init", "-q", "--template=");
    expect(since(root).err).toBe(CLEAN);
    fs.rmSync(nested, { recursive: true });
    fs.writeFileSync(nested, "gitdir: nowhere\n");
    expect(since(root).err).toBe(CLEAN);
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
    const at = () => since(root).err;
    fs.rmSync(path.join(repo, "low-tide"), { recursive: true });
    const deleted = at();
    expect(findings(deleted)).toEqual([expect.stringContaining("../low-tide is not a story project")]);
    expect(deleted).toContain(", 0 cleared");
    // Each project in its own repository.
    git(root, "init", "-q");
    commit(root);
    expect(at()).toContain("Checks passed: 0 errors");
    expect(at()).toContain(", 0 cleared");
  });

  test("files the project names outside its folder are looked for at the ref", () => {
    const root = thread();
    const repo = path.dirname(root);
    const outside = path.join(makeTempDir(), "outside");
    const away = `${path.relative(root, outside).split(path.sep).join("/")}/essay.md`;
    fs.writeFileSync(path.join(root, "style-sheet.md"), `---\ntype: style-sheet\nsamples:\n  - ../essay.md\n  - " ../essay.txt "\n  - ../essays\n  - ../vendor/book/note.txt\n  - ${away}\n---\n`);
    fs.appendFileSync(path.join(root, "plot", "timeline.md"), "\n[Facts](../../.notes/facts.md)\n");
    fs.writeFileSync(path.join(repo, "essay.md"), "An essay.\n");
    fs.writeFileSync(path.join(repo, "essay.txt"), "An essay.\n");
    for (const file of ["essays/one.txt", ".notes/facts.md"]) {
      fs.mkdirSync(path.dirname(path.join(repo, file)));
      fs.writeFileSync(path.join(repo, file), "One.\n");
    }
    commit(repo);
    // Another repository inside this one is read as it is now.
    const book = path.join(repo, "vendor", "book");
    fs.mkdirSync(book, { recursive: true });
    fs.writeFileSync(path.join(book, "note.txt"), "A note.\n");
    git(book, "init", "-q", "--template=");
    expect(fs.existsSync(outside)).toBe(false);
    expect(findings(invoke(root, ["check"]).err).filter((line) => line.includes("names no file or folder"))).toEqual([expect.stringContaining(away)]);
    for (const name of ["essay.md", "essay.txt", "essays", ".notes"]) {
      fs.rmSync(path.join(repo, name), { recursive: true });
    }
    const { err } = since(root);
    expect(findings(err)).toEqual([
      "plot/timeline.md links to missing file ../../.notes/facts.md",
      "samples entry ../essay.md names no file",
      "samples entry ../essay.txt names no file",
      "samples entry ../essays names no file"
    ].map((text) => expect.stringContaining(text)));
    // The link out of the project was an error of its own.
    expect(err).toContain(", 1 cleared");
  });

  test("reads large files in batches, sizes one over the read limit, and leaves out the folders a scan skips", () => {
    const root = thread();
    for (const name of ["a.png", "b.png"]) {
      fs.writeFileSync(path.join(root, name), "");
      fs.truncateSync(path.join(root, name), 17 * 1024 * 1024);
    }
    fs.mkdirSync(path.join(root, ".snapshots", "old"), { recursive: true });
    fs.writeFileSync(path.join(root, ".snapshots", "old", "story.md"), "not a story");
    const big = path.join(root, "characters", "big.md");
    fs.writeFileSync(big, "x".repeat(6 * 1024 * 1024));
    commit(root);
    fs.appendFileSync(big, "y");
    expect(invoke(root, ["check"]).err).toContain("bytes exceeds the");
    expect(since(root).err).toStartWith("Checks passed: 0 errors, 0 warnings");
  });

  test("says why a ref cannot be compared with", () => {
    const root = thread();
    expect(invoke(root, ["check", "--since", "^HEAD"])).toMatchObject({ code: 2, err: "Unknown git ref: ^HEAD\n" });
    expect(invoke(root, ["check", "--since", "nope"])).toMatchObject({ code: 2, err: "Unknown git ref: nope\n" });
    expect(invoke(root, ["check", "--since", " "])).toMatchObject({ code: 2, err: "check --since needs a git branch, tag, or commit\n" });
    expect(invoke(root, ["check", "--since=--output=x"])).toMatchObject({ code: 2, err: "Unsupported git ref: --output=x\n" });
    git(root, "rm", "-q", "--cached", "story.md");
    git(root, "commit", "-q", "-m", "no story");
    const missing = since(root);
    expect(missing.code).toBe(3);
    expect(missing.err).toContain("No story project (story.md) at git ref HEAD");
    const plain = path.join(makeTempDir(), "book");
    fs.cpSync(root, plain, { recursive: true });
    expect(invoke(plain, ["check", "--since", "HEAD"])).toMatchObject({ code: 3, err: "check --since needs the project inside a git repository\n" });
  });

  test("a clone that lacks a file at the ref is refused", () => {
    const root = thread();
    // What a commit changes is not in the template's pack.
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\nMore.\n");
    fs.appendFileSync(path.join(root, "characters/edran-vale.md"), "\nMore.\n");
    commit(root);
    const objects = path.join(path.dirname(root), ".git", "objects");
    const hash = git(root, "rev-parse", "HEAD:./chapters/chapter-01.md").trim();
    fs.rmSync(path.join(objects, hash.slice(0, 2), hash.slice(2)));
    const { code, err } = since(root);
    expect(code).toBe(3);
    expect(err).toContain("this clone does not hold them");
    // A folder's own object.
    const tree = git(root, "rev-parse", "HEAD:./characters").trim();
    fs.rmSync(path.join(objects, tree.slice(0, 2), tree.slice(2)));
    expect(since(root)).toMatchObject({ code: 3, err: expect.stringContaining("this clone does not hold them") });
  });

  test("story.md cli-defaults cannot set it", () => {
    const root = thread();
    edit(root, "story.md", "---\n", "---\ncli-defaults:\n  - command: check\n    since: HEAD\n");
    const { code, err } = invoke(root, ["check"]);
    expect(code).not.toBe(0);
    expect(err).toContain("since");
    expect(err).not.toContain("earlier findings not shown");
  });

  test("a chapter or scene that moves keeps its earlier findings", () => {
    const root = thread();
    edit(root, "chapters/chapter-04.md", "---\n", "---\ndate: not a date\ntime: not a time\n");
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\nMore.\n");
    ok(root, ["add", "chapter", "The Reckoning"]);
    ok(root, ["add", "scene", "At the Mill", "--chapter", "chapter-01"]);
    ok(root, ["add", "scene", "At the Ford", "--chapter", "chapter-02"]);
    const mill = "scenes/chapter-01-scene-02.md";
    edit(root, mill, 'location: ""', "location: nonsense");
    ok(root, ["move", "chapter", "chapter-05", "--number", "7"]);
    ok(root, ["move", "chapter", "chapter-04", "--number", "6"]);
    commit(root);
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\nAnd more.\n");
    // The planned chapter has no prose, so it pairs by its title.
    ok(root, ["move", "chapter", "chapter-07", "--number", "9"]);
    ok(root, ["move", "chapter", "chapter-06", "--number", "8"]);
    ok(root, ["move", "chapter", "chapter-03", "--number", "4"]);
    edit(root, mill, "chapter: chapter-01", "chapter: chapter-04");
    fs.renameSync(path.join(root, mill), path.join(root, "scenes/chapter-04-scene-02.md"));
    ok(root, ["reindex"]);
    const all = findings(invoke(root, ["check"]).err).join("\n");
    for (const text of ["but contains", "Chapter 8 has malformed", "chapters/chapter-08.md lists edran-vale, who died in chapter-02", "chapters/chapter-09.md has no machine-readable scene records", "chapter-04-scene-02.md references missing location nonsense"]) {
      expect(all).toContain(text);
    }
    const { code, err } = since(root);
    expect(findings(err)).toEqual([
      // This one names the chapter the scene is in, which is another now.
      expect.stringContaining("chapter-04-scene-02.md is set in nonsense but chapters/chapter-04.md does not list that location"),
      // Chapters 2 and 3 were side by side, so only that gap is new.
      "warning: Chapter numbering skips from 2 to 4 [chapter-numbering-gap]"
    ]);
    // Both are warnings.
    expect(code).toBe(0);
  });

  test("a finding does not pair with one of a deleted chapter", () => {
    const root = thread();
    // The last chapter lists a dead character; a new one in its place does too.
    fs.writeFileSync(path.join(root, "chapters/chapter-04.md"), fs.readFileSync(path.join(root, "chapters/chapter-04.md"), "utf8").replace("edran-vale", "nobody-here"));
    commit(root);
    fs.copyFileSync(path.join(root, "chapters/chapter-04.md"), path.join(root, "chapters/chapter-05.md"));
    edit(root, "chapters/chapter-05.md", "number: 4", "number: 5");
    fs.writeFileSync(path.join(root, "chapters/chapter-04.md"), "---\ntitle: Another\nnumber: 4\nstatus: draft\ncharacters:\n  - nobody-here\n---\n\n## Chapter Text\n\nOther prose entirely.\n");
    // A chapter can go with nothing in its place.
    fs.rmSync(path.join(root, "chapters/chapter-03.md"));
    const { err } = since(root);
    expect(err).toContain("chapters/chapter-04.md references missing character nobody-here");
    expect(err).not.toContain("chapters/chapter-05.md references missing character nobody-here");
  });

  test.skipIf(REPEATS_LINUX_CI)("a project that could not be scanned at the ref says so", () => {
    const root = thread();
    const hash = git(root, "hash-object", "-w", "story.md").trim();
    stage(path.dirname(root), hash, Array.from({ length: 5001 }, (_, index) => `the-unraveled-thread/characters/notes/n${index}.md`));
    git(root, "commit", "-q", "-m", "notes");
    const { code, err } = since(root);
    expect(code).toBe(3);
    expect(err).toStartWith("At git ref HEAD: Too many markdown files");
  });

  test.skipIf(REPEATS_LINUX_CI)("refuses a repository over the limit", () => {
    const root = thread();
    const big = path.join(makeTempDir(), "big.md");
    fs.writeFileSync(big, "x".repeat(5 * 1024 * 1024));
    // One blob under many names is counted once for each.
    const hash = git(root, "hash-object", "-w", big).trim();
    stage(path.dirname(root), hash, Array.from({ length: 52 }, (_, index) => `notes/${index}.md`));
    git(root, "commit", "-q", "-m", "notes");
    const { code, err } = since(root);
    expect(code).toBe(3);
    expect(err).toContain("over the limit of 20000 files or 256 MB");
  });

  posix("no symlink at the ref or in a linked book leads a copy out of the scratch folder", () => {
    const root = thread();
    const outside = makeTempDir();
    // At the ref the first linked book's folder is a symlink; now it is a
    // real folder that holds a repository, which is copied as it is.
    fs.symlinkSync(outside, path.join(root, "ext"));
    fs.symlinkSync("../".repeat(30), path.join(root, "up"));
    fs.symlinkSync("x".repeat(1000), path.join(root, "dangling"));
    // The second book has a symlink where a folder was at the ref.
    const second = path.join(root, "more", "book");
    fs.mkdirSync(path.join(second, "ext", "new"), { recursive: true });
    fs.symlinkSync("nowhere", path.join(second, "ext", "new", "link"));
    edit(root, "story.md", "---\n", "---\nfollows:\n  - ./ext/book\n  - ./more/book\n");
    commit(root);
    fs.rmSync(path.join(root, "ext"));
    fs.rmSync(second, { recursive: true });
    for (const book of [path.join(root, "ext", "book"), second]) {
      fs.cpSync(path.join(examples, "the-last-ember"), book, { recursive: true });
      git(book, "init", "-q", "--template=");
    }
    fs.symlinkSync(outside, path.join(second, "ext"));
    expect(since(root).err).toContain("New since git ref HEAD:");
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  posix("a project named through a symlink is compared too", () => {
    const root = series();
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


  posix("a project named through a symlink in its own repository is compared too, and so is a symlinked file", () => {
    const root = thread();
    const alias = path.join(path.dirname(root), "current");
    fs.symlinkSync("the-unraveled-thread", alias);
    // A symlinked file has a finding at the ref, and is not written through.
    const outside = path.join(makeTempDir(), "outside.md");
    fs.writeFileSync(outside, "untouched");
    fs.symlinkSync(outside, path.join(root, "characters", "linked.md"));
    commit(path.dirname(root));
    expect(invoke(root, ["check"]).err).toContain("characters/linked.md is a symlink");
    expect(since(alias)).toEqual({ code: 0, out: "", err: expect.stringContaining("8 earlier findings not shown, 0 cleared") });
    expect(fs.readFileSync(outside, "utf8")).toBe("untouched");
  });

  test("a link that leads below a file is an ordinary finding at the ref", () => {
    const root = series();
    edit(root, "story.md", "../the-fall-of-the-citadel", "../the-fall-of-the-citadel/story.md");
    commit(path.dirname(root));
    expect(findings(invoke(root, ["check"]).err)).not.toEqual([]);
    expect(since(root)).toMatchObject({ code: 0, err: expect.stringContaining(", 0 cleared") });
  });

  posix("a book reached through a symlink at the ref is read there", () => {
    const root = series();
    const link = path.join(path.dirname(root), "the-fall-of-the-citadel");
    const outside = path.join(makeTempDir(), "the-fall-of-the-citadel");
    fs.cpSync(link, outside, { recursive: true });
    fs.rmSync(link, { recursive: true });
    fs.symlinkSync(outside, link);
    commit(path.dirname(root));
    const before = findings(invoke(root, ["check"]).err);
    expect(before.join("\n")).not.toContain("is not a story project");
    fs.rmSync(link);
    const { err } = since(root);
    expect(findings(err).join("\n")).toContain("../the-fall-of-the-citadel is not a story project");
    expect(err).toContain(`New since git ref HEAD: 0 earlier findings not shown, ${before.length} cleared`);
  });

  test.skipIf(CHMOD_IGNORED)("an image that cannot be read now is reported", () => {
    const root = thread();
    const image = path.join(root, "map.png");
    fs.writeFileSync(image, "version https://git-lfs.github.com/spec/v1\n");
    fs.appendFileSync(path.join(root, "chapters/chapter-01.md"), "\n![Map](../map.png)\n");
    ok(root, ["wordcount", "--write"]);
    commit(root);
    fs.chmodSync(image, 0);
    expect(findings(since(root).err)).toEqual([expect.stringContaining("map.png")]);
  });

  posix("a linked book is reached through the symlinks the ref had, in their order", () => {
    const root = series();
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
    const before = findings(invoke(root, ["check"]).err);
    expect(before.join("\n")).not.toContain("is not a story project");
    fs.rmSync(path.join(repo, "the-fall-of-the-citadel"), { recursive: true });
    const { err } = since(root);
    expect(findings(err).join("\n")).toContain(".links/citadel is not a story project");
    expect(err).toContain(`New since git ref HEAD: 0 earlier findings not shown, ${before.length} cleared`);
  });

  posix("a loop or chain of symlinks too long to follow is broken at the ref too", () => {
    const root = series();
    const repo = path.dirname(root);
    for (let index = 0; index < 60; index += 1) {
      fs.symlinkSync(index === 59 ? "the-fall-of-the-citadel" : `a${index + 1}`, path.join(repo, `a${index}`));
    }
    fs.symlinkSync("loop", path.join(repo, "loop"));
    fs.symlinkSync("loop", path.join(repo, "to-loop"));
    edit(root, "story.md", "  - ../the-fall-of-the-citadel\n", "  - ../a0\n  - ../to-loop\n");
    commit(repo);
    const { err } = invoke(root, ["check"]);
    expect(err).toContain("../a0 is not a story project");
    expect(err).toContain("../to-loop is not a story project");
    expect(since(root)).toMatchObject({ code: 0, err: expect.stringContaining(", 0 cleared") });
  });

  test("a repository that GIT_DIR names on purpose is used", () => {
    const root = thread();
    const other = thread();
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
    git(other, "init", "-q", "--template=", "-b", "alone");
    commit(other);
    process.env.GIT_DIR = path.join(other, ".git");
    try {
      expect(invoke(root, ["check", "--since", "alone"]).code).toBe(0);
      process.env.GIT_DIR = path.join(other, "missing");
      expect(invoke(root, ["check", "--since", "alone"]).code).toBe(3);
    } finally {
      delete process.env.GIT_DIR;
    }
  });

  test("a repository that only GIT_DIR names is used, relative to the folder the command runs in", () => {
    const root = thread();
    const repo = path.dirname(root);
    const separate = path.join(makeTempDir(), "separate.git");
    fs.renameSync(path.join(repo, ".git"), separate);
    const cwd = process.cwd();
    process.chdir(path.dirname(separate));
    Object.assign(process.env, { GIT_DIR: "separate.git", GIT_WORK_TREE: path.relative(process.cwd(), fs.realpathSync(repo)) });
    try {
      expect(since(root).code).toBe(0);
    } finally {
      process.chdir(cwd);
      delete process.env.GIT_DIR;
      delete process.env.GIT_WORK_TREE;
    }
  });

  test("nothing is at a path that cannot be looked up", () => {
    expect(lookUp(path.join(examples, "x".repeat(5000)))).toBeNull();
  });
});
