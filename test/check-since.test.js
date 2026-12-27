import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { lookUp, whereAllowed } from "../src/preview.js";
import { RESULT_SCHEMA_PATH, validateAgainstSchema } from "../scripts/check-schema.js";
import { CHMOD_IGNORED, REPEATS_LINUX_CI, git, gitEnv, makeTempDir, memoryIo, treeSnapshot } from "./helpers.js";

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

function write(folder, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

// An empty repository, as git init makes one but with only what git needs.
function repository(folder) {
  fs.mkdirSync(path.join(folder, ".git", "objects"), { recursive: true });
  fs.mkdirSync(path.join(folder, ".git", "refs"));
  fs.writeFileSync(path.join(folder, ".git", "HEAD"), "ref: refs/heads/main\n");
}

// Makes the first commit of a branch from the files below `repo`, in one git
// process: story does not read the index, so there is none. A folder with a
// .git of its own is left out. `extra` is more fast-import commands, and
// `loose` keeps each object in a file of its own.
function commit(repo, { branch = "main", extra = "", loose = false } = {}) {
  if (!fs.existsSync(path.join(repo, ".git"))) {
    repository(repo);
  }
  const stream = [`commit refs/heads/${branch}\ncommitter Test <test@example.com> 1700000000 +0000\ndata 0\n`];
  const add = (folder, prefix) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== ".git" && !fs.existsSync(path.join(file, ".git"))) {
          add(file, `${name}/`);
        }
      } else {
        const symlink = entry.isSymbolicLink();
        const content = symlink ? Buffer.from(fs.readlinkSync(file)) : fs.readFileSync(file);
        stream.push(`M ${symlink ? 120000 : 100644} inline ${name}\ndata ${content.length}\n`, content, "\n");
      }
    }
  };
  add(repo, "");
  stream.push(extra);
  execFileSync("git", ["-c", `fastimport.unpackLimit=${loose ? 1000 : 0}`, "-c", "core.compression=1", "fast-import", "--quiet"], { cwd: repo, env: gitEnv(), input: Buffer.concat(stream.map((part) => Buffer.from(part))), stdio: ["pipe", "ignore", "pipe"] });
}

// The example book with findings of many kinds, in a folder of its own.
function thread() {
  const root = path.join(makeTempDir(), "the-unraveled-thread");
  fs.cpSync(path.join(examples, "the-unraveled-thread"), root, { recursive: true });
  return root;
}

// The least a story.md needs to be read. The check of a book with nothing
// else reports BARE findings, each about a missing file or field.
const story = (settings = "") => `---\ntitle: Book\n${settings}---\n`;
const BARE = 17;

function book(files = {}) {
  const root = path.join(makeTempDir(), "book");
  write(root, { "story.md": story(), ...files });
  return root;
}

const chapterFile = (number) => `chapters/chapter-0${number}.md`;
const chapterText = (number, title, settings, prose) => `---\ntitle: ${title}\nnumber: ${number}\nstatus: draft\n${settings}---\n\n## Chapter Text\n\n${prose}\n`;
// A character who dies in chapter 2.
const EDRAN = "---\nname: Edran Vale\nrole: minor\nstatus: deceased\ndied-in: chapter-02\n---\n";

function edit(root, file, from, to) {
  const target = path.join(root, file);
  const text = fs.readFileSync(target, "utf8");
  expect(text).toContain(from);
  fs.writeFileSync(target, text.replace(from, to), "utf8");
}

function findings(text) {
  return text.split("\n").filter((line) => /^(error|warning|dismissed): /.test(line));
}

const since = (root, ...options) => invoke(root, ["check", "--since", "HEAD", ...options]);
const counts = (earlier, cleared) => `New since git ref HEAD: ${earlier} earlier findings not shown, ${cleared} cleared\n`;
const same = (earlier) => `Checks passed: 0 errors, 0 warnings, 0 dismissed\n${counts(earlier, 0)}`;

// Runs `read` with these GIT_* variables set.
function withGit(settings, read) {
  Object.assign(process.env, settings);
  try {
    return read();
  } finally {
    for (const name of Object.keys(settings)) {
      delete process.env[name];
    }
  }
}

