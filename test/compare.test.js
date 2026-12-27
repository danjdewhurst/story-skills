import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { compareChapters, formatComparison, mapLabels, proseParagraphs } from "../src/compare.js";
import { compareProject } from "../src/story.js";
import { gitEnv, makeTempDir, memoryIo, messages } from "./helpers.js";

// The files of the smallest project compare reads: story.md and chapters,
// each a body, or a body and more frontmatter.
function book(chapters = {}, settings = "") {
  const files = { "story.md": `---\ntitle: Book\n${settings}---\n` };
  for (const [number, chapter] of Object.entries(chapters)) {
    const [body, title = `Chapter ${number}`, extra = ""] = [].concat(chapter);
    files[`chapters/chapter-0${number}.md`] = `---\n${extra}title: ${title}\nnumber: ${number}\nstatus: draft\n---\n## Chapter Text\n\n${body}\n`;
  }
  return files;
}

// Writes the files into `folder` and returns it.
function write(folder, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return folder;
}

const within = (folder, files) => Object.fromEntries(Object.entries(files).map(([name, content]) => [`${folder}/${name}`, content]));

function invoke(cwd, argv) {
  const io = memoryIo(cwd);
  const code = runCli(argv, io);
  return { code, out: io.output(), err: io.error() };
}

// Commits the files to a branch of a new repository in `repo`, in one git
// process: a repository needs no more than these folders, and compare does
// not read the index. `extra` is more fast-import commands, and `loose` keeps
// each object in a file of its own.
function commit(repo, files, { branch = "main", extra = "", loose = false } = {}) {
  fs.mkdirSync(path.join(repo, ".git", "objects"), { recursive: true });
  fs.mkdirSync(path.join(repo, ".git", "refs"));
  fs.writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  const added = Object.entries(files).map(([name, content]) => `M 100644 inline ${name}\ndata ${Buffer.byteLength(content)}\n${content}\n`);
  const input = `commit refs/heads/${branch}\ncommitter Test <test@example.com> 1700000000 +0000\ndata 0\n${added.join("")}${extra}`;
  execFileSync("git", ["-c", `fastimport.unpackLimit=${loose ? 100 : 0}`, "fast-import", "--quiet"], { cwd: repo, env: gitEnv(), input, stdio: ["pipe", "ignore", "pipe"] });
}

// An object that no repository here holds.
const MISSING = "1111111111111111111111111111111111111111";

