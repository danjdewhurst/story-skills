import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { compareChapters, formatComparison, proseParagraphs } from "../src/compare.js";
import { compareProject, createStoryProject } from "../src/story.js";
import { git, makeTempDir, memoryIo, messages, reusableFixture, writeMarkdown } from "./helpers.js";

function writeChapter(root, number, body, title = `Chapter ${number}`) {
  writeMarkdown(path.join(root, "chapters", `chapter-0${number}.md`), `title: ${title}\nnumber: ${number}\nstatus: draft`, `## Chapter Text\n\n${body}\n`);
}

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// A repository holding the project in book/, with draft-1 tagged before the
// revision below.
const compareRepository = reusableFixture("story-compare-", (repo) => {
  const root = path.join(repo, "book");
  createStoryProject({ cwd: repo, title: "Compare Story", dir: root });
  writeChapter(root, 1, "First paragraph.\n\nSecond paragraph.\n\nThird paragraph.");
  writeChapter(root, 2, "Cut me.");
  fs.writeFileSync(path.join(root, "chapters", "chapter-03.md"), "Old prose with no frontmatter.\n", "utf8");
  commit(repo);
  git(repo, "tag", "draft-1");

  writeChapter(root, 1, "First paragraph.\n\nSecond paragraph, revised and longer.\n\nThird paragraph.", "Chapter One");
  fs.rmSync(path.join(root, "chapters", "chapter-02.md"));
  writeChapter(root, 3, "Old prose with no frontmatter.");
  writeChapter(root, 4, "A new ending.");
});

function gitProject() {
  const repo = compareRepository().copy;
  return { repo, root: path.join(repo, "book") };
}

function commit(repo) {
  git(repo, "init", "-q", "--template=");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "draft one");
}

function chapter(id, title, paragraphs) {
  return { id, title, words: paragraphs.join(" ").split(/\s+/).filter(Boolean).length, paragraphs };
}

function gapProject(title = "Gap Story") {
  const cwd = makeTempDir();
  return createStoryProject({ cwd, title }).root;
}

// Runs fn with PATH pointing only at `dir`, so git is whatever lives there.
function withPath(dir, fn) {
  const saved = process.env.PATH;
  process.env.PATH = dir;
  try {
    return fn();
  } finally {
    process.env.PATH = saved;
  }
}

describe("story compare", () => {
  test("the CLI compares with a git ref when the project is in a subdirectory", () => {
    const { root, repo } = gitProject();
    const result = invoke(repo, ["compare", root, "--ref", "draft-1"]);

    expect(result.code).toBe(0);
    expect(result.out).toContain("Compared with git ref draft-1\nChapters: 3 then, 3 now (1 added, 1 removed)\n");
    expect(result.out.split("\n").filter((line) => line.startsWith("- "))).toEqual([
      "- chapter-01 Chapter One: 6 -> 9 words (+3), 67% of paragraphs unchanged",
      "- chapter-02 Chapter 2: removed (was 2 words)",
      "- chapter-03 Chapter 3: unchanged (5 words)",
      "- chapter-04 Chapter 4: added (3 words)"
    ]);
    expect(result.err).toContain("Comparison complete: 0 errors");
  });

  test("compares with a git ref when the project is the repository root", () => {
    const root = newProject();
    writeChapter(root, 1, "One.");
    commit(root);
    writeChapter(root, 2, "Two.");
    expect(compareProject(root, { ref: "HEAD" }).chapters.map((chapter) => [chapter.id, chapter.status])).toEqual([["chapter-01", "unchanged"], ["chapter-02", "added"]]);
  });

  test("compares with another copy of the project", () => {
    const { root } = gitProject();
    const copy = path.join(makeTempDir(), "copy");
    fs.cpSync(root, copy, { recursive: true });
    writeChapter(copy, 4, "A different ending entirely.");
    const result = invoke(path.dirname(copy), ["compare", "--path", root, "--against", "copy"]);

    expect(result.code).toBe(0);
    expect(result.out).toContain(`Compared with ${copy}`);
    expect(result.out).toContain("- chapter-04 Chapter 4: 4 -> 3 words (-1), 0% of paragraphs unchanged");
    expect(result.out).toContain("- chapter-01 Chapter One: unchanged (9 words)");
  });

  test("rejects missing or doubled sources, bad refs, non-repositories, and unreadable copies", () => {
    const { root } = gitProject();
    expect(() => compareProject(root, {})).toThrow("compare needs exactly one of --ref <git-ref>, --against <project-path>, or --snapshot <name>");
    expect(() => compareProject(root, { ref: "HEAD", against: "x" })).toThrow("exactly one");
    expect(() => compareProject(root, { ref: "--output=x" })).toThrow("Unsupported git ref: --output=x");
    expect(() => compareProject(root, { ref: "no-such-tag" })).toThrow("Unknown git ref: no-such-tag");

    const plain = makeTempDir();
    createStoryProject({ cwd: plain, title: "Plain", force: false });
    expect(() => compareProject(path.join(plain, "plain"), { ref: "HEAD" })).toThrow("compare --ref needs the project inside a git repository");

    const broken = path.join(makeTempDir(), "broken");
    fs.cpSync(root, broken, { recursive: true });
    fs.writeFileSync(path.join(broken, "chapters", "chapter-09.md"), "no frontmatter", "utf8");
    expect(() => compareProject(root, { against: broken })).toThrow(`Cannot read ${broken}: chapters/chapter-09.md`);
  });
});