describe("story check --since", () => {
  const posix = test.skipIf(process.platform === "win32");

  test("leaves out the findings the ref had, passes, and writes nothing, even in a hook that sets GIT_DIR", () => {
    const root = thread();
    const repo = path.dirname(root);
    commit(repo);
    expect(invoke(root, ["check"]).code).toBe(1);
    // A warning at the ref: the level it has now does not make it new.
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: pov-not-in-cast\n    level: error\n");
    const before = treeSnapshot(repo);
    // --strict has nothing new to fail on.
    expect(withGit({ GIT_DIR: path.join(repo, ".git") }, () => since(root, "--strict"))).toEqual({ code: 0, out: "", err: same(7) });
    expect(treeSnapshot(repo)).toEqual(before);
  });

  test("--json and --strict report a new error and a new warning alone, and count what was cleared", () => {
    const chapter = (...characters) => chapterText(1, "One", `pov: jonas-reed\ncharacters:\n${characters.map((id) => `  - ${id}\n`).join("")}`, "Prose.");
    const root = book({
      "story.md": story("severity:\n  - warning: pov-not-in-cast\n    level: off\n"),
      "characters/edran-vale.md": EDRAN,
      [chapterFile(1)]: chapter("nobody-here", "someone-gone")
    });
    commit(root);
    // Each version is read with its own exemptions: the point of view was
    // dismissed at the ref and is reported now, so it is new.
    write(root, { "story.md": story(), [chapterFile(1)]: chapter("nobody-here", "edran-vael") });
    const { code, out, err } = since(root, "--json", "--strict");
    expect(err).toBe("");
    expect(code).toBe(1);
    const envelope = JSON.parse(out);
    expect(validateAgainstSchema(envelope, schema)).toEqual([]);
    expect(envelope.data).toMatchObject({ errors: 2, warnings: 0 });
    expect(envelope.data.since).toEqual({ ref: "HEAD", earlier: { errors: 21, warnings: 4 }, cleared: { errors: 1, warnings: 0 } });
    expect(envelope.diagnostics).toEqual([
      expect.objectContaining({ severity: "error", message: "chapters/chapter-01.md references missing character edran-vael; did you mean edran-vale?" }),
      expect.objectContaining({ severity: "error", message: expect.stringContaining("POV character jonas-reed is not listed in characters") })
    ]);
    // The checks still summarize the whole project.
    expect(envelope.data.checks.validate.errors).toBe(BARE);
    expect(JSON.parse(invoke(root, ["check", "--json"]).out).data).not.toHaveProperty("since");
  });

  // Each part of the project holds an earlier finding that must stay hidden,
  // one that must show, or both, so the list of new findings names what broke.
  test("shows only what is new in files that already had findings", () => {
    const root = thread();
    const summary = path.join(path.dirname(root), "summary.md");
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
    commit(path.dirname(root));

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
    // Read as a GitHub report, whose text, annotations and summary all leave
    // out what is not new.
    const { code, out, err } = invoke(root, ["check", "--since", "HEAD", "--format", "github"], { GITHUB_STEP_SUMMARY: summary });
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
    expect(out.match(/^::error /gm)).toHaveLength(4);
    expect(out.match(/^::(?:error|warning) /gm)).toHaveLength(19);
    expect(fs.readFileSync(summary, "utf8")).toStartWith("## New story findings since ` HEAD `\n");
  });

  test("a file that no longer parses hides neither its new error nor earlier findings", () => {
    const root = thread();
    edit(root, "characters/nessa-thorn.md", "---\n", "---\nsessions[0] broken\n");
    // A wrong setting at the ref does not stop the check.
    edit(root, "story.md", "---\n", "---\nseverity:\n  - warning: no-such-code\n    level: error\n");
    commit(path.dirname(root));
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

  test("the books, stories and files a project names outside its folder are read at the ref", () => {
    const repo = makeTempDir();
    const root = path.join(repo, "book");
    const back = story("precedes:\n  - ../book\n");
    const outside = path.join(makeTempDir(), "outside");
    const away = `${path.relative(root, outside).split(path.sep).join("/")}/essay.md`;
    const list = (field, entries) => `${field}:\n${entries.map((entry) => `  - ${entry}\n`).join("")}`;
    write(repo, {
      "book/story.md": story(list("follows", ["../kept", "../changed", "../deleted", "../added", "../unborn", "../broken", "../kept/story.md"]) + list("stories", ["../low-tide", "../high-tide", 7])),
      "book/style-sheet.md": `---\ntype: style-sheet\n${list("samples", ["../essay.md", '" ../essay.txt "', "../essays", "../vendor/book/note.txt", away])}---\n`,
      "book/plot/timeline.md": "---\ntype: timeline\n---\n\n[Facts](../../.notes/facts.md)\n",
      "kept/story.md": back,
      "changed/story.md": back,
      "deleted/story.md": back,
      "low-tide/story.md": story(),
      "high-tide/story.md": story(),
      "essay.md": "An essay.\n",
      "essay.txt": "An essay.\n",
      "essays/one.txt": "One.\n",
      ".notes/facts.md": "One.\n"
    });
    commit(repo);
    write(repo, { "changed/story.md": story(), "added/story.md": back });
    for (const name of ["deleted", "low-tide", "essay.md", "essay.txt", "essays", ".notes"]) {
      fs.rmSync(path.join(repo, name), { recursive: true });
    }
    // Another repository inside this one is read as it is now, even one git
    // cannot open.
    write(repo, { "unborn/story.md": back, "broken/story.md": back, "broken/.git": "gitdir: nowhere\n", "vendor/book/note.txt": "A note.\n" });
    repository(path.join(repo, "unborn"));
    repository(path.join(repo, "vendor", "book"));

    const all = findings(invoke(root, ["check"]).err);
    expect(all.filter((line) => line.includes(away))).toHaveLength(1);
    expect(all.filter((line) => line.includes("../kept/story.md is not a story project"))).toHaveLength(1);
    const { code, err } = since(root);
    expect(code).toBe(1);
    expect(findings(err)).toEqual([
      "plot/timeline.md links to missing file ../../.notes/facts.md",
      "story.md follows ../changed is missing backlink: add ../book to its precedes",
      "story.md follows ../deleted is not a story project",
      "story.md stories ../low-tide is not a story project",
      "samples entry ../essay.md names no file",
      "samples entry ../essay.txt names no file",
      "samples entry ../essays names no file"
    ].map((text) => expect.stringContaining(text)));
    // The missing ../added, and the link out of the project, which was an
    // error of its own.
    expect(err).toContain(counts(BARE + 3, 2));
  });

  test("a project in a repository of its own reads the books and stories beside it as they are now", () => {
    const parent = makeTempDir();
    const root = path.join(parent, "tales");
    write(parent, {
      "tales/story.md": story("stories:\n  - ../high-tide\nfollows:\n  - ../ember\n"),
      "high-tide/story.md": story(),
      "ember/story.md": story("precedes:\n  - ../tales\n")
    });
    commit(root);
    // The folder that holds them may be a repository too.
    repository(parent);
    expect(since(root)).toEqual({ code: 0, out: "", err: same(BARE) });
  });

  test("reads large files in batches, sizes one over the read limit, and leaves out the folders a scan skips", () => {
    // Eight images of 4.5 MB are over one batch. Git stores them as one blob.
    // Edran is in the first batch and story.md in the last.
    const size = 4.5 * 1024 * 1024;
    const root = book({ "m0.png": "", ".snapshots/old/story.md": "not a story", "characters/edran-vale.md": EDRAN, "characters/big.md": "x".repeat(5 * 1024 * 1024 + 1) });
    fs.truncateSync(path.join(root, "m0.png"), size);
    const more = [1, 2, 3, 4, 5, 6, 7].map((number) => `m${number}.png`);
    commit(root, { extra: more.map((name) => `C m0.png ${name}\n`).join("") });
    for (const name of more) {
      fs.writeFileSync(path.join(root, name), "");
      fs.truncateSync(path.join(root, name), size);
    }
    fs.appendFileSync(path.join(root, "characters", "big.md"), "y");
    expect(invoke(root, ["check"]).err).toContain("bytes exceeds the");
    expect(since(root)).toEqual({ code: 0, out: "", err: same(BARE + 4) });
  });

  // compare.test.js checks a ref that names nothing.
  test("says why a ref cannot be compared with", () => {
    const root = makeTempDir();
    write(root, { "notes.md": "Notes.\n" });
    commit(root);
    write(root, { "story.md": story() });
    expect(invoke(root, ["check", "--since", "^HEAD"])).toMatchObject({ code: 2, err: "Unknown git ref: ^HEAD\n" });
    expect(invoke(root, ["check", "--since", " "])).toMatchObject({ code: 2, err: "check --since needs a git branch, tag, or commit\n" });
    expect(invoke(root, ["check", "--since=--output=x"])).toMatchObject({ code: 2, err: "Unsupported git ref: --output=x\n" });
    const missing = since(root);
    expect(missing.code).toBe(3);
    expect(missing.err).toContain("No story project (story.md) at git ref HEAD");
    expect(since(book())).toMatchObject({ code: 3, err: "check --since needs the project inside a git repository\n" });
  });

  test("a clone that lacks a file at the ref is refused", () => {
    const root = book({ "characters/edran-vale.md": EDRAN });
    commit(root, { loose: true });
    const lose = (hash) => fs.rmSync(path.join(root, ".git", "objects", hash.slice(0, 2), hash.slice(2)));
    const [file, folder] = git(root, "rev-parse", "HEAD:characters/edran-vale.md", "HEAD:characters").trim().split("\n");
    const refused = { code: 3, err: expect.stringContaining("this clone does not hold them") };
    lose(file);
    expect(since(root)).toMatchObject(refused);
    // A folder's own object.
    lose(folder);
    expect(since(root)).toMatchObject(refused);
  });

  test("story.md cli-defaults cannot set it", () => {
    const { code, err } = invoke(book({ "story.md": story("cli-defaults:\n  - command: check\n    since: HEAD\n") }), ["check"]);
    expect(code).not.toBe(0);
    expect(err).toContain("story.md cli-defaults[0] sets since, which belongs to one run");
  });

  test("a chapter or scene that moves keeps its earlier findings", () => {
    const ids = ["one", "two", "three", "four"];
    // The book with its five chapters at these numbers, and a scene of the
    // first chapter in the chapter numbered `mill`.
    const layout = (numbers, mill, more = "") => {
      const [one, two, three, four, planned] = numbers;
      const scene = (number, place, title, location) => ({ [`scenes/chapter-0${number}-scene-0${place}.md`]: `---\ntitle: ${title}\nchapter: chapter-0${number}\nscene: ${place}\nstatus: outline\nlocation: ${location}\n---\n` });
      return {
        [chapterFile(one)]: chapterText(one, "One", "word-count: 9\n", `Edran walks to the mill.${more}`),
        [chapterFile(two)]: chapterText(two, "Two", "characters:\n  - edran-vale\n", "He is found in the pond."),
        [chapterFile(three)]: chapterText(three, "Three", "", "Nessa watches the cottage."),
        [chapterFile(four)]: chapterText(four, "Four", "characters:\n  - edran-vale\ndate: not a date\ntime: not a time\n", "Jonas burns the page."),
        // The planned chapter has no prose, so it pairs by its title.
        [chapterFile(planned)]: chapterText(planned, "The Reckoning", "", ""),
        ...scene(one, 1, "On the Road", '""'),
        ...scene(two, 1, "At the Ford", '""'),
        ...scene(three, 1, "The Dry Side", '""'),
        ...scene(four, 1, "The Page", '""'),
        ...scene(mill, 2, "At the Mill", "nonsense")
      };
    };
    const root = book({ "characters/edran-vale.md": EDRAN, ...layout([1, 2, 3, 6, 7], 1) });
    commit(root);
    fs.rmSync(path.join(root, "chapters"), { recursive: true });
    fs.rmSync(path.join(root, "scenes"), { recursive: true });
    write(root, layout([1, 2, 4, 8, 9], 4, " And more."));
    // Dismissed now, a warning the ref had is neither new nor cleared.
    write(root, { "story.md": story("severity:\n  - warning: malformed-time\n    level: off\n") });
    const all = findings(invoke(root, ["check"]).err).join("\n");
    for (const text of ["but contains", "Chapter 8 has malformed date", "dismissed: Chapter 8 has malformed time", "chapters/chapter-08.md lists edran-vale, who died in chapter-02", "chapters/chapter-09.md has no machine-readable scene records", "chapter-04-scene-02.md references missing location nonsense"]) {
      expect(all).toContain(text);
    }
    const { code, err } = since(root);
    expect(findings(err)).toEqual([
      // This one names the chapter the scene is in, which is another now.
      expect.stringContaining("chapter-04-scene-02.md is set in nonsense but chapters/chapter-04.md does not list that location"),
      // Chapters 2 and 3 were side by side, so only that gap is new.
      "warning: Chapter numbering skips from 2 to 4 [chapter-numbering-gap]"
    ]);
    // The scene's finding about the chapter it was in is the one cleared.
    expect(err).toContain(counts(38, 1));
    // Both are warnings.
    expect(code).toBe(0);
  });

  test("a finding does not pair with one of a deleted chapter, in a GitLab report too", () => {
    // The last chapter names a missing character; a new one in its place does too.
    const last = (number, title, prose) => ({ [chapterFile(number)]: chapterText(number, title, "characters:\n  - nobody-here\n", prose) });
    const root = book({ [chapterFile(3)]: chapterText(3, "Three", "", "Nessa watches the cottage."), ...last(4, "Four", "Jonas burns the page.") });
    commit(root);
    write(root, { ...last(5, "Four", "Jonas burns the page."), ...last(4, "Another", "Other prose entirely.") });
    // A chapter can go with nothing in its place.
    fs.rmSync(path.join(root, chapterFile(3)));
    const { code, out } = invoke(root, ["check", "--since", "HEAD", "--format", "gitlab"], {});
    expect(code).toBe(1);
    expect(JSON.parse(out).map(({ description, location }) => `${location.path}: ${description}`)).toEqual([
      "chapters/chapter-04.md: references missing character nobody-here",
      "story.md: chapters/_index.md does not list chapters/chapter-04.md; run story reindex",
      "chapters/chapter-04.md: has no word-count (contains 3)",
      "chapters/chapter-04.md: has no machine-readable scene records",
      "story.md: Chapter numbering starts at 4, not 1"
    ]);
  });

  test.skipIf(REPEATS_LINUX_CI)("a project that could not be scanned at the ref says so", () => {
    const root = book();
    // 5001 files: 50 folders alike, which git stores as one, and one file more.
    const files = Array.from({ length: 100 }, (_, index) => `M 100644 inline characters/n0/${index}.md\ndata 0\n`);
    const copies = Array.from({ length: 49 }, (_, index) => `C characters/n0 characters/n${index + 1}\n`);
    commit(root, { extra: `${files.join("")}${copies.join("")}M 100644 inline characters/more.md\ndata 0\n` });
    const { code, err } = since(root);
    expect(code).toBe(3);
    expect(err).toStartWith("At git ref HEAD: Too many markdown files");
  });

  test.skipIf(REPEATS_LINUX_CI)("refuses a repository over the limit", () => {
    const root = book({ "notes/0.md": "x".repeat(5 * 1024 * 1024) });
    // One blob under many names is counted once for each.
    commit(root, { extra: Array.from({ length: 51 }, (_, index) => `C notes/0.md notes/${index + 1}.md\n`).join("") });
    const { code, err } = since(root);
    expect(code).toBe(3);
    expect(err).toContain("over the limit of 20000 files or 256 MB");
  });

  posix("no symlink at the ref or in a linked book leads a copy out of the scratch folder", () => {
    const root = book({ "story.md": story("follows:\n  - ./ext/book\n  - ./more/book\n") });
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
    commit(root);
    fs.rmSync(path.join(root, "ext"));
    fs.rmSync(second, { recursive: true });
    for (const linked of [path.join(root, "ext", "book"), second]) {
      write(linked, { "story.md": story(), "characters/edran-vale.md": EDRAN });
      repository(linked);
    }
    fs.symlinkSync(outside, path.join(second, "ext"));
    expect(since(root).err).toContain("New since git ref HEAD:");
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  posix("a project named through a symlink is compared too, and so is a symlinked file", () => {
    const repo = makeTempDir();
    const root = path.join(repo, "book");
    // A symlinked file has a finding at the ref, and is not written through.
    const outside = path.join(makeTempDir(), "outside.md");
    fs.writeFileSync(outside, "untouched");
    write(repo, { "book/story.md": story("precedes:\n  - ../next\n"), "book/characters/edran-vale.md": EDRAN, "next/story.md": story("follows:\n  - ../book\n") });
    fs.symlinkSync(outside, path.join(root, "characters", "linked.md"));
    fs.symlinkSync("book", path.join(repo, "current"));
    commit(repo);
    expect(invoke(root, ["check"]).err).toContain("characters/linked.md is a symlink");
    // Through the repository's folder, straight to the book, and from a
    // symlink in the book's own repository.
    const links = makeTempDir();
    fs.symlinkSync(repo, path.join(links, "repo"));
    fs.symlinkSync(root, path.join(links, "book"));
    expect(since(path.join(links, "repo", "book"))).toEqual({ code: 0, out: "", err: same(BARE + 4) });
    // Beside this symlink there is no ../next.
    const { code, err } = since(path.join(links, "book"));
    expect(code).toBe(1);
    expect(findings(err)).toEqual([expect.stringContaining("precedes ../next is not a story project")]);
    expect(err).toContain(counts(BARE + 4, 0));
    expect(since(path.join(repo, "current"))).toEqual({ code: 0, out: "", err: same(BARE + 4) });
    expect(fs.readFileSync(outside, "utf8")).toBe("untouched");
  });

  test("only a file this system cannot hold is left out of the version", () => {
    const failing = (code) => () => {
      throw Object.assign(new Error(code), { code });
    };
    expect(() => whereAllowed(failing("ENAMETOOLONG"))).not.toThrow();
    expect(() => whereAllowed(failing("ENOSPC"))).toThrow("ENOSPC");
  });

  posix("linked books are reached through the symlinks the ref had", () => {
    const repo = makeTempDir();
    const root = path.join(repo, "book");
    const outside = makeTempDir();
    const back = story("precedes:\n  - ../book\n");
    write(outside, { "story.md": back });
    write(repo, {
      "book/story.md": story("follows:\n  - ../through\n  - ./.links/citadel\n  - ../a0\n  - ../to-loop\n"),
      "citadel/story.md": back,
      "chained/story.md": back,
      "far/away/note.md": "A note.\n"
    });
    fs.symlinkSync(outside, path.join(repo, "through"));
    // .links/deep leads to ../far/away, so deep/../../back is repo/back.
    fs.mkdirSync(path.join(root, ".links"));
    fs.symlinkSync("citadel", path.join(repo, "back"));
    fs.symlinkSync("../../far/away", path.join(root, ".links", "deep"));
    fs.symlinkSync("deep/../../back", path.join(root, ".links", "citadel"));
    // A chain too long to follow, and a loop, are broken at the ref too.
    for (let index = 0; index < 60; index += 1) {
      fs.symlinkSync(index === 59 ? "chained" : `a${index + 1}`, path.join(repo, `a${index}`));
    }
    fs.symlinkSync("loop", path.join(repo, "loop"));
    fs.symlinkSync("loop", path.join(repo, "to-loop"));
    commit(repo);
    const broken = (link) => expect.stringContaining(`follows ${link} is not a story project`);
    const unread = () => findings(invoke(root, ["check"]).err).filter((line) => line.includes("is not a story project"));
    expect(unread()).toEqual([broken("../a0"), broken("../to-loop")]);
    fs.rmSync(path.join(repo, "through"));
    fs.rmSync(path.join(repo, "citadel"), { recursive: true });
    const { err } = since(root);
    expect(findings(err)).toEqual([broken("../through"), broken(".links/citadel")]);
    // The books were read at the ref: each had a finding that is gone.
    expect(err).toContain(counts(BARE + 2, 2));
  });

  test.skipIf(CHMOD_IGNORED)("an image that cannot be read now is reported", () => {
    const root = book({ "map.png": "version https://git-lfs.github.com/spec/v1\n", [chapterFile(1)]: chapterText(1, "One", "", "![Map](../map.png)") });
    commit(root);
    fs.chmodSync(path.join(root, "map.png"), 0);
    expect(findings(since(root).err)).toEqual([expect.stringContaining("map.png")]);
  });

  test("a repository that GIT_DIR names on purpose is used, relative to the folder the command runs in", () => {
    const root = book();
    commit(root);
    const other = book();
    commit(other, { branch: "elsewhere" });
    const elsewhere = () => invoke(root, ["check", "--since", "elsewhere"]).code;
    const cwd = process.cwd();
    process.chdir(path.dirname(other));
    try {
      expect(withGit({ GIT_DIR: "book/.git", GIT_WORK_TREE: path.relative(process.cwd(), fs.realpathSync(root)) }, elsewhere)).toBe(0);
    } finally {
      process.chdir(cwd);
    }
    // GIT_DIR alone takes the project folder for the top of the tree.
    expect(withGit({ GIT_DIR: path.join(other, ".git") }, elsewhere)).toBe(0);
    expect(withGit({ GIT_DIR: path.join(other, "missing") }, elsewhere)).toBe(3);
  });

  test("nothing is at a path that cannot be looked up", () => {
    expect(lookUp(path.join(examples, "x".repeat(5000)))).toBeNull();
  });
});

test("since keeps the stylesheet bytes at the ref", () => {
  const root = book({ "story.md": story("build-style:\n  - css: styles/book.css\n"), "styles/book.css": Buffer.from([0xe9]) });
  commit(root);
  expect(invoke(root, ["check"]).err).toContain("not valid UTF-8");
  expect(since(root).code).toBe(0);
});

test.each([
  "",
  "\n\nSee [later](chapter-02.md).",
  "\n\nSee [later](/chapters/chapter-02.md).",
  "\n\nSee [here](chapter-01.md) and [later](chapter-02.md).",
  "\n\nSee [later](chapter-%30%32.md).",
  "\n\n[later]: chapter-02.md"
])("since keeps a death on the first half when the longer half moves with suffix %j", (suffix) => {
  const root = book({
    "characters/edran-vale.md": EDRAN.replace("chapter-02", "chapter-01"),
    [chapterFile(1)]: chapterText(1, "One", "", "Edran falls.\n\n* * *\n\nThe mill burns.\n\nThe bells ring." + suffix),
    [chapterFile(2)]: chapterText(2, "Two", "characters:\n  - edran-vale\n", "Edran Vale walks in.")
  });
  invoke(root, ["reindex"]);
  commit(root);
  expect(invoke(root, ["split", "chapter-01", "--at", "1"]).code).toBe(0);
  expect(invoke(root, ["check"]).err).toContain("chapter-03.md lists edran-vale, who died in chapter-01");
  expect(findings(since(root).err).filter((line) => line.includes("who died"))).toEqual([]);
});

test("since keeps a death on the first half when a footnote follows its marker", () => {
  const root = book({
    "characters/edran-vale.md": EDRAN.replace("chapter-02", "chapter-01"),
    [chapterFile(1)]: chapterText(1, "One", "", "Edran falls.[^note]\n\n* * *\n\nThe mill burns.\n\nThe bells ring.\n\nDawn comes.\n\n[^note]: He was brave."),
    [chapterFile(2)]: chapterText(2, "Two", "characters:\n  - edran-vale\n", "Edran Vale walks in.")
  });
  invoke(root, ["reindex"]);
  commit(root);
  expect(invoke(root, ["split", "chapter-01", "--at", "1"]).code).toBe(0);
  expect(invoke(root, ["check"]).err).toContain("chapter-03.md lists edran-vale, who died in chapter-01");
  expect(findings(since(root).err).filter((line) => line.includes("who died"))).toEqual([]);
});

test("since leaves a missing chapter link in another book alone", () => {
  const root = book({
    "story.md": story("follows:\n  - ../ember\n"),
    [chapterFile(3)]: chapterText(3, "Three", "", "The tide turns."),
    "plot/timeline.md": "---\ntitle: Timeline\n---\nSee [fire](../../ember/chapters/chapter-03.md)."
  });
  const repo = path.dirname(root);
  write(repo, { "ember/story.md": story("precedes:\n  - ../book\n") });
  commit(repo);
  expect(invoke(root, ["move", "chapter", "chapter-03", "--number", "4"]).code).toBe(0);
  expect(invoke(root, ["check"]).err).toContain("links to missing file ../../ember/chapters/chapter-03.md");
  expect(since(root).err).not.toContain("links to missing file");
});

test.skipIf(process.platform === "win32")("since reads CSS through an internal directory symlink", () => {
  const root = book({ "story.md": story("build-style:\n  - css: styles/book.css\n"), "assets/book.css": "</style>" });
  fs.symlinkSync("assets", path.join(root, "styles"));
  commit(root);
  // The ref must follow its own directory link, even after it changes.
  fs.unlinkSync(path.join(root, "styles"));
  write(root, { "other/book.css": "</style>" });
  fs.symlinkSync("other", path.join(root, "styles"));
  expect(invoke(root, ["check"]).err).toContain("must not contain </style");
  expect(since(root).err).not.toContain("build-style");
});

test("since keeps an example chapter id when its number moves", () => {
  const root = book({
    [chapterFile(3)]: chapterText(3, "Three", "", "The tide turns."),
    "continuity/exemptions.md": "---\nexemptions:\n  - code: clock-backward\n    chapter: Chapter 1\n    reason: Past events\n---\n"
  });
  commit(root);
  expect(invoke(root, ["move", "chapter", "chapter-03", "--number", "4"]).code).toBe(0);
  expect(invoke(root, ["check"]).err).toContain("such as chapter-03");
  expect(since(root).err).not.toContain("such as chapter-03");
});

test("since reports an appearance when died-in names a replacement chapter", () => {
  const root = book({
    "characters/edran-vale.md": EDRAN.replace("chapter-02", "chapter-01"),
    [chapterFile(1)]: chapterText(1, "One", "", "The river rises.\n\nEdran falls."),
    [chapterFile(3)]: chapterText(3, "Three", "characters:\n  - edran-vale\n", "Edran Vale walks in.")
  });
  invoke(root, ["reindex"]);
  commit(root);
  expect(invoke(root, ["move", "chapter", "chapter-01", "--number", "2"]).code).toBe(0);
  write(root, { [chapterFile(1)]: chapterText(1, "Replacement", "", "The river rises.") });
  expect(since(root).err).not.toContain("who died");
  edit(root, "characters/edran-vale.md", "died-in: chapter-02", "died-in: chapter-01");
  expect(since(root).err).toContain("chapter-03.md lists edran-vale, who died in chapter-01");
});

test("since distinguishes a shortened move from a split with the same opening", () => {
  const root = book({
    "characters/edran-vale.md": EDRAN.replace("chapter-02", "chapter-01"),
    [chapterFile(1)]: chapterText(1, "One", "", "The river rises.\n\nEdran falls.\n\nThe mill burns.\n\nThe bells ring."),
    [chapterFile(3)]: chapterText(3, "Three", "characters:\n  - edran-vale\n", "Edran Vale walks in.")
  });
  invoke(root, ["reindex"]);
  commit(root);
  expect(invoke(root, ["move", "chapter", "chapter-01", "--number", "2"]).code).toBe(0);
  edit(root, chapterFile(2), "\n\nThe bells ring.", "");
  write(root, { [chapterFile(1)]: chapterText(1, "Replacement", "", "The river rises.") });
  edit(root, "characters/edran-vale.md", "died-in: chapter-02", "died-in: chapter-01");
  expect(since(root).err).toContain("chapter-03.md lists edran-vale, who died in chapter-01");
});

test("since follows both a chapter and a repaired scene with the same id", () => {
  const root = book({
    [chapterFile(1)]: chapterText(1, "One", "", "The river rises.[^lost]"),
    "scenes/chapter-01.md": "---\ntitle: Opening\nchapter: chapter-01\nscene: 1\nstatus: invalid\n---\n"
  });
  invoke(root, ["reindex"]);
  commit(root);
  expect(invoke(root, ["move", "chapter", "chapter-01", "--number", "2"]).code).toBe(0);
  const result = since(root);
  expect(result.err).not.toContain("unsupported value invalid");
  expect(result.err).not.toContain("[^lost]");
  expect(result.code).toBe(0);
});