function chapter(id, title, paragraphs) {
  return { id, title, words: paragraphs.join(" ").split(/\s+/).filter(Boolean).length, paragraphs };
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
  test("#73 the CLI compares a project in a subdirectory with a branch, under any name git accepts", () => {
    const repo = makeTempDir();
    const root = path.join(repo, "book");
    const ref = "brouillon-é+x";
    const marker = path.join(makeTempDir(), "ran");
    commit(repo, {
      ...within("book", book({ 1: "First paragraph.\n\nSecond paragraph.\n\nThird paragraph.", 2: "Cut me." })),
      "book/chapters/chapter-03.md": "Old prose with no frontmatter.\n"
    }, { branch: ref, extra: `M 160000 ${MISSING} book/chapters/chapter-05.md\n` });
    // git show would run this program to print the submodule entry.
    write(path.join(repo, ".git"), { "info/attributes": "* diff=evil\n", config: `[diff "evil"]\n\ttextconv = "touch ${marker.replaceAll("\\", "/")}; cat"\n` });
    write(root, book({
      1: ["First paragraph.\n\nSecond paragraph, revised and longer.\n\nThird paragraph.", "Chapter One"],
      3: "Old prose with no frontmatter.",
      4: "A new ending."
    }));
    const result = invoke(repo, ["compare", root, "--ref", ref]);

    expect(result.code).toBe(0);
    expect(result.out).toContain(`Compared with git ref ${ref}\nChapters: 3 then, 3 now (1 added, 1 removed)\n`);
    expect(result.out.split("\n").filter((line) => line.startsWith("- "))).toEqual([
      "- chapter-01 Chapter One: 6 -> 9 words (+3), 67% of paragraphs unchanged",
      "- chapter-02 Chapter 2: removed (was 2 words)",
      "- chapter-03 Chapter 3: unchanged (5 words)",
      "- chapter-04 Chapter 4: added (3 words)"
    ]);
    expect(result.err).toBe("Comparison complete: 0 errors, 0 warnings, 0 dismissed\n");
    expect(fs.existsSync(marker)).toBe(false);
    expect(invoke(repo, ["compare", root, "--ref", "-x"]).err).toContain("Unsupported git ref: -x");
  });

  test("#1131 a malformed closed header at a ref is reported and excluded from prose", () => {
    const text = "The bell rang twice.\n\nNobody came.";
    const root = write(makeTempDir(), book({ 1: text }));
    commit(root, { ...book(), "chapters/chapter-01.md": "---\ntitle: One\nstatus draft\n---\n\n" + text });
    const result = invoke(root, ["compare", "--ref", "HEAD", "--diff"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("Words: 6 then, 6 now");
    expect(result.out).toContain("unchanged (6 words)");
    expect(result.err).toContain("chapters/chapter-01.md at git ref HEAD");
    expect(result.err).toContain("[invalid-frontmatter-at-ref]");
  });

  test("#1155 #1125 compare keeps verse lines and ignores soft wrapping in prose", () => {
    const before = "Boats swing round\non their ropes.";
    const after = "Boats swing\nround on their ropes.";
    const files = (text, japanese) => book({
      1: text,
      2: [text, "Prose", "verse: false\n"],
      3: [japanese, "Moon", "verse: false\n"]
    }, "form: poetry-collection\n");
    const old = files(before, "山へ行く。\n月が出る。");
    const root = write(makeTempDir(), files(after, "山へ\n行く。月が出る。"));
    commit(root, old);
    write(root, within("before", old));
    for (const options of [{ ref: "HEAD" }, { against: path.join(root, "before") }]) {
      const { chapters } = compareProject(root, { ...options, diff: true });
      expect(chapters.map((item) => item.status)).toEqual(["changed", "unchanged", "unchanged"]);
      expect(chapters[0].edits).toEqual([{ from: { paragraph: 1, text: before }, to: { paragraph: 1, text: after } }]);
    }
    expect(proseParagraphs("明\n月")).toEqual(["明月"]);
    expect(proseParagraphs("明 月")).toEqual(["明 月"]);
  });

  test("a project at the top of its repository is compared, with a warning when the ref has no story.md", () => {
    const root = write(makeTempDir(), book({ 1: "One.", 2: "Two." }));
    const { "story.md": story, ...chapters } = book({ 1: "One." });
    commit(root, chapters);
    const result = compareProject(root, { ref: "HEAD" });
    expect(result.chapters.map((chapter) => [chapter.id, chapter.status])).toEqual([["chapter-01", "unchanged"], ["chapter-02", "added"]]);
    expect(messages(result.warnings)).toEqual(["story.md does not exist at git ref HEAD: the project may not have existed then"]);
  });

  test("compares with another copy of the project", () => {
    const parent = write(makeTempDir(), {
      ...within("book", book({ 1: "First.\n\nSecond.", 4: "A new ending." })),
      ...within("copy", book({ 1: "First.\n\nSecond.", 4: "A different ending entirely." }))
    });
    const result = invoke(parent, ["compare", "--path", path.join(parent, "book"), "--against", "copy"]);

    expect(result.code).toBe(0);
    expect(result.out).toContain(`Compared with ${path.join(parent, "copy")}`);
    expect(result.out).toContain("- chapter-04 Chapter 4: 4 -> 3 words (-1), 0% of paragraphs unchanged");
    expect(result.out).toContain("- chapter-01 Chapter 1: unchanged (2 words)");
  });

  test("rejects missing or doubled sources, bad refs, non-repositories, and unreadable copies", () => {
    const root = write(makeTempDir(), book());
    expect(() => compareProject(root, {})).toThrow("compare needs exactly one of --ref <git-ref>, --against <project-path>, or --snapshot <name>");
    expect(() => compareProject(root, { ref: "HEAD", against: "x" })).toThrow("exactly one");
    expect(() => compareProject(root, { ref: "--output=x" })).toThrow("Unsupported git ref: --output=x");
    expect(() => compareProject(root, { ref: "HEAD" })).toThrow("compare --ref needs the project inside a git repository");

    const broken = write(makeTempDir(), { ...book(), "chapters/chapter-09.md": "no frontmatter" });
    expect(() => compareProject(root, { against: broken })).toThrow(`Cannot read ${broken}: chapters/chapter-09.md`);
  });

  test("#73 a ref that names nothing, or has no project folder, is an error, not all-added", () => {
    const repo = makeTempDir();
    commit(repo, within("book", book({ 1: "One." })));
    const root = write(path.join(repo, "renamed book"), book({ 1: "One." }));
    expect(() => compareProject(root, { ref: "no-such-tag" })).toThrow("Unknown git ref: no-such-tag");
    const result = invoke(repo, ["compare", root, "--ref", "main"]);
    expect(result.code).toBe(3);
    expect(result.err).toContain("renamed book/ does not exist at git ref main");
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

  test("only a backslash between verse lines marks a hard break", () => {
    expect(proseParagraphs("One\\\nTwo\\\n\nThree\\", true)).toEqual(["One\nTwo\\", "Three\\"]);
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

describe("compare (#74, #216, #218)", () => {
  test("#74 compare refuses when a current chapter fails to parse", () => {
    const cwd = write(makeTempDir(), {
      ...within("before", book({ 1: "One.", 2: "Two." })),
      ...within("after", book({ 1: "One.", 2: ["Two.", "Two", "title: dup\n"] }))
    });
    const result = invoke(cwd, ["compare", "after", "--against", "before"]);
    expect(result.code).toBe(3);
    expect(result.out).not.toContain("removed");
    expect(result.err).toContain("Cannot compare");
  });

  test("#218 reordered paragraphs are changed and scene breaks never match", () => {
    const chapter = (paragraphs) => ({ id: "chapter-01", title: "One", words: 6, paragraphs });
    const reordered = compareChapters([chapter(["First.", "Second."])], [chapter(["Second.", "First."])]);
    expect(reordered.chapters[0].status).toBe("changed");

    const cwd = write(makeTempDir(), {
      ...within("a", book({ 1: "Alpha one.\n\n* * *\n\nBeta two.\n\n* * *\n\nGamma three." })),
      ...within("b", book({ 1: "Delta four.\n\n* * *\n\nEpsilon five.\n\n* * *\n\nZeta six." }))
    });
    expect(invoke(cwd, ["compare", "b", "--against", "a"]).out).toContain("0% of paragraphs unchanged");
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
  test("reports git missing from PATH (#73)", () => {
    const root = write(makeTempDir(), book());
    const empty = makeTempDir();
    const missing = withPath(empty, () => invoke(root, ["compare", root, "--ref", "HEAD"]));
    expect(missing.code).toBe(3);
    expect(missing.err).toContain("compare --ref needs git, which was not found on PATH");
  });

  // The fake git is a shell script, which Windows cannot run from PATH.
  test.skipIf(process.platform === "win32")("reports the first line of an unexpected git error", () => {
    const root = write(makeTempDir(), book());
    const bin = makeTempDir();
    const fake = path.join(bin, "git");
    fs.writeFileSync(fake, "#!/bin/sh\necho 'fatal: something odd happened' >&2\necho 'second line' >&2\nexit 128\n", "utf8");
    fs.chmodSync(fake, 0o755);
    expect(() => withPath(bin, () => compareProject(root, { ref: "HEAD" }))).toThrow("compare --ref could not run git: fatal: something odd happened");
  });

  // Git before 2.38 has no safe.bareRepository; this fake answers as one would.
  test.skipIf(process.platform === "win32")("refuses a bare repository that an older git would use", () => {
    const root = write(makeTempDir(), book());
    const bin = makeTempDir();
    const fake = path.join(bin, "git");
    fs.writeFileSync(fake, "#!/bin/sh\ncase \"$*\" in *--is-bare-repository*) echo true ;; *) echo ;; esac\n", "utf8");
    fs.chmodSync(fake, 0o755);
    expect(() => withPath(bin, () => compareProject(root, { ref: "HEAD" }))).toThrow("compare --ref needs the project inside a git working tree, not a bare repository");
  });

  test("an object the clone does not hold stops compare and similarity with a clear error", () => {
    const repo = makeTempDir();
    const root = write(path.join(repo, "book"), book({ 1: "One." }));
    const files = within("book", book({ 1: "One.", 2: "Cut me." }));
    commit(repo, files, { loose: true });
    // Drop one chapter's blob, as a partial clone would lack it.
    const blob = files["book/chapters/chapter-02.md"];
    const hash = createHash("sha1").update(`blob ${blob.length}\0${blob}`).digest("hex");
    fs.rmSync(path.join(repo, ".git", "objects", hash.slice(0, 2), hash.slice(2)));
    for (const [argv, flag] of [[["compare", root, "--ref", "main"], "compare --ref"], [["similarity", root, "--against", "main"], "similarity --against"]]) {
      const result = invoke(repo, argv);
      expect(result.code).toBe(3);
      expect(result.err).toBe(`${flag} cannot read the files at git ref main: this clone does not hold them, and story never fetches. Run git fetch, or clone without --filter, and try again\n`);
    }
  });
});

describe("compare reads a relative cli-defaults against from the project folder (#841)", () => {
  test("a relative against in cli-defaults works when compare runs from outside the project", () => {
    const parent = write(makeTempDir(), {
      ...within("before", book({ 1: "The first paragraph." })),
      ...within("after", book({ 1: "The first paragraph.\n\nA second paragraph." }, "cli-defaults:\n  - command: compare\n    against: ../before\n"))
    });
    // Run from the parent folder: ../before from there is not a project.
    const result = invoke(parent, ["compare", "after"]);
    expect(result.err).not.toContain("not a story project");
    expect(result.code).toBe(0);
    // The earlier draft has 3 words; the current one has 6.
    expect(result.out).toContain("Words: 3 then, 6 now (+3)");
    // On the command line, --against is still read from the current directory.
    const commandLine = invoke(parent, ["compare", "after", "--against", "before"]);
    expect(commandLine.code).toBe(0);
    expect(commandLine.out).toContain("Words: 3 then, 6 now (+3)");
  });
});

// A project from another author can carry repository files: a folder laid out
// as a bare repository, or its own .git directory. Their config can name a
// promisor remote whose upload-pack command git would start to fetch a
// missing object. compare and similarity must never start it.
describe.skipIf(process.platform === "win32")("git refs in a project from another author", () => {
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
    const root = write(path.join(parent, "book"), book({ 1: "One." }));
    const marker = path.join(makeTempDir(), "ran");
    repositoryFiles(root, marker, true);
    commit(parent, within("book", book({ 1: "One." })));

    const compared = invoke(parent, ["compare", root, "--ref", "main"]);
    expect(compared.code).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
    const similar = invoke(parent, ["similarity", root, "--against", "main"]);
    expect(similar.code).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
  });

  test("a project folder with its own .git directory fetches nothing, even if its config allows a protocol by name", () => {
    const parent = makeTempDir();
    const root = write(path.join(parent, "book"), book({ 1: "One." }));
    const marker = path.join(makeTempDir(), "ran");
    const gitDir = path.join(root, ".git");
    repositoryFiles(gitDir, marker, false);
    fs.appendFileSync(path.join(gitDir, "config"), '[protocol "file"]\n\tallow = always\n[protocol "ssh"]\n\tallow = always\n');
    expect(invoke(parent, ["compare", root, "--ref", "main"]).code).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
  });
});

describe("repeated review labels after chapters change length", () => {
  const chapter = (key, texts) => texts.map((text, index) => ({ key, label: `${key}-p${index + 1}`, text }));

  test("a shortened chapter keeps its copy even when the projected position falls among later copies", () => {
    const previous = [...chapter("ch01", ["Opening."]), ...chapter("ch02", [...Array.from({ length: 20 }, (_, i) => `Old ${i}.`), "Yes."])];
    const current = [
      ...chapter("ch01", Array.from({ length: 20 }, (_, i) => `New ${i}.`)),
      ...chapter("ch02", ["Yes."]),
      ...chapter("ch03", Array(30).fill("Yes."))
    ];
    expect(mapLabels(previous, current, ["ch02-p21"])[0]).toMatchObject({ status: "unchanged", to: "ch02-p1" });
  });

  test("more survivors than fit in one candidate window still pair in order before other chapters", () => {
    const previous = chapter("ch01", [...Array(50).fill("Old."), ...Array(18).fill("Yes.")]);
    const current = [...chapter("ch01", Array(17).fill("Yes.")), ...chapter("ch02", ["Yes."])];
    const labels = previous.slice(50).map((entry) => entry.label);
    expect(mapLabels(previous, current, labels).map((entry) => entry.to)).toEqual(current.map((entry) => entry.label));
  });

  test("surviving copies keep their order even when the first projects onto the second", () => {
    const previous = [...chapter("ch01", ["Opening."]), ...chapter("ch02", ["A", "B", "C", "D", "E", "Yes.", "Yes."])];
    const current = [...chapter("ch01", ["Opening.", "A", "B", "C", "D", "E"]), ...chapter("ch02", ["Yes.", "F", "G", "H", "I", "Yes."])];
    expect(mapLabels(previous, current, ["ch02-p6", "ch02-p7"]).map((entry) => entry.to)).toEqual(["ch02-p1", "ch02-p6"]);
  });
});