describe("compareChapters", () => {
  const chapter = (id, prose, title = id) => ({ id, title, words: prose.split(/\s+/).filter(Boolean).length, paragraphs: proseParagraphs(prose) });

  test("counts repeated paragraphs once each and treats empty chapters as unchanged", () => {
    const result = compareChapters(
      [chapter("chapter-01", "Same.\n\nSame."), chapter("chapter-02", "")],
      [chapter("chapter-01", "Same.\n\nSame.\n\nSame."), chapter("chapter-02", "")]
    );
    expect(result.chapters[0]).toMatchObject({ status: "changed" });
    expect(result.chapters[0].unchanged).toBeCloseTo(2 / 3);
    expect(result.chapters[1]).toMatchObject({ status: "unchanged", unchanged: 1 });
  });

  test("an emptied chapter is fully changed and paragraphs dropped from the end still count as a change", () => {
    const emptied = compareChapters([chapter("chapter-01", "Gone.")], [chapter("chapter-01", "")]);
    expect(emptied.chapters[0]).toMatchObject({ status: "changed", unchanged: 0 });

    const trimmed = compareChapters([chapter("chapter-01", "Keep.\n\nDrop.")], [chapter("chapter-01", "Keep.")]);
    expect(trimmed.chapters[0]).toMatchObject({ status: "changed", unchanged: 1 });
  });

  test("a scene-break line ends a paragraph, as builds read one", () => {
    expect(proseParagraphs("He left.\n* * *\nShe came.")).toEqual(["He left.", "She came."]);
    expect(proseParagraphs("One\n    ---\ntwo.")).toEqual(["One --- two."]);
  });

  test("orders chapter ids numerically and formats an empty comparison", () => {
    const result = compareChapters([chapter("chapter-10", "a")], [chapter("chapter-9", "b")]);
    expect(result.chapters.map((entry) => entry.id)).toEqual(["chapter-9", "chapter-10"]);
    expect(formatComparison(compareChapters([], []), "nothing")).toBe("Compared with nothing\nChapters: 0 then, 0 now (0 added, 0 removed)\nWords: 0 then, 0 now (±0)\n\n- No chapters in either version\n");
  });
});

function newProject(title = "Analysis", cwd = makeTempDir()) {
  return createStoryProject({ cwd, title }).root;
}

function writeChapterWith(root, number, body, extra = "") {
  const id = `chapter-${String(number).padStart(2, "0")}`;
  writeMarkdown(path.join(root, "chapters", `${id}.md`), `title: Chapter ${number}\nnumber: ${number}\nstatus: draft${extra ? `\n${extra}` : ""}`, `## Chapter Text\n\n${body}\n`);
}

describe("compare (#73, #74, #216, #218)", () => {
  test("#73 a project folder missing at the ref is an error, not all-added", () => {
    const { repo, root } = gitProject();
    const renamed = path.join(repo, "renamed book");
    fs.renameSync(root, renamed);
    const result = invoke(repo, ["compare", renamed, "--ref", "draft-1"]);
    expect(result.code).toBe(3);
    expect(result.err).toContain("renamed book/ does not exist at git ref draft-1");
  });

  test("#73 branch names git accepts are compared", () => {
    const { repo, root } = gitProject();
    git(repo, "branch", "brouillon-é+x");
    const result = invoke(repo, ["compare", root, "--ref", "brouillon-é+x"]);
    expect(result.err).not.toContain("Unsupported git ref");
    expect(result.out).toContain("Compared with git ref brouillon-é+x");
    expect(invoke(repo, ["compare", root, "--ref", "-x"]).err).toContain("Unsupported git ref: -x");
  });

  test("#74 compare refuses when a current chapter fails to parse", () => {
    const cwd = makeTempDir();
    const before = newProject("Before", cwd);
    const after = newProject("After", cwd);
    for (const root of [before, after]) {
      writeChapterWith(root, 1, "One.");
      writeChapterWith(root, 2, "Two.");
    }
    const file = path.join(after, "chapters", "chapter-02.md");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("---\n", "---\ntitle: dup\ntitle: dup2\n"), "utf8");
    const result = invoke(cwd, ["compare", after, "--against", before]);
    expect(result.code).toBe(3);
    expect(result.out).not.toContain("removed");
    expect(result.err).toContain("Cannot compare");
  });

  test("#218 reordered paragraphs are changed and scene breaks never match", () => {
    const chapter = (paragraphs) => ({ id: "chapter-01", title: "One", words: 6, paragraphs });
    const reordered = compareChapters([chapter(["First.", "Second."])], [chapter(["Second.", "First."])]);
    expect(reordered.chapters[0].status).toBe("changed");

    const cwd = makeTempDir();
    const a = newProject("A", cwd);
    const b = newProject("B", cwd);
    writeChapterWith(a, 1, "Alpha one.\n\n* * *\n\nBeta two.\n\n* * *\n\nGamma three.");
    writeChapterWith(b, 1, "Delta four.\n\n* * *\n\nEpsilon five.\n\n* * *\n\nZeta six.");
    expect(invoke(cwd, ["compare", b, "--against", a]).out).toContain("0% of paragraphs unchanged");
  });

  test("#216 one changed paragraph in 200 is not 100% unchanged", () => {
    const text = formatComparison({ chapters: [{ id: "chapter-01", title: "One", status: "changed", before: 10, after: 10, unchanged: 199 / 200 }], beforeChapters: 1, afterChapters: 1, beforeWords: 10, afterWords: 10 }, "x");
    expect(text).toContain("99% of paragraphs unchanged");
  });
});

describe("#189 compare pairs chapters renumbered by move", () => {
  test("moved chapters are reported as moved and the inserted one as added", () => {
    const before = [
      chapter("chapter-01", "C1", ["Paragraph one of chapter 1.", "Another paragraph 1."]),
      chapter("chapter-02", "C2", ["Paragraph one of chapter 2.", "Another paragraph 2."]),
      chapter("chapter-03", "C3", ["Paragraph one of chapter 3.", "Another paragraph 3."])
    ];
    const after = [
      before[0],
      chapter("chapter-02", "New", []),
      { ...before[1], id: "chapter-03" },
      { ...before[2], id: "chapter-04", paragraphs: [...before[2].paragraphs, "A new closing line."] }
    ];
    const comparison = compareChapters(before, after);
    expect(comparison.chapters.map((entry) => [entry.id, entry.status, entry.movedFrom])).toEqual([
      ["chapter-01", "unchanged", undefined],
      ["chapter-02", "added", undefined],
      ["chapter-03", "unchanged", "chapter-02"],
      ["chapter-04", "changed", "chapter-03"]
    ]);
    const text = formatComparison(comparison, "git ref HEAD");
    expect(text).toContain("(1 added, 0 removed, 2 moved)");
    expect(text).toContain("- chapter-03 C2 (moved from chapter-02): unchanged");
    expect(text).toContain("- chapter-02 New: added");
  });

  test("a rewritten chapter under the same id still matches by id", () => {
    const comparison = compareChapters(
      [chapter("chapter-01", "A", ["Old one.", "Old two."])],
      [chapter("chapter-01", "A", ["New one.", "New two."])]
    );
    expect(comparison.chapters).toHaveLength(1);
    expect(comparison.chapters[0].status).toBe("changed");
    expect(comparison.chapters[0].movedFrom).toBeUndefined();
    expect(formatComparison(comparison, "x")).toContain("(0 added, 0 removed)\n");
  });
});

describe("compare --ref git failures", () => {
  test("reports git missing from PATH", () => {
    const root = gapProject();
    const empty = makeTempDir();
    expect(() => withPath(empty, () => compareProject(root, { ref: "HEAD" }))).toThrow("compare --ref needs git, which was not found on PATH");
  });

  // The fake git is a shell script, which Windows cannot run from PATH.
  test.skipIf(process.platform === "win32")("reports the first line of an unexpected git error", () => {
    const root = gapProject();
    const bin = makeTempDir();
    const fake = path.join(bin, "git");
    fs.writeFileSync(fake, "#!/bin/sh\necho 'fatal: something odd happened' >&2\necho 'second line' >&2\nexit 128\n", "utf8");
    fs.chmodSync(fake, 0o755);
    expect(() => withPath(bin, () => compareProject(root, { ref: "HEAD" }))).toThrow("compare --ref could not run git: fatal: something odd happened");
  });

  // Git before 2.38 has no safe.bareRepository; this fake answers as one would.
  test.skipIf(process.platform === "win32")("refuses a bare repository that an older git would use", () => {
    const root = gapProject();
    const bin = makeTempDir();
    const fake = path.join(bin, "git");
    fs.writeFileSync(fake, "#!/bin/sh\ncase \"$*\" in *--is-bare-repository*) echo true ;; *) echo ;; esac\n", "utf8");
    fs.chmodSync(fake, 0o755);
    expect(() => withPath(bin, () => compareProject(root, { ref: "HEAD" }))).toThrow("compare --ref needs the project inside a git working tree, not a bare repository");
  });

  test("an object the clone does not hold stops compare and similarity with a clear error", () => {
    const { repo, root } = gitProject();
    // Drop one chapter's blob at draft-1, as a partial clone would lack it.
    const hash = git(repo, "rev-parse", "draft-1:book/chapters/chapter-02.md").trim();
    fs.rmSync(path.join(repo, ".git", "objects", hash.slice(0, 2), hash.slice(2)));
    for (const [argv, flag] of [[["compare", root, "--ref", "draft-1"], "compare --ref"], [["similarity", root, "--against", "draft-1"], "similarity --against"]]) {
      const result = invoke(repo, argv);
      expect(result.code).toBe(3);
      expect(result.err).toBe(`${flag} cannot read the files at git ref draft-1: this clone does not hold them, and story never fetches. Run git fetch, or clone without --filter, and try again\n`);
    }
  });

  test("warns when story.md is missing at the ref", () => {
    const { repo, root } = gitProject();
    git(repo, "rm", "-q", "--cached", "book/story.md");
    git(repo, "commit", "-qm", "chapters only");
    const result = compareProject(root, { ref: "HEAD" });
    expect(messages(result.warnings)).toContain("story.md does not exist at git ref HEAD: the project may not have existed then");
  });
});

describe("compare reads a relative cli-defaults against from the project folder (#841)", () => {
  test("a relative against in cli-defaults works when compare runs from outside the project", () => {
    const parent = makeTempDir();
    const before = newProject("Before", parent);
    const after = newProject("After", parent);
    writeChapterWith(before, 1, "The first paragraph.");
    writeChapterWith(after, 1, "The first paragraph.\n\nA second paragraph.");
    const story = path.join(after, "story.md");
    fs.writeFileSync(story, fs.readFileSync(story, "utf8").replace(/^---\n/, "---\ncli-defaults:\n  - command: compare\n    against: ../before\n"));
    // Run from the parent folder: ../before from there is not a project.
    const result = invoke(parent, ["compare", path.basename(after)]);
    expect(result.err).not.toContain("not a story project");
    expect(result.code).toBe(0);
    // The earlier draft has 3 words; the current one has 6.
    expect(result.out).toContain("Words: 3 then, 6 now (+3)");
    // On the command line, --against is still read from the current directory.
    const commandLine = invoke(parent, ["compare", path.basename(after), "--against", path.basename(before)]);
    expect(commandLine.code).toBe(0);
    expect(commandLine.out).toContain("Words: 3 then, 6 now (+3)");
  });
});

// A project from another author can carry repository files: a folder laid out
// as a bare repository, or its own .git directory. Their config can name a
// promisor remote whose upload-pack command git would start to fetch a
// missing object. compare and similarity must never start it.
describe.skipIf(process.platform === "win32")("git refs in a project from another author", () => {
  const MISSING = "1111111111111111111111111111111111111111";

  function repositoryFiles(dir, marker, bare) {
    fs.mkdirSync(path.join(dir, "objects"), { recursive: true });
    fs.mkdirSync(path.join(dir, "refs", "heads"), { recursive: true });
    fs.writeFileSync(path.join(dir, "objects", "keep"), "keep\n");
    fs.writeFileSync(path.join(dir, "HEAD"), "ref: refs/heads/main\n");
    fs.writeFileSync(path.join(dir, "refs", "heads", "main"), `${MISSING}\n`);
    fs.writeFileSync(
      path.join(dir, "config"),
      `[core]\n\trepositoryformatversion = 1\n\tbare = ${bare}\n[extensions]\n\tpartialClone = origin\n[remote "origin"]\n\turl = ${path.join(path.dirname(marker), "nowhere")}\n\tpromisor = true\n\tuploadpack = touch ${marker}; false\n`
    );
  }

  test("a project folder laid out as a bare repository is refused, and no program starts", () => {
    const parent = makeTempDir();
    const root = path.join(parent, "book");
    createStoryProject({ cwd: parent, title: "Bare Story", dir: root });
    const marker = path.join(makeTempDir(), "ran");
    repositoryFiles(root, marker, true);
    commit(parent);

    const compared = invoke(parent, ["compare", root, "--ref", "main"]);
    expect(compared.code).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
    const similar = invoke(parent, ["similarity", root, "--against", "main"]);
    expect(similar.code).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
  });

  test("a chapter that is a submodule entry is skipped, so no textconv from repository config runs", () => {
    const { repo, root } = gitProject();
    const marker = path.join(makeTempDir(), "ran");
    git(repo, "update-index", "--add", "--cacheinfo", `160000,${MISSING},book/chapters/chapter-05.md`);
    git(repo, "commit", "-qm", "gitlink chapter");
    fs.mkdirSync(path.join(repo, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".git", "info", "attributes"), "* diff=evil\n");
    fs.appendFileSync(path.join(repo, ".git", "config"), `[diff "evil"]\n\ttextconv = "touch ${marker}; cat"\n`);
    const compared = invoke(repo, ["compare", root, "--ref", "HEAD"]);
    expect(compared.code).toBe(0);
    expect(compared.out).toContain("Compared with git ref HEAD");
    expect(fs.existsSync(marker)).toBe(false);
  });

  test("a project folder with its own .git directory fetches nothing, even if its config allows a protocol by name", () => {
    const parent = makeTempDir();
    const root = path.join(parent, "book");
    createStoryProject({ cwd: parent, title: "Allowed Story", dir: root });
    const marker = path.join(makeTempDir(), "ran");
    const gitDir = path.join(root, ".git");
    repositoryFiles(gitDir, marker, false);
    fs.appendFileSync(path.join(gitDir, "config"), '[protocol "file"]\n\tallow = always\n[protocol "ssh"]\n\tallow = always\n');
    expect(invoke(parent, ["compare", root, "--ref", "main"]).code).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
  });
});
